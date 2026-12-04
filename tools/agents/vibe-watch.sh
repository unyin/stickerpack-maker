#!/bin/bash
# Watchdog for headless Vibe runs started by tools/agents/run-vibe-task.sh. Polls every
# INTERVAL seconds and prints one line per event; nothing is printed while all is well,
# except a STATUS line for each worktree every 10 polls (20 minutes at the default).
#
# Usage: vibe-watch.sh <worktree> [<worktree> ...]
#   Each <worktree> is a worktree path given to run-vibe-task.sh.
# Env (all optional):
#   AGENT_RUNS_DIR   same variable as for run-vibe-task.sh; the pid file of each run is
#                    read from $AGENT_RUNS_DIR/<worktree name>/vibe.pid
#   AGENT_BASE_REF   the branch the commit count starts from (default: origin/main)
#   STALL_AFTER      seconds without a file change in the run's session folder before
#                    STALL (default: 900)
#   INTERVAL         seconds between polls (default: 120)
#   VIBE_HOME        Vibe's state folder (default: ~/.vibe)
# Events:
#   EXIT <wt>     the run's process is gone (a retry may follow), with the worktree's
#                 commit and changed-file counts; printed once per exit
#   STALL <wt>    no file of the run's session folder changed for STALL_AFTER seconds;
#                 printed once per stall
#   ERROR <wt>    the session journal holds more model-completion failures than before
#   STATUS <wt>   commits since AGENT_BASE_REF, and changed files in the worktree
#   VIBE-LOG      new WARN or ERROR lines of Vibe's own log ($VIBE_HOME/logs/vibe-rs.log)
#
# Rules encoded here:
# - A run is found through the pid that run-vibe-task.sh captured (vibe.pid) and
#   `kill -0`, never through a command-line pattern: never wait on a `pgrep -f`
#   condition, since the pattern matches the waiting shell itself and the wait never ends.
# - Stalls are measured with `find -newer` against a marker file, not with `stat` or
#   `find -printf`: those differ between macOS and Linux.
#
# Portable: stock bash 3.2 (macOS) and bash 5 (Linux): no associative arrays.

