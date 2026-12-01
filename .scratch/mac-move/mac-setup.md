# SPM-84 Mac setup runbook (Apple Silicon)

Run the steps in order, in Terminal (zsh, the macOS default). **[OWNER]** marks a step that needs the owner's hands: a GUI dialog, a browser login, 2FA, or a decision. Every other step can be pasted by an agent once Claude Code runs.

Conventions: the repo goes to `~/Projects/Stickerpack maker`, the same layout as WSL. The canonical skills go to `~/.agents/skills`, mirroring `C:\Users\xavie\.agents\skills`. `<user>` is the macOS short username (`whoami`).

Prerequisite: the backups from `audit.md` §1 (skills archive or private repo, `claude-config-*.tgz`, Library, Mockups) are reachable on the Mac, say in `~/mac-move/`.

---

## 0. Base system

1. **[OWNER]** Install Xcode Command Line Tools (clang, git, make; needed by `webp`, `rusqlite` and Tauri). Click "Install" in the dialog:
   ```sh
   xcode-select --install
   xcode-select -p          # expect /Library/Developer/CommandLineTools
   ```
2. **[OWNER]** Install Homebrew (it asks for the login password):
   ```sh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
   eval "$(/opt/homebrew/bin/brew shellenv)"
   ```
3. CLI basics. `coreutils` provides `timeout` (as `gtimeout`), which the vibe-subagents smoke test uses:
   ```sh
   brew install gh coreutils
   echo 'export PATH="/opt/homebrew/opt/coreutils/libexec/gnubin:$PATH"' >> ~/.zprofile   # plain `timeout` works
   ```
   Putting gnubin first on PATH makes `sed`, `date` and other tools GNU everywhere. To avoid that, skip the line and change the skill to call `gtimeout` instead.

## 1. Toolchain

```sh
# Rust (stable; the host triple on Apple Silicon is aarch64-apple-darwin)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
rustup target add aarch64-apple-darwin       # already the host; harmless
rustc --version                              # WSL had 1.100.0; same or newer stable is fine

# Bun (WSL: 1.4.5)
curl -fsSL https://bun.sh/install | bash
source ~/.zshrc                               # or open a new terminal
bun --version

# Node.js (Tauri's before*Command hooks and trekker's launcher call node; WSL: v26.13.1 via nvm)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/master/install.sh | bash
source ~/.zshrc
nvm install 26 && nvm alias default 26
node --version

# uv (for Vibe)
curl -LsSf https://astral.sh/uv/install.sh | sh
source ~/.zshrc
```

Make sure `~/.local/bin`, `~/.bun/bin` and `~/.cargo/bin` are on PATH in **both** `~/.zprofile` (login shells, which agents use) and `~/.zshrc`. On WSL, `~/.profile` duplicated the bun and nvm lines for the same reason.

## 2. GitHub auth and git identity

1. **[OWNER]** Log in. Pick GitHub.com, HTTPS, and browser login. The token goes to the macOS Keychain, not a plaintext file:
   ```sh
   gh auth login --hostname github.com --git-protocol https --web
   gh auth setup-git
   gh auth status          # expect: Logged in to github.com account unyin; scopes include repo, workflow
   ```
2. Set the git identity, the same values as `~/.gitconfig` on WSL:
   ```sh
   git config --global user.name "unyin"
   git config --global user.email "<the same email as on WSL>"
   git config --global init.defaultBranch master
   git config --global core.editor nano
   ```

## 3. Repo

```sh
mkdir -p ~/Projects && cd ~/Projects
gh repo clone unyin/stickerpack-maker "Stickerpack maker"
cd "Stickerpack maker"
git fetch --all
git branch -r                       # every branch pushed in audit §1 item 3 must be listed
git log -1 --format='%h %s' -- .trekker/trekker.db   # the tracker commit from the last day on WSL
bun install --frozen-lockfile
```

**[OWNER]** Copy the gitignored owner files from the backup:
```sh
cp -r ~/mac-move/Mockups "~/Projects/Stickerpack maker/Mockups"
```

## 4. Trekker

```sh
bun add -g @obsfx/trekker@1.12.1
which trekker                       # expect ~/.bun/bin/trekker
cd ~/Projects/"Stickerpack maker" && trekker --toon ready
```

The trekker rule from WSL still applies: run it only from the main checkout, never from a worktree.

## 5. Canonical skills (`~/.agents/skills`)

1. Restore them from the backup (use whichever method audit §1 item 1 used):
   ```sh
   # archive:
   tar -C ~ -xzf ~/mac-move/agents-skills-2026-12-01.tgz        # creates ~/.agents/{skills,.skill-lock.json}
   # or private repo:
   gh repo clone unyin/agent-skills ~/.agents
   ls ~/.agents/skills | wc -l                                   # expect 41
   ```
