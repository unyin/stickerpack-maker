// SPM-56: the Editor's controls are shadcn components, and a component's
// utility class list belongs to the component (src/components/ui), not to the
// markup these tests own. `tagOf` returns the whole opening tag of the element
// carrying a given attribute, so a test asserts what the app decides — the id,
// role, aria wiring, titles, disabled state and the app's own classes — plus,
// where SPEC §2 makes the choice itself the requirement (Save… is primary, Close
// carries the danger tone), the variant token that paints it.

/** The opening tag of the first element whose markup carries `attr` (a full attribute fragment, e.g. `title="Undo`). */
export function tagOf(html: string, attr: string): string {
  const at = html.indexOf(attr);
  if (at < 0) throw new Error(`no element carries ${attr}`);
  return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
}

/** A tag's class attribute, empty when it has none. */
export function cls(tag: string): string {
  const m = /class="([^"]*)"/.exec(tag);
  return m ? m[1]! : "";
}

/**
 * Markup with each shadcn component's own utility classes cut to the app's
 * classes: a component's class list belongs to src/components/ui, so a whole-DOM
 * comparison (editor-react-root) checks the app's own classes, ids, roles and
 * aria wiring without pinning shadcn's class text.
 */
export function appMarkup(html: string): string {
  return html.replace(/<([a-z]+)((?:[^>"']|"[^"]*")*)>/g, (tag, name: string, attrs: string) => {
    if (!/data-slot=/.test(attrs)) return tag;
    const classes = /class="([^"]*)"/.exec(attrs);
    if (!classes) return tag;
    // The invariant this filter encodes: the only app classes a data-slot
    // element carries today are the `editor-` layout hooks and the `tone-`
    // colour treatments. Any other prefix showing up here is a markup change,
    // not noise — widen this list deliberately when you make one.
    const kept = classes[1]!.split(" ").filter((c) => c.startsWith("editor-") || c.startsWith("tone-"));
    return `<${name}${attrs.replace(classes[0], `class="${kept.join(" ")}"`)}>`;
  });
}
