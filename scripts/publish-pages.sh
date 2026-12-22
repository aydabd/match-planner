#!/usr/bin/env bash
# This script runs only from a trusted main workflow. Static ZIPs are never executed.
set -euo pipefail

state="$RUNNER_TEMP/matchplanner-pages"
archive="$RUNNER_TEMP/matchplanner-site.zip"
remote="https://github.com/$GITHUB_REPOSITORY.git"
branch=pages-state

case "$OPERATION" in
  release|recover)
    [[ "$GITHUB_EVENT_NAME" == push && "$GITHUB_REF" == "refs/heads/$DEFAULT_BRANCH" ]]
    [[ "$RUN_SHA" == "$GITHUB_SHA" && "$RUN_ID" == "$GITHUB_RUN_ID" ]]
    [[ "$RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
    # The release-please job must have created the exact release tag first.
    tag="refs/tags/matchplanner-v$RELEASE_VERSION"
    tags=$(git ls-remote "$remote" "$tag" "$tag^{}")
    tagged_sha=$(awk 'END { print $1 }' <<< "$tags")
    [[ "$tagged_sha" =~ ^[a-f0-9]{40}$ ]]
    if [[ "$OPERATION" == release ]]; then
      [[ "$tagged_sha" == "$RUN_SHA" ]]
      artifact_name="release-site-$RUN_SHA"
    fi
    ;;
  preview|cleanup)
    if [[ "$OPERATION" == preview ]]; then
      [[ "$RUN_ID" =~ ^[0-9]+$ && "$RUN_SHA" =~ ^[a-f0-9]{40}$ && -n "$HEAD_BRANCH" ]]
      # An older successful commit may no longer be linked by workflow_run's
      # pull_requests array. Recover the PR from the exact run's artifact name,
      # then verify its source branch against GitHub's PR metadata.
      name=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID/artifacts?per_page=100" \
        --jq ".artifacts[] | select(.expired == false and (.name | test(\"^preview-[1-9][0-9]*-$RUN_SHA$\"))) | .name")
      [[ "$name" =~ ^preview-([1-9][0-9]*)-$RUN_SHA$ ]]
      number="${BASH_REMATCH[1]}"
      [[ -z "$PR_NUMBER" || "$PR_NUMBER" == "$number" ]]
      PR_NUMBER="$number"
    fi
    [[ "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]
    info=$(gh api "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER")
    if ! jq -e --arg repo "$GITHUB_REPOSITORY" --arg branch "$DEFAULT_BRANCH" \
      '.base.repo.full_name == $repo and .head.repo.full_name == $repo and .base.ref == $branch' \
      <<< "$info" >/dev/null; then
      echo "Only same-repository PRs into the default branch receive previews."
      exit 0
    fi
    if [[ "$OPERATION" == preview ]]; then
      [[ "$(jq -er .head.ref <<< "$info")" == "$HEAD_BRANCH" ]]
    fi
    case $(jq -er .state <<< "$info") in
      closed) OPERATION=cleanup ;;
      open) [[ "$OPERATION" == preview ]] || exit 0 ;;
      *) exit 1 ;;
    esac
    artifact_name="preview-$PR_NUMBER-$RUN_SHA"
    ;;
  *) echo "Unknown publication operation"; exit 1 ;;
esac

# A distinct branch stores only the generated site and release marker, not code.
# Read and write it with the repository's own ephemeral GITHUB_TOKEN.
gh auth setup-git
existing=$(git ls-remote --heads "$remote" "refs/heads/$branch")
mkdir "$state"
git -C "$state" init --quiet -b "$branch"
git -C "$state" remote add origin "$remote"
if [[ -n "$existing" ]]; then
  git -C "$state" fetch --quiet --depth=1 origin "refs/heads/$branch"
  git -C "$state" reset --quiet --hard FETCH_HEAD
elif [[ "$OPERATION" == recover ]]; then
  echo "No saved release state to recover."; exit 1
elif [[ "$OPERATION" != release ]]; then
  echo "Preview publication needs the first normal production release to seed Pages." >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

# Do not let a preview activate production from a release whose deployment
# failed. A release-only retry can finish it and unblock previews.
if [[ "$OPERATION" != release && "$OPERATION" != recover ]] && ! jq -e '.published == true' "$state/release.json" >/dev/null; then
  echo "Production publication is pending; retry its failed release deployment first." >> "$GITHUB_STEP_SUMMARY"
  exit 1
fi

if [[ "$OPERATION" == release || "$OPERATION" == preview ]]; then
  [[ "$RUN_ID" =~ ^[0-9]+$ && "$RUN_SHA" =~ ^[a-f0-9]{40}$ ]]
  artifact=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID/artifacts?per_page=100" \
    --jq ".artifacts[] | select(.name == \"$artifact_name\" and .expired == false) | .id")
  [[ "$artifact" =~ ^[0-9]+$ ]] || { echo "Missing or ambiguous artifact"; exit 1; }
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$artifact/zip" > "$archive"
fi

case "$OPERATION" in
  release)
    result=$(python3 scripts/stage-preview.py release "$state" "$RELEASE_VERSION" "$RUN_SHA" "$archive")
    if [[ "$result" == stale ]]; then
      echo "A newer release is already in publication state; refusing to roll it back."
      exit 0
    fi
    [[ "$result" == deploy ]]
    ;;
  recover)
    # The previously approved tag and saved root must match; never build the
    # current main commit or promote an unapproved version during recovery.
    if jq -e --arg version "$RELEASE_VERSION" --arg commit "$tagged_sha" \
      '.version == $version and .commit == $commit and .published == true' \
      "$state/release.json" >/dev/null; then exit 0; fi
    jq -e --arg version "$RELEASE_VERSION" --arg commit "$tagged_sha" \
      '.version == $version and .commit == $commit and .published == false' \
      "$state/release.json" >/dev/null
    [[ -f "$state/site/index.html" && -f "$state/site/sw.js" ]]
    ;;
  preview) python3 scripts/stage-preview.py preview "$state/site" "$PR_NUMBER" "$RUN_SHA" "$archive" ;;
  cleanup) python3 scripts/stage-preview.py preview "$state/site" "$PR_NUMBER" ;;
