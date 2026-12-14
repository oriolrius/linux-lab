// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// Spend and active services of a sandbox account, read with the instructor's
// role there (ISB.Creds):
//   - cost: Cost Explorer, daily by service and by region for 30 days and the
//     month to date. Each Cost Explorer call costs USD 0.01, billed to the
//     sandbox account, so the cost refreshes every COST_EVERY (6 h) and on demand,
//     never more than once in 10 min;
//   - resources: the services that bill while they exist (EC2, EBS, Elastic IPs,
//     NAT gateways, load balancers, RDS, Lambda, S3, EKS, ECS, SageMaker,
//     DynamoDB, ElastiCache, OpenSearch) in the ISB regions, plus every resource
//     the tagging API knows of other services, every SCAN_EVERY (15 min);
//   - activity: the last write events of CloudTrail (7 days).
//
// The AWS hosts are the real ones unless AWS_ENDPOINT_URL, AWS_SIGNIN_URL or
// AWS_CONSOLE_URL is set (awsEndpoints), for a local simulation of AWS.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/cloudtrail"
	cttypes "github.com/aws/aws-sdk-go-v2/service/cloudtrail/types"
	"github.com/aws/aws-sdk-go-v2/service/costexplorer"
	cetypes "github.com/aws/aws-sdk-go-v2/service/costexplorer/types"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/aws/aws-sdk-go-v2/service/ecs"
	"github.com/aws/aws-sdk-go-v2/service/eks"
	"github.com/aws/aws-sdk-go-v2/service/elasticache"
	elb "github.com/aws/aws-sdk-go-v2/service/elasticloadbalancingv2"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/opensearch"
	"github.com/aws/aws-sdk-go-v2/service/rds"
	tagging "github.com/aws/aws-sdk-go-v2/service/resourcegroupstaggingapi"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/sagemaker"
	smtypes "github.com/aws/aws-sdk-go-v2/service/sagemaker/types"
)

type Resource struct {
	Service string `json:"service"`
	Type    string `json:"type"`
	ID      string `json:"id"`
	Name    string `json:"name,omitempty"`
	Region  string `json:"region"`
	State   string `json:"state,omitempty"`
	Detail  string `json:"detail,omitempty"`
	Created string `json:"created,omitempty"`
	Active  bool   `json:"active"` // bills now (running, available, in service)
}

type CostLine struct {
	Key    string  `json:"key"`
	MTD    float64 `json:"mtd"`
	Last30 float64 `json:"last30"`
	Last1  float64 `json:"last1,omitempty"` // the last full day
}

type CostDay struct {
	Date   string  `json:"date"`
	Amount float64 `json:"amount"`
}

type CostReport struct {
	Start     string     `json:"start"`
	End       string     `json:"end"`
	Currency  string     `json:"currency"`
	MTD       float64    `json:"mtd"`
	Last30    float64    `json:"last30"`
	ByService []CostLine `json:"byService"`
	ByRegion  []CostLine `json:"byRegion"`
	Daily     []CostDay  `json:"daily"`
}

type TrailEvent struct {
	Time     time.Time `json:"time"`
	Name     string    `json:"name"`
	Source   string    `json:"source"`
	User     string    `json:"user"`
	Region   string    `json:"region"`
	Resource string    `json:"resource,omitempty"`
	Error    string    `json:"error,omitempty"`
}

// AccountScan is what the backoffice knows of one account.
type AccountScan struct {
	Account   string            `json:"account"`
	Role      string            `json:"role"`
	Regions   []string          `json:"regions"`
	At        time.Time         `json:"at"`
	Resources []Resource        `json:"resources"`
	Activity  []TrailEvent      `json:"activity"`
	Errors    map[string]string `json:"errors,omitempty"`
	Cost      *CostReport       `json:"cost,omitempty"`
	CostAt    time.Time         `json:"costAt"`
	CostErr   string            `json:"costErr,omitempty"`
	Running   bool              `json:"running"`
}

// Scanner scans the accounts and keeps the last scan of each (memory and SQLite).
type Scanner struct {
	isb        *ISB
	store      *Store
	scanEvery  time.Duration
	costEvery  time.Duration
	regions    []string // scanned besides the ISB regions and the regions with cost (SCAN_REGIONS)
	mu         sync.Mutex
	scans      map[string]*AccountScan
	busy       map[string]bool
	httpClient *http.Client
	ep         awsEndpoints
	issuer     string // AWS_SIGNIN_ISSUER: who the console link says it comes from; empty: defaultSigninIssuer
}

