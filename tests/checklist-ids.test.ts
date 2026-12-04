// Cross-checks the ids in tests/e2e/CHECKLIST.md against the ids in the test
// titles (SPM-111, W6): every id the suite runs must be claimed by the
// CHECKLIST's id table, every id claimed as automated — in the Automated
// section or that table — must have a test, and the table must name every
// file that carries ids, as a name that is a real file. The only ids allowed
// to go untested are the ones the two manual sections (Owner-only,
// Sheet-reviewed) own AND that neither the Automated section nor the table
// claims: the manual halves, whose headers say why (each O line also carries
// its own "Manual because").
//
// Ids are the bracketed tokens at the start of a title: `[#7]`, `[#5 bonus]`
// (whose id is `#5`), `[PL-04]`, `[S-10]`, `[O-12]`, `[SPM-98]`. Titles are
// the first string argument of e2e()/test() (and test.skip/test.todo) in
// tests/e2e/*.e2e.ts and tests/*.test.ts; nothing else is read, so an id
// mentioned in a comment or a fixture name cannot sneak in.
//
// Both the prose and the table write ranges: `[#8a]–[#8d]`, `` `[#8a]`–`[#8d]` ``
// (backticked endpoints are the same range), prefixed ones too (`[PL-06]–[PL-08]`),
// and the table's `` `PL-01`–`PL-11` ``.
// One expansion helper serves both, keeps the written zero padding (`PL-01`,
// not `PL-1`), walks letters only within one number (`#8a`–`#8d`), and expands
// letterless endpoints numerically (`#27`–`#30`) — never through char codes.
// A sub-letter test id (`#8b`, `PL-06b`) is claimed by its number's range.
import { expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const CHECKLIST = join(REPO, "tests", "e2e", "CHECKLIST.md");

/** The id shapes this file cross-checks. */
const idShape = (id: string): boolean =>
  /^#\d+[a-z]?$/.test(id) || /^(PL|PV|UL|ST|S|O|SPM)-\d+[a-z]?$/.test(id);
/** The bracketed token's id: `[#5 bonus]` -> `#5`. */
const bracketId = (raw: string): string => raw.split(/\s+/)[0]!;
/** A test id's base: the trailing sub-letter off, so `#8b` and `PL-06b` are
 * claimed by the number ranges their items sit in (`#8`, `PL-06`). */
const baseId = (id: string): string => id.replace(/[a-z]$/, "");

/** An id split into prefix (`#`, `PL-`…), number (with the zero padding it is
 * written with) and optional sub-letter. Null when `id` is not that shape. */
function idParts(id: string): { prefix: string; num: number; pad: number; letter: string } | null {
  const m = /^(#|[A-Z]+-)(0*\d+)([a-z]?)$/.exec(id);
  if (!m) return null;
  return { prefix: m[1]!, num: Number(m[2]), pad: m[2]!.length, letter: m[3] ?? "" };
}

/**
 * ONE range-expansion helper, shared by the prose and the id table. Zero
 * padding is kept (`PL-01`–`PL-11` expands to `PL-01`…`PL-11`, never `PL-1`);
 * lettered endpoints walk the letters of one number (`#8a`–`#8d`); letterless
 * endpoints expand numerically (`#27`–`#30`). Null when the endpoints are
 * not a range this file writes (different prefixes, numbers apart with a
 * letter on only one end, or a backwards range).
 */
function expandRange(from: string, to: string): Set<string> | null {
  const a = idParts(from);
  const b = idParts(to);
  if (!a || !b || a.prefix !== b.prefix) return null;
  const out = new Set<string>();
  if (a.letter && b.letter) {
    if (a.num !== b.num || a.letter > b.letter) return null;
    for (let c = a.letter.charCodeAt(0); c <= b.letter.charCodeAt(0); c++) {
      out.add(`${a.prefix}${a.num}${String.fromCharCode(c)}`);
    }
    return out;
  }
  if (!a.letter && !b.letter) {
    if (a.num > b.num) return null;
    for (let n = a.num; n <= b.num; n++) out.add(`${a.prefix}${String(n).padStart(a.pad, "0")}`);
    return out;
  }
  return null;
}

/** Add a claimed range, falling back to its endpoints when it does not
 * expand (so a malformed range still claims at least what it spells out). */
function addRange(ids: Set<string>, from: string, to: string): void {
  const range = expandRange(from, to);
  if (range) {
    for (const id of range) ids.add(id);
  } else {
    for (const id of [from, to]) if (idShape(id)) ids.add(id);
  }
}

/** Every id a piece of CHECKLIST text claims: bracketed ids, and en-dash
 * ranges of them whether the endpoints are backticked or not. */
function idsOf(text: string): Set<string> {
  const ids = new Set<string>();
  for (const m of text.matchAll(/\[([#\w-]+(?: bonus)?)\]/g)) {
    const id = bracketId(m[1]!);
    if (idShape(id)) ids.add(id);
  }
  for (const m of text.matchAll(/`?\[([#\w-]+)\]`?\s*–\s*`?\[([#\w-]+)\]`?/g)) {
    addRange(ids, m[1]!, m[2]!);
  }
  return ids;
}

/** Every test title in the file: e2e("...") / test("...") / test.skip("..."), multiline included. Titles are
 * double-quoted or template-literal strings (the #32 loop builds its titles from a template literal). */
function titlesOf(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const titles: string[] = [];
  const quoted = /\b(?:e2e|test(?:\.(?:skip|todo|only))?)\(\s*"((?:[^"\\]|\\.)*)"/g;
  const templated = /\b(?:e2e|test(?:\.(?:skip|todo|only))?)\(\s*`((?:[^`\\]|\\.)*)`/g;
  for (const re of [quoted, templated]) for (const m of source.matchAll(re)) titles.push(m[1]!);
  return titles;
}

// ---- The ids the suites really run ----
const testIds = new Set<string>();
const idsByE2eFile = new Map<string, Set<string>>();
for (const dir of [join(REPO, "tests", "e2e"), join(REPO, "tests")]) {
  for (const entry of readdirSync(dir)) {
    if (!/\.(e2e|test)\.ts$/.test(entry)) continue;
    const file = join(dir, entry);
    const ids = new Set<string>();
    for (const title of titlesOf(file)) for (const id of idsOf(title)) ids.add(id);
    for (const id of ids) testIds.add(id);
    if (entry.endsWith(".e2e.ts")) idsByE2eFile.set(entry, ids);
  }
}

// ---- The CHECKLIST: sections, bracketed ids, and the id table ----
const checklist = readFileSync(CHECKLIST, "utf8");
const sections = checklist.split(/^## /m); // [0] is the header before the first "## "
const section = (heading: string): string | undefined => sections.find((s) => s.startsWith(heading));

const ownerOnly = section("Owner-only on the real platform") ?? "";
const sheetReviewed = section("Sheet-reviewed") ?? "";
const automated = section("Automated") ?? "";
const idScheme = section("The id scheme") ?? "";
if (!ownerOnly || !sheetReviewed || !automated || !idScheme) {
  throw new Error("CHECKLIST.md lost one of its sections (Automated / Sheet-reviewed / Owner-only / The id scheme)");
}

/** The manual halves: the two sections whose headers say why they are manual. */
const manualIds = new Set<string>([...idsOf(ownerOnly), ...idsOf(sheetReviewed)]);

/** The id table's rows as their four cells: `| Prefix | Area | File | Ids |`. */
function tableRows(idSchemeText: string): string[][] {
  const rows: string[][] = [];
  for (const m of idSchemeText.matchAll(/^\|(.+)\|$/gm)) {
    const cells = m[1]!.split("|").map((c) => c.trim());
    if (cells.length === 4 && cells.every((c) => c !== "")) rows.push(cells);
  }
  return rows;
}
const rows = tableRows(idScheme);

/** Every id the table's Ids cells claim: every backticked token parsed —
 * single ids, lists and `A-01`–`A-03` ranges expanded, padding kept. */
function tableIds(rows: string[][]): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const m of row[3]!.matchAll(/`([^`]+)`(?:\s*–\s*`([^`]+)`)?/g)) {
      const [, from, to] = m;
      if (to === undefined) {
        if (idShape(from!)) ids.add(from!);
        continue;
      }
      addRange(ids, from!, to!);
    }
  }
  return ids;
}
const idTableIds = tableIds(rows);

/** The id table's File cells: every backticked name, its `.e2e.ts` suffix
 * dropped. An empty name is kept, so the existence check rejects it. */
function tableFiles(rows: string[][]): string[] {
  const files: string[] = [];
  for (const row of rows) {
    for (const m of row[2]!.matchAll(/`([^`]+)`/g)) files.push(m[1]!.replace(/\.e2e\.ts$/, ""));
  }
  return files;
}
const idTableFiles = tableFiles(rows);

test("the range expander: zero padding kept, letters within one number, letterless endpoints numeric", () => {
  expect([...expandRange("PL-01", "PL-11")!]).toEqual(["PL-01", "PL-02", "PL-03", "PL-04", "PL-05", "PL-06", "PL-07", "PL-08", "PL-09", "PL-10", "PL-11"]);
  expect([...expandRange("#1", "#45")!].slice(0, 3)).toEqual(["#1", "#2", "#3"]);
  expect([...expandRange("#8a", "#8d")!]).toEqual(["#8a", "#8b", "#8c", "#8d"]);
  // Letterless endpoints expand numerically — the old code walked char codes
  // 0..122 here, producing `#271`, `#27a`… out of a `#27`–`#30` range.
  expect([...expandRange("#27", "#30")!]).toEqual(["#27", "#28", "#29", "#30"]);
  expect(expandRange("#8a", "#45")).toBeNull(); // a letter on only one end
  expect(expandRange("PL-01", "PV-11")).toBeNull(); // different prefixes
  // The prose accepts both range spellings, backticked or not.
  expect([...idsOf("`[#8a]`–`[#8d]`")].sort()).toEqual(["#8a", "#8b", "#8c", "#8d"]);
  expect([...idsOf("[#8a]–[#8d]")].sort()).toEqual(["#8a", "#8b", "#8c", "#8d"]);
  // A prefixed range expands through its middle ids too, not just its two
  // endpoints (both spellings).
  expect([...idsOf("[PL-06]–[PL-08]")].sort()).toEqual(["PL-06", "PL-07", "PL-08"]);
  expect([...idsOf("`[PL-06]`–`[PL-08]`")].sort()).toEqual(["PL-06", "PL-07", "PL-08"]);
});

test("every id a test runs is claimed by the id table", () => {
  expect(testIds.size, "ids were parsed from the test titles").toBeGreaterThan(0);
  expect(idTableIds.size, "ids were parsed from the table's Ids cells").toBeGreaterThan(0);
  const missing = [...testIds]
    .filter((id) => !idTableIds.has(id) && !idTableIds.has(baseId(id)))
    .sort();
  expect(missing, "ids the suite runs that the id table does not claim (a sub-letter test like #8b is claimed by its number)").toEqual([]);
});

test("every id claimed as automated has a test; only a manual half nothing claims may go untested", () => {
  expect(testIds.size, "ids were parsed from the test titles").toBeGreaterThan(0);
  expect(idTableIds.size, "ids were parsed from the table's Ids cells").toBeGreaterThan(0);
  const claimed = new Set<string>([...idsOf(automated), ...idTableIds]);
  // The exemption is narrow: an id is excused only when a manual section owns
  // it AND neither the Automated section nor the table claims it — so an id
  // the table claims (the S and O rows included) always needs its test.
  const exempt = new Set([...manualIds].filter((id) => !claimed.has(id)));
  // A claimed number is backed by its sub-letter tests: `#8` by `[#8a]`–`[#8d]`.
  const backed = new Set<string>([...testIds, ...[...testIds].map(baseId)]);
  const unbacked = [...claimed]
    .filter((id) => !backed.has(id) && !exempt.has(id))
    .sort();
  expect(
    unbacked,
    "ids claimed as automated with no test (a claimed number is backed by its sub-letter tests); an id may go untested only when a manual section owns it and nothing claims it",
  ).toEqual([]);
});

test("the id table names every e2e file that carries ids, and no name that is not a real file", () => {
  const listed = new Set(idTableFiles);
  const unnamed = [...idsByE2eFile.entries()]
    .filter(([, ids]) => ids.size > 0)
    .map(([file]) => file.replace(/\.e2e\.ts$/, ""))
    .filter((file) => !listed.has(file))
    .sort();
  expect(unnamed, "id-bearing e2e files missing from the id table's File column").toEqual([]);

  const missingFiles = idTableFiles.filter((name) => {
    if (name === "") return true; // an empty name is not a file
    const candidates = [
      join(REPO, "tests", "e2e", `${name}.e2e.ts`),
      join(REPO, "tests", name),
      join(REPO, "tests", name.replace(/^tests\//, "")),
    ];
    return !candidates.some((p) => {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    });
  });
  expect(missingFiles, "names in the id table that are not real files (an empty name is not one)").toEqual([]);
});
