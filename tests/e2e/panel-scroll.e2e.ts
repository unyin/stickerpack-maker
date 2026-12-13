// Checklist "Panel scrolling" (items 44-45; owner rule 2026-12-02, SPEC §6
// Layout, SPM-95): when a window shrink would make a panel's contents spill,
// that panel's body becomes vertically scrollable — nothing clipped, nothing
// unreachable. Both panels' bodies share `.editor-tools-body`, and it stays a
// non-clipping box while its contents fit (the Text tab's font popup overlays
// the canvas by design), so the mode is the `data-scroll="1"` attribute
// useToolsBodyScroll keeps true exactly while scrollHeight exceeds clientHeight.
//
// Both cases run at the window floor's width. The floor HEIGHT is 600 (tauri.conf.json). The first case needs the
// left Select body to spill AND Paste to hang past its visible bottom, so it runs at 580 on every platform (see
// LEFT_TOOLS_CLIP_HEIGHT): macOS Chromium (San Francisco metrics) measures Select at 344px, and at 600 the body is in
// scroll mode but scrolls only 12px and Paste (bottom 522) is fully visible above the body's visible bottom (523, inside
// its 1px border). At 580 the scroll is 32px and Paste hangs past it (522 against 503). Linux was not re-measured after
// SPM-112's non-wrapping Tolerance row, so the case no longer relies on the 600 floor clipping there. The case then checks
// that at the real 600 floor each category scrolls to its end with its last control inside the body.
// At 1100x600 the right panel's three tabs all fit, because their boxes give way (measured on this
// tree: the Actions box is 278.4px tall of its 545px cap, the Layers box keeps its 216px cap). The second case drops
// the height to reach the right panel's own spill: measured thresholds on this tree, the body's client height is the
// window height minus 268px, so Emoji (172px of content) spills below a ~440px window, Layers (109px) below a ~377px
// window and Actions (54px) below a ~322px window. The 360px height is BELOW the production window's 600px minimum
// (tauri.conf.json minHeight), reached only through the harness: at the floor itself the right panel's boxes give
// way, so its body spills only below it. The case pins the scroll mechanism the owner rule describes. The left panel
// reaches its scroll mode at the floor too (a 12px range on macOS Chromium), but the clipped-Paste state needs 580.
import { expect } from "bun:test";
import type { Locator } from "playwright-core";
import { e2e } from "./harness/test";
import { KEYS } from "./harness/platform-text";
import { FIX, LEFT_TOOLS_CLIP_HEIGHT, type Ed } from "./harness/editor";

type BodyBox = { top: number; bottom: number; scrollTop: number; scrollHeight: number; clientHeight: number; clientWidth: number; scrollWidth: number; scroll: string | null };

/** The scroll body of a panel (`.editor-tools-body` inside the named aside). */
const bodyLoc = (e: Ed, aside: ".editor-tools" | ".editor-layers"): Locator => e.page.locator(`${aside} .editor-tools-body`);

/** A panel body: its box and its scroll state. */
const bodyOf = (e: Ed, aside: ".editor-tools" | ".editor-layers"): Promise<BodyBox> =>
  bodyLoc(e, aside).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      top: r.top,
      bottom: r.bottom,
      scrollTop: (el as HTMLElement).scrollTop,
      scrollHeight: (el as HTMLElement).scrollHeight,
      clientHeight: (el as HTMLElement).clientHeight,
      clientWidth: (el as HTMLElement).clientWidth,
      scrollWidth: (el as HTMLElement).scrollWidth,
      scroll: (el as HTMLElement).dataset.scroll ?? null,
    };
  });

/** One element's box, for comparing against the body's visible bottom. */
const boxOf = (e: Ed, sel: string | Locator) =>
  (typeof sel === "string" ? e.page.locator(sel) : sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height, width: r.width };
  });

