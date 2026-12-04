# Releasing

How a Stickerpack Maker release is built, tested and published. v1.1.0 was built by hand on the
owner's Windows machine (`bun install`, then `bun run tauri build`). The go-forward process below
switches the next release to the **Windows installer** GitHub Actions workflow
(`.github/workflows/windows-installer.yml`), whose output file is the one released. The owner
made that switch conditional on a GitHub-built installer passing the owner's Windows check, which has since passed (SPM-83, CMT-745; ADR-0001's amendment records it).

The process has two phases. **Phase 1** lasts until the owner moves to the Mac and drops Windows
development: the owner still installs and tests the CI-built installer natively before release, so
step 5 stays in. **Phase 2** starts after that move and has no Windows test (see below).

## Steps

1. **Bump the version.** The same number goes in `package.json`, `src-tauri/tauri.conf.json`
   and `src-tauri/Cargo.toml`; `tauri.conf.json` is what names the installer. Commit it.
2. **Run the workflow on the release commit.** Actions → *Windows installer* → *Run workflow*,
   on a branch whose head is that commit (normally `main`, once the version bump has merged;
   the dispatch builds the branch head, not a commit you pick). The trigger is `workflow_dispatch`
   only, so nothing builds by itself.
3. **Download the artifact** named `stickerpack-maker-<version>-windows-installer` (today
   `stickerpack-maker-1.1.0-windows-installer`) from that run. It holds one file,
   `Stickerpack Maker_<version>_x64-setup.exe` (a space, as `productName` spells it; the v1.1.0
   release asset was renamed to dots when it was uploaded).
4. **Record its SHA256.** The run's summary shows the file name, size and SHA256, and the log
   prints them too. Copy the SHA256 into the release notes so downloads can be checked.
5. **Install and test that exact file.** The owner installs the downloaded artifact on Windows.
   The tested artifact is the one uploaded to the release: do not rebuild, re-download, extract
   again, or rename it.
6. **Tag the tested commit** `v<version>` and push the tag.
7. **Draft the GitHub release** for the tag and attach that same `.exe` (the v1.1.0 release is
   the shape to copy: what's new, install or update, good to know, licence).

Run the workflow for every release, however small: it is the only builder, so a run that has not
happened has no installer to ship, and the tags, release notes and asset all hang off one
workflow run and one hash.

**Phase 2: after the owner's move to the Mac.** Windows builds keep being published, built by
this same workflow, with no owner Windows test: run it for the release (steps 1-4 and 6-7,
unchanged) and skip step 5. Mark such releases **untested**, in the release notes and in the
README, so no Windows user reads a CI installer as one the owner has run.

`src-tauri/icons/` and `src-tauri/licenses/THIRD-PARTY-NOTICES.txt` are committed, so the
workflow generates neither. Regenerate them with `bun run icons` and `bun run licenses` in the
release commit whenever the icons, the Rust crates, the npm packages or the bundled emoji fonts
change (see the README's licence section for `cargo-about`).
