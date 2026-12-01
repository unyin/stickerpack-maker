# SPM-84 Mac move: pre-departure audit

Audited 2026-12-01, about 19:35 CET, read-only, from WSL. Other agents were committing to `main` during the audit (9efa9e0 `chore(trekker): start SPM-48` landed while it ran), so re-run the **final check** in section 1 right before the PC is switched off.

Companion runbook: `.scratch/mac-move/mac-setup.md`.

---

## 1. MUST-DO BEFORE THE PC LEAVES

Ordered by risk. "Owner" means it needs the owner's hands or a decision. "Agent" means an agent in WSL can run it once told to.

1. **DONE 2026-12-01: backed up to the private repo `unyin/agent-skills` (`git clone` it on the Mac).** ~~Back up the canonical skills library. It exists nowhere else.~~ (Owner decides where; agent can run it.)
   `C:\Users\xavie\.agents\` (419 KB: `skills/` plus `.skill-lock.json`) is not a git repo. Of its 41 skills, the 39 listed in `.skill-lock.json` are reinstallable from `mattpocock/skills` and `vercel-labs/skills`. `review-cycle` and `vibe-subagents` are owner-authored and in no lock or repo. These files were edited locally and exist only on this disk:
   `review-cycle/SKILL.md`, `review-cycle/agents/openai.yaml`, `vibe-subagents/SKILL.md`, `vibe-subagents/orchestrator-brief.md` (all newer than the lock file). Pick one of these:
   - Archive, then carry it on a USB stick or cloud drive:
     `tar -C /mnt/c/Users/xavie -czf ~/mac-move/agents-skills-2026-12-01.tgz .agents`
   - Or a **private** GitHub repo (never the public stickerpack-maker repo):
     `cd /mnt/c/Users/xavie/.agents && git init && git add -A && git commit -m "skills snapshot" && gh repo create unyin/agent-skills --private --source . --push`

2. **Back up the Claude Code memory and settings.** (Agent.)
   `tar -C ~/.claude -czf ~/mac-move/claude-config-2026-12-01.tgz settings.json projects/-home-xuser-Projects-Stickerpack-maker/memory`
   That covers the 15 memory files and `settings.json`, which holds no secrets. The session transcripts in the same project dir total 326 MB across 26 `*.jsonl` files. They're only needed to `/resume` old sessions, so add `projects/-home-xuser-Projects-Stickerpack-maker` in full only if the owner wants them.
   Then copy `~/mac-move/` off the machine, for example: `cp -r ~/mac-move /mnt/e/` or onto a USB stick (owner).

3. **Push the in-flight worktree branches once their agents finish.** (Agent, after those runs end.)
   Two local branches have **no upstream**. Each was still at `fa8ac25` (= old main, no own commits yet) when audited:
   - `react/s08-editor-root`, worktree `/home/xuser/Projects/spm-worktrees/s08` (IN-FLIGHT, SPM-48)
   - `proto/shadcn-styles`, worktree `/home/xuser/Projects/spm-worktrees/shadcn-sheet` (IN-FLIGHT)

   When each run stops, run this for each branch, even if the work is unfinished:
   `git -C "/home/xuser/Projects/spm-worktrees/<dir>" status --short` (commit anything wanted), then
   `git -C "/home/xuser/Projects/Stickerpack maker" push -u origin <branch>`

4. **Owner data: the sticker Library on `E:\Stickerpack`.** (Owner.)
   The app's real Library is `libraryPath: "E:\\Stickerpack"`: 42 MB, `library.db` plus the pack folders `SkeletonArmy`, `UnyinDeepEnd` and `sadgads`. It isn't dev setup, but it is the only copy of the owner's packs. If E: is an internal disk, copy it off now:
   `cp -r /mnt/e/Stickerpack ~/mac-move/Stickerpack-library` (or copy it directly to USB or cloud).
   The app config in `C:\Users\xavie\AppData\Roaming\com.stickerpackmaker.desktop\config.json` holds only Windows paths, so recreate it on the Mac instead of copying it. Its `models/isnet-general-use.onnx` (178 MB) re-downloads on first use, so skip it.

5. **Gitignored owner files in the WSL checkout.** (Owner decides; agent copies.)
   - `Mockups/` (452 KB, 12 HTML mockups and icon sheets, "kept locally, never committed" per `.gitignore:19-20`). **Copy it:** `cp -r "/home/xuser/Projects/Stickerpack maker/Mockups" ~/mac-move/`
   - `telegram-sticker-pack-creator-and-manager.json` (740 KB OpenCode session export, an archive). Copy it if wanted, into the same folder.
   - `logs/` (old build and test logs from Nov 19-20). Safe to drop.

6. **Confirm you can log in without this PC.** (Owner.) Do this before the PC goes, because a Windows Hello passkey or an authenticator tied to this machine would lock you out. Check that you can sign in from another device, or with a phone, to:
   GitHub (`unyin`), claude.ai (Claude Code), the Mistral console / Vibe account (the `MISTRAL_API_KEY` must be re-created or re-entered on the Mac), and the OpenCode provider accounts if you'll keep using OpenCode.

7. **Final check, right before shutdown.** (Agent.) Every line must come back clean or "up to date":
   ```bash
   cd "/home/xuser/Projects/Stickerpack maker"
   git fetch origin
   git status --short                          # expect empty (a modified .trekker/trekker.db means: commit + push it)
   git branch -vv | grep -v '\[origin/'        # expect no lines except worktree branches already pushed
   git log --branches --not --remotes --oneline   # expect empty
   git stash list                              # expect empty
   git worktree list                           # every worktree branch pushed (item 3)
   git ls-remote origin refs/heads/main; git rev-parse main   # same hash
   ```
   Tracker: `.trekker/trekker.db` is committed. At audit time `main` = `origin/main` = `9efa9e0` with a clean tree. Agents commit the tracker continuously, so the check above is what counts.

### Verified to need nothing

- **WSL main checkout:** `main` was pushed. `research/image-clipboard` and `research/shadcn-fit` match their upstreams. No stashes. `.scratch/` is fully committed (`.scratch/v2-path/**`), with no untracked files. No `.env` files. `.claude/worktrees/` is empty.
- **Windows checkout `/mnt/f/Stickerpack maker`:** its `origin` is the WSL repo (`//wsl.localhost/Ubuntu/...`), not GitHub. All 18 branch tips were checked against GitHub. 14 are contained in `origin/main`. The 4 `test/*` branches (`test/s06-spm-86`, `test/spm-44-76`, `test/spm-87-88`, `test/v1.1-combined`) hold **only merge commits** of work already on `origin/main` (`git log --no-merges <tip> --not origin/main` is empty for each). They are disposable owner-check branches. No stashes. Its one untracked file is `AppleColorEmoji-Windows.ttf` (256 MB, see item 8).
- **ONNX model:** not in git and not needed to build. It's downloaded at runtime from the GitHub release `models` (`isnet-general-use.onnx`, 178,648,008 bytes, SHA-256 pinned in `src-tauri/src/ml/model.rs:29-30`). That release asset was confirmed to exist.
- **Fonts:** the bundled emoji fonts are committed (`public/fonts/Noto-COLRv1.ttf`, `public/fonts/Twemoji_COLRv1.ttf`). No git-LFS.
- **Build inputs:** `src-tauri/licenses/THIRD-PARTY-NOTICES.txt` and every `src-tauri/icons/*` (including `icon.icns`) are committed. Nothing gitignored is needed to build: `dist/`, `src-tauri/target/` and `src-tauri/gen/schemas/` are all regenerated.
- **`~/.trekker/trekker.db`** (a global DB in the WSL home) is empty: 1 project, 0 tasks. Drop it.
- `~/Projects/stickerpack-spm-23/`: only a `.vite` cache dir, not a repo. Drop it.

### Optional (low value)

8. Emoji test fonts: `~/Projects/AppleColorEmoji.ttc` (190 MB), `F:\Stickerpack maker\AppleColorEmoji-Windows.ttf` (256 MB) and `C:\Users\xavie\Desktop\AppleColorEmoji-Windows-96only.ttf` (the app's current `customEmojiFontPath`). macOS has Apple Color Emoji natively (`/System/Library/Fonts/Apple Color Emoji.ttc`), so keep these only if the Windows-converted variants matter for testing.
9. `~/.vibe/config.toml` holds no secrets: theme `dracula`, `active_model = "zai-glm-5-3"`, a bash allowlist and path grants. Many entries are absolute `/home/xuser` and `/mnt/c` one-offs (see section 2), so re-creating it is cleaner. Keep a copy for reference: `cp ~/.vibe/config.toml ~/mac-move/vibe-config.toml`.
10. OpenCode (runs on the Windows side: `C:\Users\xavie\AppData\Roaming\npm\opencode`, config `C:\Users\xavie\.config\opencode\{opencode.json,cli.json,service.json,opencode-quota/}`, history `C:\Users\xavie\.local\share\opencode\opencode.db` 113 MB). Copy the config JSONs if OpenCode will be used on the Mac. The history is optional.
11. `~/.claude/history.jsonl` (prompt history, 150 KB). Optional.

---

## 2. Path rewrites needed (file:line)

### Symlinks (re-create on the Mac, pointing at the new canonical dir)
- `~/.claude/skills/code-review` → `/mnt/c/Users/xavie/.agents/skills/code-review`
- `~/.claude/skills/review-cycle` → `/mnt/c/Users/xavie/.agents/skills/review-cycle`
- `~/.claude/skills/vibe-subagents` → `/mnt/c/Users/xavie/.agents/skills/vibe-subagents`
- `~/.claude/skills/wayfinder` → `/mnt/c/Users/xavie/.agents/skills/wayfinder`
- `~/.claude/skills/synced/` is a real directory of claude.ai-synced skills (pdf, docx, ...). Claude Code re-syncs it on its own. **Don't copy it.** `~/.claude/skills/.trash/` is junk.

### Canonical skills (`/mnt/c/Users/xavie/.agents/skills/...`)
- `vibe-subagents/SKILL.md:8`: "`~/.local/bin/vibe`, native in WSL" → native on macOS (uv also installs to `~/.local/bin/vibe` there).
- `vibe-subagents/SKILL.md:28`: `timeout 120 vibe ...`. **macOS has no `timeout`.** Use `gtimeout` from `brew install coreutils`, or put coreutils' gnubin on PATH.
- `vibe-subagents/SKILL.md:35`: `--add-dir /mnt/c/Users/xavie/.agents/skills` → `--add-dir "$HOME/.agents/skills"` (absolute `/Users/<user>/.agents/skills`).
- `vibe-subagents/SKILL.md:41`: "Land after the owner's Windows test passes" → Mac test (wording, owner's call).
- `vibe-subagents/orchestrator-brief.md:27`: three paths `/mnt/c/Users/xavie/.agents/skills/{review-cycle,code-review,pr}/SKILL.md`. Note that `pr` is in the backup but not symlinked.
- `vibe-subagents/orchestrator-brief.md:35`: "owner's Windows check steps" (wording).
- `review-cycle/SKILL.md:20`: "e.g. a WSL wrapper around every shell command" is only a generic example. Optional.
- `wizard/template.sh:66-70`: a `wslview` branch in third-party upstream code. Harmless; leave it.

### Claude Code memory (`~/.claude/projects/-home-xuser-Projects-Stickerpack-maker/memory/`)
- `MEMORY.md:1`: Shared Windows skills entry (/mnt/c). Replace it with a Mac skills entry.
- `MEMORY.md:11`: Windows checkout origin entry. Retire it.
- `shared-windows-skills.md:3,11,15`: retire it, or rewrite as `shared-skills.md` naming `~/.agents/skills`.
- `windows-checkout-origin.md` (whole file, lines 3, 11, 17): retire it. The F: checkout is gone.
- `vibe-headless-subagents.md:11` (/mnt/c skill path), `:17` ("owner's Windows test"), `:21` (`[[shared-windows-skills]]` link).
- `headless-chromium-dom-checks.md:3` ("this WSL machine"), `:13` (`chrome-headless-shell-linux64` path), `:14` (apt/NSS workaround, not needed on macOS). Redo the setup on the Mac.
- `mac-migration-plan.md:19`: its "flag anything tied to this machine" links to the retired notes. Update it after the move.
- `review-before-manual-testing.md:3,11,13`: "Windows" wording for manual tests (wording only).

### Claude Code settings
- `~/.claude/settings.json:33`: "(Linux/WSL2 per repo docs)" → macOS.
- `~/.claude/settings.json:46`: "**Trusted repo**: /home/xuser/Projects/Stickerpack maker" → `/Users/<user>/Projects/Stickerpack maker`.
- `~/.claude/plugins/installed_plugins.json` / `known_marketplaces.json` hold `/home/xuser/...` install paths. Regenerated by reinstalling, so **don't copy them**.
- `~/.claude.json`: the `projects` key is `/home/xuser/Projects/Stickerpack maker`, with no MCP servers. Claude Code regenerates it, so don't copy it.

### Repo (commit through a normal PR, after the move)
- `docs/agents/issue-tracker.md:7` ("WSL global install"), `:9` ("`Ubuntu` WSL distro", `~/.bun/bin/trekker`, Node launcher), `:11-15` (`wsl -d Ubuntu -- bash -lc "cd '/home/xuser/Projects/Stickerpack maker' && ..."`), `:17`.
- `AGENTS.md:21`: "(a Windows check or re-test)" (wording: the owner's tests move to the Mac).
- `README.md:66-93`: "Development (Linux / WSL)" section (WebKitGTK, WSLg notes). Belongs to SPM-77's macOS docs.
- Historical mentions that need no change: `docs/SPEC.md:1288`, `.scratch/v2-path/issues/06-image-clipboard.md:8`.

### Vibe config (re-create rather than edit)
- `~/.vibe/config.toml:16,17,43` (allowlist one-liners with `/home/xuser/Projects/...` and `.worktrees/...`), `:68-72` (`vibe-path:exact:/home/xuser/...`), `:73-74` (`vibe-path:exact:/mnt/c/Users/xavie/.config/opencode[/skill]`).
- `~/.vibe/trusted_folders.toml:2`: `/home/xuser/Projects/Stickerpack maker`.

Nothing else in `~/.claude` matched `/mnt/c`, `/mnt/f`, `wsl` or `xavie`, excluding the transcript `*.jsonl` files and per-session `tool-results/` (old tool output, no action). No hooks are configured. No `keybindings.json` exists.

---

## 3. Secrets inventory (paths and kind only; re-create, never copy in plain text)

| Path | Kind | On the Mac |
|---|---|---|
| `~/.config/gh/hosts.yml` | GitHub OAuth token for `unyin` (scopes: gist, read:org, repo, workflow), plaintext | `gh auth login`. It goes to the macOS Keychain. |
| `~/.gitconfig` | no secret; credential helper `gh auth git-credential`, user `unyin` | `gh auth setup-git`, then set `user.name` / `user.email` |
| `~/.claude/.credentials.json` | Claude Code OAuth (`claudeAiOauth`) | `claude` then `/login`. It goes to the Keychain. |
| `~/.claude.json` | `oauthAccount` metadata, machine/user IDs | regenerated; don't copy |
| `~/.vibe/.env` | `MISTRAL_API_KEY` | `vibe` interactive sign-in, or a new key from the Mistral console |
| `C:\Users\xavie\.local\share\opencode\` / `C:\Users\xavie\.config\opencode\` | OpenCode provider auth and settings (Windows side) | `opencode auth login` if OpenCode is kept |
| `~/.docker/config.json` | `credsStore: desktop.exe` (Windows Docker Desktop), no stored creds; not used by the project | skip |
| `~/.aws`, `~/.azure` | symlinks to empty Windows dirs | skip |

No API keys live in the repo, and the repo has no `.env`.

---

## 4. Toolchain to match

| Tool | WSL version | WSL source | Mac install |
|---|---|---|---|
| Bun | 1.4.5 | `~/.bun/bin/bun` (official script) | `curl -fsSL https://bun.sh/install \| bash` |
| Node.js | v26.13.1 | nvm (`~/.nvm`) | nvm (same), or `brew install node` |
| Rust | rustc / cargo 1.100.0, stable | rustup (`~/.cargo/bin`). Targets: `x86_64-unknown-linux-gnu`, `x86_64-pc-windows-gnu` | rustup; host becomes `aarch64-apple-darwin` |
| Tauri CLI | 2.12.6 | devDependency `@tauri-apps/cli` (lockfile carries `cli-darwin-arm64@2.12.6`) | comes with `bun install` |
| gh | 2.46.0 | `/usr/bin/gh` (apt) | `brew install gh` (newer is fine) |
| trekker | 1.12.1 | `bun add -g @obsfx/trekker` → `~/.bun/bin/trekker`. Needs bun >=1.2.3 and node >=18. | same |
| Trekker Claude plugin | trekker@trekker 1.12.1 (marketplace `obsfx/trekker`) | Claude Code plugin | `/plugin marketplace add obsfx/trekker` |
| mattpocock-skills plugin | 1.3.1 (claude-plugins-official) | Claude Code plugin | `/plugin install` |
| Mistral Vibe | 3.1.3 (latest on PyPI: 3.2.0) | `uv tool install mistral-vibe` → `~/.local/bin/vibe` | same. PyPI ships `macosx_11_0_arm64` wheels. |
| uv | 0.13.10 | snap | `curl -LsSf https://astral.sh/uv/install.sh \| sh` or `brew install uv` |
| Claude Code | 2.1.333 | native installer (`~/.local/share/claude/versions`) | native installer |
| git | 2.53.0 | apt | Xcode CLT git, or `brew install git` |
| OpenCode | Windows npm global | `C:\Users\xavie\AppData\Roaming\npm` | optional |

---

## 5. Build blockers on macOS (brief; SPM-77 owns the port)

Nothing found that should make `bun run build`, `bun test` or `cargo test` fail on Apple Silicon:
- `bun run build` (`tsc --noEmit && vite build`) and `bun test` are platform-neutral. The `C:\\...` strings in `tests/editor-api.test.ts` only feed mocked IPC.
- Rust: the only Windows-only dependency is `drag` under `[target.'cfg(windows)'.dependencies]`, with a `cfg(not(windows))` stub in `src-tauri/src/drag_commands.rs:51/76`. `ort =2.0.0-rc.15` with `download-binaries` needs network on the first build (pyke ships aarch64-apple-darwin binaries). `webp` / `rusqlite bundled` compile C, which needs Xcode CLT (clang). The `#[cfg(unix)]` permission tests (`library/packs.rs:1107,1420`, `library/stickers.rs:1359,1380`) run on macOS too and should behave as on Linux when not run as root.
- Watch-points, not known failures: APFS is case-insensitive by default, and the code already treats folder names case-insensitively (NTFS). `$TMPDIR` lives under `/var/folders` → `/private/var`; that matters only if a test compares canonicalized paths, and none call `canonicalize`.
- Bundle config `bundle.targets: ["nsis"]` (tauri.conf.json) affects only `tauri build`, not the EXIT checks.
- `beforeDevCommand` / `beforeBuildCommand` call `node node_modules/...`, so Node is needed for `bun run tauri dev|build`, but not for the EXIT checks.
