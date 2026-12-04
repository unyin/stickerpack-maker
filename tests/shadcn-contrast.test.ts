import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// SPM-53: the app's colours mapped into shadcn's variables (src/shadcn.css)
// are measured, light and dark. Every asserted pair below must reach 3:1 (WCAG
// 1.4.11 for focus rings; the text pairs clear it too).
// --border is the exception: it draws decorative separators and frames only
// (the backdrop separates dialogs), exactly as before shadcn; it is reported
// in the table but not asserted.
// Owner revision 2026-12-02 (SPM-99): control boundaries are exempt from 3:1
// too. --input follows --border (the pre-SPM-53 frame colour) and is reported
// but not asserted; text pairs, focus rings and the state cues (accent-ink and
// tone boundaries) still are.

type Vars = Map<string, string>;

function declarations(css: string, selector: RegExp): Vars {
  const vars: Vars = new Map();
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of noComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test(m[1]!.trim())) continue;
    for (const d of m[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) {
      vars.set(d[1]!, d[2]!.trim());
    }
  }
  return vars;
}

const root = join(import.meta.dir, "..");
const appCss = readFileSync(join(root, "src", "styles.css"), "utf8");
const shadcnCss = readFileSync(join(root, "src", "shadcn.css"), "utf8");
const LIGHT = /^:root$/;
const DARK = /^:root\[data-theme="dark"\]$/;

function theme(dark: boolean): Vars {
  const all: Vars = new Map();
  for (const css of [appCss, shadcnCss]) {
    for (const [k, v] of declarations(css, LIGHT)) all.set(k, v);
  }
  if (dark) {
    for (const css of [appCss, shadcnCss]) {
      for (const [k, v] of declarations(css, DARK)) all.set(k, v);
    }
  }
  return all;
}

