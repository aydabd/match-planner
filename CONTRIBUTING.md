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
npm run build
npx playwright install chromium   # once per pinned browser version
npm run test:e2e
```

The Python command covers the existing CI and preview regression harness; see
[TypeScript consolidation #242](https://github.com/aydabd/match-planner/issues/242)
for the remaining ZIP-related exception. Do not add a
new language or dependency for a task already covered by the pinned toolchain.

Use `npm run dev` for interactive development and `npm run preview` to serve the
production build. For browser-specific workflows see [E2E](e2e/README.md).
For the independent basketball pilot, use `npm run build:basketball`,
`npm run preview:basketball` and `npm run test:e2e:basketball`.
For the independent handball pilot, use `npm run build:handball`,
`npm run preview:handball` and `npm run test:e2e:handball`.

The source-citation check requires network access and is not part of offline CI:

```sh
npm run check:policy
```

## Submitting changes

The authoritative [commit, review and pull-request workflow](AGENTS.md#commits-and-pull-requests)
includes Conventional Commits and DCO sign-off. Use the
[pull-request template](.github/pull_request_template.md) and actual validation
evidence. The active GitHub rules and executable workflows determine which
checks must pass; see [repository operations](docs/REPOSITORY_SETUP.md) for
administrative setup and releases.