// awsEndpoints are the AWS hosts the backoffice calls with the instructor's
// role credentials. An empty field means the real AWS host.
type awsEndpoints struct {
	Services string // AWS_ENDPOINT_URL: every service API of the scan (Cost Explorer, EC2, CloudTrail, ...)
	Signin   string // AWS_SIGNIN_URL: the federation endpoint of the console link
	Console  string // AWS_CONSOLE_URL: the console the link opens; {region} is replaced
}

const (
	defaultSigninURL    = "https://signin.aws.amazon.com/federation"
	defaultConsoleURL   = "https://{region}.console.aws.amazon.com"
	defaultSigninIssuer = "Linux Lab backoffice"
)

// awsEndpointsFromEnv reads the three settings; each must be an http or https URL.
func awsEndpointsFromEnv(get func(k, def string) string) (awsEndpoints, error) {
	var ep awsEndpoints
	for _, f := range []struct {
		key string
		dst *string
	}{{"AWS_ENDPOINT_URL", &ep.Services}, {"AWS_SIGNIN_URL", &ep.Signin}, {"AWS_CONSOLE_URL", &ep.Console}} {
		v := strings.TrimRight(strings.TrimSpace(get(f.key, "")), "/")
		if v == "" {
			continue
		}
		if u, err := url.Parse(strings.ReplaceAll(v, "{region}", "eu-west-1")); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return awsEndpoints{}, fmt.Errorf("%s: not an http(s) URL: %q", f.key, v)
		}
		*f.dst = v
	}
	return ep, nil
}

func (sc *Scanner) awsConfig(c RoleCreds, region string) aws.Config {
	cfg := aws.Config{
		Region:           region,
		Credentials:      credentials.NewStaticCredentialsProvider(c.AccessKeyID, c.SecretAccessKey, c.SessionToken),
		RetryMaxAttempts: 3,
		HTTPClient:       sc.httpClient,
	}
	if sc.ep.Services != "" {
		// One host for every service and region; the SigV4 scope of each request names them.
		cfg.BaseEndpoint = aws.String(sc.ep.Services)
	}
	return cfg
}

// Get gives the last scan of an account (nil when none).
func (sc *Scanner) Get(account string) *AccountScan {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	if s, ok := sc.scans[account]; ok {
		cp := *s
		cp.Running = sc.busy[account]
		return &cp
	}
	if s, err := sc.store.AWSScan(context.Background(), account); err == nil && s != nil {
		sc.scans[account] = s
		cp := *s
		cp.Running = sc.busy[account]
		return &cp
	}
	return nil
}

