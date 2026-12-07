# Handover — 2026-12-04 afternoon (last session on the Windows/WSL machine)

The machine goes away this evening (cutoff ~15:00). The next session runs on the Mac, after setup per `docs/agents/mac-setup.md` and the private bundle (github.com/unyin/spm-dev-bundle). The morning note `handover-2026-12-04.md` is superseded where they differ.

## Done today
- **G19 merge gate ON:** main requires 5 checks: Frontend tests and build; Rust tests on ubuntu, windows and macos; Real-app suite compiles (ubuntu). Admins are not enforced, so tracker pushes to main still work.
  - Real app (windows) and the background-removal model job still run on every PR, but don't block merging (owner: slow/flaky; Windows is being dropped).
- **PR #76** (Mac migration prep) merged (daf071b). **PR #68** closed as superseded.
- **Trekker cleanup:** closed SPM-54/55/56, 94–99, 102, 103, 100, 104, 105 and 110. All had landed via PR #77.
  - The owner waived the Windows re-test: **Windows behaviour is untested, not verified.**
  - Still for the owner's eye on the Mac: SPM-55 parked decisions 1 (reorder tiles on the success green) and 4 (lucide chevron/check glyphs).
- **SPM-101** (ADR accuracy corrections): PR #78 merged (c38a679).
  - Method: Vibe GLM-5.3 applied the corrections, then 2 Opus review rounds to zero open findings.
  - It also fixed SPEC §2's image-clipboard paragraph. A code-comment note went to SPM-68.
- **socratic-tutor skill** installed in the shared skills library (`unyin/agent-skills`, pushed) and symlinked into ~/.claude/skills.
- **Owner decision:** the slider value fill stays the accent blue #2aabee, exempt from 3:1 (2.41:1 on the Light track). Chosen from a rendered comparison. Recorded in memory (control-frames-not-3to1), slider.tsx, SPEC §2 and the contrast test.

## In flight: SPM-93 (shadcn T5, the last EPIC-5 task), PR #79
- Branch `shadcn/t5-remaining-surfaces` (worktree /home/xuser/spm-wt/spm93).
- Review-cycle: converged in 3 rounds (Opus medium, Sonnet medium fixer); head 3eadc26, all 7 CI checks green.
- **The owner found the effect sliders invisible on the screenshot sheet.** Base UI `thumbAlignment="edge"` keeps the thumb and indicator `visibility:hidden` until it has measured the track. The sliders mount in an initially hidden tab panel, so the measurement never arrived.
- **Fix:** centre alignment, plus `px-2` on the Control so the thumb stays in the slider box; new regression e2e test in toolbar.e2e.ts.
  - Verified: bun 711/0, build OK, e2e 229/1/0, sheet regenerated.
- Slider fix committed as 093da46. Its delta review: no hard findings. Not yet done:
  - drop dead locals in the new toolbar.e2e test;
  - re-check the fill and all three sliders after the tab switch;
  - comment that px-2 = half the thumb.
- **SPM-112** (owner sheet look, 14:05): being fixed on the same branch, because it shares dialogs.tsx:
  - Tolerance % wraps;
  - Draft/Live pill text off-centre, and the picker count column;
  - no emoji in the delete confirmations. This reverses CMT-8.
- **SPM-112 fixed:** c749766 (units stay on the field's line), 9b14e0e (centred equal-width pills, picker count column, no emoji in delete confirm), f593622 (#44 panel-spill test adjusted for the shorter panel).
- **Verified 14:34:** bun 711/0, build OK, full e2e 232/1/0, sheet 72/72. Branch pushed (head f593622); CI running on #79.
- **NOT reviewed:** the SPM-112 commits had no review-cycle round (cutoff).
- **14:40 delta review** of 093da46..f593622 (Opus medium, both axes) found that **093da46 had lost the slider source fix**: only the test was committed, and slider.tsx was back on edge alignment. Most likely an interrupted command put edge back. The test also passed with the bug, because typing into the field let Base UI measure.
  - Fixed in **6c5bf9a**: fix restored; the test now checks visibility on first show (proven red with edge, green with the fix); delete-confirm no-emoji assertions; dead .pm-emoji CSS removed; SPEC/CHECKLIST updated. bun 711/0, build OK, e2e 232/1/0, sheet regenerated 14:56.
  - Carried as follow-ups (judgement):
    - the pill-centring assertion may not fail on old code;
    - w-14 vs the 3.5rem picker column kept in sync by hand;
    - nth-child picker column selector;
    - `new Function` helper in picker.e2e;
    - the #44 test is looser.
  - **Lesson:** after an interrupted or rejected command, check `git show --stat` that a commit holds what it claims.
- **STATE AT HANDOVER:** PR #79 open and unmerged, waiting on the owner's look at the sheet. On the Mac, run one delta review-cycle over 093da46..f593622 (plus the slider test tidies above), then merge and close SPM-93, SPM-112 and EPIC-5.
- Owner follow-up questions (not in #79):
  - Save dialog radios and the PNG/WEBP toggle → a shadcn RadioGroup?
  - Dialog footer buttons: styled disabled tooltip (needs a reactive disabled/reason API).
  - Eyedropper tooltip through `Tip`.
- **Lesson:** nothing in review or e2e checked that the slider was *visible*. Tests drove the outer box. The owner's screenshot look caught it.
  - For visual components, assert computed visibility and geometry of every visible part.
  - Show the owner the sheet before calling a UI change done.

## Next (on the Mac)
1. Set up per docs/agents/mac-setup.md. Restore memory and skills from spm-dev-bundle. Re-auth gh, opencode, vibe and Claude Code.
2. If PR #79 is still open: pull it, look at the sheet, merge (`gh pr merge 79 --merge`), and close SPM-93 and EPIC-5.
3. EPIC-5 done unblocks v2's UX epics:
   - EPIC-6: SPM-57 (reusable right-click menu, first), then SPM-58 and SPM-59.
   - EPIC-7: SPM-60–62, 64, 65 (needs SPM-57), 66.
   - EPIC-8: SPM-68. EPIC-9: SPM-71. Then EPIC-10 (icons, SPM-72) and the v2.0.0 release (SPM-74).
4. The macOS port epic (EPIC-11, SPM-77–82) starts once the Mac is running.

## Rules carried forward
- Trekker from the main checkout only.
- Never type `pgrep -f`/`pkill -f`/`bun run e2e`. Use `tools/agents/e2e-worktree.sh <wt> <port>`, one run per worktree.
- Old worktrees under /home/xuser/spm-wt are all pushed and disappear with the machine; nothing in them is unpushed.
