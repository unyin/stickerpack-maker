import { createElement, useLayoutEffect, useRef } from "react";

/**
 * The ref-embed helper (strangler pattern, S08): renders one host element and
 * appends an already-built DOM node into it on mount, removing it on unmount.
 * React never re-diffs the node's children, so an imperative island
 * (EffectControls blocks, font picker, eyedroppers) stays on screen inside the
 * React tree and keeps being driven imperatively.
 *
 * The host is `display: contents`: no box of its own, so the flex rows around
 * it lay out as they do with the node placed directly. It is the one wrapper
 * element the adoption adds to the DOM (lead ruling, 2026-11-27); an embed that
 * later ports to JSX drops its host. `as="span"` is for hosts inside a `p`.
 *
 * The append runs in a layout effect, so the node is in place before the first
 * paint and before the parent's own layout effects. The node is never
 * re-parented across renders: a different `node` is swapped in the same host.
 */
export function ImperativeNode({ node, as = "div" }: { node: Node; as?: "div" | "span" }) {
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const parent = host.current!;
    parent.appendChild(node);
    return () => {
      if (node.parentNode === parent) parent.removeChild(node);
    };
  }, [node]);
  return createElement(as, { ref: host, style: { display: "contents" } });
}