2. Point the Claude Code skill symlinks at them. Never copy: the owner keeps one shared copy for every agent.
   ```sh
   mkdir -p ~/.claude/skills
   for s in code-review review-cycle vibe-subagents wayfinder; do
     ln -sfn "$HOME/.agents/skills/$s" "$HOME/.claude/skills/$s"
   done
   ls -l ~/.claude/skills
   ```
   `~/.claude/skills/synced/` reappears on its own (claude.ai-synced skills). Don't create it.
3. Rewrite the `/mnt/c` paths in the skills (from audit §2). The skills dir is the owner's shared library, so show the owner the diff first:
   ```sh
   cd ~/.agents/skills
   grep -rn '/mnt/c' .                                          # expect vibe-subagents/SKILL.md:35, orchestrator-brief.md:27
   perl -pi -e "s#/mnt/c/Users/xavie/\.agents/skills#$HOME/.agents/skills#g" \
     vibe-subagents/SKILL.md vibe-subagents/orchestrator-brief.md
   grep -rn '/mnt/c' .                                          # expect no output
   ```
   Then fix the wording by hand: `vibe-subagents/SKILL.md:8` ("native in WSL" → macOS), and the "Windows test/check" lines at `SKILL.md:41` and `orchestrator-brief.md:35`. If gnubin isn't on PATH, change `timeout` to `gtimeout` at `SKILL.md:28`.

## 6. Claude Code

1. Install it with the native installer (WSL: 2.1.333):
   ```sh
   curl -fsSL https://claude.ai/install.sh | bash
   claude --version
   ```
2. **[OWNER]** Run `claude` once in the repo and complete `/login` in the browser. Credentials go to the Keychain. Accept the folder-trust prompt.
3. Restore the memory dir under the **new path-derived name**. Claude Code names the project dir after the absolute repo path, with every non-alphanumeric character turned into `-`. The WSL path `/home/xuser/Projects/Stickerpack maker` gave `-home-xuser-Projects-Stickerpack-maker`. On the Mac it's `-Users-<user>-Projects-Stickerpack-maker`:
   ```sh
   NEW="$HOME/.claude/projects/$(printf '%s' "$HOME/Projects/Stickerpack maker" | sed 's/[^A-Za-z0-9]/-/g')"
   echo "$NEW"                      # expect ~/.claude/projects/-Users-<user>-Projects-Stickerpack-maker
   mkdir -p ~/mac-move/claude-config && tar -C ~/mac-move/claude-config -xzf ~/mac-move/claude-config-2026-12-01.tgz
   mkdir -p "$NEW"
   cp -R ~/mac-move/claude-config/projects/-home-xuser-Projects-Stickerpack-maker/memory "$NEW/memory"
   ls "$NEW/memory"                 # expect MEMORY.md + 14 notes
   ```
   If transcripts were backed up too, copy the `*.jsonl` files and session dirs into `"$NEW/"` the same way. They're optional, for `/resume`.
4. Merge in the settings. Copy `settings.json` from the backup, then edit line 33 ("Linux/WSL2" → macOS) and line 46 (the trusted repo path → `/Users/<user>/Projects/Stickerpack maker`):
   ```sh
   cp ~/mac-move/claude-config/settings.json ~/.claude/settings.json
   ```
   Don't copy `~/.claude.json`, `.credentials.json` or `plugins/*.json` (machine paths and tokens).
5. Plugins. `settings.json` already lists `enabledPlugins` and the `trekker` marketplace. If they don't install themselves, run this in a `claude` session:
   ```
   /plugin marketplace add obsfx/trekker
   /plugin install trekker@trekker
   /plugin install mattpocock-skills@claude-plugins-official
   ```
6. Update the memory notes (audit §2, "Claude Code memory"). Start a Claude Code session and have it:
   - **retire** `windows-checkout-origin.md` and remove its `MEMORY.md` line,
   - **replace** `shared-windows-skills.md` with a note naming `~/.agents/skills` (symlink, never copy), and update its `MEMORY.md` line and the `[[shared-windows-skills]]` links in `vibe-headless-subagents.md` and `mac-migration-plan.md`,
   - fix `vibe-headless-subagents.md:11` (skill path) and `headless-chromium-dom-checks.md` (macOS: `bunx playwright install chromium-headless-shell`, no NSS workaround),
   - update `mac-migration-plan.md` to record that the move is done.

## 7. Mistral Vibe

```sh
uv tool install --python 3.14 mistral-vibe==3.1.3     # matches WSL; drop the pin for the latest (3.2.0)
which vibe                                            # expect ~/.local/bin/vibe
vibe --version
```