// Scan reads the resources and activity, and the cost when it is older than costEvery (or force).
func (sc *Scanner) Scan(ctx context.Context, account string, forceCost bool) (*AccountScan, error) {
	sc.mu.Lock()
	if sc.busy[account] {
		sc.mu.Unlock()
		return sc.Get(account), nil
	}
	sc.busy[account] = true
	sc.mu.Unlock()
	defer func() {
		sc.mu.Lock()
		delete(sc.busy, account)
		sc.mu.Unlock()
	}()

	a := sc.isb.Account(account)
	if a == nil {
		return nil, errNoAccess
	}
	creds, err := sc.isb.Creds(ctx, account, "")
	if err != nil {
		return nil, err
	}
	prev := sc.Get(account)
	s := &AccountScan{Account: account, Role: a.Roles[0], At: time.Now(), Errors: map[string]string{}}
	if prev != nil {
		s.Cost, s.CostAt, s.CostErr = prev.Cost, prev.CostAt, prev.CostErr
	}
	minAge := sc.costEvery
	if forceCost {
		minAge = 10 * time.Minute
	}
	if s.Cost == nil || time.Since(s.CostAt) > minAge {
		c, cancel := context.WithTimeout(ctx, 60*time.Second)
		rep, err := costReport(c, sc.awsConfig(creds, "us-east-1"), time.Now().UTC())
		cancel()
		if err != nil {
			s.CostErr = shortErr(err)
		} else {
			s.Cost, s.CostErr = rep, ""
		}
		s.CostAt = time.Now()
	}
	s.Regions = scanRegions(sc.isb.Regions(), sc.regions, s.Cost)

	var wg sync.WaitGroup
	var mu sync.Mutex
	add := func(svc string, r []Resource, err error) {
		mu.Lock()
		defer mu.Unlock()
		s.Resources = append(s.Resources, r...)
		if err != nil {
			s.Errors[svc] = shortErr(err)
		}
	}
	for _, region := range s.Regions {
		cfg := sc.awsConfig(creds, region)
		for name, f := range regionalScans {
			wg.Add(1)
			go func(name string, f func(context.Context, aws.Config) ([]Resource, error)) {
				defer wg.Done()
				c, cancel := context.WithTimeout(ctx, 90*time.Second)
				defer cancel()
				r, err := f(c, cfg)
				for i := range r {
					r[i].Region = cfg.Region
				}
				add(name+"@"+cfg.Region, r, err)
			}(name, f)
		}
		wg.Add(1)
		go func(cfg aws.Config) {
			defer wg.Done()
			c, cancel := context.WithTimeout(ctx, 60*time.Second)
			defer cancel()
			ev, err := trailEvents(c, cfg)
			mu.Lock()
			s.Activity = append(s.Activity, ev...)
			if err != nil {
				s.Errors["cloudtrail@"+cfg.Region] = shortErr(err)
			}
			mu.Unlock()
		}(cfg)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		c, cancel := context.WithTimeout(ctx, 60*time.Second)
		defer cancel()
		r, err := scanS3(c, sc.awsConfig(creds, s.Regions[0]))
		add("s3", r, err)
	}()
	wg.Wait()

	// The tagging API: every other resource it knows of, in the ISB regions.
	seen := map[string]bool{}
	for _, r := range s.Resources {
		seen[r.ID] = true
	}
	for _, region := range s.Regions {
		c, cancel := context.WithTimeout(ctx, 60*time.Second)
		r, err := scanTagged(c, sc.awsConfig(creds, region), seen)
		cancel()
		for i := range r {
			r[i].Region = region
		}
		add("tagging@"+region, r, err)
	}
	sort.Slice(s.Resources, func(i, j int) bool {
		a, b := s.Resources[i], s.Resources[j]
		if a.Active != b.Active {
			return a.Active
		}
		if a.Service != b.Service {
			return a.Service < b.Service
		}
		return a.ID < b.ID
	})
	sort.Slice(s.Activity, func(i, j int) bool { return s.Activity[i].Time.After(s.Activity[j].Time) })
	if len(s.Activity) > 80 {
		s.Activity = s.Activity[:80]
	}

	if len(s.Errors) == 0 {
		s.Errors = nil
	}
	sc.mu.Lock()
	sc.scans[account] = s
	sc.mu.Unlock()
	if err := sc.store.PutAWSScan(context.WithoutCancel(ctx), s); err != nil {
		log.Printf("aws scan store: %v", err)
	}
	return s, nil
}

