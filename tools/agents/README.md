# Agent tooling

Scripts for running agents and their checks on this repo. They carry no machine path: a
worktree, a port, a brief and a tag are arguments, everything else is an environment
variable. Each one runs on macOS's stock bash 3.2 and on Linux.

| Script | Role |
| --- | --- |
| `e2e-worktree.sh <worktree> [port] [file ...]` | The only way to run the Playwright e2e suite in a worktree. Own port, full log to a file, summary printed. On macOS it keeps the Mac awake for the run. No file: the whole suite. |
| `run-vibe-task.sh <worktree> <brief> <tag>` | A brief in a fresh headless Vibe session. A Mistral `infrastructure_failure` is retried in a fresh session that continues the work, up to 8 times, 90 s apart. |
| `vibe-watch.sh <worktree> ...` | Watchdog for runs started by `run-vibe-task.sh`: stalls, model-completion failures, Vibe's WARN/ERROR log lines, exits, a status line every 20 minutes. |
| `run-opencode-task.sh <worktree> <brief> <tag> [provider/model#variant]` | A brief in a headless OpenCode session, with a time limit and a hang check (process CPU and file changes, never the log). |
| `pr-checks.sh <pr-number>` | CI watcher for a pull request: prints each check as it finishes, then `ALL CHECKS DONE`. Needs neither jq nor `gh --json`. |

Each script's header comment lists its arguments, its environment variables, its output
and the rules it encodes. Run a script without its arguments (or with a wrong one) to get
that header as a usage message.

`selftest.sh` checks the runners and the watchdog with stub executables: no model call, a
minute or two. Run it on a new machine and after a change to any script here.

## Conventions

- **One e2e run per worktree.** Runs share a dev-server pid file, so `e2e-worktree.sh`
  keeps a lock in `node_modules/.vite-e2e/` and refuses a second run. Give worktrees that
  run at the same time different ports.
- **Pids, never patterns.** A run is followed and stopped through a pid that was
  captured. Never type `pgrep -f` or `pkill -f`, and never wait on such a condition: the
  pattern matches the shell that runs the search, so the wait never ends.
- **Fresh sessions for retries.** Vibe's `--resume` cannot set `--thinking`, so
  `run-vibe-task.sh` retries with a new session and a "continue" prompt.
- **Where runs write.** `$AGENT_RUNS_DIR`, by default `$TMPDIR/spm-agent-runs` (or
  `/tmp/spm-agent-runs`), one folder per worktree: logs, Vibe's `export.json`, and the
  pid of the current run. The e2e log is `$TMPDIR/spm-e2e-<worktree name>.out`.
- **The tracker.** Trekker runs from the main checkout only. To let a run reach it, set
  `MAIN_CHECKOUT` for `run-vibe-task.sh`, which adds it with `--add-dir`.

## Examples

```sh
tools/agents/e2e-worktree.sh ../spm-wt/t-editor 5401                      # the whole suite
tools/agents/e2e-worktree.sh ../spm-wt/t-editor 5401 tests/e2e/hmr.e2e.ts  # one file
tools/agents/run-vibe-task.sh ../spm-wt/t-editor ../t-editor-briefs/brief.md w7
tools/agents/vibe-watch.sh ../spm-wt/t-editor &                              # in another shell
MAIN_CHECKOUT=~/Projects/stickerpack-maker tools/agents/run-vibe-task.sh ...
tools/agents/run-opencode-task.sh ../spm-wt/t-editor ../t-editor-briefs/brief.md w7 mistral/zai-glm-5-3#high
tools/agents/pr-checks.sh 75
```

## What is not carried over

The OpenCode route that ran on the Windows host and reached the WSL worktrees through UNC
paths and `wsl.exe` ended with that machine. `run-opencode-task.sh` runs OpenCode natively
on the machine that holds the worktree.

The setup of a new machine is described in [mac-setup.md](../../docs/agents/mac-setup.md).
