# Football end-to-end tests

Playwright tests that drive the built app the way a coach does: on a phone
(Pixel 7) and on a tablet, in Chromium.

```sh
npm run test:e2e:football                       # build, serve and run everything
npm run test:e2e:football -- --ui               # watch and debug interactively
npm run test:e2e:football -- --repeat-each=10   # check for flakiness before pushing
```

The suite runs by default on pull requests. Only explicitly allowlisted
documentation paths and genuine release PRs with verified version-only metadata
may skip E2E (see `scripts/ci-changes.ts`). Changes to workflows, build inputs,
shared test fixtures and unknown paths always run E2E. Static, unit, coverage
and build checks run on every PR, including release PRs. Superseded CI runs for
the same PR are cancelled; preview publishing is independent. Phone and tablet
run in parallel on separate CI runners. The required **E2E** gate accepts
only two passing device jobs (or both explicitly skipped by successful
classification). Failure reports are uploaded separately per device. The CI list
reporter also records individual test durations in the job logs. Compare
timings for the same project and test across successful runs before changing
fixtures or simulated clock behavior.

E2E runs only on pull requests. It is not repeated after merging or at
release: the `main` ruleset requires branches to be up to date, so `main`
gets exactly what passed here. CI builds with the GitHub Pages base path
(`/match-planner/`), the same configuration that ships. To do the same
locally, or to test a build you already made:

```sh
BASE_PATH=/match-planner/ npm run test:e2e:football
BASE_PATH=/match-planner/ npm run build:football
BASE_PATH=/match-planner/ E2E_USE_EXISTING_BUILD=1 npm run test:e2e:football
```

## What belongs here

Logic is unit-tested in `tests/`. It is faster and pinpoints failures. An
e2e test is only for what a unit test cannot see:

- the screen shows the right thing (lineup, clock, messages)
- buttons, forms and menus are wired to the right action
- data survives a reload, and files can be saved and loaded
- the page meets WCAG 2.1 A/AA (axe) in light and dark mode

If a check needs to reach into app internals to work, move the logic into
`src/core` and unit-test it instead. If something is hard to test from the
outside, fix the app: give it an accessible name, a label, or its own
element. Do not skip the test.

## Layout

```
e2e/
  fixtures.ts        test + expect: fresh context, fake clock, page objects
  pages/             one class per screen; methods say what the coach does
    SetupPage.ts
    MatchPage.ts
  support/squads.ts  test squad and the lineups the scheduler builds for it
  specs/             one file per user flow
```

## Rules that keep the suite fast and stable

- **Isolated tests.** Each test gets its own browser context, so its own
  `localStorage` and clock, and Playwright disposes of it afterwards. Tests
  share nothing and run fully in parallel.
- **No real waiting.** The fixtures install Playwright's fake clock; use
  `match.play(minutes)` to move match time. Never use `waitForTimeout`.
- **Auto-waiting assertions only.** Use `await expect(locator)...` (and the
  `toHaveInputValues` helper for input lists). Never compare text you read
  earlier.
- **Find elements like a user does.** Prefer roles and labels
  (`getByRole`, `getByLabel`) over CSS ids.
- **No transitions.** Tests run with reduced motion, so assertions and axe
  always see the final state.
- **Flaky means failing.** CI retries once only to detect flakiness, and
  `failOnFlakyTests` fails the run if a retry was needed.
