// The shadcn surfaces T2 hand-wrote (SPM-54): the tooltip wrapper, the Command
// picker's committed-field behaviour and the shared dialog's button wiring.
// The repo has no DOM test environment, so these are the rules that hold in
// static markup and in the modules' pure parts — a press, a hover and a
// focus are the owner's to see (SPEC §2's exit criteria are the manual test).
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Tip, TipProvider, TOOLTIP_OPEN_DELAY, createTipGate } from "../src/components/Tip";
import { Button } from "../src/components/ui/button";
import { Slider } from "../src/components/ui/slider";
import { Picker } from "../src/components/picker";
import { dialogButtonVariant, dialogOpen } from "../src/react/app-dialog";
import { confirmButtons } from "../src/shared/dialog-model";

const FAMILIES = ["Arial", "DejaVu Sans"] as const;
const matchAll = (items: readonly string[], query: string): readonly string[] =>
  items.filter((item) => item.toLowerCase().includes(query.toLowerCase()));

/** A font picker as the Editor builds it: one committed choice, type-to-search, the list closed. */
function picker(props: { value: string | null; disabled?: boolean; tooltip?: string }) {
  return renderToStaticMarkup(
    <Picker<string>
      kind="font"
      label="Font"
      placeholder="Choose a font…"
      emptyText="No font matches."
      items={FAMILIES}
      itemKey={(font) => font}
      itemText={(font) => font}
      match={matchAll}
      onPick={() => {}}
      value={props.value}
      disabled={props.disabled}
      tooltip={props.tooltip}
    />,
  );
}

// ---- The tooltip wrapper (SPEC §2's contract, one wrapper) ----

test("an enabled tip carries the text as data-tooltip and sets no native title", () => {
  const html = renderToStaticMarkup(
    <Tip text="Save… (Ctrl+S) — Flatten the canvas and save it">
      <button className="primary">Save…</button>
    </Tip>,
  );
  expect(html).toContain('data-tooltip="Save… (Ctrl+S) — Flatten the canvas and save it"');
  expect(html).toContain('data-base-ui-tooltip-trigger=""');
  expect(html).toContain(">Save…</button>");
  // A styled tooltip beside a native title would show twice.
  expect(html).not.toContain("title=");
});

test("a disabled tip keeps the blocker reason as the native title, because a disabled control's tooltip can never open", () => {
  // The control's own `disabled` is the whole signal: Tip takes no `disabled`
  // prop, so the tip and the control cannot disagree about it.
  const html = renderToStaticMarkup(
    <Tip text="The pack has no stickers yet">
      <button className="secondary" disabled>
        Upload…
      </button>
    </Tip>,
  );
  expect(html).toContain('title="The pack has no stickers yet"');
  expect(html).toContain('data-tooltip="The pack has no stickers yet"');
  // The tooltip trigger stays on the control (inert: the root is disabled), so the
  // tree is identical to the enabled one and a busy toggle never remounts it.
  expect(html).toContain('data-base-ui-tooltip-trigger=""');
});

test("a disabled shadcn Button keeps its styled tooltip: aria-disabled, no native disabled attribute, no title (SPM-93)", () => {
  const html = renderToStaticMarkup(
    <Tip text="The pack has no stickers yet">
      <Button disabled>Upload…</Button>
    </Tip>,
  );
  expect(html).toContain('data-tooltip="The pack has no stickers yet"');
  expect(html).toContain('aria-disabled="true"');
  expect(html).toContain('data-disabled=""');
  expect(html).not.toContain("title=");
  expect(html).not.toMatch(/\sdisabled=""/);
});

test("the Slider is one shadcn slider whose thumb input is the named range input", () => {
  const html = renderToStaticMarkup(<Slider min={1} max={100} step={1} value={8} aria-label="Width" onValueChange={() => {}} />);
  expect(html).toContain('data-slot="slider"');
  expect(html).toMatch(/<input[^>]*type="range"[^>]*aria-label="Width"|<input[^>]*aria-label="Width"[^>]*type="range"/);
  expect(html).toContain('min="1"');
  expect(html).toContain('max="100"');
});

test("a tip with no text leaves its control exactly as it was", () => {
  const html = renderToStaticMarkup(
    <Tip text={undefined}>
      <button className="secondary">New pack…</button>
    </Tip>,
  );
  expect(html).toBe('<button class="secondary">New pack…</button>');
});

// ---- The picker: the closed field is the committed choice ----

test("a picker with a choice shows it and keeps its list closed", () => {
  const html = picker({ value: "DejaVu Sans" });
  expect(html).toContain('value="DejaVu Sans"');
  // The list is drawn but hidden and empty, so nothing hangs open under the field.
  // The font list sits at its static position under the field (SPM-107/G14: its root is unpositioned).
  expect(html).toMatch(/<div hidden="" class="absolute [^"]*w-\[300px\]" data-picker-popup="font"/);
  expect(html).toContain('data-picker="font"');
});

test("an empty picker shows its placeholder, and a disabled one the reason", () => {
  const empty = picker({ value: null });
  expect(empty).toContain('value=""');
  expect(empty).toContain('placeholder="Choose a font…"');
  const disabled = picker({ value: "Arial", disabled: true, tooltip: "Font — Looking for the installed fonts…" });
  expect(disabled).toContain('disabled=""');
  expect(disabled).toContain('title="Font — Looking for the installed fonts…"');
});

// ---- The shared dialog's button wiring ----

test("the app's button variants map onto shadcn's, the plain one last", () => {
  expect(dialogButtonVariant("primary")).toBe("default");
  expect(dialogButtonVariant("danger")).toBe("destructive");
  expect(dialogButtonVariant("secondary")).toBe("outline");
  expect(dialogButtonVariant(undefined)).toBe("outline");
  // The confirmation's two buttons: action first, the safe keep last (SPEC §2).
  expect(confirmButtons({ actionLabel: "Delete", keepLabel: "Cancel", danger: true }).map((b) => b.label)).toEqual([
    "Delete",
    "Cancel",
  ]);
});

test("no dialog is open until one is opened", () => {
  // The keyboard guards and the drop handlers poll this; the stack is module state.
  expect(dialogOpen()).toBe(false);
});

// ---- Tooltip timing and interaction gate (SPM-118, owner 2026-12-10) ----

test("every tooltip waits 2 s", () => {
  expect(TOOLTIP_OPEN_DELAY).toBe(2000);
});

test("a used control's tooltip is suppressed until the pointer leaves it", () => {
  const gate = createTipGate();
  expect(gate.allows(), "a fresh hover may open").toBe(true);
  gate.interact();
  expect(gate.allows(), "a press, wheel or key shuts it").toBe(false);
  gate.interact();
  expect(gate.allows(), "more use keeps it shut").toBe(false);
  gate.rearm();
  expect(gate.allows(), "leaving and returning re-allows it").toBe(true);
});

test("a Tip renders its control through TipProvider with the contract text on it", () => {
  const html = renderToStaticMarkup(
    <TipProvider>
      <Tip text="A — a">
        <button>a</button>
      </Tip>
    </TipProvider>,
  );
  expect(html).toContain('data-tooltip="A — a"');
});
