# Handover — 2026-12-10 (pm)

## Where things stand
- `main`: tracker commits only (latest 74d4513 + this note). No open PRs.
- **SPM-118** (EPIC-11, in_progress): worktree `../spm-wt/spm-118`, branch `feat/spm-118-scroll-numeric`, NOT pushed, no PR.
  - Commits: 47123bf (build), c3efb18 (review fixes), 2b50ae7 (Mac tuning, focus kept, tooltip wheel-through, one History entry per scroll burst). Owner re-tested 2b50ae7: all rows pass.
  - Uncommitted on top of 2b50ae7 (owner re-test findings 2026-12-10): outline colour picker keeps its colour at width 0; TOOLTIP_OPEN_DELAY = 1000 ms (src/components/Tip.tsx); scroll restyles no longer disable Size/Outline width (no flashing not-allowed cursor, no dropped steps) via a per-burst FIFO queue (src/editor/app/restyle-queue.ts, drainScrollQueue in commands.ts, tests/editor-scroll-drain.test.ts).
  - Review of this delta: spec axis converged (0). Standards round 3 left: run() should return success so a failed ORIGINAL scroll run doesn't get its error wiped by the drain; plus line re-wraps. A Sonnet fixer was applying that when this note was written.
- Routing for SPM-118 (owner): Sonnet medium builds/fixes; Opus medium reviews both axes.

## Next
1. Verify the fixer's result (bun test, tsc, e2e via tools/agents/e2e-worktree.sh), run a standards round 4 on the delta; spec is converged unless the fix changes behaviour.
2. Commit the converged delta on the branch; log on SPM-118.
3. Print the re-test steps IN CHAT (memory rule): outline colour kept through 0 (scroll and typing); tooltip waits ~1 s; no pointer flashing while scrolling Size/Outline width; fast scroll loses no steps; one History entry per burst still; quick regression of mouse notch = 1 step and trackpad speed.
4. After the owner passes it: push, open PR (regular merge commit only), CI via tools/agents/pr-checks.sh, mark SPM-118 completed.
5. Then the Mac list: SPM-117 → SPM-78 → SPM-80 → SPM-81, SPM-123; SPM-124 ready-for-agent; SPM-82 ask owner first.

## Facts learned (Mac, WKWebView)
- Mouse notch: deltaY = ±4.000244140625 (fractional), wheelDeltaY ±12. Trackpad: whole-number deltas 1–9. Fixtures in tests/fixtures/wheel-mac/.
- Owner launches the app with `bun run tauri dev` from the worktree; agents editing that worktree reload it (vite HMR) — don't fix while the owner tests.
- Crash-report baseline: 6 stickerpack-maker*.ips in ~/Library/Logs/DiagnosticReports (none new through the SPM-118 tests).
