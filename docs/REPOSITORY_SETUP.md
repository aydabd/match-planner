# Repository operations

This runbook is for maintainers, not coaches. The configuration in
[.github/config](../.github/config/) is the desired metadata/security setup;
[.github/rulesets](../.github/rulesets/) contains versioned baseline ruleset
payloads. **Do not blindly reapply them to an established repository.** Compare
with the actual [GitHub rules](https://github.com/aydabd/match-planner/rules)
and [workflow definitions](../.github/workflows/) first. The live rules govern
merging; versioned bootstrap payloads must be reconciled in a [separate reviewed change](https://github.com/aydabd/match-planner/issues/285)
rather than replacing live protections with an older baseline. Never
bypass or weaken required checks.

The repo About description is defined in
[repo-settings.json](../.github/config/repo-settings.json) and mirrored by the
GitHub metadata field. This is a provider projection, not a second source of
truth. Normal application CI does not apply administrative settings.

## Apply settings with github-bootstrap

For initial provisioning, after reviewing the versioned desired configuration
against the actual GitHub settings, run from this repository root with `gh auth status` passing and the repository already pushed:

```sh
BOOTSTRAP="$HOME/git/aydabd/github-bootstrap/scripts/github-setup"
OWNER=aydabd
REPO=match-planner

"$BOOTSTRAP/setup-repo-settings.sh" \
  --owner "$OWNER" --repo "$REPO" \
  --settings-file "$PWD/.github/config/repo-settings.json"

"$BOOTSTRAP/setup-security-settings.sh" \
  --owner "$OWNER" --repo "$REPO" \
  --security-file "$PWD/.github/config/security-settings.json"

"$BOOTSTRAP/setup-labels.sh" \
  --owner "$OWNER" --repo "$REPO" \
  --label-file "$PWD/.github/config/labels-default.json" \
  --label-policy create-and-update
```

Configure the Actions settings from `.github/config/actions-settings.json` in the repository's
Settings → Actions → General page: enable Actions, require actions to be pinned to full-length
commit SHAs, use read-only default workflow permissions, and allow workflows to create/approve
pull requests only when the repository policy requires it.

## Rules and dependency maintenance

Use the [ruleset handoff](../.github/rulesets/README.md) for payload details.
Check job names against [MatchPlanner CI](../.github/workflows/ci.yml), [commit policy](../.github/workflows/commit-policy.yml)
and [preview build](../.github/workflows/preview-build-v2.yml), including required
CodeQL in the live settings. Keep the active rules and approved desired
configuration consistent. The [dependency audit](../.github/workflows/dependency-audit.yml)
and [Renovate configuration](../renovate.json) are the executable maintenance
configuration; inspect actual provider alerts before release, and do not silently
add duplicate update jobs or bypass security gates.

## Releases and Pages

Keep Pages source **GitHub Actions** and the `github-pages` environment restricted
to `main`. No separate sandbox repo, personal access token or app secret is needed.

[Release](../.github/workflows/release.yml) builds from the exact selected source,
creates the immutable version tag/release only after successful build, and
publishes the already built football site through the shared
[Pages publisher](../.github/workflows/pages-publish.yml). Release Please manages
the release PR and changelog; keep production release approval separate from
development auto-merge. The current pipeline emits a separate artifact manifest;
integration of the raw verifier into the protected publisher is still a separate
reviewed task (see [architecture](ARCHITECTURE.md)). The dormant
[release metadata verifier](../scripts/release-publication.ts) defines explicit
per-sport version paths, workflow/job identities and tag namespaces for the
proposed publication contract. The child release workflows do not yet exist;
these identities authorize neither a tag nor deployment.

## Pull-request previews

Each affected sport in an eligible trusted same-repository PR commit can receive
its own immutable public URL:

```text
https://aydabd.github.io/match-planner/pulls/<number>/commits/sha-<full-commit-sha>/<sport>/
```

[Preview build](../.github/workflows/preview-build-v2.yml) builds and tests each
affected sport separately; [PR preview](../.github/workflows/pr-preview.yml)
coordinates publication. Shared or unknown valid changes select every registered
sport. A new commit does not overwrite old previews. Closing or merging a PR
wakes the trusted publisher through [Preview cleanup signal](../.github/workflows/preview-cleanup-signal.yml).
It reconciles stored preview trees against current PR state and removes only
confirmed closed PRs, including legacy links. The daily signal catches missed
close events without deploying when there is nothing to remove.
Production remains separate in the publisher, but paths on the same origin are
not a security boundary. Use only fictional players. Football preview data is
tab-scoped; Drive and PWA offline cache are disabled. Local pilot match data
stays in memory. The current production service worker ignores preview paths;
older installed workers may cache them until updated.

For a new installation, first publish an approved ordinary release so the
generated `pages-state` branch is initialized. Previews never replace the first
production publication. If repository rules block writes to the generated branch,
review the exact narrowly scoped authorization for that branch only; do not
change protections for `main` or release tags. Open production online so its
service worker updates. Confirm two preview commit links remain independently
usable; closing a PR removes only its own preview paths.

## Publishing recovery

`pages-state` is generated build data, not a feature branch. The queued shared
publisher combines the current release and active previews into one Pages
artifact without executing code from PR artifacts. Normal releases preserve
active previews; previews do not replace production files.

If cleanup state was saved but deployment failed, rerun the trusted publisher
or manually dispatch Preview cleanup signal on the default branch. The daily
signal does not redeploy unchanged state. For interrupted release publication,
inspect the exact Actions logs and rerun the failed current release-publish job or let the next merge recover the already
tagged release from saved state. Preview publication blocks while required
production publication is pending. Do not rebuild a tagged release, delete
`pages-state`, or rerun obsolete release workflows from before the shared
publisher. An older release must not replace a newer release. Restore production
through an approved ordinary release rather than writing to the production root.

## Future compatibility (diagnostic only)

The `Future compatibility` workflow runs weekly or on manual dispatch from protected
`main`. It forecasts official published Node, npm, direct npm dependency and Action
versions without changing the branch. A strict isolated lock resolution and all-severity
audit must pass before any candidate is installed; peer conflicts (including #238)
stop the run and leave only diagnostic evidence. The stable release is not blocked.

On a valid lock, the workflow uses the exact archived source, validates the candidate
hashes and Node distribution checksum, runs in a pinned official Playwright Linux
container (non-root, read-only host inputs, private process/IPC namespaces, no
runner credentials, checkout or Docker socket), then runs native tooling tests and the normal
static/type/coverage/build and phone/tablet browser commands. Artifacts expire after
seven days. Candidate Actions and a standalone npm version different from the one
bundled with Node are forecast-only, not executed. No preview, release or production
job consumes these artifacts; any future upgrade is a separate reviewed PR. Manual
dispatch can opt into a container smoke check even when lock resolution is blocked.
The official Playwright image pin is part of stable toolchain maintenance; its digest
is not proof that the image has no vulnerabilities.
