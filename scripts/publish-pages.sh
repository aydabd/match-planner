#!/usr/bin/env bash
# This script runs only from a trusted main workflow. Static ZIPs are never executed.
set -euo pipefail

state="$RUNNER_TEMP/matchplanner-pages"
archive="$RUNNER_TEMP/matchplanner-site.zip"
remote="https://github.com/$GITHUB_REPOSITORY.git"
branch=pages-state

prepared="$RUNNER_TEMP/matchplanner-preview-v2.json"
preview_args() {
  [[ "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]
  source_args=("$REPOSITORY_ID" "$GITHUB_REPOSITORY" "$DEFAULT_BRANCH" "$RUN_ID" "$RUN_ATTEMPT" "$RUN_SHA" "$RUNNER_TEMP")
}
read_prepared() {
  local prepared_pr
  [[ -f "$prepared" && ! -L "$prepared" ]]
  jq -e --arg sha "$RUN_SHA" '
    .headSha == $sha and (.pr | type == "number") and
    (.baseSha | type == "string" and test("^[a-f0-9]{40}$")) and
    has("football") and has("basketball") and has("handball")
  ' "$prepared" >/dev/null
  prepared_pr=$(jq -er '.pr' "$prepared")
  base_sha=$(jq -er '.baseSha' "$prepared")
  [[ "$prepared_pr" == "$PR_NUMBER" && "$base_sha" =~ ^[a-f0-9]{40}$ ]]
}
recheck_preview() {
  node scripts/prepare-preview-v2.ts --recheck "${source_args[@]}" "$base_sha" "$PR_NUMBER"
}
selected_sport() {
  jq -e --arg sport "$1" '.[$sport] != null' "$prepared" >/dev/null
}
recheck_v1() {
  [[ "$RUN_ID" =~ ^[1-9][0-9]*$ && "$RUN_SHA" =~ ^[a-f0-9]{40}$ &&
     "$RUN_ATTEMPT" == 1 && "$RUN_WORKFLOW_ID" =~ ^[1-9][0-9]*$ &&
     "$REPOSITORY_ID" =~ ^[1-9][0-9]*$ && "$PR_NUMBER" =~ ^[1-9][0-9]*$ &&
     -n "$HEAD_BRANCH" && "$HEAD_BRANCH" != future/* ]]
  local run pr_id base
  run=$(timeout 30 gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID")
  jq -e --argjson id "$RUN_ID" --argjson workflow "$RUN_WORKFLOW_ID" \
    --argjson repo_id "$REPOSITORY_ID" --argjson pr "$PR_NUMBER" \
    --arg repo "$GITHUB_REPOSITORY" --arg branch "$DEFAULT_BRANCH" \
    --arg head "$HEAD_BRANCH" --arg sha "$RUN_SHA" '
      .id == $id and .workflow_id == $workflow and .path == ".github/workflows/preview-build.yml" and
      .run_attempt == 1 and .event == "pull_request" and .status == "completed" and .conclusion == "success" and
      .repository.id == $repo_id and .repository.full_name == $repo and
      .head_repository.id == $repo_id and .head_repository.full_name == $repo and
      .head_sha == $sha and .head_branch == $head and
      (.pull_requests | type == "array" and length == 1) and
      .pull_requests[0].number == $pr and
      .pull_requests[0].base.repo.id == $repo_id and .pull_requests[0].base.ref == $branch and
      .pull_requests[0].head.repo.id == $repo_id and .pull_requests[0].head.ref == $head and
      .pull_requests[0].head.sha == $sha
    ' <<< "$run" >/dev/null
  pr_id=$(jq -er '.pull_requests[0].id' <<< "$run")
  base=$(jq -er '.pull_requests[0].base.sha' <<< "$run")
  [[ "$pr_id" =~ ^[1-9][0-9]*$ && "$base" =~ ^[a-f0-9]{40}$ ]]
  timeout 30 gh api "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER" | jq -e \
    --argjson id "$pr_id" --argjson pr "$PR_NUMBER" --argjson repo_id "$REPOSITORY_ID" \
    --arg repo "$GITHUB_REPOSITORY" --arg branch "$DEFAULT_BRANCH" \
    --arg head "$HEAD_BRANCH" --arg sha "$RUN_SHA" --arg base "$base" '
      .id == $id and .number == $pr and .state == "open" and
      .base.repo.id == $repo_id and .base.repo.full_name == $repo and .base.ref == $branch and .base.sha == $base and
      .head.repo.id == $repo_id and .head.repo.full_name == $repo and .head.ref == $head and .head.sha == $sha
    ' >/dev/null
}
if [[ "$OPERATION" == check-preview-v1 ]]; then
  [[ "$GITHUB_EVENT_NAME" == workflow_run ]]
  recheck_v1
  exit 0
fi
validate_cleanup_signal() {
  [[ "$GITHUB_EVENT_NAME" == workflow_run && "$GITHUB_REF" == "refs/heads/$DEFAULT_BRANCH" &&
     "$RUN_ID" =~ ^[1-9][0-9]*$ &&
     "$RUN_WORKFLOW_ID" =~ ^[1-9][0-9]*$ && "$RUN_ATTEMPT" == 1 &&
     "$REPOSITORY_ID" =~ ^[1-9][0-9]*$ && "$RUN_SHA" =~ ^[a-f0-9]{40}$ &&
     -n "$HEAD_BRANCH" && -n "$DEFAULT_BRANCH" &&
     "$GITHUB_RUN_ATTEMPT" =~ ^[1-9][0-9]*$ ]]
  case "$RUN_EVENT" in
    pull_request) ;;
    schedule|workflow_dispatch) [[ "$HEAD_BRANCH" == "$DEFAULT_BRANCH" ]] ;;
    *) return 1 ;;
  esac
  local workflow run
  workflow=$(timeout 30 gh api "repos/$GITHUB_REPOSITORY/actions/workflows/preview-cleanup-signal.yml")
  jq -se --argjson workflow "$RUN_WORKFLOW_ID" '
    length == 1 and (.[0] | .id == $workflow and .name == "Preview cleanup signal" and
    .path == ".github/workflows/preview-cleanup-signal.yml" and .state == "active")
  ' <<< "$workflow" >/dev/null
  run=$(timeout 30 gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID")
  jq -se --argjson id "$RUN_ID" --argjson workflow "$RUN_WORKFLOW_ID" --argjson repo_id "$REPOSITORY_ID" \
    --arg repo "$GITHUB_REPOSITORY" --arg event "$RUN_EVENT" --arg head "$HEAD_BRANCH" --arg sha "$RUN_SHA" '
    length == 1 and (.[0] | .id == $id and .workflow_id == $workflow and .name == "Preview cleanup signal" and
    .path == ".github/workflows/preview-cleanup-signal.yml" and .event == $event and
    .run_attempt == 1 and .status == "completed" and .conclusion == "success" and
    .repository.id == $repo_id and .repository.full_name == $repo and
    .head_repository.id == $repo_id and .head_repository.full_name == $repo and
    .head_sha == $sha and .head_branch == $head)
  ' <<< "$run" >/dev/null
}
cleanup_pr_state() {
  local number="$1" current
  current=$(timeout 30 gh api "repos/$GITHUB_REPOSITORY/pulls/$number") || return 1
  jq -ser --argjson number "$number" --argjson repo_id "$REPOSITORY_ID" \
    --arg repo "$GITHUB_REPOSITORY" --arg branch "$DEFAULT_BRANCH" '
      select(length == 1) | .[0] |
      select(.number == $number and (.id | type == "number" and . > 0 and floor == .) and
        (.state == "open" or .state == "closed") and
        .base.repo.id == $repo_id and .base.repo.full_name == $repo and .base.ref == $branch and
        .head.repo.id == $repo_id and .head.repo.full_name == $repo) |
      [.state, (.id | tostring)] | @tsv
    ' <<< "$current"
}
collect_closed_previews() {
  local root="$state/site/pulls" directory number info status id
  closed_numbers=()
  closed_ids=()
  [[ -d "$state/site" && ! -L "$state/site" && ! -L "$root" ]]
  [[ -e "$root" ]] || return 0
  [[ -d "$root" ]]
  shopt -s nullglob dotglob
  local directories=("$root"/*)
  shopt -u nullglob dotglob
  [[ "${#directories[@]}" -le 100 ]]
  for directory in "${directories[@]}"; do
    number="${directory##*/}"
    [[ "$number" =~ ^[1-9][0-9]{0,9}$ && -d "$directory" && ! -L "$directory" ]]
    info=$(cleanup_pr_state "$number")
    read -r status id <<< "$info"
    if [[ "$status" == closed ]]; then
      closed_numbers+=("$number")
      closed_ids+=("$id")
    fi
  done
}
recheck_closed_previews() {
  local index info
  for index in "${!closed_numbers[@]}"; do
    info=$(cleanup_pr_state "${closed_numbers[$index]}")
    [[ "$info" == "closed"$'\t'"${closed_ids[$index]}" ]]
  done
}
verify_marker() {
  local marker="$1" response
  [[ -f "$target/$marker" && ! -L "$target/$marker" ]] || return 1
  response=$(mktemp "$RUNNER_TEMP/preview-marker.XXXXXX") || return 1
  if curl -q --proto '=https' --fail --silent --show-error --max-time 10 --max-filesize 4096 --output "$response" "$url$marker" &&
     cmp -s "$target/$marker" "$response"; then
    rm -f "$response"
    return 0
  fi
  rm -f "$response"
  return 1
}
verify_sport() {
  local sport="$1"
  if selected_sport "$sport"; then verify_marker "$sport/preview-version.json"; fi
}
preview_link() {
  local sport="$1"
  if selected_sport "$sport"; then printf -- '- [%s](%s%s/)\n' "$sport" "$url" "$sport"; fi
}
if [[ "$OPERATION" == verify-preview-v2 ]]; then
  [[ "$GITHUB_EVENT_NAME" == workflow_run ]]
  preview_args
  read_prepared
  repository="${GITHUB_REPOSITORY#*/}"
  [[ "${PAGE_URL%/}" == "https://${GITHUB_REPOSITORY%/*}.github.io/$repository" ]]
  url="${PAGE_URL%/}/pulls/$PR_NUMBER/commits/sha-$RUN_SHA/"
  target="$state/site/pulls/$PR_NUMBER/commits/sha-$RUN_SHA"
  if ! selected_sport football && ! selected_sport basketball && ! selected_sport handball; then exit 1; fi
  recheck_preview
  for _ in {1..18}; do
    if verify_marker "preview-version.json" &&
       verify_sport football && verify_sport basketball && verify_sport handball; then
      links=$(preview_link football; preview_link basketball; preview_link handball)
      recheck_preview
      gh pr comment "$PR_NUMBER" --repo "$GITHUB_REPOSITORY" --body "$(printf 'Preview · `%s` · Använd endast fiktiva spelare.\n%s' "${RUN_SHA:0:12}" "$links")"
      printf '%s\n' "$links" >> "$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    sleep 10
  done
  echo "GitHub Pages has not served every selected preview marker."
  exit 1
fi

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
  preview-v2)
    [[ "$GITHUB_EVENT_NAME" == workflow_run ]]
    preview_args
    [[ ! -e "$prepared" && ! -L "$prepared" ]]
    (umask 077; node scripts/prepare-preview-v2.ts "${source_args[@]}" > "$prepared")
    read_prepared
    if ! selected_sport football && ! selected_sport basketball && ! selected_sport handball; then exit 0; fi
    ;;
  reconcile-preview)
    validate_cleanup_signal
    ;;
  preview)
    [[ "$RUN_ID" =~ ^[0-9]+$ && "$RUN_SHA" =~ ^[a-f0-9]{40}$ && -n "$HEAD_BRANCH" ]]
    # Only the trusted workflow event may identify the pull request.
    [[ "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]
    info=$(gh api "repos/$GITHUB_REPOSITORY/pulls/$PR_NUMBER")
    if ! jq -e --arg repo "$GITHUB_REPOSITORY" --arg branch "$DEFAULT_BRANCH" \
      '.base.repo.full_name == $repo and .head.repo.full_name == $repo and .base.ref == $branch' \
      <<< "$info" >/dev/null; then
      echo "Only same-repository PRs into the default branch receive previews."
      exit 0
    fi
    [[ "$(jq -er .head.ref <<< "$info")" == "$HEAD_BRANCH" ]]
    case $(jq -er .state <<< "$info") in
      closed) exit 0 ;;
      open)
        [[ "$(jq -er .head.sha <<< "$info")" == "$RUN_SHA" ]]
        ;;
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
  if [[ "$OPERATION" == preview ]]; then recheck_v1; fi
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
  preview-v2)
    stage_args=(preview-v2 "$state/site" "$PR_NUMBER" "$RUN_SHA" "${GITHUB_REPOSITORY#*/}")
    if selected_sport football; then
      stage_args+=(--football "$(jq -er '.football.version' "$prepared")" "$(jq -er '.football.archivePath' "$prepared")")
    fi
    if selected_sport basketball; then
      stage_args+=(--basketball "$(jq -er '.basketball.version' "$prepared")" "$(jq -er '.basketball.archivePath' "$prepared")")
    fi
    if selected_sport handball; then
      stage_args+=(--handball "$(jq -er '.handball.version' "$prepared")" "$(jq -er '.handball.archivePath' "$prepared")")
    fi
    recheck_preview
    python3 scripts/stage-preview.py "${stage_args[@]}"
    ;;
  preview) python3 scripts/stage-preview.py preview "$state/site" "$PR_NUMBER" "$RUN_SHA" "$archive" ;;
  reconcile-preview)
    collect_closed_previews
    if [[ "${#closed_numbers[@]}" == 0 && "$RUN_EVENT" != workflow_dispatch && "$GITHUB_RUN_ATTEMPT" == 1 ]]; then
      echo "No closed previews to remove." >> "$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    recheck_closed_previews
    for number in "${closed_numbers[@]}"; do
      python3 scripts/stage-preview.py preview "$state/site" "$number"
    done
    ;;
