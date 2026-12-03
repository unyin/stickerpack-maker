# ADR accuracy check (read-only)

You are fact-checking the Architecture Decision Records of the Stickerpack Maker repo (Tauri v2 + Rust backend + React 19/TypeScript front end, bun). Nobody will answer questions: work from the files.

## Environment (important)
- Your shell tool is PowerShell on Windows. Run every Linux command as: `wsl.exe --cd /home/xuser/spm -e bash -lc '<cmd>'`. /home/xuser/spm is a symlink to the repo; never use the real path (it contains a space).
- File tools take UNC paths: \\wsl.localhost\Ubuntu\home\xuser\spm\...
- READ-ONLY. Do not edit, create, delete, commit, push, or run trekker in the repo. Do not run `bun run e2e` and never `pkill`. The ONLY file you write is your report (below).
- Git refs: check against `main` (the working tree is main). Some ADR text describes work that is still unmerged; that work lives on the branch `origin/test/shadcn-t2-t4` (read it with `git show origin/test/shadcn-t2-t4:<path>` or `git grep <pattern> origin/test/shadcn-t2-t4`). Note when a claim is true only there.

## Task
Read every file in docs/adr/ (0001-0011, including the dated amendment sections). For EACH factual claim, check it against the repository: source code (src/, src-tauri/), config (package.json, src-tauri/tauri.conf.json, Cargo.toml), tests, docs/SPEC.md, GLOSSARY.md and git history. Typical claims: which library/crate/version is used, file and function names, how something works, what a test covers, numbers (sizes, limits, ports, counts), cross-references to other ADRs/SPEC sections, and statements of status (proposed/accepted/superseded).
Also check internal consistency: amendments vs the original text, ADRs that contradict each other or SPEC, broken cross-references, and terms used differently from GLOSSARY.md.
Do NOT judge whether the decisions are good; only whether the text is accurate and consistent with the repo. Do not flag style.

## Report
Write \\wsl.localhost\Ubuntu\home\xuser\spm-wt\adr-check\report.md:
1. One line per ADR: ACCURATE / MINOR ISSUES / INACCURATE.
2. Findings, most serious first. Each: ADR file + line or quote; what it says; what the repo shows, with evidence (file:line, command output or commit); severity (wrong / stale / unverifiable / inconsistent); a suggested corrected wording.
3. Claims you could not verify, and why.
Only report what you verified with evidence; if unsure, put it under "could not verify" rather than as a finding.
