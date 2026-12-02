// A tab leaf's label (SPM-102). The selected leaf is semibold (the Button
// `leaf` variant), and bold text is wider than regular text, so a plain label
// made the leaf — and every leaf after it — change width on each tab switch:
// the whole row shuffled sideways. The label therefore always lays out at its
// semibold width: a hidden, zero-height semibold copy of the text
// (`data-text`, see editor.css `.editor-tab-label`) sets the box's width, and
// the visible text sits inside it at whichever weight the leaf has.
export function TabLabel({ text }: { text: string }) {
  return (
    <span className="editor-tab-label" data-text={text}>
      {text}
    </span>
  );
}
