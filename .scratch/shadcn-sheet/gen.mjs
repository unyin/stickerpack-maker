// Generates index.html: TODAY + the eight shadcn styles, same controls per column.
import { writeFileSync } from "node:fs";

const STYLES = [
  ["vega", "Clean, neutral, and familiar"],
  ["nova", "Reduced padding and margins"],
  ["maia", "Rounded, with generous spacing"],
  ["lyra", "Boxy and sharp, for mono fonts"],
  ["mira", "Made for compact interfaces"],
  ["luma", "Fluid, luminous, and soft"],
  ["sera", "Editorial and typographic"],
  ["rhea", "Like Luma but compact"],
];
const ICON = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>`;
const LICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4" aria-hidden="true"><path d="M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>`;
const CHEV = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 text-muted-foreground" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>`;
const CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>`;

const BTN = "cn-button group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none";
const btn = (v, size, label, extra = "", m = "") =>
  `<button type="button" data-m="${m}" class="${BTN} cn-button-variant-${v} cn-button-size-${size} ${extra}">${label}</button>`;
const input = (w, m, val, type = "text") =>
  `<input data-m="${m}" type="${type}" value="${val}" class="cn-input min-w-0 outline-none ${w}">`;
const select = (cls, m) =>
  `<button type="button" data-m="${m}" data-slot="select-trigger" data-size="default" class="cn-select-trigger flex ${cls} items-center justify-between whitespace-nowrap outline-none"><span data-slot="select-value" class="flex gap-1.5 line-clamp-1">Roboto</span>${CHEV}</button>`;
const cbx = (checked, m) =>
  `<button type="button" role="checkbox" data-m="${m}" ${checked ? 'data-checked aria-checked="true"' : 'aria-checked="false"'} class="cn-checkbox peer relative shrink-0 outline-none">${checked ? `<span data-slot="checkbox-indicator" class="cn-checkbox-indicator grid place-content-center text-current">${CHECK}</span>` : ""}</button>`;
const tabs = (m) =>
  `<div data-slot="tabs" data-orientation="horizontal" data-horizontal class="cn-tabs group/tabs flex flex-col"><div role="tablist" data-m="${m}" data-slot="tabs-list" data-variant="default" class="cn-tabs-list cn-tabs-list-variant-default group/tabs-list inline-flex w-fit items-center justify-center text-muted-foreground bg-muted">${["Select", "Paint", "Effects", "Text"]
    .map(
      (t, i) =>
        `<button type="button" role="tab" ${i === 0 ? "data-active" : ""} class="cn-tabs-trigger relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center whitespace-nowrap text-foreground/60 transition-all outline-none data-active:bg-background data-active:text-foreground dark:text-muted-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground">${t}</button>`,
    )
    .join("")}</div></div>`;
const dialog = (m) =>
  `<div data-m="${m}" data-slot="dialog-content" class="cn-dialog-content relative grid w-full" style="max-width:none"><div class="cn-dialog-header flex flex-col"><h2 class="cn-dialog-title">Save sticker</h2><p class="cn-dialog-description">Choose a format.</p></div><div class="cn-dialog-footer flex flex-row justify-end gap-2">${btn("outline", "default", "Cancel")}${btn("default", "default", "Save")}</div></div>`;
const tip = (m) =>
  `<div data-m="${m}" class="cn-tooltip-content w-fit max-w-xs bg-foreground text-background">Copy (Ctrl+C)</div>`;

function shadcnCell(kind, name) {
  const x = `style-${name}`;
  const wrap = (inner, extra = "") => `<div class="sx ${x} ${extra}" data-style="${name}">${inner}</div>`;
  switch (kind) {
    case "button":
      return wrap(`<div class="flex flex-wrap gap-2">${btn("default", "default", "Primary", "", "btn-primary")}${btn("outline", "default", "Secondary", "", "btn-secondary")}${btn("destructive", "default", "Delete", "", "btn-danger")}</div>`);
    case "text":
      return wrap(input("w-full", "text", "Pack title"));
    case "number":
      return wrap(`<div class="flex items-center gap-1.5 text-sm">${input("w-[72px]", "number", "512", "number")}<span>px</span></div>`);
    case "select":
      return wrap(select("w-full", "select"));
    case "checkbox":
      return wrap(`<div class="flex flex-col gap-2 text-sm"><label class="flex items-center gap-2">${cbx(true, "checkbox")}Keep ratio</label><label class="flex items-center gap-2">${cbx(false, "checkbox-off")}Outline</label></div>`);
    case "tabs":
      return wrap(tabs("tabs"));
    case "dialog":
      return wrap(dialog("dialog"));
    case "tooltip":
      return wrap(tip("tooltip"));
    case "toolbar":
      return wrap(`<div class="flex items-center gap-2">${btn("outline", "icon", LICON, "", "tb-icon")}${btn("outline", "icon-sm", LICON, "", "tb-icon-sm")}${btn("outline", "icon-xs", LICON, "", "tb-icon-xs")}</div>`);
    case "panel":
      return wrap(panel(name));
  }
}
const panel = (name) => `<div class="editor-tools" data-m="panel" style="width:192px">
  <div class="mb-px">${tabs("panel-tabs")}</div>
  <div class="editor-tools-body" style="border-top-left-radius:8px"><div class="editor-tool-section">
    <div class="editor-field gap-1.5 text-sm"><span>Size</span>${input("w-[72px]", "p-number", "512", "number")}<span>px</span></div>
    ${select("w-full", "p-select")}
    <label class="flex items-center gap-2 text-sm">${cbx(true, "p-checkbox")}Keep ratio</label>
    ${btn("outline", "default", "Merge selected", "w-full", "p-btn")}
    <div class="flex gap-2">${btn("default", "default", "OK", "flex-1", "p-btn-a")}${btn("outline", "default", "Cancel", "flex-1", "p-btn-b")}</div>
  </div></div></div>`;

const today = {
  button: `<div class="actions" style="margin:0"><button data-m="btn-primary" class="primary">Primary</button><button data-m="btn-secondary" class="secondary">Secondary</button><button data-m="btn-danger" class="danger">Delete</button></div>`,
  text: `<input data-m="text" class="editor-side-input" style="width:100%" value="Pack title">`,
  number: `<div class="editor-side"><input data-m="number" type="number" class="editor-side-input" value="512"><span>px</span></div>`,
  select: `<select data-m="select" class="theme-select" style="width:100%"><option>Roboto</option></select>`,
  checkbox: `<div class="editor-field" style="flex-direction:column;align-items:flex-start"><label><input data-m="checkbox" type="checkbox" checked> Keep ratio</label><label><input data-m="checkbox-off" type="checkbox"> Outline</label></div>`,
  tabs: `<div class="editor-tabrow" data-m="tabs" role="tablist" style="padding-left:0">${["Select", "Paint", "Effects", "Text"].map((t, i) => `<button class="editor-tool-tab" role="tab" aria-selected="${i === 0}">${t}</button>`).join("")}</div>`,
  dialog: `<div data-m="dialog" class="app-dialog" style="width:100%;padding:20px"><h2>Save sticker</h2><div class="app-dialog-body"><p>Choose a format.</p></div><div class="actions app-dialog-actions"><button class="secondary">Cancel</button><button class="primary">Save</button></div></div>`,
  tooltip: `<span class="muted" style="font-size:12px">native <code>title</code> attribute: OS-drawn, not styleable (SPEC §2 contract is text only)</span>`,
  toolbar: `<div class="view editor" style="max-width:none;margin:0"><div class="editor-toolbar"><button data-m="tb-icon" class="secondary">${ICON}</button></div></div>`,
  panel: `<div class="editor-tools" data-m="panel" style="width:192px"><div class="editor-tabrow" data-m="panel-tabs" role="tablist">${["Select", "Paint", "Effects", "Text"].map((t, i) => `<button class="editor-tool-tab" role="tab" aria-selected="${i === 0}">${t}</button>`).join("")}</div>
  <div class="editor-tools-body"><div class="editor-tool-section">
    <div class="editor-field"><span>Size</span><input data-m="p-number" type="number" class="editor-side-input" value="512"><span>px</span></div>
    <select data-m="p-select" class="theme-select" style="width:100%;padding:4px 6px"><option>Roboto</option></select>
    <label class="editor-field"><input data-m="p-checkbox" type="checkbox" checked> Keep ratio</label>
    <div class="editor-tool-list view editor" style="max-width:none;margin:0"><button data-m="p-btn" class="secondary">Merge selected</button></div>
    <div class="flex" style="display:flex;gap:8px"><button data-m="p-btn-a" class="primary" style="flex:1;padding:6px 4px">OK</button><button data-m="p-btn-b" class="secondary" style="flex:1;padding:6px 4px">Cancel</button></div>
  </div></div></div>`,
};

const ROWS = [
  ["button", "Button: primary / secondary / danger"],
  ["text", "Text input"],
  ["number", "Number input (72px)"],
  ["select", "Select trigger"],
  ["checkbox", "Checkbox"],
  ["tabs", "Tab row (4 leaves)"],
  ["dialog", "Dialog frame"],
  ["tooltip", "Tooltip"],
  ["toolbar", "Toolbar icon button"],
  ["panel", "192px editor panel"],
];
const cols = [["today", "TODAY (app CSS)", "the app's real CSS"], ...STYLES.map(([n, d]) => [n, n.toUpperCase(), d])];

let html = `<!doctype html><html><head><meta charset="utf-8"><title>shadcn style sheet (throwaway prototype)</title>
<script type="module" src="./main.ts"></script>
<style>
body{margin:0;padding:12px;background:var(--bg);color:var(--text);font-family:var(--font-ui);font-size:14px}
#app{height:auto;display:block}
.sheet{display:grid;grid-template-columns:110px repeat(${cols.length}, 250px);gap:1px;background:var(--text-line,#8884);width:max-content}
.sheet>div{background:var(--panel);padding:8px;min-width:0}
.sheet>.h{font-weight:700;background:var(--bg)}
.sheet>.h small{display:block;font-weight:400;color:var(--muted);font-size:11px}
.sheet>.rl{font-size:12px;color:var(--muted);background:var(--bg)}
.sheet>.c{overflow:visible}
</style></head><body><div id="app"><div class="sheet">`;
html += `<div class="h"></div>` + cols.map(([, t, d]) => `<div class="h">${t}<small>${d}</small></div>`).join("");
for (const [k, label] of ROWS) {
  html += `<div class="rl">${label}</div>`;
  for (const [n] of cols) html += `<div class="c" data-col="${n}">${n === "today" ? `<div data-style="today">${today[k]}</div>` : shadcnCell(k, n)}</div>`;
}
html += `</div></div></body></html>`;
writeFileSync(new URL("./index.html", import.meta.url), html);
