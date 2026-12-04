#!/bin/bash
# Run a brief in a fresh headless Vibe session. When a session ends with Mistral's
# `infrastructure_failure`, start a FRESH session that continues from the worktree state,
# up to MAX_ATTEMPTS times, RETRY_WAIT seconds apart. Any other outcome ends the script.
#
# Usage: run-vibe-task.sh <worktree> <brief> <tag>
#   <worktree>   the git worktree the agent works in (Vibe's --workdir)
#   <brief>      the brief file. The first prompt tells the agent to read it, and every
#                file it names, and to follow it exactly.
#   <tag>        a label for this run: it names the output folder and the logs
# Env (all optional):
#   AGENT_RUNS_DIR    where runs write (default: $TMPDIR/spm-agent-runs, else /tmp/spm-agent-runs)
#   MAIN_CHECKOUT     the main checkout, added with --add-dir (for the tracker, Trekker,
#                     which must run from the main checkout, never from a worktree)
#   EXTRA_DIRS        more directories added with --add-dir, separated by colons (':'),
#                     so that paths with spaces work
#   VIBE_CONTINUE_PROMPT  the prompt of a retry session after an infrastructure failure
#                     (default: continue the brief, checking git status and git diff first,
#                     and follow the brief's own instructions about commits)
#   AGENT_BASE_REF    the branch the "commits since" count starts from (default: origin/main)
#   VIBE_BIN          the Vibe executable (default: vibe)
#   VIBE_MODEL        default: zai-glm-5-3
#   VIBE_THINKING     default: high
#   VIBE_TIME_LIMIT   seconds per attempt (default: 14400)
#   VIBE_MAX_PRICE    default: 60
#   MAX_ATTEMPTS      default: 8
#   RETRY_WAIT        seconds between attempts (default: 90)
# Output, under $AGENT_RUNS_DIR/<worktree name>/:
#   vibe-out-<tag>/export.json   Vibe's export of the latest attempt (holds the outcome)
#   run-<tag>-<n>.log            the console output of attempt n
#   vibe.pid                     pid of the running attempt; removed when it ends
# Exit status: the last attempt's exit status, or 1 after MAX_ATTEMPTS infrastructure failures.
#
# Rules encoded here:
# - A retry is a FRESH session with a "continue" prompt, never `--resume`: Vibe's
#   `--resume` cannot set `--thinking` (it is not saved with the session), so a resumed
#   run would silently drop the thinking level.
# - The attempt's pid is captured in vibe.pid, for tools/agents/vibe-watch.sh and for
#   stopping a run. Never find the process with `pgrep -f` or `pkill -f`: the pattern
#   also matches the shell that runs the search.
#
# Portable: stock bash 3.2 (macOS) and bash 5 (Linux). No python, no jq: the outcome is
# read from export.json with sed.

usage() {
  # The leading comment block, up to the first line that is not a comment.
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0" >&2
  exit 2
}

[ $# -eq 3 ] || usage
wt=$1
brief=$2
tag=$3
[ -d "$wt" ] || { echo "run-vibe-task: no such worktree: $wt" >&2; exit 2; }
wt=$(cd "$wt" && pwd) || exit 2
[ -f "$brief" ] || { echo "run-vibe-task: no such brief: $brief" >&2; exit 2; }
brief=$(cd "$(dirname "$brief")" && pwd)/$(basename "$brief") || exit 2

VIBE_BIN=${VIBE_BIN:-vibe}
VIBE_MODEL=${VIBE_MODEL:-zai-glm-5-3}
VIBE_THINKING=${VIBE_THINKING:-high}
VIBE_TIME_LIMIT=${VIBE_TIME_LIMIT:-14400}
VIBE_MAX_PRICE=${VIBE_MAX_PRICE:-60}
MAX_ATTEMPTS=${MAX_ATTEMPTS:-8}
RETRY_WAIT=${RETRY_WAIT:-90}
AGENT_BASE_REF=${AGENT_BASE_REF:-origin/main}

command -v "$VIBE_BIN" > /dev/null 2>&1 || { echo "run-vibe-task: $VIBE_BIN not found on PATH" >&2; exit 2; }

runs=${AGENT_RUNS_DIR:-${TMPDIR:-/tmp}/spm-agent-runs}
out_root="$runs/$(basename "$wt")"
out="$out_root/vibe-out-$tag"
pidfile="$out_root/vibe.pid"
mkdir -p "$out" || { echo "run-vibe-task: cannot create $out" >&2; exit 2; }

# Every directory the agent may need beside its worktree: where the brief lives (the
# report is written next to it), where this run writes, then the configured ones.
dirs=("$(dirname "$brief")" "$out_root")
add_dir() {
  if [ -d "$1" ]; then
    dirs+=("$1")
  else
    echo "run-vibe-task: warning: directory to add does not exist, left out: $1" >&2
  fi
}
[ -n "${MAIN_CHECKOUT:-}" ] && add_dir "$MAIN_CHECKOUT"
while IFS= read -r d; do
  [ -n "$d" ] && add_dir "$d"
done <<DIRS_END
$(printf '%s\n' "${EXTRA_DIRS:-}" | tr ':' '\n')
DIRS_END

msg="Read the brief file $brief and every file it tells you to read first, and follow it exactly."
continue_msg=${VIBE_CONTINUE_PROMPT:-"You continue a task an earlier agent started; a Mistral API error cut it off. Read the brief file $brief and every file it tells you to read, then check git status and git diff in $wt to see what is already done, and carry on with the remaining items, the verification and the report. Follow the brief's own instructions about commits."}

cd "$wt" || exit 2
i=1
while :; do
  opts=(-p "$msg" --model "$VIBE_MODEL" --thinking "$VIBE_THINKING" --auto-approve --trust --workdir "$wt")
  for d in "${dirs[@]}"; do
    opts+=(--add-dir "$d")
  done
  opts+=(--time-limit "$VIBE_TIME_LIMIT" --max-price "$VIBE_MAX_PRICE" --output text --output-dir "$out")

  log="$out_root/run-$tag-$i.log"
  # sh writes its own pid, then becomes vibe: so vibe.pid holds vibe's real pid and the
  # run stays in the foreground (Ctrl-C reaches it as before).
  sh -c 'echo $$ > "$1"; shift; exec "$@"' sh "$pidfile" "$VIBE_BIN" "${opts[@]}" > "$log" 2>&1
  rc=$?
  rm -f "$pidfile"

  outcome=$(sed -n 's/.*"outcome"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$out/export.json" 2>/dev/null | head -1)
  commits=$(git rev-list --count "$AGENT_BASE_REF"..HEAD 2>/dev/null)
  echo "attempt $i: exit=$rc outcome=${outcome:-unknown} commits=${commits:-n/a} log=$log"
  [ "$outcome" = "infrastructure_failure" ] || exit $rc
  [ "$i" -lt "$MAX_ATTEMPTS" ] || break
  msg=$continue_msg
  i=$((i + 1))
  echo "run-vibe-task: infrastructure failure; a fresh session continues in $RETRY_WAIT s"
  sleep "$RETRY_WAIT"
done
echo "run-vibe-task: gave up after $MAX_ATTEMPTS attempts"
exit 1
