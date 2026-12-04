#!/bin/bash
# Watch the CI checks of a GitHub pull request: print each check as soon as it has
# finished, then print "ALL CHECKS DONE" and exit. Needs neither jq nor `gh --json`:
# it reads the tab-separated table that `gh pr checks <n>` prints.
#
# Usage: pr-checks.sh <pr-number>
#   Run it inside a checkout of the repo, so that gh knows which repository the
#   number belongs to.
# Env (both optional):
#   POLL       seconds between two polls (default: 60). The first poll waits half of
#              it, so that the checks have had time to be registered.
#   MAX_POLLS  stop after this many polls (default: 0 = until all checks are done)
#   MAX_GH_ERRORS  stop after this many consecutive polls in which gh itself failed with
#              no table (a permanent error: unknown PR, expired login, no network);
#              gh's message is printed (default: 5)
# Output: "<check name>: <state>" for each check the moment it is no longer pending,
#         a warning (with gh's own error line, when it printed one) when there are no
#         checks at all yet, then "ALL CHECKS DONE" and a
#         summary line. A check that is run again prints again when it finishes again.
# Exit status: 0 when every check passed or was skipped; 1 when at least one did not;
#              2 for a usage error; 3 when MAX_POLLS stopped the watch early;
#              4 when gh failed MAX_GH_ERRORS polls in a row.
#
# Portable: stock bash 3.2 (macOS) and bash 5 (Linux).

[ $# -eq 1 ] || { echo "usage: pr-checks.sh <pr-number>   (run inside a checkout of the repo)" >&2; exit 2; }
pr=$1
POLL=${POLL:-60}
MAX_POLLS=${MAX_POLLS:-0}
MAX_GH_ERRORS=${MAX_GH_ERRORS:-5}
command -v gh > /dev/null 2>&1 || { echo "pr-checks: gh not found on PATH" >&2; exit 2; }

# The same byte order for sort and comm, whatever the machine's locale is.
export LC_ALL=C
# gh's own errors (an unknown number, a login that expired) go to stderr; keep them.
errfile=$(mktemp "${TMPDIR:-/tmp}/pr-checks.XXXXXX") || exit 2
trap 'rm -f "$errfile"' EXIT

prev=""
last_warning=""
polls=0
gh_errors=0
sleep $((POLL / 2))
while :; do
  # gh exits non-zero while checks are pending or failing; its table is what matters here.
  s=$(gh pr checks "$pr" 2>"$errfile")
  gh_rc=$?
  total=$(printf '%s\n' "$s" | awk -F'\t' 'NF >= 2 { n++ } END { print n + 0 }')
  if [ "$total" -eq 0 ] && [ "$gh_rc" -ne 0 ] && [ -s "$errfile" ] && ! grep -q -i "no checks" "$errfile"; then
    gh_errors=$((gh_errors + 1))
    if [ "$gh_errors" -ge "$MAX_GH_ERRORS" ]; then
      echo "pr-checks: gh failed $gh_errors times in a row: $(head -1 "$errfile")" >&2
      exit 4
    fi
  else
    gh_errors=0
  fi
  if [ "$total" -eq 0 ]; then
    warning=$(printf '%s\n' "$s" | head -1)
    [ -n "$warning" ] || warning=$(head -1 "$errfile")
    [ -n "$warning" ] || warning="gh pr checks returned nothing"
    warning="WARN: no checks reported yet for PR $pr ($warning)"
    if [ "$warning" != "$last_warning" ]; then
      echo "$warning"
      last_warning=$warning
    fi
  else
    last_warning=""
    finished=$(printf '%s\n' "$s" | awk -F'\t' 'NF >= 2 && $2 != "pending" { print $1 ": " $2 }' | sort)
    pending=$(printf '%s\n' "$s" | awk -F'\t' 'NF >= 2 && $2 == "pending" { n++ } END { print n + 0 }')
    comm -13 <(printf '%s\n' "$prev") <(printf '%s\n' "$finished")
    prev=$finished
    if [ "$pending" -eq 0 ]; then
      echo "ALL CHECKS DONE"
      good=$(printf '%s\n' "$s" | awk -F'\t' 'NF >= 2 && ($2 == "pass" || $2 == "skipping") { n++ } END { print n + 0 }')
      bad=$(printf '%s\n' "$s" | awk -F'\t' 'NF >= 2 && $2 != "pending" && $2 != "pass" && $2 != "skipping" { n++ } END { print n + 0 }')
      echo "$good of $total checks passed"
      if [ "$bad" -eq 0 ]; then exit 0; fi
      exit 1
    fi
  fi

  polls=$((polls + 1))
  if [ "$MAX_POLLS" -gt 0 ] && [ "$polls" -ge "$MAX_POLLS" ]; then
    echo "stopped after $polls poll(s), before all checks were done"
    exit 3
  fi
  sleep "$POLL"
done