// Run scans every account with an active lease and access, every scanEvery.
func (sc *Scanner) Run(ctx context.Context) {
	time.Sleep(30 * time.Second) // the first lease and account poll
	t := time.NewTicker(sc.scanEvery)
	defer t.Stop()
	for {
		for _, l := range sc.isb.leasesWhere(func(l *ISBLease) bool { return (l.Status == "Active" || l.Status == "Frozen") && l.AccountID != "" }) {
			if sc.isb.Account(l.AccountID) == nil {
				continue
			}
			if prev := sc.Get(l.AccountID); prev != nil && time.Since(prev.At) < sc.scanEvery/2 {
				continue
			}
			if _, err := sc.Scan(ctx, l.AccountID, false); err != nil {
				log.Printf("aws scan %s: %v", l.AccountID, err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

var regionRe = regexp.MustCompile(`^[a-z]{2}(-gov)?-[a-z]+-[0-9]$`)

// scanRegions joins the ISB regions, the configured ones, and the regions with
// spend in the last 30 days (students leave the console in its default region).
func scanRegions(isb, extra []string, cost *CostReport) []string {
	var out []string
	add := func(r string) {
		if regionRe.MatchString(r) && !contains(out, r) {
			out = append(out, r)
		}
	}
	for _, r := range isb {
		add(r)
	}
	for _, r := range extra {
		add(r)
	}
	if cost != nil {
		for _, l := range cost.ByRegion {
			if l.Last30 >= 0.01 {
				add(l.Key)
			}
		}
	}
	return out
}

func shortErr(err error) string {
	s := err.Error()
	if i := strings.Index(s, "api error "); i >= 0 {
		s = s[i+len("api error "):]
	}
	if len(s) > 240 {
		s = s[:240] + "…"
	}
	return s
}

func costReport(ctx context.Context, cfg aws.Config, now time.Time) (*CostReport, error) {
	ce := costexplorer.NewFromConfig(cfg)
	today := now.Truncate(24 * time.Hour)
	first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	start := today.AddDate(0, 0, -30)
	if first.Before(start) {
		start = first
	}
	end := today.AddDate(0, 0, 1)
	period := &cetypes.DateInterval{Start: aws.String(start.Format("2006-01-02")), End: aws.String(end.Format("2006-01-02"))}
	metric := "UnblendedCost"
	rep := &CostReport{Start: *period.Start, End: *period.End, Currency: "USD"}

	daily, err := ce.GetCostAndUsage(ctx, &costexplorer.GetCostAndUsageInput{TimePeriod: period, Granularity: cetypes.GranularityDaily,
		Metrics: []string{metric}, GroupBy: []cetypes.GroupDefinition{{Type: cetypes.GroupDefinitionTypeDimension, Key: aws.String("SERVICE")}}})
	if err != nil {
		return nil, err
	}
	from30 := today.AddDate(0, 0, -30).Format("2006-01-02")
	yesterday := today.AddDate(0, 0, -1).Format("2006-01-02")
	monthStart := first.Format("2006-01-02")
	sum := func(lines map[string]*CostLine, key, day string, v float64) {
		l := lines[key]
		if l == nil {
			l = &CostLine{Key: key}
			lines[key] = l
		}
		if day >= monthStart {
			l.MTD += v
		}
		if day >= from30 {
			l.Last30 += v
		}
		if day == yesterday {
			l.Last1 += v
		}
	}
	svc := map[string]*CostLine{}
	for _, r := range daily.ResultsByTime {
		day := aws.ToString(r.TimePeriod.Start)
		total := 0.0
		for _, g := range r.Groups {
			m := g.Metrics[metric]
			v := parseAmount(aws.ToString(m.Amount))
			if u := aws.ToString(m.Unit); u != "" {
				rep.Currency = u
			}
			total += v
			sum(svc, strings.Join(g.Keys, " "), day, v)
		}
		rep.Daily = append(rep.Daily, CostDay{Date: day, Amount: total})
		if day >= monthStart {
			rep.MTD += total
		}
		if day >= from30 {
			rep.Last30 += total
		}
	}
	rep.ByService = costLines(svc)

	reg, err := ce.GetCostAndUsage(ctx, &costexplorer.GetCostAndUsageInput{TimePeriod: period, Granularity: cetypes.GranularityMonthly,
		Metrics: []string{metric}, GroupBy: []cetypes.GroupDefinition{{Type: cetypes.GroupDefinitionTypeDimension, Key: aws.String("REGION")}}})
	if err == nil {
		regions := map[string]*CostLine{}
		for _, r := range reg.ResultsByTime {
			// Monthly periods: the month of the period decides MTD; Last30 is the whole window.
			mtd := aws.ToString(r.TimePeriod.Start) >= monthStart
			for _, g := range r.Groups {
				key := strings.Join(g.Keys, " ")
				if key == "" || key == "NoRegion" {
					key = "global"
				}
				l := regions[key]
				if l == nil {
					l = &CostLine{Key: key}
					regions[key] = l
				}
				v := parseAmount(aws.ToString(g.Metrics[metric].Amount))
				l.Last30 += v
				if mtd {
					l.MTD += v
				}
			}
		}
		rep.ByRegion = costLines(regions)
	}
	return rep, nil
}

func costLines(m map[string]*CostLine) []CostLine {
	var out []CostLine
	for _, l := range m {
		if l.Last30 >= 0.005 || l.MTD >= 0.005 || l.Last30 <= -0.005 {
			out = append(out, *l)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Last30 > out[j].Last30 })
	return out
}

func parseAmount(s string) float64 {
	var v float64
	fmt.Sscan(s, &v)
	return v
}

func tagName[T any](tags []T, key func(T) (string, string)) string {
	for _, t := range tags {
		if k, v := key(t); k == "Name" {
			return v
		}
	}
	return ""
}

func ts2(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// regionalScans read the services that bill while a resource exists.
var regionalScans = map[string]func(context.Context, aws.Config) ([]Resource, error){
	"ec2": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		c := ec2.NewFromConfig(cfg)
		p := ec2.NewDescribeInstancesPaginator(c, &ec2.DescribeInstancesInput{})
		for p.HasMorePages() {
			o, err := p.NextPage(ctx)
			if err != nil {
				return out, err
			}
			for _, r := range o.Reservations {
				for _, i := range r.Instances {
					st := string(i.State.Name)
					if st == "terminated" {
						continue
					}
					out = append(out, Resource{Service: "EC2", Type: "instance", ID: aws.ToString(i.InstanceId),
						Name:  tagName(i.Tags, func(t ec2types.Tag) (string, string) { return aws.ToString(t.Key), aws.ToString(t.Value) }),
						State: st, Detail: string(i.InstanceType) + " · " + aws.ToString(i.PublicIpAddress), Created: ts2(i.LaunchTime),
						Active: st == "running" || st == "pending"})
				}
			}
		}
		vp := ec2.NewDescribeVolumesPaginator(c, &ec2.DescribeVolumesInput{})
		for vp.HasMorePages() {
			o, err := vp.NextPage(ctx)
			if err != nil {
				return out, err
			}
			for _, v := range o.Volumes {
				att := "not attached"
				if len(v.Attachments) > 0 {
					att = "on " + aws.ToString(v.Attachments[0].InstanceId)
				}
				out = append(out, Resource{Service: "EBS", Type: "volume", ID: aws.ToString(v.VolumeId),
					Name:  tagName(v.Tags, func(t ec2types.Tag) (string, string) { return aws.ToString(t.Key), aws.ToString(t.Value) }),
					State: string(v.State), Detail: fmt.Sprintf("%d GiB %s · %s", aws.ToInt32(v.Size), v.VolumeType, att), Created: ts2(v.CreateTime), Active: true})
			}
		}
		if o, err := c.DescribeAddresses(ctx, &ec2.DescribeAddressesInput{}); err == nil {
			for _, a := range o.Addresses {
				d := "not associated"
				if a.InstanceId != nil {
					d = "on " + aws.ToString(a.InstanceId)
				} else if a.AssociationId != nil {
					d = "on " + aws.ToString(a.NetworkInterfaceId)
				}
				out = append(out, Resource{Service: "EC2", Type: "elastic IP", ID: aws.ToString(a.PublicIp), Detail: d, Active: true})
			}
		}
		if o, err := c.DescribeNatGateways(ctx, &ec2.DescribeNatGatewaysInput{}); err == nil {
			for _, n := range o.NatGateways {
				if n.State == ec2types.NatGatewayStateDeleted {
					continue
				}
				out = append(out, Resource{Service: "VPC", Type: "NAT gateway", ID: aws.ToString(n.NatGatewayId), State: string(n.State),
					Created: ts2(n.CreateTime), Active: n.State == ec2types.NatGatewayStateAvailable})
			}
		}
		if o, err := c.DescribeVpcEndpoints(ctx, &ec2.DescribeVpcEndpointsInput{}); err == nil {
			for _, e := range o.VpcEndpoints {
				if e.VpcEndpointType == ec2types.VpcEndpointTypeGateway {
					continue // gateway endpoints are free
				}
				out = append(out, Resource{Service: "VPC", Type: "interface endpoint", ID: aws.ToString(e.VpcEndpointId),
					Detail: aws.ToString(e.ServiceName), State: string(e.State), Created: ts2(e.CreationTimestamp), Active: true})
			}
		}
		if o, err := c.DescribeSnapshots(ctx, &ec2.DescribeSnapshotsInput{OwnerIds: []string{"self"}}); err == nil {
			for _, s := range o.Snapshots {
				out = append(out, Resource{Service: "EBS", Type: "snapshot", ID: aws.ToString(s.SnapshotId),
					Detail: fmt.Sprintf("%d GiB", aws.ToInt32(s.VolumeSize)), State: string(s.State), Created: ts2(s.StartTime), Active: true})
			}
		}
		return out, nil
	},
	"elb": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		o, err := elb.NewFromConfig(cfg).DescribeLoadBalancers(ctx, &elb.DescribeLoadBalancersInput{})
		if err != nil {
			return nil, err
		}
		for _, l := range o.LoadBalancers {
			st := ""
			if l.State != nil {
				st = string(l.State.Code)
			}
			out = append(out, Resource{Service: "ELB", Type: string(l.Type) + " load balancer", ID: aws.ToString(l.LoadBalancerName),
				Detail: aws.ToString(l.DNSName), State: st, Created: ts2(l.CreatedTime), Active: true})
		}
		return out, nil
	},
	"rds": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		c := rds.NewFromConfig(cfg)
		o, err := c.DescribeDBInstances(ctx, &rds.DescribeDBInstancesInput{})
		if err != nil {
			return nil, err
		}
		for _, d := range o.DBInstances {
			st := aws.ToString(d.DBInstanceStatus)
			out = append(out, Resource{Service: "RDS", Type: "DB instance", ID: aws.ToString(d.DBInstanceIdentifier), State: st,
				Detail:  fmt.Sprintf("%s · %s · %d GiB", aws.ToString(d.DBInstanceClass), aws.ToString(d.Engine), aws.ToInt32(d.AllocatedStorage)),
				Created: ts2(d.InstanceCreateTime), Active: st != "stopped"})
		}
		if oc, err := c.DescribeDBClusters(ctx, &rds.DescribeDBClustersInput{}); err == nil {
			for _, d := range oc.DBClusters {
				st := aws.ToString(d.Status)
				out = append(out, Resource{Service: "RDS", Type: "DB cluster", ID: aws.ToString(d.DBClusterIdentifier), State: st,
					Detail: aws.ToString(d.Engine), Created: ts2(d.ClusterCreateTime), Active: st != "stopped"})
			}
		}
		return out, nil
	},
	"lambda": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		p := lambda.NewListFunctionsPaginator(lambda.NewFromConfig(cfg), &lambda.ListFunctionsInput{})
		for p.HasMorePages() {
			o, err := p.NextPage(ctx)
			if err != nil {
				return out, err
			}
			for _, f := range o.Functions {
				out = append(out, Resource{Service: "Lambda", Type: "function", ID: aws.ToString(f.FunctionName),
					Detail: string(f.Runtime) + fmt.Sprintf(" · %d MB", aws.ToInt32(f.MemorySize)), Created: aws.ToString(f.LastModified)})
			}
		}
		return out, nil
	},
	"eks": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		c := eks.NewFromConfig(cfg)
		o, err := c.ListClusters(ctx, &eks.ListClustersInput{})
		if err != nil {
			return nil, err
		}
		for _, n := range o.Clusters {
			r := Resource{Service: "EKS", Type: "cluster", ID: n, Active: true}
			if d, err := c.DescribeCluster(ctx, &eks.DescribeClusterInput{Name: aws.String(n)}); err == nil && d.Cluster != nil {
				r.State, r.Detail, r.Created = string(d.Cluster.Status), "Kubernetes "+aws.ToString(d.Cluster.Version), ts2(d.Cluster.CreatedAt)
			}
			if ng, err := c.ListNodegroups(ctx, &eks.ListNodegroupsInput{ClusterName: aws.String(n)}); err == nil && len(ng.Nodegroups) > 0 {
				r.Detail += fmt.Sprintf(" · %d node groups", len(ng.Nodegroups))
			}
			out = append(out, r)
		}
		return out, nil
	},
	"ecs": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		c := ecs.NewFromConfig(cfg)
		o, err := c.ListClusters(ctx, &ecs.ListClustersInput{})
		if err != nil || len(o.ClusterArns) == 0 {
			return nil, err
		}
		d, err := c.DescribeClusters(ctx, &ecs.DescribeClustersInput{Clusters: o.ClusterArns})
		if err != nil {
			return nil, err
		}
		for _, cl := range d.Clusters {
			out = append(out, Resource{Service: "ECS", Type: "cluster", ID: aws.ToString(cl.ClusterName), State: aws.ToString(cl.Status),
				Detail: fmt.Sprintf("%d running tasks · %d services", cl.RunningTasksCount, cl.ActiveServicesCount),
				Active: cl.RunningTasksCount > 0})
		}
		return out, nil
	},
	"sagemaker": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		c := sagemaker.NewFromConfig(cfg)
		var errs []string
		if o, err := c.ListEndpoints(ctx, &sagemaker.ListEndpointsInput{}); err == nil {
			for _, e := range o.Endpoints {
				out = append(out, Resource{Service: "SageMaker", Type: "endpoint", ID: aws.ToString(e.EndpointName),
					State: string(e.EndpointStatus), Created: ts2(e.CreationTime), Active: e.EndpointStatus != smtypes.EndpointStatusFailed})
			}
		} else {
			errs = append(errs, shortErr(err))
		}
		if o, err := c.ListNotebookInstances(ctx, &sagemaker.ListNotebookInstancesInput{}); err == nil {
			for _, n := range o.NotebookInstances {
				out = append(out, Resource{Service: "SageMaker", Type: "notebook instance", ID: aws.ToString(n.NotebookInstanceName),
					State: string(n.NotebookInstanceStatus), Detail: string(n.InstanceType), Created: ts2(n.CreationTime),
					Active: n.NotebookInstanceStatus == smtypes.NotebookInstanceStatusInService || n.NotebookInstanceStatus == smtypes.NotebookInstanceStatusPending})
			}
		}
		if o, err := c.ListApps(ctx, &sagemaker.ListAppsInput{}); err == nil {
			for _, a := range o.Apps {
				if a.Status == smtypes.AppStatusDeleted {
					continue
				}
				detail := string(a.AppType)
				if a.ResourceSpec != nil {
					detail += " · " + string(a.ResourceSpec.InstanceType)
				}
				out = append(out, Resource{Service: "SageMaker", Type: "Studio app", ID: aws.ToString(a.AppName), Name: aws.ToString(a.UserProfileName) + aws.ToString(a.SpaceName),
					State: string(a.Status), Detail: detail, Created: ts2(a.CreationTime), Active: a.Status == smtypes.AppStatusInService || a.Status == smtypes.AppStatusPending})
			}
		}
		if o, err := c.ListDomains(ctx, &sagemaker.ListDomainsInput{}); err == nil {
			for _, d := range o.Domains {
				out = append(out, Resource{Service: "SageMaker", Type: "domain", ID: aws.ToString(d.DomainId), Name: aws.ToString(d.DomainName),
					State: string(d.Status), Created: ts2(d.CreationTime)})
			}
		}
		for _, st := range []smtypes.TrainingJobStatus{smtypes.TrainingJobStatusInProgress} {
			if o, err := c.ListTrainingJobs(ctx, &sagemaker.ListTrainingJobsInput{StatusEquals: st}); err == nil {
				for _, j := range o.TrainingJobSummaries {
					out = append(out, Resource{Service: "SageMaker", Type: "training job", ID: aws.ToString(j.TrainingJobName),
						State: string(j.TrainingJobStatus), Created: ts2(j.CreationTime), Active: true})
				}
			}
		}
		if len(errs) > 0 {
			return out, fmt.Errorf("%s", strings.Join(errs, "; "))
		}
		return out, nil
	},
	"dynamodb": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		o, err := dynamodb.NewFromConfig(cfg).ListTables(ctx, &dynamodb.ListTablesInput{})
		if err != nil {
			return nil, err
		}
		for _, t := range o.TableNames {
			out = append(out, Resource{Service: "DynamoDB", Type: "table", ID: t})
		}
		return out, nil
	},
	"elasticache": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		o, err := elasticache.NewFromConfig(cfg).DescribeCacheClusters(ctx, &elasticache.DescribeCacheClustersInput{})
		if err != nil {
			return nil, err
		}
		for _, c := range o.CacheClusters {
			out = append(out, Resource{Service: "ElastiCache", Type: "cache cluster", ID: aws.ToString(c.CacheClusterId),
				State: aws.ToString(c.CacheClusterStatus), Detail: aws.ToString(c.CacheNodeType) + " · " + aws.ToString(c.Engine),
				Created: ts2(c.CacheClusterCreateTime), Active: true})
		}
		return out, nil
	},
	"opensearch": func(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
		o, err := opensearch.NewFromConfig(cfg).ListDomainNames(ctx, &opensearch.ListDomainNamesInput{})
		if err != nil {
			return nil, err
		}
		for _, d := range o.DomainNames {
			out = append(out, Resource{Service: "OpenSearch", Type: "domain", ID: aws.ToString(d.DomainName), Active: true})
		}
		return out, nil
	},
}

