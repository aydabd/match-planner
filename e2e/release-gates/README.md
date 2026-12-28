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
