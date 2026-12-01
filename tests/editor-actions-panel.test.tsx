// DOM identity of the Actions list's JSX port (S10, SPM-50): `ActionsList`
// rendered to static markup equals what `renderActionList()` built at 11bacb6
// (src/editor/view/actions-list.ts :114-143: li rows, the "current" badge span,
// the Select row's nested ol, the "No actions yet." line, aria-hidden fills up
// to ACTION_LIST_ROWS). Each expected string is transcribed from that function,
// not from the component. No DOM is needed: the component imports the model only.
import { expect, test } from "bun:test";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rectRegion, type Region } from "../src/editor/model/region";
import type { SelectionTrail } from "../src/editor/model/session";
import { actionList } from "../src/editor/view/actions-list";
import { ActionsList } from "../src/views/editor/ActionsList";

const NO_SELECTION: SelectionTrail = { states: [null], currentIndex: 0 };
const box = (x0: number, y0: number, x1: number, y1: number): Region => rectRegion({ x: x0, y: y0 }, { x: x1, y: y1 })!;

const OPEN = '<ol class="editor-actions-list" aria-label="Action history">';
const FILL = '<li class="editor-actions-fill" aria-hidden="true"></li>';
const BADGE = '<span class="editor-actions-badge">current</span>';
const EMPTY = '<li class="editor-actions-empty muted">No actions yet.</li>';
const fills = (n: number): string => FILL.repeat(n);

function markup(model: ReturnType<typeof actionList> | null): string {
  return renderToStaticMarkup(<ActionsList model={model} listRef={createRef<HTMLOListElement>()} />);
}

test("a fresh session: the start row current, the empty line, 18 fills", () => {
  const model = actionList({ labels: [null], currentIndex: 0 }, NO_SELECTION);
  expect(markup(model)).toBe(
    OPEN + `<li class="is-current" aria-current="step">Opened image${BADGE}</li>` + EMPTY + fills(18) + "</ol>",
  );
});

test("a trail with the present mid-way (after undo): only that row is current", () => {
  const model = actionList({ labels: [null, "Add image as layer", "Move layer up"], currentIndex: 1 }, NO_SELECTION);
  expect(markup(model)).toBe(
    OPEN +
      "<li>Opened image</li>" +
      `<li class="is-current" aria-current="step">Add image as layer${BADGE}</li>` +
      "<li>Move layer up</li>" +
      fills(17) +
      "</ol>",
  );
});

test("a Select row owns its nested steps; the nested rows count as lines", () => {
  const selection: SelectionTrail = { states: [null, box(0, 0, 2, 2), box(0, 0, 3, 3)], currentIndex: 2 };
  const model = actionList({ labels: [null, "Add text"], currentIndex: 1 }, selection);
  // rows: start, Add text, Select, two steps = 5 lines, so 15 fills.
  expect(markup(model)).toBe(
    OPEN +
      "<li>Opened image</li>" +
      `<li class="is-current" aria-current="step">Add text${BADGE}</li>` +
      '<li>Select<ol class="editor-actions-sub"><li>+ rectangle region</li><li>+ rectangle region</li></ol></li>' +
      fills(15) +
      "</ol>",
  );
});

test("more than 20 rows: no fills", () => {
  const labels = [null, ...Array.from({ length: 24 }, (_, i) => `Step ${i + 1}`)];
  const model = actionList({ labels, currentIndex: 24 }, NO_SELECTION);
  const html = markup(model);
  expect(html).not.toContain("editor-actions-fill");
  expect(html).toBe(
    OPEN +
      "<li>Opened image</li>" +
      labels
        .slice(1, 24)
        .map((l) => `<li>${l}</li>`)
        .join("") +
      `<li class="is-current" aria-current="step">Step 24${BADGE}</li>` +
      "</ol>",
  );
});

test("exactly 20 rows: no fills either", () => {
  const labels = [null, ...Array.from({ length: 19 }, (_, i) => `Step ${i + 1}`)];
  const html = markup(actionList({ labels, currentIndex: 0 }, NO_SELECTION));
  expect(html.match(/<li/g)).toHaveLength(20);
  expect(html).not.toContain("editor-actions-fill");
});

test("no session: an empty list", () => {
  expect(markup(null)).toBe(OPEN + "</ol>");
});