1. **[OWNER]** Run `vibe` once interactively in the repo and sign in (Mistral account or API key). Don't copy `~/.vibe/.env` from WSL. Accept "trust this folder".
2. Settings: set theme and model (`active_model = "zai-glm-5-3"`, theme `dracula`) through `vibe`'s own settings, or copy only those keys from `~/mac-move/vibe-config.toml`. Don't copy the old bash allowlist or path grants. They hold `/home/xuser` and `/mnt/c` paths.
3. Smoke test, from the vibe-subagents skill. It must print READY and exit 0:
   ```sh
   cd ~/Projects/"Stickerpack maker"
   timeout 120 vibe -p "Run: git log -1 --oneline; reply with its output and READY." \
     --model zai-glm-5-3 --thinking low --max-turns 4 --auto-approve --trust --output text; echo "exit=$?"
   ```
4. Fallback if the install or the smoke test fails:
   - `uv tool install --force --python 3.14 mistral-vibe`. If uv picks a free-threaded Python: `uv python install cpython-3.14 && uv tool install --python cpython-3.14+gil mistral-vibe`.
   - Or the official script: `curl -LsSf https://mistral.ai/vibe/install.sh | bash`.
   - If it still fails, record it as a Trekker comment on SPM-84, from the main checkout:
     `trekker comment add SPM-84 -a agent -c "Vibe smoke FAILED on macOS: <error>. Fallback: Claude subagents per claude-code-subagent-models"`
     Vibe routing is already PAUSED (memory `vibe-headless-subagents`, 2026-12-01), so nothing blocks on it.

## 8. OpenCode (optional, only if the AGENTS.md OpenCode harness stays in use)

```sh
brew install sst/tap/opencode      # or: npm i -g opencode-ai
opencode auth login                # [OWNER] re-enter provider credentials (Mistral etc.)
```
Copy `opencode.json` / `cli.json` from the backed-up `C:\Users\xavie\.config\opencode` into `~/.config/opencode/` if they were kept. The skills dir for OpenCode is the same `~/.agents/skills`.

## 9. UTM Windows 11 ARM VM (optional, **[OWNER]**)

Free, no Parallels and no paid licence (memory `mac-migration-plan`):
```sh
brew install --cask utm
```
Get a Windows 11 ARM64 image through UTM's gallery or CrystalFetch (`brew install --cask crystalfetch`). Windows runs unactivated, which is acceptable for testing. This is only for running the CI-built Windows installer by hand. Nothing in the EXIT list depends on it.

## 10. Owner data (**[OWNER]**)

Copy the Library from the backup to where you want it (for example `~/Stickerpack`), then point the app at it on its first run. The old `config.json` held Windows paths, so don't copy it. Background removal re-downloads its ONNX model (178 MB) on first use.

## 11. Repo doc updates (agent; via a normal branch and PR, review-cycle first)

- `docs/agents/issue-tracker.md:7-17`: replace the WSL invocation with "trekker is installed globally via Bun (`~/.bun/bin/trekker`); run `trekker --toon <command>` from the repo root".
- `AGENTS.md:21`: "(a Windows check or re-test)" → the owner's Mac check (owner's wording).
- The README "Development (Linux / WSL)" section belongs to SPM-77.

---

## EXIT verification (run on the Mac; every line must pass)

```sh
cd ~/Projects/"Stickerpack maker"

# Build and tests
bun install --frozen-lockfile
bun run build                                              # tsc --noEmit + vite build, exit 0
bun test                                                   # all pass
cargo test --manifest-path src-tauri/Cargo.toml            # all pass (README's day-to-day form adds --lib)

# Tracker
trekker --toon ready                                       # lists tasks, no error

# Vibe: prints READY and exit=0, or a fallback comment is recorded on SPM-84
timeout 120 vibe -p "Run: git log -1 --oneline; reply with its output and READY." \
  --model zai-glm-5-3 --thinking low --max-turns 4 --auto-approve --trust --output text; echo "exit=$?"

# Skills resolve without /mnt/c
for s in code-review review-cycle vibe-subagents wayfinder; do
  printf '%s -> ' "$s"; readlink ~/.claude/skills/$s; test -f ~/.claude/skills/$s/SKILL.md && echo "  ok"
done
grep -rln '/mnt/c\|/mnt/f' ~/.agents/skills ~/.claude/skills/ ~/.claude/settings.json \
  ~/.claude/projects/*/memory AGENTS.md docs/agents 2>/dev/null   # expect no output
```

In a `claude` session in the repo, check: `/skills` lists review-cycle, code-review, vibe-subagents and wayfinder from `~/.claude/skills`; `/memory` (or the auto-memory block) shows the restored `MEMORY.md`; `/plugin` shows trekker and mattpocock-skills enabled.

After EXIT passes, close out SPM-84 from the main checkout. Retiring the WSL-only memories (§6 step 6) is part of the task.
