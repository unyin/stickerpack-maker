# Dev setup on the Mac, from zero

The guide for moving the development setup off the Windows/WSL machine to an Apple Silicon
Mac (Trekker task SPM-84). Work through it in order and tick each box.

- `[OWNER]` marks a step that needs the owner's hands: a dialog, a browser login, a password.
- Every other step can be pasted into Terminal by an agent.
- The install commands come from the WSL setup and from memory. If one fails or prints
  something unexpected, check the tool's own documentation for the current command rather
  than improvising.
- macOS's default shell is zsh. The agent scripts in `tools/agents/` need bash, which
  macOS ships: they start with `#!/bin/bash` and need nothing installed.

Owner decisions that shape this guide:

- no paid Microsoft, Parallels or Apple developer programs;
- a Windows VM on the Mac, if one is ever wanted, is UTM;
- Windows development stops with the move. Windows builds keep coming from the GitHub
  Actions workflow and are marked untested.

## 0. Before the old machine is switched off

Nothing of value may exist only there.

- [ ] Every branch is pushed. From the main checkout, `git branch -vv` shows no local
      branch without an upstream, except branches that were dropped on purpose.
- [ ] No commit is local only: `git log --branches --not --remotes --oneline` prints nothing.
- [ ] `git status --short` is empty in the main checkout. A changed `.trekker/trekker.db`
      means: commit it and push.
- [ ] The tracker is on GitHub: `git ls-remote origin refs/heads/main` and `git rev-parse main`
      print the same hash.
- [ ] The private dev bundle (ask the owner) is reachable from the Mac. It holds the
      Claude Code memory and the skills.
- [ ] Logins work without the old machine: GitHub, claude.ai, the Mistral console, and
      the OpenCode provider, from a phone or another device.

## 1. Base system

- [ ] `[OWNER]` Xcode Command Line Tools (the C compiler, git and make; Rust crates such
      as `webp` and `rusqlite` need it):
      ```sh
      xcode-select --install
      xcode-select -p        # prints /Library/Developer/CommandLineTools
      ```
- [ ] `[OWNER]` Homebrew (it asks for the login password):
      ```sh
      /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
      ```
      Then follow the two lines it prints at the end for adding Homebrew to PATH
      (`brew shellenv` in `~/.zprofile`). On Apple Silicon it installs under `/opt/homebrew`.

## 2. Toolchain

- [ ] Rust through rustup, the stable toolchain. On Apple Silicon the host target is
      `aarch64-apple-darwin`, installed by default. The old machine ran Rust 1.100.0:
      the same or a newer stable is fine.
      ```sh
      curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
      source "$HOME/.cargo/env"
      rustc --version
      ```
- [ ] Bun (the old machine ran 1.4.5):
      ```sh
      curl -fsSL https://bun.sh/install | bash
      bun --version
      ```
- [ ] Node. `bun run build` and `bun test` do not need it, but two things do: Tauri's
      `beforeDevCommand` and `beforeBuildCommand` (`tauri.conf.json` calls
      `node node_modules/...`), and the Trekker CLI, whose launcher runs on Node (18 or
      newer).
      ```sh
      brew install node
      node --version
      ```
- [ ] Tauri's macOS prerequisites. Tauri v2 lists two for macOS: the Xcode Command Line
      Tools and Rust, both installed above. See the prerequisites page,
      <https://v2.tauri.app/start/prerequisites/>, and check it for anything added since.
      The Tauri CLI itself is a devDependency (`@tauri-apps/cli`) and arrives with
      `bun install`. Building the app window also needs the Rust crates to compile, which
      the first `cargo` run in step 7 proves.
- [ ] uv, which installs Vibe in step 8:
      ```sh
      brew install uv
      ```
- [ ] Open a new Terminal window, then check that every tool is on PATH:
      ```sh
      for t in brew git rustc cargo bun node uv; do printf '%s: ' "$t"; command -v "$t" || echo MISSING; done
      ```

## 3. GitHub

- [ ] ```sh
      brew install gh
      ```
- [ ] `[OWNER]` Log in. Choose GitHub.com, HTTPS and the browser login. The token is kept
      in the macOS Keychain, not in a file:
      ```sh
      gh auth login --hostname github.com --git-protocol https --web
      gh auth setup-git
      gh auth status       # Logged in to github.com account unyin
      ```
- [ ] Git identity:
      ```sh
      git config --global user.name "unyin"
      git config --global user.email "<the same address as on the old machine>"
      ```

## 4. The repository

- [ ] Clone the public repository and fetch every branch:
      ```sh
      mkdir -p ~/Projects && cd ~/Projects
      gh repo clone unyin/stickerpack-maker
      cd stickerpack-maker
      git fetch --all
      ```
      On the old machine the folder was named `Stickerpack maker`. Renaming it is allowed:
      only the Claude Code memory folder depends on the path (step 9), and that step
      computes the name.
- [ ] Install the dependencies:
      ```sh
      bun install --frozen-lockfile
      ```

