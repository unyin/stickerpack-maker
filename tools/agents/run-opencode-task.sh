#!/bin/bash
# Run a brief in a headless OpenCode session, with a time limit and a hang check.
# It runs: opencode run -m <provider/model[#variant]> --auto --archived --title <tag> "<prompt>"
# from inside the worktree, and logs the session's output to a file.
#
# Usage: run-opencode-task.sh <worktree> <brief> <tag> [provider/model[#variant]]
#   <worktree>    the git worktree the agent works in (the session starts there)
#   <brief>       the brief file. The prompt tells the agent to read it, and every file
#                 it names, and to follow it exactly.
#   <tag>         a label for this run: the session title and the file names
#   model         e.g. mistral/deepseek-v4-1-flash-1017#high; or set OPENCODE_MODEL
# Env (all optional but the model):
#   OPENCODE_MODEL     the model, when it is not given as the 4th argument (which wins)
#   OPENCODE_BIN       the OpenCode executable (default: opencode)
#   AGENT_RUNS_DIR     where runs write (default: $TMPDIR/spm-agent-runs, else /tmp/spm-agent-runs)
#   TIMEOUT            seconds before the run is stopped, however busy it looks (default: 14400)
#   HANG_AFTER         seconds without CPU use AND without a file change in the worktree
#                      before the run counts as hung and is stopped (default: 900)
#   CHECK_INTERVAL     seconds between two hang checks (default: 60)
# Output, under $AGENT_RUNS_DIR/<worktree name>/:
#   opencode-<tag>.log      the session's output. OpenCode writes it only at the end,
#                           so it stays empty while the run goes on: its size and time
#                           say nothing about the run, and are never used as a signal.
#   opencode-<tag>.status   this script's own lines: start, periodic progress, the end
#   opencode.pid            pid of the running session's shell; removed at the end
# Exit status: the session's own; 124 when TIMEOUT stopped it; 123 when it was hung;
#              2 for a usage error; 130 or 143 when this script was interrupted or terminated.
#
# How a hang is told from work: by the process tree's CPU time and by file changes.
# - CPU: `ps -o time=` for the session's process and every process below it (the tools
#   it runs), read the same way on macOS and Linux. For each process the largest CPU time
#   it has shown is kept, so a process that exits does not lower the total.
# - Files: `find -newer` against a marker file, over the worktree, skipping node_modules.
# - Neither has moved for HANG_AFTER seconds: hung.
#
# Rules encoded here:
# - The run is followed and stopped through pids this script captured. Never look for it
#   with `pgrep -f` or `pkill -f`: the pattern also matches the shell that runs the search.
# - The route this replaces, OpenCode on the Windows host reaching WSL worktrees through
#   UNC paths and wsl.exe, ends with that Windows machine. Run this script natively on
#   the machine that holds the worktree.
#
# Portable: stock bash 3.2 (macOS) and bash 5 (Linux). macOS has no `timeout` command,
# so the time limit is this script's own loop.

usage() {
  # The leading comment block, up to the first line that is not a comment.
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0" >&2
  exit 2
}