esac

# Reconcile cleanup even if a close event was interrupted or arrived before the
# first release. Fetch the complete open-PR list; a failed API call fails closed.
if [[ "$OPERATION" == release || "$OPERATION" == recover ]]; then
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
fi

# Page content is durable before deployment. An interrupted deployment can be
# retried using the same snapshot; non-fast-forward pushes fail rather than
# silently overwrite a concurrent/manual state change.
git -C "$state" config user.name "github-actions[bot]"
git -C "$state" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git -C "$state" add -A -- site release.json
if ! git -C "$state" diff --cached --quiet; then
  git -C "$state" commit --quiet -m "chore: update Pages state ($OPERATION)"
  if [[ "$OPERATION" == preview-v2 ]]; then recheck_preview; fi
  if [[ "$OPERATION" == preview ]]; then recheck_v1; fi
  if [[ "$OPERATION" == reconcile-preview ]]; then recheck_closed_previews; fi
  git -C "$state" push --quiet origin "HEAD:refs/heads/$branch"
elif [[ "$OPERATION" == preview-v2 ]]; then
  recheck_preview
elif [[ "$OPERATION" == preview ]]; then
  recheck_v1
fi

echo "deploy=true" >> "$GITHUB_OUTPUT"
if [[ "$OPERATION" == preview-v2 ]]; then
  echo "preview-v2=true" >> "$GITHUB_OUTPUT"
  echo "pr=$PR_NUMBER" >> "$GITHUB_OUTPUT"
fi
if [[ "$OPERATION" == preview && -f "$state/site/pulls/$PR_NUMBER/commits/sha-$RUN_SHA/preview-version.json" ]]; then
  echo "preview=true" >> "$GITHUB_OUTPUT"
  echo "pr=$PR_NUMBER" >> "$GITHUB_OUTPUT"
fi
if [[ "$OPERATION" == release || "$OPERATION" == recover ]]; then echo "release=true" >> "$GITHUB_OUTPUT"; fi
