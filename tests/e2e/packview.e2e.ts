// SPM-94 (no CHECKLIST item yet): the Pack view's Title field must show a full
// 64-character Title without clipping at the window's minimum size (1100x600,
// tauri.conf.json), with the header row intact. Layout is only measurable in a
// browser, so this lives in the e2e suite; SPEC §5 carries the numbers.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { type Ed } from "./harness/editor";

/** 64 "W": the widest text a Title may hold (limits.json pack.titleMaxChars). */
const TITLE = "W".repeat(64);

/** The header's other controls, by name, for the visibility and row checks. */
const headerControls = (e: Ed) =>
  [
    ["Short Name", e.field("Short Name")],
    ["the status button", e.page.locator('.pm-header-status button:has-text("Go Live")')],
    ["Upload…", e.page.locator('.pm-header-status button:has-text("Upload")')],
  ] as const;

e2e(
  "[SPM-94] a 64-character Title shows whole at the 1100x600 floor: the field wraps and the header row keeps Short Name and the status buttons",
  async (e) => {
    await e.openPack("Cats");
    const title = e.field("Title");
    // The layout assertion only needs the text in the field. (The fake backend has
    // no set_pack_title, so this field's value is not committed here; the store's
    // commit would write the stored Title back on change.)
    await title.fill(TITLE);
    await e.settle(200);

    const field = await title.evaluate((el) => {
      const t = el as HTMLTextAreaElement;
      const r = t.getBoundingClientRect();
      return {
        value: t.value,
        width: r.width,
        top: r.top,
        bottom: r.bottom,
        clientWidth: t.clientWidth,
        scrollWidth: t.scrollWidth,
        clientHeight: t.clientHeight,
        scrollHeight: t.scrollHeight,
      };
    });
    expect(field.value, "the field holds the whole Title").toBe(TITLE);
    // Shown, not scrolled out of sight: the text overflows neither axis.
    expect(field.scrollWidth, "the Title text is clipped horizontally").toBeLessThanOrEqual(field.clientWidth);
    expect(field.scrollHeight, "the Title text is clipped vertically").toBeLessThanOrEqual(field.clientHeight);

    // The header's other controls survive the wrapped row: Short Name and the
    // status row moved below the Title's line instead of being squeezed away.
    const controls = headerControls(e);
    for (const [name, loc] of controls) {
      expect(await loc.isVisible(), `${name} is still in the header`).toBe(true);
    }
    const shortBox = await controls[0][1].boundingBox();
    expect(field.width, "the Title field grew to its text").toBeGreaterThan(shortBox!.width);
    expect(shortBox!.y, "Short Name wrapped below the Title's line").toBeGreaterThanOrEqual(field.bottom - 1);
    for (const [name, loc] of controls.slice(1)) {
      const b = await loc.boundingBox();
      expect(b!.y, `${name} wrapped below the Title's line`).toBeGreaterThanOrEqual(field.bottom - 1);
    }

    const doc = await e.page.evaluate(() => ({
      scrollWidth: document.scrollingElement!.scrollWidth,
      clientWidth: document.scrollingElement!.clientWidth,
    }));
    expect(doc.scrollWidth, "the long Title pushes the page sideways").toBeLessThanOrEqual(doc.clientWidth);
  },
  { viewport: { width: 1100, height: 600 } },
);

// The other half of SPM-94: the wrapping field must not cost the header its one
// line while the Title fits it (SPEC §5's 2026-11-25 rule). "Cats" is the seed
// repair's short Title; no fixed widths here, so a wider Windows font still passes.
e2e(
  "[SPM-94] a Title that fits keeps the header on one line at the 1100x600 floor",
  async (e) => {
    await e.openPack("Cats");
    const title = await e.field("Title").boundingBox();
    // One row tall: the field's 38px single-row height (SPEC §5, .pm-title-input's
    // min-height), ±1px for fractional layout rounding. line-height is fixed, so a
    // wider Windows font does not change this.
    expect(title!.height, "the Title field is one row (38px) tall").toBeGreaterThanOrEqual(37.5);
    expect(title!.height, "the Title field is one row (38px) tall").toBeLessThanOrEqual(38.5);
    for (const [name, loc] of headerControls(e)) {
      const b = await loc.boundingBox();
      expect(b, `${name} is in the header`).not.toBeNull();
      // Same row: its vertical centre is inside the Title field's box.
      const centre = b!.y + b!.height / 2;
      expect(centre, `${name} sits on the Title's line`).toBeGreaterThanOrEqual(title!.y);
      expect(centre, `${name} sits on the Title's line`).toBeLessThanOrEqual(title!.y + title!.height);
    }
  },
  { viewport: { width: 1100, height: 600 } },
);
