#!/bin/bash
# Tests what decides that a check may be skipped. Needs Git and nothing else: bash .github/actions/passed/test.sh
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bad=0
is() { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAILED: $1. Wanted '$3', got '$2'."; bad=1; fi; }

# Which checks run again after a change, from the lists in the workflow itself.
unless() { awk -v job="  $1:" '$0 == job {on = 1; next} on && /^  [a-z]+:$/ {exit} on && /unless: \|/ {list = 1; next} list && /^      - / {exit} list {sub(/^ +/, ""); print}' "$root/.github/workflows/checks.yml"; }
declare -A lists
for job in code server compose; do lists[$job]=$(unless $job); done
lists[browser]=$(unless browser | sed "s#^\\\${{.*#server/**#")
lists[browser-server]=$(unless browser | grep -v '^\${{')
checks="code server compose browser browser-server"
# The same comparison the script makes, between the last commit and the index.
patterns() { files=(.); while IFS= read -r line; do [ -n "$line" ] && files+=(":(top,exclude,glob)$line"); done <<<"${lists[$1]}"; }
export GIT_INDEX_FILE=$tmp/index
start() { git -C "$root" read-tree HEAD; }
start
again() { local c out=""; for c in $checks; do patterns "$c"; git -C "$root" diff --cached --quiet HEAD -- "${files[@]}" || out="$out $c"; done; echo "${out# }"; start; }
is "nothing changed: nothing runs" "$(again)" ""
other=$(git -C "$root" rev-parse HEAD:LICENSE)
change() { git -C "$root" update-index --add --cacheinfo "100644,$other,$1"; }
after() { change "$1"; is "a change to $1 runs: ${2:-nothing}" "$(again)" "$2"; }

everything="code server compose browser browser-server" app="code compose browser browser-server" tests="code browser browser-server"
after .github/workflows/checks.yml "$everything"
after .github/actions/passed/passed.sh "$everything"
after .gitattributes "$everything"
after contracts/rules.json "$everything"
after a-new-folder/file.txt "$everything"
for f in package.json package-lock.json tsconfig.json vite.config.ts index.html public/icon.png src/ui/Frame.tsx src/remote/saver.test.ts; do after $f "$app"; done
for f in playwright.config.ts e2e/helpers.ts e2e/server/words.spec.ts scripts/a-new-script.ts; do after $f "$tests"; done
for f in server/uv.lock server/pyproject.toml server/Dockerfile server/household/tasks.py server/tests/test_tasks.py server/README.md; do after $f "server compose browser-server"; done
after deploy/compose.yml compose
for f in README.md docs/HOUSEHOLD-ALPHA.md; do after $f ""; done
# Renamed, with the same content in the same place.
entry=$(git -C "$root" ls-files --stage src/ui/Frame.tsx); entry=${entry#* }
git -C "$root" update-index --force-remove src/ui/Frame.tsx
git -C "$root" update-index --add --cacheinfo "100644,${entry%% *},src/ui/Framf.tsx"
is "a renamed file runs: $app" "$(again)" "$app"
unset GIT_INDEX_FILE

# When an earlier pass is believed. A pretend GitHub answers, and a repository with a few commits stands in for this one.
g() { git -C "$tmp/origin" -c user.name=Test -c user.email=test@example.test "$@"; }
git init -q "$tmp/origin"
g config uploadpack.allowAnySHA1InWant true
mkdir "$tmp/origin/docs"
echo one >"$tmp/origin/code.txt"; echo one >"$tmp/origin/docs/a.md"; g add .; g commit -q -m old; other=$(g rev-parse HEAD)
echo two >"$tmp/origin/code.txt"; g commit -q -am past; same=$(g rev-parse HEAD)
echo two >"$tmp/origin/docs/a.md"; g commit -q -am now
git clone -q --depth=1 "file://$tmp/origin" "$tmp/work" 2>/dev/null
mkdir "$tmp/bin"
cat >"$tmp/bin/gh" <<'GH'
#!/bin/bash
[ -n "${DOWN:-}" ] && [[ "$2" == *$DOWN* ]] && exit 1
case "$2" in
  repos/me/it/actions/jobs/9) echo "$ME" ;;
  "repos/me/it/actions/workflows/checks.yml/runs?branch=main&event=push&created=%3E%3D20"*)
    since=${2#*%3E%3D}; age=$(($(date +%s) - $(date -d "${since%%&*}" +%s)))
    [ $age -ge 604700 ] && [ $age -le 605400 ] && printf '%b' "$RUNS" ;;
  repos/me/it/actions/runs/72/jobs*) printf '%b' "$NEWER" ;;
  repos/me/it/actions/runs/71/jobs*) printf '%b' "$OLDER" ;;
  *) exit 1 ;;