e2e(
  "[#44] Select tools panel at a height where Paste is clipped (1100x580 on every platform, where the 600 floor no longer clips Paste): the body spills into scroll mode, Paste sits below its visible bottom until scrolled, and the click runs the real handler",
  async (e) => {
    await e.openImage(FIX.photo);
    expect(await e.activeToolTab()).toBe("Select");

    const body = await bodyOf(e, ".editor-tools");
    const bodyHeight = LEFT_TOOLS_CLIP_HEIGHT - 268;
    expect(body.clientHeight, "the body is the window height minus 268px").toBe(bodyHeight);
    expect(body.scrollHeight, "the Select category is taller than that body (content 344px on macOS Chromium)").toBeGreaterThan(bodyHeight);
    expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
    expect(body.scroll, "spilling contents turn the scroll mode on").toBe("1");
    // The BODY must not overflow horizontally (the owner rule is vertical);
    // the PANEL's own 207px scrollWidth is the owner-accepted tab-leaf
    // overhang (SPEC §6's leaves protrude past the 192px panel over the
    // canvas; accepted only until the icon pass, SPEC §9) — pre-existing at
    // 32px, unchanged here.
    expect(body.scrollWidth, "the body keeps the 192px panel's inner width").toBeLessThanOrEqual(body.clientWidth);

    // The last control of the category: the clipboard's Paste button.
    const paste = e.btn(`Paste (${KEYS.paste})`);
    const before = await boxOf(e, paste);
    // The body's VISIBLE bottom: inside its 1px border (as the 600-floor check below measures it).
    const visibleBottom = await bodyLoc(e, ".editor-tools").evaluate((el) => el.getBoundingClientRect().top + el.clientTop + el.clientHeight);
    expect(before.bottom, `Paste ends below the body's visible bottom (macOS Chromium at 580: 522 against ${visibleBottom})`).toBeGreaterThan(visibleBottom);
    expect(before.top, "…but it starts inside, so the clip is a partial one").toBeLessThan(body.bottom);

    await bodyLoc(e, ".editor-tools").evaluate((el) => void ((el as HTMLElement).scrollTop = el.scrollHeight));
    await e.settle(150);
    const scrolled = await bodyOf(e, ".editor-tools");
    expect(scrolled.scrollTop, "the body scrolled").toBeGreaterThan(0);
    const after = await boxOf(e, paste);
    expect(after.bottom, "Paste is fully in view after scrolling").toBeLessThanOrEqual(scrolled.bottom);

    // The click itself proves the mode does not swallow it: the harness grants
    // clipboard-read (SPM-96) and the clipboard holds no image, so the real
    // handler deterministically reports that in the message row.
    await paste.click();
    await e.settle(200);
    expect(await e.say()).toBe(`No image data on the clipboard. Copied an image file? Press ${KEYS.paste}.`);

    // The real window floor (tauri.conf.json minHeight 600), on every platform: scroll each category's body to its
    // end and the category's last control must then lie fully inside the body's visible rect, so nothing is clipped
    // without a way to reach it (the scroll mode being on is not enough; the range has to reach the control).
    await e.page.setViewportSize({ width: 1100, height: 600 });
    await e.settle(150);
    for (const tab of ["Select", "Text", "Paint", "Effects"] as const) {
      await e.toolTab(tab);
      await e.settle(150);
      const end = await bodyLoc(e, ".editor-tools").evaluate((el) => {
        const body = el as HTMLElement;
        body.scrollTop = body.scrollHeight;
        const visibleBottom = body.getBoundingClientRect().top + body.clientTop + body.clientHeight;
        const controls = [...body.querySelectorAll("button, input, select, textarea")].filter((c) => (c as HTMLElement).getBoundingClientRect().height > 0);
        const lastBottom = Math.max(...controls.map((c) => c.getBoundingClientRect().bottom));
        const result = { lastBottom, visibleBottom, count: controls.length, scroll: body.dataset.scroll ?? null };
        body.scrollTop = 0;
        return result;
      });
      expect(end.count, `${tab} at the 1100x600 floor: the category has controls`).toBeGreaterThan(0);
      expect(end.lastBottom, `${tab} at the 1100x600 floor, scrolled to its end: the last control is fully inside the body (data-scroll ${end.scroll})`).toBeLessThanOrEqual(end.visibleBottom + 0.5);
    }

    // (The tab stays on Effects from here; the toolbar checks below do not depend on the active tab.)
    // The size raise may not cost the top row its one line (SPEC §2, SPM-56):
    // the row is one control height tall (36px), its natural width still fits
    // the 1100px window and the flexible spacer keeps slack.
    const row = await e.page.locator(".editor-toolbar").evaluate((el) => {
      const r = el.getBoundingClientRect();
      const children = [...el.children].filter((c) => (c as HTMLElement).getBoundingClientRect().height > 0);
      const outside = children.filter((c) => {
        const b = c.getBoundingClientRect();
        return b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5;
      });
      return { height: r.height, scrollWidth: (el as HTMLElement).scrollWidth, clientWidth: (el as HTMLElement).clientWidth, outside: outside.length };
    });
    const spacer = await boxOf(e, ".editor-spacer");
    expect(row.height, "one control height, so nothing wrapped to a second line").toBeLessThanOrEqual(40);
    expect(row.outside, "every control sits inside the row's box").toBe(0);
    expect(row.scrollWidth, "the row's natural width fits the window").toBeLessThanOrEqual(row.clientWidth);
    expect(spacer.width, "the flexible spacer keeps its slack").toBeGreaterThan(20);
    expect(await e.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no page-level sideways scroll").toBe(0);
  },
  { viewport: { width: 1100, height: LEFT_TOOLS_CLIP_HEIGHT } },
);

e2e(
  "[#45] Right panel: nothing spills at the 1100x600 window floor (its boxes give way); at 1100x360 Layers and Emoji spill and scroll into view; the bottom-most control takes its click",
  async (e) => {
    // ---- the window floor: the boxes give way, so the scroll mode stays OFF ----
    await e.openImage(FIX.photo);
    for (const tab of ["Layers", "Actions", "Emoji"] as const) {
      await e.layerTab(tab);
      await e.settle(150);
      const body = await bodyOf(e, ".editor-layers");
      expect(body.scrollHeight, `${tab}: the contents fit at the floor`).toBeLessThanOrEqual(body.clientHeight + 0.5);
      expect(body.scroll, `${tab}: no scroll mode while the contents fit`).toBeNull();
    }
    // The Actions box gives way instead of pushing past the body: it is 20 rows
    // (545px) tall by design but capped and shrunk to fit at this height.
    await e.layerTab("Actions");
    await e.settle(150);
    expect(await boxOf(e, ".editor-actions-box").then((b) => b.height), "the 20-row box shrank below its cap").toBeLessThan(545);

    // ---- the shrunk window: the right panel's own spill ----
    await e.page.setViewportSize({ width: 1100, height: 360 });
    await e.settle(250);

    // Layers: the action grid's bottom row and the hint below it are clipped.
    await e.layerTab("Layers");
    await e.settle(200);
    const layers = await bodyOf(e, ".editor-layers");
    expect(layers.clientHeight, "92px of body at a 360px window").toBe(92);
    expect(layers.scrollHeight, "the Layers tab spills (measured 109)").toBeGreaterThan(92);
    expect(layers.scroll, "…so the scroll mode is on").toBe("1");
    // The grid's bottom row (Delete / Merge selected) is the panel's last
    // content: half of it is cut off before scrolling (its top is inside, its
    // bottom 15.5px past the body's bottom).
    expect((await boxOf(e, ".editor-cell-delete")).top, "the bottom row starts inside the body").toBeLessThan(layers.bottom);
    for (const cell of [".editor-cell-delete", ".editor-cell-merge"]) {
      expect((await boxOf(e, cell)).bottom, `${cell} hangs past the body's visible bottom`).toBeGreaterThan(layers.bottom);
    }

    // Scrolled into view by the body itself (the cells are disabled with a
    // single layer, so this proves reachability, not a state change).
    await e.page.locator(".editor-cell-merge").scrollIntoViewIfNeeded();
    await e.settle(150);
    const layersScrolled = await bodyOf(e, ".editor-layers");
    expect(layersScrolled.scrollTop, "Layers scrolled").toBeGreaterThan(0);
    for (const cell of [".editor-cell-delete", ".editor-cell-merge"]) {
      expect((await boxOf(e, cell)).bottom, `${cell} is fully in view now`).toBeLessThanOrEqual(layersScrolled.bottom);
    }

    // Emoji: the five-row box is its own fixed height, so it spills first of the
    // three tabs; its textarea is the bottom-most content and takes a click.
    await e.layerTab("Emoji");
    await e.settle(200);
    const emoji = await bodyOf(e, ".editor-layers");
    expect(emoji.scrollHeight, "the Emoji tab spills too (measured 172)").toBeGreaterThan(92);
    expect(emoji.scroll).toBe("1");
    const before = await boxOf(e, "#editor-emoji-input");
    expect(before.bottom, "the textarea's bottom is clipped before scrolling").toBeGreaterThan(emoji.bottom);

    await e.page.locator("#editor-emoji-input").scrollIntoViewIfNeeded();
    await e.settle(150);
    const emojiScrolled = await bodyOf(e, ".editor-layers");
    expect(emojiScrolled.scrollTop, "Emoji scrolled").toBeGreaterThan(0);
    expect((await boxOf(e, "#editor-emoji-input")).bottom, "the textarea is in view").toBeLessThanOrEqual(emojiScrolled.bottom);

    // The click reaches the control: the box takes the focus (no state change,
    // a typed emoji string would be the only thing that ever commits).
    await e.page.locator("#editor-emoji-input").click();
    await e.settle(150);
    expect(await e.page.evaluate(() => document.activeElement?.id ?? ""), "the click landed on the Emoji box").toBe("editor-emoji-input");
  },
  { viewport: { width: 1100, height: 600 } },
);