func scanS3(ctx context.Context, cfg aws.Config) (out []Resource, err error) {
	o, err := s3.NewFromConfig(cfg, func(o *s3.Options) { o.UsePathStyle = cfg.BaseEndpoint != nil }).ListBuckets(ctx, &s3.ListBucketsInput{})
	if err != nil {
		return nil, err
	}
	for _, b := range o.Buckets {
		out = append(out, Resource{Service: "S3", Type: "bucket", ID: aws.ToString(b.Name), Region: aws.ToString(b.BucketRegion), Created: ts2(b.CreationDate)})
	}
	return out, nil
}

// scanTagged lists what the tagging API knows and the other scans did not see.
func scanTagged(ctx context.Context, cfg aws.Config, seen map[string]bool) (out []Resource, err error) {
	p := tagging.NewGetResourcesPaginator(tagging.NewFromConfig(cfg), &tagging.GetResourcesInput{})
	for p.HasMorePages() {
		o, err := p.NextPage(ctx)
		if err != nil {
			return out, err
		}
		for _, m := range o.ResourceTagMappingList {
			arn := aws.ToString(m.ResourceARN)
			parts := strings.SplitN(arn, ":", 6)
			if len(parts) < 6 {
				continue
			}
			svc, res := parts[2], parts[5]
			id := res
			if i := strings.LastIndexAny(res, "/:"); i >= 0 {
				id = res[i+1:]
			}
			typ := strings.SplitN(res, "/", 2)[0]
			if strings.Contains(typ, ":") {
				typ = strings.SplitN(typ, ":", 2)[0]
			}
			if seen[id] || seen[res] || skipTagged(svc, typ) || strings.Contains(res, "StackSet-Isb") {
				continue
			}
			name := ""
			for _, t := range m.Tags {
				if aws.ToString(t.Key) == "Name" {
					name = aws.ToString(t.Value)
				}
			}
			out = append(out, Resource{Service: svc, Type: typ, ID: id, Name: name, Detail: arn})
		}
	}
	return out, nil
}