esac
GH
cat >"$tmp/bin/git" <<GIT
#!/bin/bash
[ -n "\${BROKEN:-}" ] && [ "\$1" = diff ] && exit 128
exec "$(command -v git)" "\$@"
GIT
chmod +x "$tmp/bin/gh" "$tmp/bin/git"
job() { echo "$1 $2 https://example.test/runs/$3/job/7 ${4:-Browser tests (webkit)}\n"; }
# Each argument changes one thing about a pass that would be believed.
try() {
  local what=$1 want=$2; shift 2
  : >"$tmp/out"; : >"$tmp/sum"
  env PATH="$tmp/bin:$PATH" GITHUB_WORKSPACE="$tmp/work" GITHUB_OUTPUT="$tmp/out" GITHUB_STEP_SUMMARY="$tmp/sum" GITHUB_REPOSITORY=me/it GITHUB_WORKFLOW_REF=me/it/.github/workflows/checks.yml@refs/pull/1/merge \
    GITHUB_EVENT_NAME=pull_request GITHUB_RUN_ATTEMPT=1 JOB=9 UNLESS='docs/**' ME="Browser tests (webkit)" RUNS="72 $same\n" NEWER="$(job completed failure 72 'Browser tests (firefox)')$(job completed success 72)" OLDER="$(job completed success 71)" "$@" \
    bash "$here/passed.sh" >"$tmp/said" 2>&1
  is "$what: exit" $? 0
  if [ "$want" = false ]; then is "$what" "$(cat "$tmp/out")" "skip=false"; return; fi
  is "$what" "$(cat "$tmp/out")" "skip=true"
  is "  it links to the job that passed" "$(grep -c "(https://example.test/runs/$want/job/7)" "$tmp/sum")" 1
}
two="RUNS=72 $same\n71 $same\n"
try "it passed on the main branch with the same files" 72
try "the newest pass counts" 72 "$two"
try "a newer run had other files" 71 "RUNS=72 $other\n71 $same\n"
try "a newer run is not finished, or runs again after a failure" false "$two" "NEWER=$(job in_progress null 72)"
try "it failed since with the same files" false "$two" "NEWER=$(job completed failure 72)"
try "it was canceled since" false "$two" "NEWER=$(job completed cancelled 72)"
try "it was skipped since" false "$two" "NEWER=$(job completed skipped 72)"
try "the newer run did not have this check" false "$two" "NEWER=$(job completed success 72 'Browser tests (firefox)')"
try "the only run is not finished" false "NEWER=$(job in_progress null 72)"
try "a push to the main branch" false GITHUB_EVENT_NAME=push
try "a run started by hand" false GITHUB_EVENT_NAME=workflow_dispatch
try "an event nobody named" false GITHUB_EVENT_NAME=
try "someone asks for it again" false GITHUB_RUN_ATTEMPT=2
try "no earlier run" false RUNS=
try "only runs with other files" false "RUNS=72 $other\n"
try "a list that cannot be read" false "RUNS=<html>\n"
try "a commit that is gone" false "RUNS=72 0123456789012345678901234567890123456789\n"
try "Git cannot compare" false BROKEN=1
try "a job without an address" false "NEWER=completed success null Browser tests (webkit)\n"
try "GitHub does not answer about this job" false DOWN=/jobs/9
try "GitHub does not list the runs" false DOWN=/workflows/
try "GitHub does not answer about the run" false DOWN=/runs/72/
try "GitHub answers with nothing about the run" false NEWER=
try "this check has no name" false ME=
try "no job number" false JOB=
try "a workflow nobody named" false GITHUB_WORKFLOW_REF=
try "a check that reads nothing" false "UNLESS=**"
[ $bad = 0 ] && echo "All passed."
exit $bad
