#!/bin/bash
# Run the Playwright e2e suite in ONE worktree. This is the only way to run e2e in a
# worktree: never type `bun run e2e` or a direct `bun test ... *.e2e.ts` yourself.
#
# Usage: e2e-worktree.sh <worktree> [port] [file ...]
#   <worktree>   path of the worktree (or checkout) to test
#   port         dev-server port, only when the argument is all digits. Default: $E2E_PORT,
#                else 5295. Give worktrees that run in parallel different ports.
#   file ...     e2e files to run, e.g. tests/e2e/hmr.e2e.ts. None = the whole suite.
#                A bare path gets the "./" prefix that bun 1.4.5 needs. An absolute path
#                is accepted when it lies inside <worktree>; any other is refused.
#                <worktree> is taken from `pwd` (logical path), so an absolute path in
#                physical form (e.g. /private/var/... on macOS) is refused as outside it.
#                A relative ../ path is only checked for existing under <worktree>.
# Env:
#   E2E_LOG_DIR          where the full log goes (default: $TMPDIR, else /tmp)
#   E2E_CHROMIUM,        passed on to the harness (tests/e2e/README.md lists them)
#   E2E_LD_LIBRARY_PATH, E2E_SERVER_LOG
#   On macOS, when E2E_CHROMIUM is unset, the newest Playwright headless shell under
#   ${PLAYWRIGHT_BROWSERS_PATH:-~/Library/Caches/ms-playwright}/chromium_headless_shell-*/
#   chrome-headless-shell-mac-*/ is used,
#   and E2E_LD_LIBRARY_PATH is set empty when unset: the Linux libnss3 workaround
#   (apt-get download + dpkg -x, no root) does not exist on macOS, where
#   `bunx playwright-core install chromium-headless-shell` is all it takes.
# Output: the summary lines of the run, and the path of the full log,
#         <E2E_LOG_DIR>/spm-e2e-<worktree name>.out
# Exit status: bun's (0 = every test passed); 2 for a usage error or a run already in progress.
#
# Rules encoded here:
# - ONE e2e run per worktree at a time. Runs share a dev-server pid file
#   (node_modules/.vite-e2e/e2e-server.pid), so a second run would kill the first run's
#   server. The lock is a directory made with `mkdir` (atomic), holding the running script's
#   pid; it refuses a second run. A lock whose pid no longer exists, or a pid-less one
#   older than a minute, is stale: it is renamed away (atomic, one run wins; a run that finds a
#   different pid in what it renamed puts it back and refuses) and remade.
#   A fresh pid-less lock counts as held (its owner may not have written the pid yet).
# - No process is ever looked up by a command-line pattern (no `pgrep -f`, no
#   `ps | grep`): only pids that were captured are used.
#
# - On macOS the run holds `caffeinate -i -w <script pid>` so the Mac cannot idle-sleep mid-run
#   (SPM-122): a sleep freezes Chromium and bun, and the test that straddles it times out
#   (a 58 s and a 152 s sleep were the 58 s and 152 s "timeouts"). It is stopped by pid.
#
# Portable: stock bash 3.2 (macOS) and bash 5 (Linux).

usage() {
  # The leading comment block, up to the first line that is not a comment.
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0" >&2
  exit 2
}

[ $# -ge 1 ] || usage
wt=$1
shift
port=${E2E_PORT:-5295}
if [ $# -ge 1 ]; then
  case $1 in
    '' | *[!0-9]*) ;;
    *) port=$1; shift ;;
  esac
fi
case $port in
  '' | *[!0-9]*) echo "e2e-worktree: '$port' is not a port number" >&2; exit 2 ;;
esac

[ -d "$wt" ] || { echo "e2e-worktree: no such directory: $wt" >&2; exit 2; }
wt=$(cd "$wt" && pwd) || exit 2
[ -f "$wt/tests/e2e/harness/preload.ts" ] || {
  echo "e2e-worktree: $wt is not a checkout of this repo (no tests/e2e/harness/preload.ts)" >&2
  exit 2
}

