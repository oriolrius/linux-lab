// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The AWS sandbox widget of the campus theme (#campus-aws): the student's own
// AWS Innovation Sandbox lease, from the backoffice (GET <__KW_STUDENT__>aws,
// backoffice/student_aws.go). A card on the wallpaper in the workspace's top
// left corner, under every window (a portal into #workspace, as the resource
// widget, components/Widget.tsx). It shows the lease's state, its spend
// against the budget, the time left and, on an account where the instructor
// has a role, the spend by day and by service and the billable resources. Its
// header folds it to one line (kept in localStorage). Asked every minute
// while the page is visible; nothing shows without a backoffice or with the
// AWS part off.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface CostLine { key: string; mtd: number }
interface CostDay { date: string; amount: number }
interface Resource { service: string; type: string; id: string; name?: string; region: string; state?: string; active: boolean }
interface Scan {
	at: string; costAt?: string; currency?: string; mtd?: number;
	byService?: CostLine[]; daily?: CostDay[]; active: number; resources: Resource[];
}
interface Lease {
	status: string; template: string; accountId?: string; cost: number; maxSpend: number; hours: number;
	created?: string; start?: string; expiration?: string; end?: string; lastChecked?: string;
	detail: boolean; scan?: Scan;
}
interface Sandbox { enabled: boolean; leases?: Lease[]; leasesAt?: string; portal?: string }

const FOLD_KEY = "kw.campus-aws-folded";
const EVERY_MS = 60_000;

const usd = (v: number, cur = "USD") =>
	new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/** "3 h 20 min left", "2 days left", "ended". */
function timeLeft(iso?: string): string {
	if (!iso) return "";
	const ms = Date.parse(iso) - Date.now();
	if (!Number.isFinite(ms)) return "";
	if (ms <= 0) return "ended";
	const min = Math.round(ms / 60_000);
	if (min < 60) return `${min} min left`;
	const h = Math.floor(min / 60);
	if (h < 48) return `${h} h ${min % 60} min left`;
	return `${Math.round(h / 24)} days left`;
}

/** "5 min ago". */
function ago(iso?: string): string {
	if (!iso) return "";
	const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
	if (!Number.isFinite(s) || s < 0) return "";
	if (s < 90) return "just now";
	if (s < 5400) return `${Math.round(s / 60)} min ago`;
	return `${Math.round(s / 3600)} h ago`;
}

const STATUS: Record<string, { label: string; tone: string }> = {
	Active: { label: "Active", tone: "ok" },
	Frozen: { label: "Frozen", tone: "warn" },
	PendingApproval: { label: "Waiting for approval", tone: "info" },
};
const statusOf = (s: string) => STATUS[s] ?? { label: s.replace(/([a-z])([A-Z])/g, "$1 $2"), tone: "off" };

/** The student's leases, asked every minute while the page is visible. */
function useSandbox(): Sandbox | null {
	const [data, setData] = useState<Sandbox | null>(null);
	useEffect(() => {
		const base = __KW_STUDENT__;
		if (!base) return;
		let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
		const ask = async () => {
			clearTimeout(timer);
			if (document.visibilityState === "visible") {
				try {
					const r = await fetch(`${base}aws`, { credentials: "same-origin", cache: "no-store" });
					if (r.ok && !stop) setData((await r.json()) as Sandbox);
					else if (r.status === 404 && !stop) setData({ enabled: false });
				} catch { /* offline: ask again later */ }
			}
			if (!stop) timer = setTimeout(ask, EVERY_MS);
		};
		const seen = () => { if (document.visibilityState === "visible") void ask(); };
		void ask();
		document.addEventListener("visibilitychange", seen);
		return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", seen); };
	}, []);
	return data;
}

function useFolded(): [boolean, () => void] {
	const [folded, setFolded] = useState(() => { try { return localStorage.getItem(FOLD_KEY) === "1"; } catch { return false; } });
	const toggle = () => setFolded((f) => {
		try { localStorage.setItem(FOLD_KEY, f ? "0" : "1"); } catch { /* kept for this page only */ }
		return !f;
	});
	return [folded, toggle];
}

/** The spend of the last days, one bar a day (the newest on the right). */
function DailyBars({ days, cur }: { days: CostDay[]; cur?: string }) {
	const max = Math.max(...days.map((d) => d.amount), 0.01);
	const w = 100 / days.length;
	return (
		<svg className="campus-aws-bars" viewBox="0 0 100 28" preserveAspectRatio="none" role="img"
			aria-label={`Spend by day: ${days.map((d) => `${d.date} ${usd(d.amount, cur)}`).join(", ")}`}>
			{days.map((d, i) => {
				const h = Math.max(d.amount > 0 ? 1.5 : 0.6, (d.amount / max) * 28);
				return <rect key={d.date} x={i * w + w * 0.15} y={28 - h} width={w * 0.7} height={h} rx={0.8}><title>{`${d.date}: ${usd(d.amount, cur)}`}</title></rect>;
			})}
		</svg>
	);
}

