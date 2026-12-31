# Legacy Football worker migration preflight

This standalone Playwright gate is not part of the ordinary preview suite. It
requires the original **exact** v0.28.0 production ZIP (artifact 17595975919,
run 51172371260, 105702 bytes, SHA-256
`ebecfc6ab416f1484835022621875dda67641a4de8bc110441d93a4bced095cd`). The
archive matches 36 files in the immutable V1 Pages snapshot. Do not rebuild it
or fabricate an old release manifest. Obtain the preserved raw fixture; missing
or mismatched bytes fail the gate. The original ZIP is not vendored here.

Supply the independently verified candidate production root and its canonical
artifact manifest from the exact approved higher-version build. This gate
checks byte identity against the manifest and the explicitly supplied commit,
version and `/match-planner/` base, not GitHub authorization or build
provenance. Do not use a worker-free PR preview. The candidate must preserve
the legacy root. Example explicit invocation from the repository root:

```sh
MP_LEGACY_ZIP=/absolute/path/legacy.zip \
MP_CANDIDATE_ROOT=/absolute/path/candidate-site \
MP_CANDIDATE_MANIFEST=/absolute/path/candidate-manifest.json \
MP_CANDIDATE_VERSION=0.29.0 \
MP_CANDIDATE_COMMIT='<full-verified-commit-sha>' \
MP_MIGRATION_MODE=release \
npx playwright test --config e2e/playwright.legacy-migration.config.ts
```

For local rehearsal only, use `MP_MIGRATION_MODE=rehearsal` and an explicitly
higher-version production-mode build in an isolated checkout; never edit or
release the actual repository version merely for a rehearsal. A rehearsal does
not satisfy the final approved-artifact gate. Missing inputs fail, not skip.
The ordinary native fixture tests only check the helper contract; they do not
substitute for the browser test.

The browser drives the real old app at an isolated loopback origin, installs
its actual worker, creates synthetic teams, a completed match/bookmark, a
player note and a paused match with a recorded substitution. It swaps verified
static bytes without clearing storage, triggers the real browser update,
checks both open tabs and resumed session, and exercises an offline bookmark
and sibling cache/storage sentinels. The configured browser HTTP(S) proxy never forwards external requests; the
browser implicit loopback bypass remains for the fixture. This is not a general
OS network sandbox. No real providers or production traffic are needed. Sibling and
preview paths here are sentinels, not proofs of their full apps.

A positive result establishes the covered Chromium worker and storage
migration only. The existing independent sport, Drive and accessibility suites
remain required. Real OS-installed PWA behavior, dormant clients that do not
update immediately, safe higher-version rollback and the separately approved
publication/root cutover remain release gates. Never roll back to the broad
legacy worker when sibling routes are present. No workflow or deployment is
activated by this test.

For a local all-sport rehearsal, use this existing gate through the candidate
CLI from the tooling checkout (pinned Node, installed locked dependencies and
pinned Chromium required in both the tooling and separate candidate checkout):

```sh
node scripts/release-candidate.ts /absolute/clean/candidate-checkout \
  '<full-candidate-commit-sha>' /absolute/original-v0.28.0.zip \
  /absolute/new-private-output rehearsal
```

Use only a trusted, isolated, credential-free candidate checkout under your
control, with no concurrent writers. This local tool is not a sandbox: build
code can access the same user’s files and PATH/HOME. The checkout must be
clean with no hidden index flags, replacement refs, previous sport build
output, or local Vite environment overrides. The command builds each sport once at its explicit
production mount and preserves its own version. It writes the verified sites
and canonical sidecars into the new private output. It rechecks verified HTML,
CSS and JS bytes for the known preview-only practice markers (not a proof of
absence of arbitrary minified/encoded code), then runs the existing gate
once, including production-view checks for preview-only practice controls.
The latter serve only the verified candidate bytes in a fresh browser context;
they do not verify deployed URLs or service-worker behavior (the migration test
covers that separately). A success receipt is emitted only after reverifying
the original digests, clean source and historical ZIP. A failed run leaves
private diagnostic output, not a promotable receipt. Rehearsal is never release
authorization, GitHub artifact provenance or successful deployment.

### Independent selected-source extraction

For a trusted exact clean checkout, use the pinned Node runtime and an existing
trusted cache populated from that commit's lockfile without lifecycle scripts:

```sh
node scripts/release-extraction.ts /absolute/clean/source \
  '<full-commit-sha>' football /absolute/offline-npm-cache
```

Select `basketball` or `handball` explicitly for those independent builds.
Only the chosen sport's owned tracked files and neutral build files are
extracted into a new private disposable directory. Git blob identities are
checked before offline dependency installation and again after the selected
build; only the selected build output and dependency directory may be added.
The Node and bundled npm versions must match the pinned toolchain metadata.
The JSON receipt contains the selected manifest and proposed tag identity;
no tag, deployment, or artifact promotion occurs. This demonstrates build
isolation for trusted source, not a sandbox or independently packaged release.