// skipTagged leaves out what the scans above already cover, the free VPC
// plumbing, and free metadata (SageMaker lineage, the sandbox's own stacks).
func skipTagged(svc, typ string) bool {
	switch svc {
	case "ec2":
		switch typ {
		case "instance", "volume", "natgateway", "elastic-ip", "snapshot", "vpc-endpoint",
			"vpc", "subnet", "route-table", "internet-gateway", "security-group", "security-group-rule",
			"network-acl", "dhcp-options", "network-interface", "key-pair", "launch-template", "egress-only-internet-gateway":
			return true
		}
		return false
	case "sagemaker":
		switch typ {
		case "action", "context", "artifact", "model-package-group", "experiment", "experiment-trial",
			"experiment-trial-component", "image", "image-version", "user-profile", "space", "app", "endpoint",
			"notebook-instance", "domain", "training-job", "endpoint-config", "model-card":
			return true
		}
		return false
	case "s3", "lambda", "rds", "eks", "elasticloadbalancing", "dynamodb", "es":
		return true
	case "ssm":
		return typ == "session"
	}
	return false
}

func trailEvents(ctx context.Context, cfg aws.Config) (out []TrailEvent, err error) {
	c := cloudtrail.NewFromConfig(cfg)
	o, err := c.LookupEvents(ctx, &cloudtrail.LookupEventsInput{
		LookupAttributes: []cttypes.LookupAttribute{{AttributeKey: cttypes.LookupAttributeKeyReadOnly, AttributeValue: aws.String("false")}},
		StartTime:        aws.Time(time.Now().Add(-7 * 24 * time.Hour)), MaxResults: aws.Int32(50),
	})
	if err != nil {
		return nil, err
	}
	for _, e := range o.Events {
		t := TrailEvent{Time: aws.ToTime(e.EventTime), Name: aws.ToString(e.EventName), Source: strings.TrimSuffix(aws.ToString(e.EventSource), ".amazonaws.com"),
			User: aws.ToString(e.Username), Region: cfg.Region}
		if len(e.Resources) > 0 {
			t.Resource = aws.ToString(e.Resources[0].ResourceName)
		}
		var raw struct {
			ErrorCode string `json:"errorCode"`
		}
		if json.Unmarshal([]byte(aws.ToString(e.CloudTrailEvent)), &raw) == nil {
			t.Error = raw.ErrorCode
		}
		// The sandbox's own machinery (ISB, Control Tower, StackSets) is noise here.
		if strings.HasPrefix(t.User, "AWSControlTower") || strings.Contains(t.User, "stacksets") || strings.HasPrefix(t.Name, "CreateLogStream") {
			continue
		}
		out = append(out, t)
	}
	return out, nil
}

