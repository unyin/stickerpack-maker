// Checklist item 5 is owner-only (Windows system menu and AltGr). The in-page half of the contract is checked
// here as a bonus; it does NOT replace the owner's check, which is about what Windows does with the key.
import { expect, test } from "bun:test";
import { e2e } from "./harness/test";
import { FIX } from "./harness/editor";

test.skip("[#5] Alt press/release does not flip zoom or open the system menu; AltGr still types (OWNER-ONLY: needs Windows)", () => {});

e2e("[#5 bonus] the Editor marks a bare Alt keydown/keyup as handled while a session is open, and leaves it alone in a text field", async (e) => {
  const alt = (type: "keydown" | "keyup", target: "body" | "emoji") =>
    e.page.evaluate(
      ([t, w]) => {
        const el = w === "emoji" ? (document.querySelector("textarea.editor-emoji-input") as HTMLElement) : document.body;
        const ev = new KeyboardEvent(t, { key: "Alt", altKey: true, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        return ev.defaultPrevented;
      },
      [type, target] as const,
    );
  // no session: untouched
  expect(await alt("keydown", "body")).toBe(false);
  await e.openImage(FIX.photo);
  expect(await alt("keydown", "body")).toBe(true);
  expect(await alt("keyup", "body")).toBe(true);
  await e.layerTab("Emoji");
  expect(await alt("keydown", "emoji"), "a text field keeps the default (AltGr types there)").toBe(false);
});
