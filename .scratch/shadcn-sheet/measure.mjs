// Headless-Chromium measurement + screenshots. usage: node measure.mjs <outDir>
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { extname, join } from "node:path";

const out = process.argv[2];
const fix = process.argv[3] === "fix";
mkdirSync(out, { recursive: true });
const dist = new URL("./dist/", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf" };
const server = createServer((req, res) => {
  const p = join(dist, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!existsSync(p)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" }).end(readFileSync(p));
}).listen(5291);

const browser = await chromium.launch({
  executablePath: process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",
  args: ["--no-sandbox"],
});
const results = {};
for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 2400, height: 1200 }, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:5291/?theme=${theme}${fix ? "&fix=1" : ""}`);
  await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" });
  await page.waitForTimeout(400);
  await page.keyboard.press("Tab");
  results[theme] = await page.evaluate(() => {
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const over = (f, b) => { const a = f[3]; return [0, 1, 2].map((i) => f[i] * a + b[i] * (1 - a)).concat([1]); };
    const lum = (c) => { const l = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
    const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { // effective opaque background of el's own fill over its ancestors
      const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e);
      let acc = [255, 255, 255, 1];
      for (const e of chain.reverse()) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) acc = over(c, acc); }
      return acc;
    };
    const surface = (el) => el.parentElement ? bgOf(el.parentElement) : [255, 255, 255, 1];
    const r1 = (n) => Math.round(n * 100) / 100;
    const px = (v) => parseFloat(v);
    const ringShadow = (cs, surf) => { // first 0-offset spread>=1 shadow
      const m = [...cs.boxShadow.matchAll(/(rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|#[0-9a-f]+)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s*(-?[\d.]+)px?/g)];
      for (const s of m) if (px(s[2]) === 0 && px(s[3]) === 0 && px(s[5]) >= 1) return { w: px(s[5]), ratio: r1(cr(over(rgba(s[1]), surf), surf)) };
      return null;
    };
    const measure = (el) => {
      const cs = getComputedStyle(el), rect = el.getBoundingClientRect(), surf = surface(el), fill = bgOf(el);
      const o = { h: r1(rect.height), w: r1(rect.width), radius: cs.borderTopLeftRadius, font: cs.fontSize, padX: cs.paddingLeft + "/" + cs.paddingRight, padY: cs.paddingTop };
      const txt = rgba(cs.color); o.textRatio = r1(cr(over(txt, fill), fill));
      o.fillRatio = r1(cr(fill, surf));
      const sides = ["Top","Right","Bottom","Left"].filter((s) => px(cs["border"+s+"Width"]) > 0).map((s) => r1(cr(over(rgba(cs["border"+s+"Color"]), surf), surf)));
      o.borderW = px(cs.borderTopWidth); o.borderRatio = sides.length ? Math.max(...sides) : null;
      o.ring = ringShadow(cs, surf);
      return o;
    };
    const focusInfo = (el) => {
      if (!el.focus) return null;
      el.focus();
      const cs = getComputedStyle(el), surf = surface(el), fill = bgOf(el);
      const f = { vis: el.matches(":focus-visible") };
      f.ring = ringShadow(cs, surf);
      const fs = ["Top","Right","Bottom","Left"].filter((s) => px(cs["border"+s+"Width"]) > 0).map((s) => r1(cr(over(rgba(cs["border"+s+"Color"]), surf), surf)));
      f.borderRatio = fs.length ? Math.max(...fs) : null;
      const ow = px(cs.outlineWidth); f.outline = cs.outlineStyle !== "none" && ow > 0 ? { w: ow, ratio: r1(cr(over(rgba(cs.outlineColor), surf), surf)) } : null;
      el.blur();
      return f;
    };
    const res = {};
    for (const cell of document.querySelectorAll(".c")) {
      const col = cell.dataset.col; res[col] ??= {};
      for (const el of cell.querySelectorAll("[data-m]")) {
        const k = el.dataset.m;
        const m = measure(el);
        if (["btn-primary","btn-secondary","btn-danger","text","number","select","checkbox","checkbox-off","tb-icon","tb-icon-sm","tb-icon-xs","p-number","p-select","p-checkbox","p-btn","p-btn-a","p-btn-b"].includes(k)) m.focus = focusInfo(el);
        if (k === "tabs" || k === "panel-tabs") {
          const t = el.querySelectorAll("button"); m.trigger = measure(t[0]); m.triggerInactive = measure(t[1]);
          m.focus = focusInfo(t[0]); m.rowW = r1(el.getBoundingClientRect().width);
          m.rightOverhang = r1(Math.max(...[...t].map((b) => b.getBoundingClientRect().right)) - el.closest("[data-m=panel]")?.getBoundingClientRect().right || 0);
        }
        if (k === "panel") {
          const pr = el.getBoundingClientRect();
          m.panelW = r1(pr.width); m.overflowX = r1(el.scrollWidth - el.clientWidth);
          m.children = {};
          for (const c of el.querySelectorAll("[data-m]")) if (c !== el) { const r = c.getBoundingClientRect(); m.children[c.dataset.m] = { right: r1(r.right - pr.right), w: r1(r.width) }; }
        }
        res[col][k] = m;
      }
    }
    return res;
  });
  await page.screenshot({ path: join(out, `sheet-${theme}${fix ? "-tuned" : ""}.png`), fullPage: true });
  await page.close();
}
writeFileSync(join(out, fix ? "measurements-tuned.json" : "measurements.json"), JSON.stringify(results, null, 1));
await browser.close(); server.close();