function LeaseCard({ l, portal }: { l: Lease; portal?: string }) {
	const st = statusOf(l.status);
	const share = l.maxSpend > 0 ? Math.min(1, l.cost / l.maxSpend) : 0;
	const tone = share >= 0.9 ? "err" : share >= 0.7 ? "warn" : "ok";
	const live = l.status === "Active" || l.status === "Frozen";
	const sc = l.scan;
	const running = sc?.resources.filter((r) => r.active) ?? [];
	return (
		<>
			<div className="campus-aws-row">
				<span className={`campus-aws-chip campus-aws-${st.tone}`}><i aria-hidden="true" />{st.label}</span>
				{live && l.expiration && <span className="campus-aws-left" title={`Ends ${new Date(l.expiration).toLocaleString()}`}>{timeLeft(l.expiration)}</span>}
			</div>
			<p className="campus-aws-tpl" title={l.accountId ? `Account ${l.accountId}` : undefined}>{l.template || "Sandbox"}</p>

			{l.status !== "PendingApproval" && (
				<div className="campus-aws-spend">
					<div className="campus-aws-row">
						<span><strong>{usd(l.cost)}</strong>{l.maxSpend > 0 && <> of {usd(l.maxSpend)}</>}</span>
						{l.maxSpend > 0 && <span className={`campus-aws-pct campus-aws-${tone}`}>{Math.round(share * 100)} %</span>}
					</div>
					{l.maxSpend > 0 && (
						<div className="campus-aws-meter" role="meter" aria-valuemin={0} aria-valuemax={l.maxSpend} aria-valuenow={l.cost} aria-label="Spend of the budget">
							<i className={`campus-aws-${tone}`} style={{ width: `${share * 100}%` }} />
						</div>
					)}
				</div>
			)}
			{l.status === "PendingApproval" && <p className="campus-aws-note">Your instructor approves the request. The account appears here once it is ready.</p>}

			{live && sc && (
				<>
					{sc.daily && sc.daily.length > 1 && (
						<section>
							<h3>Last {sc.daily.length} days{sc.mtd != null && <span>{usd(sc.mtd, sc.currency)} this month</span>}</h3>
							<DailyBars days={sc.daily} cur={sc.currency} />
						</section>
					)}
					{sc.byService && sc.byService.length > 0 && (
						<section>
							<h3>By service</h3>
							<ul className="campus-aws-list">
								{sc.byService.slice(0, 4).map((c) => <li key={c.key}><span>{c.key.replace(/^Amazon |^AWS /, "")}</span><span>{usd(c.mtd, sc.currency)}</span></li>)}
							</ul>
						</section>
					)}
					<section>
						<h3>Resources<span>{running.length} running · {sc.resources.length} in all</span></h3>
						{running.length > 0 ? (
							<ul className="campus-aws-list campus-aws-res">
								{running.slice(0, 5).map((r) => (
									<li key={`${r.region}/${r.id}`} title={`${r.service} ${r.type} ${r.id} · ${r.region}${r.state ? ` · ${r.state}` : ""}`}>
										<span><b>{r.service}</b> {r.name || r.id}</span><span>{r.region}</span>
									</li>
								))}
								{running.length > 5 && <li className="campus-aws-more">and {running.length - 5} more</li>}
							</ul>
						) : <p className="campus-aws-note">Nothing that bills right now.</p>}
					</section>
					<p className="campus-aws-foot">Scanned {ago(sc.at)}</p>
				</>
			)}
			{live && !l.detail && (
				<p className="campus-aws-note">Spend by service and the resource list are not available for this account. The total comes from the Innovation Sandbox.</p>
			)}
			{!live && l.status !== "PendingApproval" && portal && (
				<a className="campus-aws-link" href={portal} target="_blank" rel="noopener">Request a new sandbox</a>
			)}
		</>
	);
}

function Card({ data }: { data: Sandbox }) {
	const [folded, toggle] = useFolded();
	const l = data.leases?.[0];
	const st = l ? statusOf(l.status) : null;
	return (
		<aside id="campus-aws" aria-label="AWS sandbox" data-folded={folded || undefined}
			onMouseDown={(e) => { if (!(e.target as Element).closest("a")) e.preventDefault(); }} onContextMenu={(e) => e.preventDefault()}>
			<button type="button" className="campus-aws-head" aria-expanded={!folded} onClick={toggle} title={folded ? "Show the AWS sandbox" : "Fold"}>
				<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 18h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.1 4.5 4.5 0 0 0 7 18z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
				<span className="campus-aws-title">AWS Sandbox</span>
				{folded && l && st && <span className="campus-aws-mini">{l.status === "PendingApproval" ? st.label : usd(l.cost)}</span>}
				<svg className="campus-aws-caret" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
			</button>
			{!folded && (
				<div className="campus-aws-body">
					{l ? <LeaseCard l={l} portal={data.portal} /> : (
						<>
							<p className="campus-aws-note">You have no AWS sandbox yet.</p>
							{data.portal && <a className="campus-aws-link" href={data.portal} target="_blank" rel="noopener">Request one in the Innovation Sandbox</a>}
						</>
					)}
					{data.leasesAt && <p className="campus-aws-foot">Sandbox checked {ago(data.leasesAt)}</p>}
				</div>
			)}
		</aside>
	);
}

/** The widget, in #workspace once it exists. */
export function AwsWidget() {
	const data = useSandbox();
	const [host, setHost] = useState<HTMLElement | null>(null);
	useEffect(() => {
		const find = () => setHost(document.getElementById("workspace"));
		find();
		if (document.getElementById("workspace")) return;
		const t = setInterval(() => { if (document.getElementById("workspace")) { find(); clearInterval(t); } }, 250);
		return () => clearInterval(t);
	}, []);
	if (!data?.enabled || !host) return null;
	return createPortal(<Card data={data} />, host);
}