esac

# Reconcile cleanup even if a close event was interrupted or arrived before the
# first release. Fetch the complete open-PR list; a failed API call fails closed.
open=$(gh api --paginate "repos/$GITHUB_REPOSITORY/pulls?state=open&per_page=100" \
  --jq '.[] | select(.head.repo.full_name == .base.repo.full_name and .base.ref == "main") | .number')
for directory in "$state/site/pulls/"*; do
  [[ -e "$directory" ]] || continue
  number="${directory##*/}"
  [[ "$number" =~ ^[1-9][0-9]*$ ]]
  if ! grep -Fxq "$number" <<< "$open"; then
    python3 scripts/stage-preview.py preview "$state/site" "$number"
  fi
done

# Page content is durable before deployment. An interrupted deployment can be
# retried using the same snapshot; non-fast-forward pushes fail rather than
# silently overwrite a concurrent/manual state change.
git -C "$state" config user.name "github-actions[bot]"
git -C "$state" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git -C "$state" add -A -- site release.json
if ! git -C "$state" diff --cached --quiet; then
  git -C "$state" commit --quiet -m "chore: update Pages state ($OPERATION)"
  git -C "$state" push --quiet origin "HEAD:refs/heads/$branch"
fi

echo "deploy=true" >> "$GITHUB_OUTPUT"
if [[ "$OPERATION" == preview && -f "$state/site/pulls/$PR_NUMBER/commits/sha-$RUN_SHA/preview-version.json" ]]; then
  echo "preview=true" >> "$GITHUB_OUTPUT"
  echo "pr=$PR_NUMBER" >> "$GITHUB_OUTPUT"
fi
if [[ "$OPERATION" == release || "$OPERATION" == recover ]]; then echo "release=true" >> "$GITHUB_OUTPUT"; fi