files=()
for f in "$@"; do
  case $f in
    /*)
      case $f in
        "$wt"/*) f="./${f#"$wt"/}" ;;
        *) echo "e2e-worktree: $f is outside the worktree $wt" >&2; exit 2 ;;
      esac ;;
    ./* | ../*) ;;
    *) f="./$f" ;;
  esac
  [ -f "$wt/$f" ] || { echo "e2e-worktree: no such e2e file in $wt: $f" >&2; exit 2; }
  files+=("$f")
done

case $(uname -s) in
  Darwin)
    if [ -z "$E2E_CHROMIUM" ]; then
      # The glob lists the revision folders in ascending order, so the last match is the newest.
      for shell_bin in "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell; do
        [ -x "$shell_bin" ] && E2E_CHROMIUM=$shell_bin
      done
      [ -n "$E2E_CHROMIUM" ] && echo "e2e-worktree: using $E2E_CHROMIUM"
    fi
    # The harness default only applies when the variable is unset; set it empty on macOS.
    E2E_LD_LIBRARY_PATH=${E2E_LD_LIBRARY_PATH-}
    export E2E_LD_LIBRARY_PATH
    ;;
esac
export E2E_PORT=$port
# An empty value would reach the harness as "" and override its own default, so only
# export a path that was found or given.
[ -n "$E2E_CHROMIUM" ] && export E2E_CHROMIUM

# One run per worktree.
lockdir="$wt/node_modules/.vite-e2e"
mkdir -p "$lockdir" 2>/dev/null || { echo "e2e-worktree: cannot write $lockdir" >&2; exit 2; }
lock="$lockdir/e2e-run.lock.d"
if ! mkdir "$lock" 2>/dev/null; then
  old=$(cat "$lock/pid" 2>/dev/null)
  held=0
  if [ -n "$old" ]; then
    kill -0 "$old" 2>/dev/null && held=1
  else
    # No pid yet: another run may sit between its mkdir and writing the pid, so the
    # lock counts as held unless the directory is older than a minute.
    [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ] || held=1
  fi
  if [ $held -eq 1 ]; then
    echo "e2e-worktree: an e2e run${old:+ (pid $old)} is already in progress in $wt; wait for it to end." >&2
    echo "e2e-worktree: if no such run exists, delete $lock and try again." >&2
    exit 2
  fi
  # Stale lock: take it over. The atomic rename lets only one run win.
  if ! mv "$lock" "$lock.stale.$$" 2>/dev/null; then
    echo "e2e-worktree: an e2e run is already in progress in $wt (it took over the stale lock first)." >&2
    exit 2
  fi
  # A run that took the stale lock over between our read and our rename has written its
  # own pid: we renamed a live lock away, so put it back and refuse.
  # A pid-less lock we renamed must still be over a minute old, or it is a fresh one.
  if [ "$(cat "$lock.stale.$$/pid" 2>/dev/null)" != "$old" ] ||
     { [ -z "$old" ] && [ -z "$(find "$lock.stale.$$" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }; then
    mv "$lock.stale.$$" "$lock" 2>/dev/null
    echo "e2e-worktree: an e2e run is already in progress in $wt (it took over the stale lock first)." >&2
    exit 2
  fi
  rm -rf "$lock.stale.$$"
  mkdir "$lock" 2>/dev/null || { echo "e2e-worktree: an e2e run is already in progress in $wt (it took the lock at the same moment)." >&2; exit 2; }
fi
trap 'rm -rf "$lock"' EXIT
echo $$ > "$lock/pid" 2>/dev/null || { trap - EXIT; echo "e2e-worktree: lost the lock to another run in $wt; try again." >&2; exit 2; }
trap 'exit 130' INT
trap 'exit 143' TERM

# Keep the Mac awake for the life of this script (display sleep is fine, system idle sleep is not).
# caffeinate exits by itself when the script's pid goes away, and the trap stops it by pid too.
caff=
if [ "$(uname -s)" = Darwin ] && command -v caffeinate >/dev/null 2>&1; then
  caffeinate -i -w $$ >/dev/null 2>&1 &
  caff=$!
  trap 'rm -rf "$lock"; [ -n "$caff" ] && kill "$caff" 2>/dev/null' EXIT
fi

logdir=${E2E_LOG_DIR:-${TMPDIR:-/tmp}}
log="$logdir/spm-e2e-$(basename "$wt").out"
cd "$wt" || exit 2

if [ ${#files[@]} -eq 0 ]; then
  bun run e2e > "$log" 2>&1
else
  bun test --preload ./tests/e2e/harness/preload.ts --timeout 120000 "${files[@]}" > "$log" 2>&1
fi
rc=$?

summary=$(grep -E '^[[:space:]]*[0-9]+ (pass|fail|skip|flaky)|^\(fail\)' "$log")
if [ -z "$summary" ]; then
  # No test reported anything: show why (a crash, a build error, no browser).
  echo "e2e-worktree: no test summary in the log; last 20 lines:" >&2
  tail -20 "$log" >&2
else
  echo "$summary"
fi
echo "e2e-worktree: exit $rc; port $port; full log: $log"
exit $rc