## 5. Trekker

The tracker lives in the repository, in `.trekker/trekker.db`. The rule that applied on
the old machine still applies: run `trekker` from the main checkout, never from a
worktree. There is no symlink to the main checkout on the Mac; agents use the real path.

- [ ] ```sh
      bun add -g @obsfx/trekker
      command -v trekker     # ~/.bun/bin/trekker
      ```
      If `~/.bun/bin` is not on PATH in a new Terminal, add it to `~/.zprofile` the same
      way `bun` and `node` were added.
- [ ] From the main checkout, the tracker answers:
      ```sh
      cd ~/Projects/stickerpack-maker && trekker --toon ready
      trekker --toon task show SPM-84
      ```

## 6. Claude Code

- [ ] ```sh
      curl -fsSL https://claude.ai/install.sh | bash
      claude --version
      ```
- [ ] `[OWNER]` Run `claude` in the repository once and complete `/login` in the browser.
      The login is kept in the Keychain. Accept the prompt that trusts the folder.

## 7. Build and tests

Run these in the main checkout (or in a worktree, after `bun install` there). Every line
must pass.

- [ ] ```sh
      bun run build
      ```
- [ ] ```sh
      bun test
      ```
- [ ] ```sh
      cd src-tauri && cargo test --lib; cd ..
      ```
      The first run downloads and compiles the crates, and needs the network for the ONNX
      runtime binaries. `cargo test --lib` is the form the README's day-to-day commands use.
- [ ] The e2e suite. On Linux without root it needed a workaround for two system libraries
      (`libnspr4`, `libnss3`). On macOS that workaround does not exist and is not needed:
      Playwright's own browser download replaces it.
      ```sh
      bunx playwright-core install chromium-headless-shell
      tools/agents/e2e-worktree.sh .        # the whole suite, a summary, and the path of the full log
      ```
      `e2e-worktree.sh` finds the downloaded headless shell under `${PLAYWRIGHT_BROWSERS_PATH:-~/Library/Caches/ms-playwright}`
      by itself. To choose another browser, set `E2E_CHROMIUM`; `tests/e2e/README.md` lists
      the other variables.
- [ ] `git status --short` is empty again after the tests.

### Building the macOS app

`src-tauri/tauri.macos.conf.json` is merged over `tauri.conf.json` on macOS only, so a
plain build makes the macOS bundles and the Windows build is unchanged.

```sh
bun run tauri build
```

- The app lands in `src-tauri/target/release/bundle/macos/Stickerpack Maker.app`, the disk
  image in `src-tauri/target/release/bundle/dmg/Stickerpack Maker_<version>_aarch64.dmg`.
- Apple Silicon only (`aarch64-apple-darwin`), not universal. The minimum is macOS 11.
- Ad-hoc signed (`signingIdentity` `-`), not notarized: the owner has no paid Apple
  Developer Program. `codesign -dv "src-tauri/target/release/bundle/macos/Stickerpack Maker.app"` shows `Signature=adhoc`.
- A local build is not quarantined and opens normally. A copy downloaded from elsewhere is
  quarantined. Try to open it once, then allow it in System Settings > Privacy & Security
  ("Open Anyway"). Or clear the flag, with the path of the downloaded app:
  `xattr -dr com.apple.quarantine "<where you saved>/Stickerpack Maker.app"`.
- ONNX Runtime is linked statically, so there is no dylib to ship. `build.rs` links
  clang's compiler-rt on macOS because ONNX Runtime's CoreML code needs it.

## 8. The agents

### Mistral Vibe

- [ ] ```sh
      uv tool install mistral-vibe
      command -v vibe          # ~/.local/bin/vibe
      vibe --version
      ```
- [ ] `[OWNER]` Run `vibe` once in the repository and sign in (a Mistral account or an
      API key). Accept the trust prompt for the folder. Do not copy the credentials file
      from the old machine: log in again.

### OpenCode

The OpenCode of the old machine was a Windows build, installed through npm on the Windows
side. It does not move: install the Mac build.

- [ ] Install OpenCode with its own installer, not Homebrew. The installer puts it in
      `~/.opencode/bin` and adds that folder to `PATH` in `~/.zshrc`. A second, Homebrew
      copy would come first on `PATH` without the logins, and the runner scripts would
      pick it up:
      ```sh
      curl -fsSL https://opencode.ai/install | bash
      command -v opencode      # ~/.opencode/bin/opencode
      opencode --version
      ```
- [ ] `[OWNER]` Log in to the model provider:
      ```sh
      opencode auth login
      ```
      The model names the repository's `AGENTS.md` pins, such as
      `mistral/zai-glm-5-3#high`, need that provider's login.

### Smoke tests

Each route must answer `READY`. The two runner scripts take a brief file, so write one
that asks for nothing else:

```sh
printf 'Reply with the single word READY and nothing else.\n\nDo not run any command. Do not read or write any file. This is a smoke test.\n' > /tmp/smoke-brief.md
```