function resolve(vars: Vars, name: string, depth = 0): string {
  if (depth > 8) throw new Error(`var() cycle at ${name}`);
  const raw = vars.get(name);
  if (raw === undefined) throw new Error(`undefined token ${name}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(raw);
  return ref ? resolve(vars, ref[1]!, depth + 1) : raw;
}

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// [label, foreground token, background token, asserted]
const PAIRS: ReadonlyArray<readonly [string, string, string, boolean]> = [
  ["foreground / background", "--foreground", "--background", true],
  // The tooltip's own pair (T2): shadcn inverts the surface — a foreground fill
  // with background-coloured text — so it is measured as the text pair it is.
  ["background / foreground (tooltip)", "--background", "--foreground", true],
  ["foreground / card", "--foreground", "--card", true],
  ["card-foreground / card", "--card-foreground", "--card", true],
  ["popover-foreground / popover", "--popover-foreground", "--popover", true],
  ["primary-foreground / primary", "--primary-foreground", "--primary", true],
  ["primary-foreground / primary hover", "--primary-foreground", "--accent-hover", true],
  ["primary-foreground / live", "--primary-foreground", "--live-bg", true],
  ["secondary-foreground / secondary", "--secondary-foreground", "--secondary", true],
  ["muted-foreground / muted", "--muted-foreground", "--muted-sx", true],
  ["muted-foreground / background", "--muted-foreground", "--background", true],
  ["muted-foreground / card", "--muted-foreground", "--card", true],
  ["accent-foreground / accent", "--accent-foreground", "--accent-sx", true],
  ["destructive (text) / background", "--destructive", "--background", true],
  ["destructive (text) / card", "--destructive", "--card", true],
  ["destructive (text) / danger-bg", "--destructive", "--danger-bg", true],
  ["success (text) / success-bg", "--success", "--success-bg", true],
  ["success (text) / background", "--success", "--background", true],
  ["success (text) / card", "--success", "--card", true],
  ["muted-foreground / success-bg", "--muted-foreground", "--success-bg", true],
  ["warning (text) / warn-bg", "--warning", "--warn-bg", true],
  ["warning (text) / background", "--warning", "--background", true],
  ["warning (text) / card", "--warning", "--card", true],
  ["input (boundary, exempt) / background", "--input", "--background", false],
  ["input (boundary, exempt) / card", "--input", "--card", false],
  ["slider fill (exempt) / track", "--primary", "--muted-sx", false],
  ["primary border (accent-ink) / background", "--accent-ink", "--background", true],
  ["primary border (accent-ink) / card", "--accent-ink", "--card", true],
  ["destructive border / background", "--danger-border", "--background", true],
  ["destructive border / card", "--danger-border", "--card", true],
  ["success border / background", "--success-border", "--background", true],
  ["success border / card", "--success-border", "--card", true],
  ["warning border / background", "--warn-border", "--background", true],
  ["warning border / card", "--warn-border", "--card", true],
  ["warning border / success-bg", "--warn-border", "--success-bg", true],
  ["ring (focus, full opacity) / background", "--ring", "--background", true],
  ["ring (focus, full opacity) / card", "--ring", "--card", true],
  ["border (decorative, exempt) / background", "--border-sx", "--background", false],
  ["border (decorative, exempt) / card", "--border-sx", "--card", false],
];

const light = theme(false);
const dark = theme(true);

function table(): string[] {
  const rows = ["| Pair | Light | Dark |", "| --- | --- | --- |"];
  for (const [label, fg, bg] of PAIRS) {
    const l = contrast(resolve(light, fg), resolve(light, bg));
    const d = contrast(resolve(dark, fg), resolve(dark, bg));
    rows.push(`| ${label} | ${l.toFixed(2)} | ${d.toFixed(2)} |`);
  }
  return rows;
}

describe("shadcn variables carry the app colours at >= 3:1", () => {
  for (const [label, fg, bg, asserted] of PAIRS) {
    if (!asserted) continue;
    for (const [name, vars] of [["light", light], ["dark", dark]] as const) {
      test(`${label} (${name})`, () => {
        expect(contrast(resolve(vars, fg), resolve(vars, bg))).toBeGreaterThanOrEqual(3);
      });
    }
  }

  test("docs/SPEC.md section 2 table equals the computed ratios", () => {
    if (process.env.SHADCN_CONTRAST_TABLE) console.log(table().join("\n"));
    const spec = readFileSync(join(root, "docs", "SPEC.md"), "utf8");
    const documented = new Map<string, string>();
    for (const m of spec.matchAll(/^\s*\| (.+?) \| (\d+\.\d\d) \| (\d+\.\d\d) \|\s*$/gm)) {
      documented.set(m[1]!, `${m[2]} | ${m[3]}`);
    }
    const computed = new Map<string, string>();
    for (const row of table().slice(2)) {
      const m = /^\| (.+?) \| (\S+) \| (\S+) \|$/.exec(row)!;
      computed.set(m[1]!, `${m[2]} | ${m[3]}`);
    }
    expect(Object.fromEntries(documented)).toEqual(Object.fromEntries(computed));
  });

  // Focus and invalid states are drawn at full opacity: an alpha modifier on
  // a ring, border or outline colour (ring-ring/50, border-destructive/40,
  // outline-destructive/40) lowers it below the 3:1 the table above measures,
  // so no component may use one.
  const ALPHA = /\b(?:ring|border|outline)-(?:[a-z][\w-]*|\[[^\]]*\])\/\d+/;
  // A border colour set in a focus-visible state — the control's own
  // (`focus-visible:border-ring`) or a parent's state on its behalf
  // (`has-[…:focus-visible]:border-ring`, `[&:focus-visible]:border-ring`:
  // shadcn's input-group uses the first) — would replace the variant's rest
  // border. Border widths are not colours, named (`border-2`, `border-t-2`) or
  // arbitrary (`border-[3px]`, `border-[0.5rem]`).
  const FOCUS_BORDER = /(?:focus-visible:|focus-visible\]:)border-(?![xytblrse]?-?\d)(?!\[[0-9.]+(?:px|rem|em|%)?\])/;
  // The guard's own cases: what it must catch, and what must stay legal.
  test("the focus guard catches alpha modifiers and focus border overrides, and nothing else", () => {
    for (const bad of [
      "focus-visible:ring-ring/50",
      "ring-[var(--ring)]/50",
      "border-destructive/40",
      "focus-visible:border-ring",
      "focus-visible:border-destructive",
      "has-[[data-slot=input-group-control]:focus-visible]:border-ring",
      "[&:focus-visible]:border-input",
      "outline-destructive/40",
    ]) expect(ALPHA.test(bad) || FOCUS_BORDER.test(bad), bad).toBe(true);
    for (const good of [
      "focus-visible:ring-3",
      "aria-invalid:ring-destructive",
      "aria-invalid:border-destructive",
      "border border-input",
      "focus-visible:border-[3px]",
      "border-t-2",
      "has-[[data-slot][aria-invalid=true]]:border-destructive",
      "bg-input/30",
      "has-[[data-slot=input-group-control]:focus-visible]:ring-ring",
    ]) expect(ALPHA.test(good) || FOCUS_BORDER.test(good), good).toBe(false);
  });
  /** Every source file under `src/components`, hand-owned ones (picker, Tip) included. */
  function components(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return components(path);
      return /\.(tsx?|jsx?)$/.test(entry.name) ? [path] : [];
    });
  }
  test("no opacity modifier on ring or border colours in focus-visible: or aria-invalid: variants", () => {
    const offenders: string[] = [];
    for (const file of components(join(root, "src", "components"))) {
      // One utility per token: class strings are whitespace-separated, and a
      // parent-state form (`has-[…:focus-visible]:border-ring`) is one token.
      for (const token of readFileSync(file, "utf8").split(/[\s"'`]+/)) {
        if (!/(?:focus-visible|aria-invalid)/.test(token)) continue;
        if (ALPHA.test(token) || FOCUS_BORDER.test(token)) offenders.push(`${file.slice(root.length + 1)}: ${token}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
