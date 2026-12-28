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
npx playwright install chromium   # once per pinned browser version
```

The Python command covers the existing CI and preview regression harness; see
[TypeScript consolidation #242](https://github.com/aydabd/match-planner/issues/242)
for the remaining ZIP-related exception. Do not add a
new language or dependency for a task already covered by the pinned toolchain.

Run the build and browser verification for each affected sport. The owning
architecture has the commands:

- [Football](src/sports/football/ARCHITECTURE.md#local-workflow)
- [Basketball](src/sports/basketball/ARCHITECTURE.md#local-workflow)
- [Handball](src/sports/handball/ARCHITECTURE.md#local-workflow)

## Targeted browser scenarios

Use the [behavior-based verification rules](AGENTS.md#behavior-based-verification)
for native test metadata. As scenarios are tagged, use the relevant sport-owned
command with Playwright's filters. For example:

```sh
npm run test:e2e:football -- --list
npm run test:e2e:football -- --grep @smoke
npm run test:e2e:football -- --grep @business --ui
```

Filter runs are for development and demonstrations; run the full applicable
suite for verification. The issue tracker owns requirements and acceptance
criteria, not this guide.

## Link Control

[Link Control CI](.github/workflows/link-control.yml) checks tracked Markdown
links and local anchors offline on every pull request and weekly on main.
Each PR checks remote URLs in current Markdown and sport policy TypeScript files
changed by the exact GitHub merge result. Changes to link-control configuration
or tooling trigger a full current scan. A valid empty scope makes no remote link
requests; invalid Git identity fails the check. All current source URL scope
checks still run offline. Scheduled and manual runs scan all current remote
inputs; protected-main runs also audit the historical CHANGELOG. A scoped PR
result does not certify unchanged remote links.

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
extensions, explicit remote mode and scan-authority pathspecs, whether to audit
history, and a query-free allowed fixture URL whose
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