[ $# -ge 3 ] && [ $# -le 4 ] || usage
wt=$1
brief=$2
tag=$3
model=${4:-${OPENCODE_MODEL:-}}
[ -n "$model" ] || { echo "run-opencode-task: no model: give provider/model[#variant] as the 4th argument or set OPENCODE_MODEL" >&2; usage; }
[ -d "$wt" ] || { echo "run-opencode-task: no such worktree: $wt" >&2; exit 2; }
wt=$(cd "$wt" && pwd) || exit 2
[ -f "$brief" ] || { echo "run-opencode-task: no such brief: $brief" >&2; exit 2; }
brief=$(cd "$(dirname "$brief")" && pwd)/$(basename "$brief") || exit 2

OPENCODE_BIN=${OPENCODE_BIN:-opencode}
TIMEOUT=${TIMEOUT:-14400}
HANG_AFTER=${HANG_AFTER:-900}
CHECK_INTERVAL=${CHECK_INTERVAL:-60}
command -v "$OPENCODE_BIN" > /dev/null 2>&1 || { echo "run-opencode-task: $OPENCODE_BIN not found on PATH" >&2; exit 2; }

runs=${AGENT_RUNS_DIR:-${TMPDIR:-/tmp}/spm-agent-runs}
out_root="$runs/$(basename "$wt")"
log="$out_root/opencode-$tag.log"
status_file="$out_root/opencode-$tag.status"
pidfile="$out_root/opencode.pid"
rcfile="$out_root/opencode-$tag.rc"
cpu_state="$out_root/opencode-$tag.cpu"
marker="$out_root/opencode-$tag.marker"
mkdir -p "$out_root" || { echo "run-opencode-task: cannot create $out_root" >&2; exit 2; }

say() {
  echo "run-opencode-task: $*" | tee -a "$status_file"
}

# $1 = a pid. Prints it and every process below it, the deepest generation first, so
# that a killed parent cannot hand its children to another parent on the way out.
tree_pids() {
  ps -eo pid=,ppid= | awk -v root="$1" '
    { kids[$2] = kids[$2] " " $1 }
    END {
      q[1] = root; head = 1; tail = 1
      while (head <= tail) {
        n = split(kids[q[head]], k, " ")
        for (j = 1; j <= n; j++) q[++tail] = k[j]
        head++
      }
      for (j = tail; j >= 1; j--) print q[j]
    }'
}

# $1 = the pid of the run. Prints the CPU seconds of its process tree. For each pid the
# largest CPU time seen so far is kept in the state file. (A pid that the system hands
# to a new process later in the run inherits the old entry, which can only make the run
# look more active, never less.)
tree_cpu() {
  info=""
  for p in $(tree_pids "$1"); do
    info="$info$p $(ps -o time= -p "$p" 2>/dev/null)
"
  done
  printf '%s' "$info" | awk -v old="$cpu_state" -v new="$cpu_state.new" '
    function secs(t,   a, n, s) {
      n = split(t, a, /[-:]/)
      s = a[n] + 0
      if (n > 1) s += a[n - 1] * 60
      if (n > 2) s += a[n - 2] * 3600
      if (n > 3) s += a[n - 3] * 86400
      return s
    }
    FILENAME == old { if (NF == 2) best[$1] = $2 + 0; next }
    { t = secs($2); if (t > best[$1]) best[$1] = t; live[$1] = 1 }
    END {
      total = 0
      for (p in live) { total += best[p]; print p, best[p] > new }
      printf "%d\n", total
    }' "$cpu_state" -
  mv "$cpu_state.new" "$cpu_state"
}

kill_tree() {
  # The lists are split on purpose: one pid per word.
  pids=$(tree_pids "$1")
  # shellcheck disable=SC2086
  [ -n "$pids" ] && kill -TERM $pids 2>/dev/null
  sleep 5
  left=$(tree_pids "$1")
  # shellcheck disable=SC2086
  [ -n "$left" ] && kill -KILL $left 2>/dev/null
  wait "$1" 2>/dev/null
}

# Runs from the traps below.
# shellcheck disable=SC2329
on_signal() {
  # $1 = exit status
  say "interrupted; stopping the run"
  kill_tree "$pid"
  rm -f "$pidfile"
  exit "$1"
}

stop_run() {
  # $1 = exit status, $2 = reason
  say "$2; stopping it"
  kill_tree "$pid"
  rm -f "$pidfile"
  exit "$1"
}

cd "$wt" || exit 2
msg="Read the brief file $brief and every file it tells you to read first, and follow it exactly."
rm -f "$rcfile" "$cpu_state" "$marker"
: > "$cpu_state"

# The subshell runs the session and records its exit status in a file: that file is how
# the loop below learns that the session has ended (a finished background process still
# answers `kill -0` until it is waited for).
( "$OPENCODE_BIN" run -m "$model" --auto --archived --title "$tag" "$msg" > "$log" 2>&1; echo $? > "$rcfile" ) &
pid=$!
echo "$pid" > "$pidfile"
trap 'on_signal 130' INT
trap 'on_signal 143' TERM

say "started in $wt: model $model, time limit ${TIMEOUT}s, hung after ${HANG_AFTER}s without CPU use or file changes"
say "log: $log"
started=$(date +%s)
last_activity=$started
checks=0
cpu=$(tree_cpu "$pid")
touch "$marker"

while [ ! -s "$rcfile" ]; do
  sleep "$CHECK_INTERVAL"
  now=$(date +%s)

  new_cpu=$(tree_cpu "$pid")
  moved=""
  [ "$new_cpu" -gt "$cpu" ] && moved="CPU"
  if [ -z "$moved" ] && [ -n "$(find . -name node_modules -prune -o -type f -newer "$marker" -print 2>/dev/null | head -1)" ]; then
    moved="file changes"
  fi
  if [ -n "$moved" ]; then
    last_activity=$now
    touch "$marker"
  fi
  cpu=$new_cpu

  checks=$((checks + 1))
  if [ $((checks % 15)) -eq 0 ]; then
    say "still running: $(((now - started) / 60)) min, CPU time ${cpu}s, last activity ($moved) $((now - last_activity))s ago"
  fi
  [ $((now - last_activity)) -ge "$HANG_AFTER" ] && stop_run 123 "hung: no CPU use and no file change for $((now - last_activity))s"
  [ $((now - started)) -ge "$TIMEOUT" ] && stop_run 124 "time limit of ${TIMEOUT}s reached"
done

wait "$pid" 2>/dev/null
rm -f "$pidfile"
rc=$(cat "$rcfile" 2>/dev/null)
say "finished: exit ${rc:-unknown} after $(( ($(date +%s) - started) / 60 )) min"
exit "${rc:-1}"