- [ ] Vibe: prints `READY`, and the attempt line says `outcome=finished`:
      ```sh
      tools/agents/run-vibe-task.sh . /tmp/smoke-brief.md smoke
      ```
      The script stops the session after 4 hours on its own (`VIBE_TIME_LIMIT`), so it
      needs no `timeout` command, which macOS does not have.
- [ ] OpenCode: the session's output ends with `READY`:
      ```sh
      tools/agents/run-opencode-task.sh . /tmp/smoke-brief.md smoke <provider/model#variant>
      ```
      `<provider/model#variant>` is a model from the provider logged in above, for example
      the one `AGENTS.md` names for the implementer. The output is in the log file the
      script names; the script also stops a session that hangs.
- [ ] If a route fails, record it as a comment on SPM-84, from the main checkout, with
      the error and the route used instead:
      ```sh
      trekker comment add SPM-84 -a agent -c "Smoke test FAILED on macOS for <route>: <error>. Fallback: <route>"
      ```

### The agent scripts

- [ ] Read `tools/agents/README.md`. It lists the scripts (the e2e runner, the Vibe and
      OpenCode runners, the Vibe watchdog, the CI watcher) and their rules.
- [ ] The scripts work on this machine. The self-test takes a minute or two, calls no
      model, and ends with `result: N ok, 0 failed`:
      ```sh
      tools/agents/selftest.sh
      ```
      It has only ever been written against the Linux behaviour of the commands it uses;
      a failed line here is the first sign of a difference on macOS.
- [ ] `tools/agents/pr-checks.sh <pr-number>` works from the checkout for a pull request
      that exists.

## 9. The private dev bundle (ask the owner)

The bundle holds the Claude Code memory and the skills. Ask the owner where it is and how
it is to be restored. Two things in it depend on paths, so they need care.

- [ ] **Memory** goes to `~/.claude/projects/<slug>/memory/`, where `<slug>` is the
      checkout path with `/` replaced by `-`. Every other character that is not a letter
      or a digit becomes `-` as well, so a space in the folder name counts. Compute it
      from inside the checkout, so it matches what Claude Code will look for:
      ```sh
      slug=$(printf '%s' "$PWD" | sed 's/[^A-Za-z0-9]/-/g')
      echo "$slug"          # for ~/Projects/stickerpack-maker: -Users-<user>-Projects-stickerpack-maker
      mkdir -p "$HOME/.claude/projects/$slug/memory"
      ```
      Then copy the memory files from the bundle into that folder.
- [ ] **Skills** go to `~/.agents/skills`. Claude Code finds them through links in
      `~/.claude/skills`, one per skill that the agents of this repository call for:
      ```sh
      mkdir -p ~/.claude/skills
      for s in code-review review-cycle vibe-subagents wayfinder; do
        ln -sfn "$HOME/.agents/skills/$s" "$HOME/.claude/skills/$s"
      done
      ls -l ~/.claude/skills
      ```
      Link, never copy: there is one copy of each skill, shared by every agent.
      `~/.claude/skills/synced` is not part of the bundle; Claude Code creates it itself.
- [ ] After the restore, nothing under `~/.agents/skills` or the memory folder names the
      old machine's paths any more:
      ```sh
      grep -rln '/mnt/c\|/home/xuser\|wsl' ~/.agents/skills ~/.claude/projects/*/memory 2>/dev/null
      ```
      A file it lists holds a memory or a skill line that is true only of the old
      machine. Rewrite the line for the Mac, or retire the note, with the owner.

## 10. What not to carry over

- [ ] The WSL paths. `/home/xuser/...`, `/mnt/c/...` and `/mnt/f/...` name the old
      machine only. Every script under `tools/agents/` takes paths as arguments or
      environment variables, so none of them is written anywhere in the repository's
      tooling.
- [ ] The `F:\Stickerpack maker` checkout. Its `origin` was the WSL repository, not
      GitHub, and its branches held nothing beyond `main`. It is not cloned to the Mac.
- [ ] The Windows OpenCode build. It was installed with npm on the Windows side and
      reached the worktrees through UNC paths and `wsl.exe`. Step 8 installs the Mac
      build; `tools/agents/run-opencode-task.sh` runs it where the worktree is.
- [ ] The `/home/xuser/spm` symlink to the main checkout. On the Mac, `trekker` and the
      scripts use the checkout's real path (`MAIN_CHECKOUT` for `run-vibe-task.sh`).
- [ ] The old machine's credentials files, its Vibe settings file and its Claude Code
      settings file that hold its paths. Log in again; set the settings again.
- [ ] The notes in the memory that describe the old setup (the Windows checkout's origin,
      the skills shared through Windows) are retired once the replacements in step 9 exist.

## Done

When every box is ticked, close SPM-84 from the main checkout: add a summary comment and
set the status to completed.

```sh
trekker comment add SPM-84 -a agent -c "Summary: dev setup moved to the Mac; build, bun test, cargo test --lib, e2e and the agent smoke tests pass."
trekker task update SPM-84 -s completed
```
