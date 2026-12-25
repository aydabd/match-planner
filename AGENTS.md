# Agent guide

This file is read by coding agents (Codex, Copilot, Claude and others). Follow it without being
reminded. Human contributors: see `CONTRIBUTING.md`.

## Project

MatchPlanner is a static PWA for fair substitutions in Swedish youth football. Vanilla TypeScript,
no runtime dependencies. The UI text is Swedish.

- `src/core/` holds all logic: no DOM, fully unit tested in `tests/`.
- `src/ui/` renders and wires events. All UI sentences live in `src/ui/text.ts`.
- `e2e/` holds Playwright tests, only for what a unit test cannot see.

## Commands

```sh
node scripts/check-dependencies.ts # lock, immutable refs and all-severity audit
node --test scripts/tests/*.test.ts # native tooling tests, before npm ci
npm run check       # biome
npm run typecheck
npm run test:coverage   # unit tests with the coverage thresholds CI enforces
npm run build
npm run test:e2e    # needs: npx playwright install chromium
```

Run all of them before you push.

## How to work here

1. **Never work in the main checkout.** It stays on `main`. Work in a git worktree under
   `.worktrees/` (already git-ignored):

   ```sh
   git fetch
   git worktree add .worktrees/<name> -b <first-branch> origin/main
   cd .worktrees/<name> && node scripts/check-dependencies.ts && npm ci --ignore-scripts
   ```

2. **One worktree per stack**, not per branch. Git refuses to rebase a branch that is checked out
   in another worktree. Remove the worktree and its branches once the PRs merge.
3. **Ship as stacked PRs with `gh stack`** (GitHub stacked PRs). Split a change into small layers
   that each build on the one below, and put shared fixes in the lowest layer that needs them,
   because each PR's CI runs only its own layer.

   ```sh
   gh stack init <first-branch>     # once
   gh stack add <next-branch>       # start a new layer on top
   gh stack view
   gh stack submit                  # push and create or update the PRs
   gh stack rebase                  # after a lower PR merges
   ```

4. After GitHub rebases an upper branch on the server, its checks do not run. Rebase locally and
   push it yourself so CI runs: `git rebase --onto origin/main <old-lower-tip>`, then
   `git push --force-with-lease`.

## Issues instead of specs and plans

Work here is tracked in GitHub issues, not in spec or plan files (see "Do not commit agent plans,
specs or scratch files" below). Create one from `.github/ISSUE_TEMPLATE/`: `bug.yml`, `security.yml`,
or `task.yml` for everything else, from a one-line fix to a multi-PR slice of work.

- **Before creating one**, search for a duplicate: `gh issue list --search "<keywords>"`.
- **The issue is the spec.** Its Summary and Scope/acceptance-criteria fields are the design: the
  problem, what's in and out of scope, and a numbered acceptance list a test can check.
- **The issue is the plan.** Fill in "Implementation plan" as an ordered `- [ ] step` checklist
  before implementation starts; leave it blank only for work too small to need one. Check items off,
  in the issue, as they land, instead of keeping a separate plan file.
- **To start work**, read the issue: `gh issue view <N>`. Then follow the normal worktree and
  stacked-PR flow above, using the issue's own validation command to know when you're done.
- **As you go**, keep the issue current: comment with real progress, tick off finished plan items,
  and update Scope if it changed. Don't invent labels or issue states — the checklist and comments
  are the source of truth for status, not a label taxonomy.
- **When you open the PR**, link back with `Closes #N` and leave no unchecked plan item open in the
  issue before it merges.

## Independent review before opening a PR

- Start from the issue's verified facts, scope, acceptance criteria and ordered plan. Use
  relevant Superpowers skills, TDD for behavioral changes, and local pinned verification.
- Freeze the exact base and proposed patch/tree. **Before opening a PR**, give a new,
  clean-context independent reviewer only the issue, acceptance criteria, immutable patch/base
  and verification evidence (not the implementer's conversation). Review spec compliance,
  correctness, security/privacy, tests, maintainability and minimal scope. Request additional
  specialist review when risk or architecture warrants it.
- Address verified blockers and repeat independent review of the corrected candidate with
  fresh context. Record the reviewed tree/commit, findings/resolutions and evidence in the
  issue before publishing. Report unable-to-verify checks honestly; no bypass.
- Open the PR only with the reviewed tree and verify its remote identity. Require exact-head
  CI, protected checks, CodeQL and resolved review threads before eligible native auto-merge.
  Re-review and reverify after material changes or restacking; never reuse stale pass evidence.
  Production releases and protected deployment/policy changes retain their separate approvals.

## Cumulative review every two merged development PRs

- Before starting the next pair, freeze the exact range since the previous checkpoint. Give a
  new clean-context independent reviewer the two issues, range, test/CI evidence and previous
  checkpoint findings, not implementer conversation. Evaluate the original goal, primary-source
  evidence, actual test results, security/privacy and supply chain, testability, SDLC/ADLC,
  maintainability, integration/release safety, and whether simpler code suffices.
- Record PRs, base/head, evidence, findings by severity, risk and next decision in roadmap #173
  (procedure #278). Block the next pair on unresolved critical or important findings; record
  and prioritize minor findings. Fix verified material findings with the smallest safe change
  and regression tests; do not refactor to satisfy a cadence. If no meaningful issue, record
  that and continue. Reverify after remediation; documentation alone does not reset the cadence.
  Production/release-bot PRs are separate; protected checks and release approvals still apply.

## Commits and pull requests

- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`), with `git commit -s` (a
  `Signed-off-by` trailer is required and checked in CI). Commits are SSH-signed.
- Write commits and PR descriptions as the human author. **Do not add** `Co-Authored-By` trailers,
  "Generated with ..." footers or any mention of AI authorship.
- Use `.github/pull_request_template.md`: explain the user-visible effect and list the validation
  commands you ran.
- Do not commit agent plans, specs or scratch files.
- Link the issue a PR closes with `Closes #N`.

## Rules for the code

- Independent sport ownership: all legacy `src/core`, `src/ui`, application, adapters,
  composition and entrypoint files belong to football until explicitly extracted. New
  sports own `src/sports/<sport>/`. Only reviewed, sport-neutral code belongs under
  `src/shared/`, and it must not import any sport or legacy football module. No cross-sport
  imports (including re-exports, dynamic and type-only imports). Use explicit relative
  module specifiers; computed imports and aliases are not supported by the guard.
  `tests/sportBoundaries.test.ts` enforces these edges across the entire source tree.
  This is a code boundary, not a browser/storage or runtime security boundary.

- Every numeric limit is in `src/core/limits.ts`; every rotation rule is in `src/sports/football/policy.ts`,
  with its source or a "decision" label. Do not duplicate either. Never attribute a rule to RF, SvFF
  or Skånebollen without quoting the current document.
- No module-level mutable state in `src/` (a test enforces it).
- Files a coach saves or loads are validated strictly; refuse bad input with a clear Swedish
  message instead of guessing.