// consoleURL gives a one-time sign-in link to the AWS console with the role's credentials.
// issuer is the link's Issuer, the name of who made it; empty means the default name.
func consoleURL(ctx context.Context, hc *http.Client, ep awsEndpoints, issuer string, c RoleCreds, region string) (string, error) {
	signin, console := ep.Signin, ep.Console
	if signin == "" {
		signin = defaultSigninURL
	}
	if console == "" {
		console = defaultConsoleURL
	}
	if issuer == "" {
		issuer = defaultSigninIssuer
	}
	sess, _ := json.Marshal(map[string]string{"sessionId": c.AccessKeyID, "sessionKey": c.SecretAccessKey, "sessionToken": c.SessionToken})
	req, _ := http.NewRequestWithContext(ctx, "GET", signin+"?Action=getSigninToken&Session="+url.QueryEscape(string(sess)), nil)
	resp, err := hc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("federation: HTTP %d", resp.StatusCode)
	}
	var out struct {
		SigninToken string `json:"SigninToken"`
	}
	if err := json.Unmarshal(b, &out); err != nil || out.SigninToken == "" {
		return "", fmt.Errorf("federation: no token")
	}
	dest := strings.ReplaceAll(console, "{region}", region) + "/console/home?region=" + region
	return signin + "?Action=login&Issuer=" + url.QueryEscape(issuer) +
		"&Destination=" + url.QueryEscape(dest) + "&SigninToken=" + url.QueryEscape(out.SigninToken), nil
}
