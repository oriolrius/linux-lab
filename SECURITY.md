# Security policy

## Supported versions

| Version | Supported |
|---|---|
| The latest release (tag `console-v<version>`) and `main` | Yes: security fixes, as a new release |
| Older releases | No |

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private
[vulnerability reporting](https://github.com/oriolrius/linux-lab/security/advisories/new) for this
repository. You get an answer within a week. Once a fix is released, the advisory is published with
credit to you (unless you prefer otherwise).

The engine (the Linux kernel compiled to WebAssembly, the CPU and the SDK in `js/`) is the upstream
project [unkernel](https://github.com/pithings/unkernel). A report about the engine is welcome here
too: it goes on to that project, with your agreement.

## Published vulnerabilities

Fixed vulnerabilities are published as
[GitHub Security Advisories](https://github.com/oriolrius/linux-lab/security/advisories) and in the
release notes (`deploy/CHANGELOG.md`). **None so far.**

## Secrets and private data

- This repository holds no secret and no value of a real deployment: hosts, addresses, accounts and
  names are examples (`lab.example.com`, `campus.example`). A deployment keeps its real values and
  its secrets outside the repository (`deploy/README.md`).
- The Security workflow (`.github/workflows/security.yml`) runs on each push to `main`, on each pull
  request and once a week. It reads Linux Lab's own commits: upstream's history is public already.
  - gitleaks looks for secrets in the files (also the binary ones), in the commit messages and in
    the tag messages (`scripts/gitleaks-own.sh`). A scan that gitleaks does not complete is a
    failure, not a clean result. On `main`, GitGuardian's scanner runs too when its API key is set.
  - `scripts/check_public_safety.py` looks for private data that is not a secret: hosts and e-mail
    domains that nobody approved (`scripts/public-safety-allow.txt`), IP addresses, home paths, real
    identifiers, file names that usually hold secrets, and commit authors that nobody approved.
  - On `main`, the same script applies a private list of names that must never be here. The list is
    a secret of an Actions environment that only `main` can use: the workflow of a pull request or
    of another branch cannot read it.
  - The logs of the workflow are public. A check prints how many findings it has, and never a value
    or a position. Run the same check on your machine to see each finding.
- Repository settings: GitHub secret scanning and push protection are on.

## Dependencies and code

- Repository settings: Dependabot alerts and security updates are on. They read the manifests that
  GitHub's dependency graph knows (Go modules, npm and pnpm, Cargo, GitHub Actions). They do not
  read the Zig packages (`build.zig.zon`) or the downloads that the build scripts pin.
- Dependabot opens weekly updates for what Linux Lab ships (the backoffice, the Wisp proxy, the
  base images of the Dockerfiles) and for the actions of the workflows (`.github/dependabot.yml`).
- Every pull request has a dependency review: a known vulnerability of severity moderate or higher,
  or a malware advisory, blocks it.
- CodeQL analyses the workflows, the Go, the JavaScript and TypeScript, and the Python (not the
  engine's test programs, which no deployment ships). OpenSSF Scorecard rates the repository's
  practices each week.
- The Tests workflow (`.github/workflows/tests.yml`) runs on each push to `main` and on each pull
  request: it builds the backoffice's page, and runs `go vet`, the Go tests and each fuzz target of
  the backoffice for a short time.
- The workflows pin their actions by commit and run with a read-only token unless a job needs more.
  The Dockerfiles pin their base images by digest.
