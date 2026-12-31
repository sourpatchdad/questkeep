#!/bin/bash
# Decides whether a check may be skipped. Only a run of the main branch counts, because there GitHub names the exact commit
# that was tested. GitHub has to say that the same check passed, and Git has to say that every file it reads is the same.
# Nothing a pull request could have saved is used. Every doubt means: run it.
set -uo pipefail

runs() {
  echo "Runs in full: $1."
  echo "skip=false" >>"$GITHUB_OUTPUT"
  exit 0
}
ask() { gh api "repos/$GITHUB_REPOSITORY/$1" --jq "$2" | tr -d '\r'; }

[ "${GITHUB_EVENT_NAME:-}" = pull_request ] || runs "only a pull request uses an earlier pass"
[ "${GITHUB_RUN_ATTEMPT:-}" = 1 ] || runs "someone asked for it again"
cd "$GITHUB_WORKSPACE" || runs "there are no files"

# Everything Git tracks, without what the check says it never reads.
files=(.)
while IFS= read -r line; do
  [ -n "$line" ] && files+=(":(top,exclude,glob)$line")
done <<<"${UNLESS//$'\r'/}"
[ -n "$(git ls-files -- "${files[@]}")" ] || runs "it is not clear which files this check reads"

[[ "${JOB:-}" =~ ^[0-9]+$ ]] && name=$(ask "actions/jobs/$JOB" .name) && [ -n "$name" ] || runs "GitHub did not say which check this is"
flow=${GITHUB_WORKFLOW_REF:-}
flow=${flow#"$GITHUB_REPOSITORY/.github/workflows/"}
flow=${flow%%@*}
[[ "$flow" =~ ^[A-Za-z0-9_-]+\.yml$ ]] || runs "it is not clear which workflow this is"
# The runner and the database image change without a commit, so a pass counts for a week at most.
since=$(date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ) && [ -n "$since" ] || runs "the date is not clear"
past=$(ask "actions/workflows/$flow/runs?branch=main&event=push&created=%3E%3D$since&per_page=10" '.workflow_runs[] | select(.event == "push" and .head_branch == "main") | "\(.id) \(.head_sha)"') || runs "GitHub did not list the runs of the main branch"

# The newest one with the same files decides. When it failed or has not finished, such as while someone runs it again, this check runs.
while read -r run commit; do
  [ -n "$run" ] || continue
  [[ "$run" =~ ^[0-9]+$ && "$commit" =~ ^[0-9a-f]{40}$ ]] || runs "GitHub's list cannot be read"
  git fetch --quiet --depth=1 --no-tags origin "$commit" </dev/null || runs "an earlier commit cannot be read"
  git diff --quiet --no-ext-diff "$commit" HEAD -- "${files[@]}"
  case $? in 0) ;; 1) continue ;; *) runs "the files cannot be compared" ;; esac
  jobs=$(ask "actions/runs/$run/jobs?per_page=100" '.jobs[] | "\(.status) \(.conclusion) \(.html_url) \(.name)"' </dev/null) || runs "GitHub did not say how the earlier run went"
  found=""
  while read -r status conclusion url what; do
    [ "$what" = "$name" ] && { found=1; break; }
  done <<<"$jobs"
  [ -n "$found" ] || runs "the earlier run did not have this check"
  [ "$status" = completed ] || runs "these files are being tested on the main branch right now"
  [ "$conclusion" = success ] && [[ "$url" = https://* ]] || runs "it did not pass the last time these files were tested on the main branch"
  echo "Did not run again. Every file this check reads is the same as in [the run that passed on the main branch]($url)." | tee -a "$GITHUB_STEP_SUMMARY"
  echo "::notice title=Passed on the main branch with the same files::$url"
  echo "skip=true" >>"$GITHUB_OUTPUT"
  exit 0
done <<<"$past"
runs "these files have not passed on the main branch this week"
