<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# Contributing to Linux Lab

Contributions are welcome: a bug report, an idea, a fix or a new feature.

## Report a bug or ask for a feature

- Open an issue: <https://github.com/oriolrius/linux-lab/issues>. Say what you did, what you
  expected and what you got (the browser, the device, the release from the page's About box).
- A vulnerability is not an issue: follow [SECURITY.md](SECURITY.md) (private report).
- A defect of the engine (the kernel, the CPU, the SDK in `js/`) belongs to the upstream project
  [unkernel](https://github.com/pithings/unkernel). Report it there, or here if you are not sure.

The maintainer answers issues and pull requests within two weeks.

## Send a change

1. Fork the repository and make a branch from `main`.
2. Make the change. Keep a pull request to one subject.
3. Add or change the tests of the part that you change (see below). New functionality comes with
   tests; a fix comes with a test that fails without it, when that is possible.
4. Run the checks of that part on your machine.
5. Write the commit messages as Conventional Commits (`type(area): imperative sentence`, for
   example `fix(backoffice): refuse an empty user`; `.cz.toml`).
6. Open the pull request. CI runs the tests, CodeQL, the dependency review and the secret
   checks. All must pass.

Rules for the files:

- Each new file has an SPDX header and a copyright line: GPL-2.0-or-later, except MIT for the
  JavaScript and TypeScript of `js/`, `web/` and the backoffice, and GPL-2.0-only for the kernel
  patches. By sending a change you agree that it is published under the licence of each file.
- No secret and no value of a real deployment (host, address, account, name): use examples
  (`lab.example.com`, `campus.example`, the addresses of RFC 5737). Invent each identifier of a
  test fixture (a UUID that starts with `00000000-`).
- When a change makes a statement of a document false, fix the document in the same commit.

## Build and test

| Part | Checks |
| --- | --- |
| Backoffice (`backoffice/`) | `cd backoffice/web && npm ci && npm run build`, then `cd backoffice && go vet ./... && go test -race ./...` and the fuzz targets (`go test -fuzz=FuzzFramable -fuzztime=20s`, …) |
| Wisp proxy (`deploy/wisp/`) | `npm ci` and `node --check` of each script |
| Deployment images (`deploy/`) | `deploy/build.sh` (Docker), then start each image |
| Docs site (`docs/`) | `docs/.docs/static/build.sh` (Node 24) |
| Engine (`src/`, `kernel/`, `js/`, …) | `./setup.sh`, `zig build test`; [ENGINE.md](ENGINE.md) and `.agents/testing.md` |

The Tests workflow (`.github/workflows/tests.yml`) runs the backoffice and Wisp checks on each
push to `main` and on each pull request. Fix the compiler, `go vet` and CodeQL warnings of the
code that you change.

## Releases

The maintainer makes releases with commitizen (`cz bump`): a `console-v<version>` tag (semantic
versioning) and a section in [deploy/CHANGELOG.md](deploy/CHANGELOG.md) made from the commit
messages.
