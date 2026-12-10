// SPM-118 (owner decision 2026-12-10): every tooltip waits 2 s of hover, a
// neighbour never opens instantly after another showed, and a control that was
// used (press, wheel, key) shows no tooltip until the pointer leaves it and
// comes back. Real pointer and wheel events, real time: the delay is the thing
// under test.
import { expect } from "bun:test";
import type { Locator } from "playwright-core";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const open = (e: Ed) => e.page.locator("[data-slot=tooltip-content][data-open]");
const shown = async (e: Ed) => await open(e).count();
const texts = async (e: Ed) => (await open(e).allInnerTexts()).join(" | ");

/** Move the pointer onto the middle of `loc` (a plain jump, one mousemove). */
async function onto(e: Ed, loc: Locator): Promise<void> {
  const b = (await loc.boundingBox())!;
  await e.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}
async function away(e: Ed): Promise<void> {
  await e.page.mouse.move(0, 0);
  await open(e).first().waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

e2e("[SPM-118] a tooltip opens after 2 s of hover, not before; a neighbour then also waits the full 2 s", async (e) => {
  await e.openImage(FIX.photo);
  const fit = e.btn("Fit in 512");
  const move = e.tool("Move");
  await away(e);
  await onto(e, fit);
  await wait(1500);
  expect(await shown(e), "nothing at 1.5 s").toBe(0);
  await open(e).first().waitFor({ state: "visible", timeout: 2000 });
  // Another control while the first is showing: no instant open, no following.
  await onto(e, move);
  await wait(300);
  expect(await shown(e), "the neighbour is not instant").toBe(0);
  await wait(1200);
  expect(await shown(e), "still nothing at 1.5 s on the neighbour").toBe(0);
  await open(e).first().waitFor({ state: "visible", timeout: 2000 });
});

e2e("[SPM-118] a clicked control shows no tooltip until the pointer leaves it and returns", async (e) => {
  await e.openImage(FIX.photo);
  const fit = e.btn("Fit in 512");
  await away(e);
  await onto(e, fit);
  await open(e).first().waitFor({ state: "visible", timeout: 4000 });
  await fit.click(); // the trigger itself: closes its tooltip
  expect(await shown(e), "the click closed it").toBe(0);
  await wait(2600);
  expect(await shown(e), "and it stays shut while the pointer stays").toBe(0);
  // A press before it ever opened cancels the pending open too.
  await away(e);
  await onto(e, fit);
  await wait(500);
  await e.page.mouse.down();
  await e.page.mouse.up();
  await wait(2600);
  expect(await texts(e), "a click during the delay cancels the opening").toBe("");
  await away(e);
  await onto(e, fit);
  await open(e).first().waitFor({ state: "visible", timeout: 4000 });
});

e2e("[SPM-118] a scrolled number field shows no tooltip between or after the scrolls until the pointer leaves and returns", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("tip");
  const size = e.field("Font size");
  await away(e);
  await onto(e, size);
  await open(e).first().waitFor({ state: "visible", timeout: 4000 });
  await e.page.mouse.wheel(0, -100);
  expect(await shown(e), "a wheel closes the open tooltip").toBe(0);
  await wait(2600);
  expect(await shown(e), "it does not come back after a pause").toBe(0);
  await e.page.mouse.wheel(0, -100);
  await wait(2600);
  expect(await shown(e), "nor after more scrolling").toBe(0);
  await away(e);
  await onto(e, size);
  await open(e).first().waitFor({ state: "visible", timeout: 4000 });
});

e2e("[SPM-118] typing into a number field shows no tooltip until the pointer leaves and returns", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("tip");
  const size = e.field("Font size");
  await away(e);
  await size.focus(); // focus without a pointer press, so only keydown can suppress
  await onto(e, size);
  await e.page.keyboard.type("7");
  await wait(2600);
  expect(await shown(e), "a key press suppresses it while the pointer stays").toBe(0);
  await away(e);
  await onto(e, size);
  await open(e).first().waitFor({ state: "visible", timeout: 4000 });
});