[ $# -ge 1 ] || { echo "usage: vibe-watch.sh <worktree> [<worktree> ...]" >&2; exit 2; }

STALL_AFTER=${STALL_AFTER:-900}
INTERVAL=${INTERVAL:-120}
AGENT_BASE_REF=${AGENT_BASE_REF:-origin/main}
VIBE_HOME=${VIBE_HOME:-$HOME/.vibe}
session_root=$VIBE_HOME/logs/session/unified
vibe_log=$VIBE_HOME/logs/vibe-rs.log
runs=${AGENT_RUNS_DIR:-${TMPDIR:-/tmp}/spm-agent-runs}

# Absolute worktree paths, as positional parameters (an indexed list, bash 3.2 safe).
args=()
for wt in "$@"; do
  [ -d "$wt" ] || { echo "vibe-watch: no such worktree: $wt" >&2; exit 2; }
  args+=("$(cd "$wt" && pwd)")
done
set -- "${args[@]}"

# $1 = a pid. Prints "alive" when a process with that pid exists.
alive() {
  [ -n "$1" ] && kill -0 "$1" 2>/dev/null && echo alive
}

# $1 = absolute worktree path. Prints the folder of the newest Vibe session whose
# working directory is that worktree, or nothing.
newest_session() {
  matches=$(grep -l -F "\"$1\"" "$session_root"/*/meta.json 2>/dev/null)
  [ -n "$matches" ] || return 0
  newest=""
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    if [ -z "$newest" ] || [ -n "$(find "$m" -newer "$newest" -print 2>/dev/null)" ]; then
      newest=$m
    fi
  done <<EOF
$matches
EOF
  dirname "$newest"
}

# Per worktree state, by index (no associative arrays): the marker file, the last
# completion-failure count, and flags that keep an event from printing twice.
tick=0
log_lines=0
[ -f "$vibe_log" ] && log_lines=$(wc -l < "$vibe_log" | tr -d ' ')
# The markers live in a private folder of this run, removed when the watch ends.
mdir=$(mktemp -d "${TMPDIR:-/tmp}/vibe-watch.XXXXXX") || exit 2
trap 'rm -rf "$mdir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
now0=$(date +%s)
for i in $(seq 1 $#); do
  eval "marker_$i=\$mdir/$i.marker"
  eval "failures_$i=0 last_$i=$now0"
  eval "seen_exit_$i= seen_stall_$i="
done

while :; do
  i=0
  for wt in "$@"; do
    i=$((i + 1))
    eval "marker=\$marker_$i"

    pid=$(cat "$runs/$(basename "$wt")/vibe.pid" 2>/dev/null)
    if [ -z "$(alive "$pid")" ]; then
      if eval "[ -z \"\$seen_exit_$i\" ]"; then
        commits=$(git -C "$wt" rev-list --count "$AGENT_BASE_REF"..HEAD 2>/dev/null)
        dirty=$(git -C "$wt" status --short 2>/dev/null | wc -l | tr -d ' ')
        echo "EXIT $(basename "$wt"): run not running (pid ${pid:-none}; a retry may follow); commits ${commits:-n/a}, changed files ${dirty:-n/a}"
        eval "seen_exit_$i=1"
      fi
      continue
    fi
    eval "seen_exit_$i="

    sess=$(newest_session "$wt")
    [ -n "$sess" ] || continue

    # Activity: any file of the session folder newer than the marker file. The marker is
    # created on the first poll, so a stall is noticed at the earliest STALL_AFTER
    # seconds after the watch of that run starts.
    # marker and last hold per-worktree values set through eval below, which shellcheck
    # cannot follow.
    now=$(date +%s)
    # shellcheck disable=SC2154
    [ -f "$marker" ] || { touch "$marker"; eval "last_$i=$now"; }
    if [ -n "$(find "$sess" -type f -newer "$marker" -print 2>/dev/null | head -1)" ]; then
      touch "$marker"
      eval "last_$i=$now"
      eval "seen_stall_$i="
    else
      eval "last=\$last_$i"
      # shellcheck disable=SC2154
      if [ $((now - last)) -ge "$STALL_AFTER" ] && eval "[ -z \"\$seen_stall_$i\" ]"; then
        echo "STALL $(basename "$wt"): no session activity for $((now - last)) s"
        eval "seen_stall_$i=1"
      fi
    fi

    n=$(cat "$sess"/journal/*.jsonl 2>/dev/null | grep -c -F '"type":"completion_failed"')
    eval "last=\$failures_$i"
    if [ "${n:-0}" -gt "$last" ]; then
      echo "ERROR $(basename "$wt"): $n model-completion failures (was $last)"
      eval "failures_$i=\${n:-0}"
    fi
  done

  tick=$((tick + 1))
  if [ $((tick % 10)) -eq 0 ]; then
    for wt in "$@"; do
      commits=$(git -C "$wt" rev-list --count "$AGENT_BASE_REF"..HEAD 2>/dev/null)
      dirty=$(git -C "$wt" status --short 2>/dev/null | wc -l | tr -d ' ')
      echo "STATUS $(basename "$wt"): commits ${commits:-n/a}, changed files ${dirty:-n/a}"
    done
  fi

  if [ -f "$vibe_log" ]; then
    now=$(wc -l < "$vibe_log" | tr -d ' ')
    if [ "$now" -gt "$log_lines" ]; then
      tail -n +$((log_lines + 1)) "$vibe_log" |
        grep -E 'WARN|ERROR' | grep -v -F 'is not trusted' | cut -c1-200 | sed 's/^/VIBE-LOG /'
    fi
    log_lines=$now
  fi

  sleep "$INTERVAL"
done
