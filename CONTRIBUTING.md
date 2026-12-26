# Contributing to MatchPlanner

Start with the [architecture](docs/ARCHITECTURE.md) and
[engineering process](AGENTS.md). Both people and agents follow the same issue,
review and verification workflow. Use the existing roadmap and issue tracker for
scope and acceptance criteria; do not maintain a second plan in documentation.

## Local workflow

Use the version in [mise.toml](mise.toml), for example with `mise install` and
`mise exec -- node --version`. The current toolchain uses native TypeScript
execution where possible. Work in an isolated worktree as described in
[AGENTS.md](AGENTS.md#how-to-work-here).

Run from the repository root:

```sh
node scripts/check-dependencies.ts
node --test scripts/tests/*.test.ts
npm ci --ignore-scripts
npm run check
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/tests
npm run typecheck
npm run test:coverage
npm run build:football
npx playwright install chromium   # once per pinned browser version
npm run test:e2e:football
```

The Python command covers the existing CI and preview regression harness; see
[TypeScript consolidation #242](https://github.com/aydabd/match-planner/issues/242)
for the remaining ZIP-related exception. Do not add a
new language or dependency for a task already covered by the pinned toolchain.

For football, use `npm run dev:football` for interactive development and
`npm run preview:football` to serve the production build. For browser-specific workflows see [E2E](e2e/README.md).
For the independent basketball pilot, use `npm run build:basketball`,
`npm run preview:basketball` and `npm run test:e2e:basketball`.
For the independent handball pilot, use `npm run build:handball`,
`npm run preview:handball` and `npm run test:e2e:handball`.

The source-citation check requires network access and is not part of offline CI:

```sh
npm run check:policy
```

## Link Control

[Link Control CI](.github/workflows/link-control.yml) checks tracked Markdown
links and local anchors offline on relevant pull requests and weekly on main.
The network check reads concrete current Markdown links and literal URLs in sport
policy TypeScript files. The generated CHANGELOG is checked separately online on
protected main (including manual runs), not on every PR; its local links are
still checked on PRs.

The [remote configuration](.github/lychee.toml) limits requests to known public
documentation and federation hosts: no redirects, URL credentials, queries or
literal private/link-local/loopback addresses. Before requesting any scoped URL,
Link Control rejects userinfo and queries even if admitted by an allowlist pattern.
This is a URL filter, not a DNS
or network sandbox. Missing, redirected, rate-limited and timed-out links fail
the check; inspect the native report to distinguish confirmed breakage from
unverified reachability. The policy scope guard fails if any extracted source
URL is excluded instead of reporting it verified.

Code-block examples (including the preview URL template), non-HTTPS/other-host
links, runtime API endpoints (including Google Drive) and dynamically constructed
links are not remotely checked. Excluded Markdown URLs are reported, not counted
as verified. Source HTML references generated assets; the existing build and
browser tests verify those instead. The link lane checks reachability, not policy
source currency, quotation accuracy or applicability.

The reusable [Run Link Control workflow](.github/workflows/link-control-run.yml)
owns the checksum-pinned installation, native scan commands, and fixtures. A
consumer supplies explicit tracked-file pathspecs, reviewed remote config,
extensions, whether to audit history, and a query-free allowed fixture URL whose
`#page=1` fragment must also be allowed (neither is fetched).
An explicitly empty required-source pathspec opts out of that coverage contract;
MatchPlanner requires it. The caller owns triggers, scheduling and public scope.
The config supports only the workflow's bounded link-check settings, not
preprocessing commands, credentials or arbitrary executable inputs. A root
`.lycheeignore` is rejected because it can silently override explicit checks;
use the single reviewed configuration. To run
locally, install the exact checker pinned by the reusable workflow and execute
its commands with the caller's inputs. Maintainers update the release URL and
checksum together after verifying the official asset digest and testing the
candidate.

## Submitting changes

The authoritative [commit, review and pull-request workflow](AGENTS.md#commits-and-pull-requests)
includes Conventional Commits and DCO sign-off. Use the
[pull-request template](.github/pull_request_template.md) and actual validation
evidence. The active GitHub rules and executable workflows determine which
checks must pass; see [repository operations](docs/REPOSITORY_SETUP.md) for
administrative setup and releases.
