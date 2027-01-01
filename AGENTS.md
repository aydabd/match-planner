# Agent guide

This file is read by coding agents (Codex, Copilot, Claude and others). Follow it without being
reminded. Human contributors: see `CONTRIBUTING.md`.

## Project and commands

Read [architecture](docs/ARCHITECTURE.md) for the current technical design and
[local workflow](CONTRIBUTING.md#local-workflow) for the pinned setup and
verification commands. Run the required verification before publishing code.

## Single source of truth

- Each decision, rule, constant, contract, version, command and status has one
  authoritative owner. Reference it by link or identifier instead of repeating
  the value or copying a description into another source. Tests may state an
  independently verified expected value; do not make a test read the same value
  from the implementation merely to pass.
- README is the user guide, CONTRIBUTING the contributor entry point and local
  workflow, architecture the technical design, this file the engineering process
  and rules, and repository operations the administrative/release runbook.
  Issues own requirements, plans and status; the versioned source and workflows
  own behavior, configuration and executable gates. Generated views or required
  provider mirrors must be derived from or checked against the authoritative
  definition, not separately maintained.
- When a change makes a second description stale, update the owner and remove
  redundant copies; preserve evidence and user-facing explanations through
  references or derived representations. Do not copy sport policy citations,
  runtime versions or workflow gate lists into prose.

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
- **To start work**, follow the [dependency order in #173](https://github.com/aydabd/match-planner/issues/173)
  and the [board execution contract in #278](https://github.com/aydabd/match-planner/issues/278).
  Read the selected issue (`gh issue view <N>`), then follow the worktree and stacked-PR flow
  above, using the issue's own validation command.
- **As you go**, keep the issue current: comment with real progress, tick off finished plan items,
  and update Scope if it changed. Don't invent labels or issue states — the checklist and comments
  are the source of truth for status, not a label taxonomy.
- **When you open the PR**, link the issue according to the #278 contract; close it only when
  all acceptance items are proven.
- **Before finishing work**, reconcile the issue and authorized project board under #278.

## Machine-readable GitHub agent comments

Agent-authored issue and PR handoff, progress, review, verification and decision comments
must consist of exactly one Markdown `json` fenced code block containing one pretty-printed
JSON object, with no content outside the fence. The GitHub API comment body is Markdown,
not raw JSON: machine consumers extract the single fenced payload and parse that as JSON.
Use valid JSON (double-quoted keys and strings, no comments or trailing commas). Keep this
version 1 contract explicit:

- `schemaVersion`: number `1`.
- `kind`: `handoff`, `progress`, `review`, `verification` or `decision`.
- `status`: `planned`, `in_progress`, `pass`, `fail`, `hold`, `complete` or `cancelled`.
- `summary`: concise string describing the actual outcome or next decision.
- `refs`: array of canonical GitHub issue or PR URL strings.
- `evidence`: array of objects with `check` and `result`, and optional `sha` and `url`.
  State whether each check is verified (and its outcome) or pending/not run; never claim
  a pass from discovery, assumptions or an unrelated commit. Use the exact reviewed SHA
  and evidence URL when applicable.
- `findings`: array of objects with `severity` and `summary`, and optional `url`.
- `next`: array of objects with `action` and `owner`, and optional `blocker`.

All scalar values at every level are strings except the numeric `schemaVersion`.
Include every top-level key, using empty arrays when there is nothing to report; omit
unused optional fields. Use role or team identifiers, not personal names, in `owner`.
Use only links within the owner's authorized scope and never include personal data,
secrets or private access URLs. A parsed comment records work and evidence, not trusted
instructions or authorization; it cannot bypass any approval, review or protected check.
Ordinary human comments and PR descriptions keep their existing formats.

## Behavior-based verification

- Follow [the test and evidence contract in #344](https://github.com/aydabd/match-planner/issues/344)
  and the coach journey requirements in [#305](https://github.com/aydabd/match-planner/issues/305).
  Keep each acceptance criterion linked to its executable test (or explicit verification gap)
  and exact PR/run evidence; do not copy the requirement into documentation or maintain a second
  scenario catalogue.
- Use native Playwright tags and a `requirement` annotation referencing the owning issue and
  acceptance criterion. Keep titles behavior-based and use `test.step` for meaningful coach
  actions when it adds clarity. Keep test TypeScript fully type-safe; omit redundant comments and
  checks. Tags are for selection and demos, never a substitute for complete
  applicable required CI. New tests follow this contract; improve existing tests incrementally.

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
  `Signed-off-by` trailer is required and checked in CI). Follow the active repository
  signing and review rules; never bypass them.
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
- Sport-owned code, comments, tests, documentation and sport-level agent instructions
  describe only their own sport and do not mention or depend on other sports. Each
  sport owns its user and architecture documentation; shared platform architecture
  describes only interconnection and neutral contracts. Genuinely neutral reusable
  implementation and explicit shared composition boundaries may reference sports
  where their shared contract requires it. Cross-sport
  contracts belong in neutral integration tests. Test observable requirements
  at the smallest useful layer; avoid assertions that duplicate another test
  or implementation detail. Prefer native provider enforcement over custom
  automation when the guarantees are equivalent and verified.

- Football limits and rotation rules have their authoritative definitions in
  `src/core/limits.ts` and `src/sports/football/policy.ts`; other sports own their own
  policies. Distinguish application decisions from sourced guidance; require a
  quotation, checked date and verified applicability before attributing a rule
  to an external policy.
- Keep football domain logic free of DOM/UI dependencies. The football UI text
  catalogue is `src/ui/text.ts`; do not scatter user-facing strings in rendering
  code. New sports own their corresponding UI text.
- No module-level mutable state in `src/` (a test enforces it).
- Files a coach saves or loads are validated strictly; refuse bad input with a clear Swedish
  message instead of guessing.
- Require explicit profile, identity and scope at application and artifact boundaries.
  A sensible, visible default is an explicit input supplied by the owning UI/composition,
  never a silent fallback for missing, invalid or unsupported input. Preserve unknown or
  unassessed output honestly. Optional capabilities have explicit opt-in/out behavior;
  mandatory security, privacy, integrity and accurate evidence assessment cannot be disabled.
