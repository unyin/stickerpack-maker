#!/bin/bash
# Self-test of the agent scripts, with stub executables in place of `opencode` and `vibe`,
# so it makes no model call and costs nothing. Run it on a new machine, and after a change
# to any script in this folder:
#
#     tools/agents/selftest.sh
#
# It prints one "ok" line per check and a final count, and exits non-zero when a check
# failed. It covers: the OpenCode runner (exit status, log, a hung run, a busy run at the
# time limit, a run kept alive by file changes), the Vibe runner (the retry on
# infrastructure_failure, the arguments given to vibe, giving up after MAX_ATTEMPTS), the
# Vibe watchdog (STALL, ERROR, VIBE-LOG, EXIT) against a fake Vibe session folder, and the
# argument checks of the e2e runner. It does not run e2e itself.
#
# Everything it writes goes to $TMPDIR/spm-agents-selftest (or /tmp/spm-agents-selftest),
# which it deletes when it ends. The stubs stand in for the executables through the
# OPENCODE_BIN and VIBE_BIN variables of the runners.
set -u
T=${TMPDIR:-/tmp}; T=${T%/}/spm-agents-selftest; export T  # macOS TMPDIR ends in /
A=$(cd "$(dirname "$0")" && pwd); R=$(cd "$A/../.." && pwd)
rm -rf "$T"; mkdir -p "$T/bin" "$T/wt" "$T/runs" "$T/vhome/logs/session/unified/aaaa-aaaa/journal"
pass=0; fail=0
check() { # $1 = label, $2 = expected, $3 = got
  if [ "$2" = "$3" ]; then echo "ok   $1 ($3)"; pass=$((pass+1)); else echo "FAIL $1: expected [$2], got [$3]"; fail=$((fail+1)); fi
}

cat > "$T/bin/fake-opencode" <<'EOF'
#!/bin/bash
# Stands in for `opencode run`. $FAKE_MODE picks the behaviour.
case $FAKE_MODE in
  ok)    echo "fake session output"; sleep 3; echo "READY"; exit 7 ;;
  hang)  sleep 600 ;;
  busy)  sh -c 'echo $$ > "$PWD/burner.pid"; while :; do :; done' & wait ;;
  files) for i in 1 2 3 4 5; do echo $i >> scratch.txt; sleep 2; done; echo done; exit 0 ;;
esac
EOF
cat > "$T/bin/fake-vibe" <<'EOF'
#!/bin/bash
# Stands in for `vibe -p ... --output-dir DIR`. Fails with an infrastructure_failure on
# every attempt numbered below $FAKE_VIBE_FAILS, then sleeps $FAKE_VIBE_SLEEP and finishes.
out=""; prev=""
for a in "$@"; do [ "$prev" = "--output-dir" ] && out=$a; prev=$a; done
printf '%s\n' "$@" > "$out/args.txt"
n=$(cat "$out/count" 2>/dev/null); n=$((n + 1)); echo $n > "$out/count"
pidfile=$(dirname "$out")/vibe.pid
[ "$(cat "$pidfile" 2>/dev/null)" = "$$" ] || { echo "PIDFILE MISMATCH: $(cat "$pidfile" 2>/dev/null) vs $$"; exit 99; }
[ "$n" -le "${FAKE_VIBE_FAILS:-0}" ] && { echo '{"outcome": "infrastructure_failure"}' > "$out/export.json"; echo "simulated infrastructure failure"; exit 1; }
sleep "${FAKE_VIBE_SLEEP:-4}"
printf '{\n  "outcome": "finished",\n  "stop_reason": null\n}\n' > "$out/export.json"
echo "READY"
EOF
chmod +x "$T/bin/fake-opencode" "$T/bin/fake-vibe"
echo "Read nothing, do nothing." > "$T/brief.md"

