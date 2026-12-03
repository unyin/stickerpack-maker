// Cross-checks the ids in tests/e2e/CHECKLIST.md against the ids in the test
// titles (SPM-111, W6): an id the suite runs must appear in the CHECKLIST, an
// id the CHECKLIST claims as automated must have a test, and the id table at
// the top must name every file that carries ids (and no file that does not
// exist). The Owner-only and Sheet-reviewed sections are exempt from the
// "must have a test" rule: they are the manual halves, and the sections'
// headers say why (each O line also carries its own "Manual because").
//
// Ids are the bracketed tokens at the start of a title: `[#7]`, `[#5 bonus]`
// (whose id is `#5`), `[PL-04]`, `[S-10]`, `[O-12]`, `[SPM-98]`. Titles are
// the first string argument of e2e()/test() (and test.skip/test.todo) in
// tests/e2e/*.e2e.ts and tests/*.test.ts; nothing else is read, so an id
// mentioned in a comment or a fixture name cannot sneak in.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const CHECKLIST = join(REPO, "tests", "e2e", "CHECKLIST.md");

/** `[..]` contents of a title/checklist text, reduced to the id token. An
 * en-dash pair (`[#8a]–[#8d]`) claims the whole range, so it is expanded. */
function idsOf(text: string): Set<string> {
  const shape = (id: string): boolean => /^#\d+[a-z]?$/.test(id) || /^(PL|PV|UL|ST|S|O|SPM)-\d+[a-z]?$/.test(id);
  const ids = new Set<string>();
  for (const m of text.matchAll(/\[([#\w-]+(?: bonus)?)\]/g)) {
    const id = m[1]!.split(/\s+/)[0]!; // "[#5 bonus]" -> "#5"
    if (shape(id)) ids.add(id);
  }
  for (const m of text.matchAll(/\[([#\w]+)\]–\[([#\w]+)\]/g)) {
    const [, from, to] = m;
    const a = /^(.*?)(\d+)([a-z]?)$/.exec(from!)!;
    const b = /^(.*?)(\d+)([a-z]?)$/.exec(to!)!;
    if (a![1] !== b![1]) continue;
    const end = Number(b![2]);
    const endLetter = b![3] ? b![3].charCodeAt(0) : 0;
    for (let n = Number(a![2]); n <= end; n++) {
      for (let c = a![3] ? a![3].charCodeAt(0) : 0; c <= (n === end ? endLetter : 122); c++) {
        const id = `${a![1]}${n}${c ? String.fromCharCode(c) : ""}`;
        if (shape(id)) ids.add(id);
      }
    }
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

const bracketedIds = idsOf(checklist);
/** The manual halves: the two sections whose headers say why they are manual. */
const manualIds = new Set<string>([...idsOf(ownerOnly), ...idsOf(sheetReviewed)]);

/** The id table's Ids column: single ids and `A-01`–`A-03` ranges, expanded. */
function tableIds(idSchemeText: string): Set<string> {
  const ids = new Set<string>();
  for (const row of idSchemeText.matchAll(/^\|.+\| `([^`]+)` \|$/gm)) {
    for (const token of row[1]!.matchAll(/`([^`]+)`(?:\s*–\s*`([^`]+)`)?/g)) {
      const [, from, to] = token;
      const base = (id: string): [string, number, number] | null => {
        const m = /^(.*?)(\d+)([a-z]?)$/.exec(id)!;
        return m ? [m[1]!, Number(m[2]), m[3] ? m[3].charCodeAt(0) : 0] : null;
      };
      const a = base(from!);
      if (!a) continue;
      if (!to) {
        ids.add(from!);
        continue;
      }
      const b = base(to);
      if (!b || b[0] !== a[0]) continue;
      for (let n = a[1]; n <= b[1]; n++) ids.add(`${a[0]}${n}`);
    }
  }
  return ids;
}
const idTableIds = tableIds(idScheme);

/** The id table's File column, per row (basenames, without the .e2e.ts suffix). */
function tableFiles(idSchemeText: string): string[] {
  const files: string[] = [];
  for (const row of idSchemeText.matchAll(/^\| `[^`]+` \|.*\| ([^|]+) \| [^|]+ \|$/gm)) {
    for (const token of row[1]!.matchAll(/`([^`]+)`/g)) files.push(token[1]!.replace(/\.e2e\.ts$/, ""));
  }
  return files;
}
const idTableFiles = tableFiles(idScheme);

test("every id a test runs appears in the CHECKLIST", () => {
  const missing = [...testIds].filter((id) => !bracketedIds.has(id) && !idTableIds.has(id)).sort();
  expect(missing, "ids in test titles but missing from CHECKLIST.md").toEqual([]);
});

test("every id the CHECKLIST claims as automated has a test, or is a manual half that says why", () => {
  const claimed = new Set<string>([...idsOf(automated), ...idTableIds]);
  const unbacked = [...claimed]
    .filter((id) => !testIds.has(id) && !manualIds.has(id))
    .sort();
  expect(
    unbacked,
    "ids claimed as automated with no test; the Owner-only and Sheet-reviewed sections are the manual halves and the only exemptions",
  ).toEqual([]);
});

test("the id table names every e2e file that carries ids, and no file that does not exist", () => {
  const listed = new Set(idTableFiles);
  const unnamed = [...idsByE2eFile.entries()]
    .filter(([, ids]) => ids.size > 0)
    .map(([file]) => file.replace(/\.e2e\.ts$/, ""))
    .filter((file) => !listed.has(file))
    .sort();
  expect(unnamed, "id-bearing e2e files missing from the id table's File column").toEqual([]);

  const missingFiles = idTableFiles.filter((name) => {
    const asE2e = join(REPO, "tests", "e2e", `${name}.e2e.ts`);
    const asGiven = join(REPO, "tests", name);
    const asUnit = join(REPO, "tests", `${name.replace(/^tests\//, "")}`);
    return !existsSync(asE2e) && !existsSync(asGiven) && !existsSync(asUnit);
  });
  expect(missingFiles, "files named in the id table that do not exist").toEqual([]);
});