echo "=== run-opencode-task.sh"
export AGENT_RUNS_DIR="$T/runs"
out=$(FAKE_MODE=ok OPENCODE_BIN="$T/bin/fake-opencode" CHECK_INTERVAL=2 "$A/run-opencode-task.sh" "$T/wt" "$T/brief.md" t-ok mistral/x#high 2>&1); rc=$?
check "ok: exit status is the session's" 7 "$rc"
check "ok: log holds the session output" "fake session output|READY" "$(tr '\n' '|' < "$T/runs/wt/opencode-t-ok.log" | sed 's/|$//')"
check "ok: pid file removed" "" "$(ls "$T/runs/wt/opencode.pid" 2>/dev/null)"

out=$(FAKE_MODE=hang OPENCODE_BIN="$T/bin/fake-opencode" CHECK_INTERVAL=2 HANG_AFTER=5 "$A/run-opencode-task.sh" "$T/wt" "$T/brief.md" t-hang mistral/x#high 2>&1); rc=$?
check "hang: exit 123" 123 "$rc"
check "hang: says why" "1" "$(echo "$out" | grep -c 'hung: no CPU use and no file change')"

out=$(FAKE_MODE=busy OPENCODE_BIN="$T/bin/fake-opencode" CHECK_INTERVAL=2 HANG_AFTER=5 TIMEOUT=7 "$A/run-opencode-task.sh" "$T/wt" "$T/brief.md" t-busy mistral/x#high 2>&1); rc=$?
check "busy (CPU in a child process): not judged hung, time limit gives 124" 124 "$rc"
check "busy: not hung" "0" "$(echo "$out" | grep -c 'hung:')"
check "busy: CPU of the child was counted" "1" "$(awk '$2 > 0' "$T/runs/wt/opencode-t-busy.cpu" | wc -l | tr -d ' ')"
burner=$(cat "$T/wt/burner.pid"); sleep 1
check "busy: burning child killed" "dead" "$(kill -0 "$burner" 2>/dev/null && echo alive || echo dead)"

out=$(FAKE_MODE=files OPENCODE_BIN="$T/bin/fake-opencode" CHECK_INTERVAL=2 HANG_AFTER=5 "$A/run-opencode-task.sh" "$T/wt" "$T/brief.md" t-files mistral/x#high 2>&1); rc=$?
check "files (idle CPU, files change): finishes by itself" 0 "$rc"
check "files: not hung" "0" "$(echo "$out" | grep -c 'hung:')"
check "files: status file has start and finish" "2" "$(grep -c -e started -e finished "$T/runs/wt/opencode-t-files.status")"

out=$("$A/run-opencode-task.sh" "$T/wt" "$T/brief.md" t-nomodel 2>&1); rc=$?
check "no model: usage error" 2 "$rc"

echo "=== run-vibe-task.sh"
out=$(VIBE_BIN="$T/bin/fake-vibe" FAKE_VIBE_FAILS=1 RETRY_WAIT=1 MAX_ATTEMPTS=3 "$A/run-vibe-task.sh" "$T/wt" "$T/brief.md" v1 2>&1); rc=$?
check "vibe: retry ends with the session's status" 0 "$rc"
check "vibe: attempt lines" "attempt 1: exit=1 outcome=infrastructure_failure commits=n/a log=$T/runs/wt/run-v1-1.log|attempt 2: exit=0 outcome=finished commits=n/a log=$T/runs/wt/run-v1-2.log" "$(echo "$out" | grep '^attempt' | tr '\n' '|' | sed 's/|$//')"
check "vibe: the pid file held vibe's own pid" "" "$(cat "$T/runs/wt/vibe-out-v1/args.txt" >/dev/null; grep -l MISMATCH "$T/runs/wt/run-v1-"*.log 2>/dev/null)"
check "vibe: second attempt used the continue prompt" "1" "$(grep -c 'You continue a task an earlier agent started' "$T/runs/wt/vibe-out-v1/args.txt")"
check "vibe: fresh session, no --resume" "0" "$(grep -c -- '--resume' "$T/runs/wt/vibe-out-v1/args.txt")"
check "vibe: thinking level passed" "1" "$(grep -c -x 'high' "$T/runs/wt/vibe-out-v1/args.txt")"
check "vibe: brief folder added" "1" "$(grep -c -x "$T" "$T/runs/wt/vibe-out-v1/args.txt")"
check "vibe: pid file removed at the end" "" "$(ls "$T/runs/wt/vibe.pid" 2>/dev/null)"

out=$(VIBE_BIN="$T/bin/fake-vibe" FAKE_VIBE_FAILS=9 RETRY_WAIT=1 MAX_ATTEMPTS=2 "$A/run-vibe-task.sh" "$T/wt" "$T/brief.md" v2 2>&1); rc=$?
check "vibe: gives up after MAX_ATTEMPTS" 1 "$rc"
check "vibe: says so" "1" "$(echo "$out" | grep -c 'gave up after 2 attempts')"
mkdir -p "$T/with space" "$T/other"
out=$(VIBE_BIN="$T/bin/fake-vibe" EXTRA_DIRS="$T/with space:$T/other" "$A/run-vibe-task.sh" "$T/wt" "$T/brief.md" v4 2>&1); rc=$?
check "vibe: EXTRA_DIRS is split on colons, spaces kept" "1 1" "$(grep -c -x "$T/with space" "$T/runs/wt/vibe-out-v4/args.txt") $(grep -c -x "$T/other" "$T/runs/wt/vibe-out-v4/args.txt")"
out=$(VIBE_BIN="$T/bin/fake-vibe" EXTRA_DIRS="/nonexistent-dir" "$A/run-vibe-task.sh" "$T/wt" "$T/brief.md" v3 2>&1); rc=$?
check "vibe: a missing extra directory is warned about, not added" "1" "$(echo "$out" | grep -c 'left out: /nonexistent-dir')"
check "vibe: and is not passed to vibe" "0" "$(grep -c 'nonexistent-dir' "$T/runs/wt/vibe-out-v3/args.txt")"

echo "=== vibe-watch.sh (against a stub run of 20 s, with a fake Vibe session folder)"
printf '{"environment": {"working_directory": "%s"}}\n' "$T/wt" > "$T/vhome/logs/session/unified/aaaa-aaaa/meta.json"
printf '%s\n' '{"type":"turn/start"}' '{"type":"completion_failed"}' > "$T/vhome/logs/session/unified/aaaa-aaaa/journal/0000000000000001.jsonl"
echo "old line" > "$T/vhome/logs/vibe-rs.log"
( VIBE_BIN="$T/bin/fake-vibe" FAKE_VIBE_SLEEP=20 RETRY_WAIT=1 "$A/run-vibe-task.sh" "$T/wt" "$T/brief.md" w1 > "$T/watched.log" 2>&1 ) &
runner=$!
sleep 1
( VIBE_HOME="$T/vhome" INTERVAL=3 STALL_AFTER=7 "$A/vibe-watch.sh" "$T/wt" > "$T/watch.out" 2>&1 ) &
watcher=$!
sleep 5
echo "2026-01-01T00:00:00Z 1 WARN vibe_rs::x: a warning worth seeing" >> "$T/vhome/logs/vibe-rs.log"
echo "2026-01-01T00:00:00Z 1 WARN vibe_rs::headless: /x is not trusted; project configuration (AGENTS.md) will be ignored." >> "$T/vhome/logs/vibe-rs.log"
wait "$runner"; runner_rc=$?
sleep 5
kill "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
check "watch: the watched stub run finished" 0 "$runner_rc"
echo "--- watch output:"; cat "$T/watch.out"; echo "--- end"
check "watch: STALL once" 1 "$(grep -c '^STALL wt:' "$T/watch.out")"
check "watch: ERROR once" 1 "$(grep -c '^ERROR wt: 1 model-completion failures (was 0)' "$T/watch.out")"
check "watch: new WARN line shown, the 'not trusted' one left out" 1 "$(grep -c '^VIBE-LOG .*a warning worth seeing' "$T/watch.out")"
check "watch: EXIT once the run is over" 1 "$(grep -c '^EXIT wt:' "$T/watch.out")"

echo "=== e2e-worktree.sh argument handling"
out=$("$A/e2e-worktree.sh" 2>&1); rc=$?; check "e2e: no arguments is a usage error" 2 "$rc"
out=$("$A/e2e-worktree.sh" /tmp 2>&1); rc=$?; check "e2e: a directory that is not a checkout" 2 "$rc"
out=$("$A/e2e-worktree.sh" "$T/wt" 2>&1); rc=$?; check "e2e: a worktree without the harness" 2 "$rc"
out=$("$A/e2e-worktree.sh" "$R" 5407 tests/e2e/nope.e2e.ts 2>&1); rc=$?
check "e2e: a missing e2e file" 2 "$rc"
check "e2e: and it says which" 1 "$(echo "$out" | grep -c 'no such e2e file.*./tests/e2e/nope.e2e.ts')"

out=$("$A/e2e-worktree.sh" "$R" 5407 /etc/hostname 2>&1); rc=$?
check "e2e: an absolute path outside the worktree is refused" 2 "$rc"
check "e2e: and it says so" 1 "$(echo "$out" | grep -c 'outside the worktree')"
out=$("$A/e2e-worktree.sh" "$R" 5407 "$R/tests/e2e/nope.e2e.ts" 2>&1); rc=$?
check "e2e: an absolute path inside the worktree gets the ./ form" 1 "$(echo "$out" | grep -c 'no such e2e file.*: ./tests/e2e/nope.e2e.ts')"
mkdir -p "$T/lockwt/tests/e2e/harness" "$T/lockwt/node_modules/.vite-e2e/e2e-run.lock.d"
: > "$T/lockwt/tests/e2e/harness/preload.ts"
sleep 30 & holder=$!
echo $holder > "$T/lockwt/node_modules/.vite-e2e/e2e-run.lock.d/pid"
out=$("$A/e2e-worktree.sh" "$T/lockwt" 2>&1); rc=$?
kill $holder 2>/dev/null; wait $holder 2>/dev/null
check "e2e: a lock held by a live pid refuses a second run" 2 "$rc"
check "e2e: and names the pid" 1 "$(echo "$out" | grep -c "already in progress")"
rm -f "$T/lockwt/node_modules/.vite-e2e/e2e-run.lock.d/pid"
out=$("$A/e2e-worktree.sh" "$T/lockwt" 2>&1); rc=$?
check "e2e: a fresh pid-less lock counts as held" 2 "$rc"
check "e2e: and says so" 1 "$(echo "$out" | grep -c "already in progress")"

echo "=== pr-checks.sh"
cat > "$T/bin/gh" <<'GHEOF'
#!/bin/bash
echo "HTTP 401: bad credentials" >&2
exit 1
GHEOF
chmod +x "$T/bin/gh"
out=$(PATH="$T/bin:$PATH" POLL=0 MAX_GH_ERRORS=3 "$A/pr-checks.sh" 1 2>&1); rc=$?
check "pr-checks: a permanent gh error stops the watch" 4 "$rc"
check "pr-checks: and prints gh's message" 1 "$(echo "$out" | grep -c 'gh failed 3 times.*bad credentials')"

echo "=== result: $pass ok, $fail failed"
rm -rf "$T"; exit $fail
