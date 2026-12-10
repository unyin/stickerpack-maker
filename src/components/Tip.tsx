// The app's one tooltip (SPEC §2): shadcn's Tooltip over Base UI, behind one
// wrapper so every control reads the same way. `text` is the contract string
// the call site already builds — "Name (Shortcut) — one-line description", or
// the blocker reason when the control is disabled — so nothing is added here.
//
// There is no wrapper element: Base UI's trigger IS the control, and its
// `render` prop merges its handlers and aria onto it. It comes from the
// primitive directly, not from `components/ui/tooltip`, whose TooltipTrigger
// stamps `data-slot="tooltip-trigger"` onto the trigger — that would push the
// app's own controls out of the app's unlayered element rules (styles.css,
// `button:not([data-slot])` and its siblings).
//
// A disabled control keeps the native `title` instead (owner decision
// CMT-837): Chromium suppresses the mouse events of a disabled control, so a
// styled tooltip could never open, and the blocker reason — which matters
// most there — would vanish with it. Which case applies is read off the child
// itself (`props.disabled`), never passed in: a caller repeating the control's
// own disabled expression could desync it, and a styled tip on a disabled
// control is the one combination that cannot work. `data-tooltip` rides both
// cases, so the markup tests can find the tip either way.
import { cloneElement, useRef, type ReactElement, type ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipProvider } from "./ui/tooltip";

/**
 * Hover delay before a tooltip opens, in ms: the one place to change it (owner
 * decision 2026-12-10, SPM-118: at least 1 s; it was 500, parked decision CMT-837).
 */
export const TOOLTIP_OPEN_DELAY = 1000;

interface TipProps {
  /** The tooltip's text; without one the child renders untouched. */
  text?: string;
  /** One control; its own `disabled` decides between the styled tip and the title. */
  children: ReactElement<TipTarget>;
}

/** What Tip reads off its child, and what it writes back on the disabled path. */
interface TipTarget {
  disabled?: boolean;
  title?: string;
  "data-tooltip"?: string;
}

/** The app's tooltip around one control. */
export function Tip({ text, children }: TipProps) {
  // Base UI's imperative handle on this one tooltip, so the popup's click can
  // close it without making `open` ours to drive: hover, the open delay and
  // the grouping of neighbours stay Base UI's.
  const actions = useRef<TooltipPrimitive.Root.Actions | null>(null);
  if (text === undefined || text === "") return children;
  // One tree for both cases, so a disabled toggle never remounts the control
  // (an input would lose its listeners and its typed text): the Tooltip root
  // stays, `disabled` only suppresses the popup, and the native title rides
  // the child while it is disabled. cloneElement keeps the child's own props.
  const disabled = children.props.disabled === true;
  const styled = disabled && children.type === Button;
  const target = cloneElement(
    children,
    styled ? ({ focusableWhenDisabled: true } as object) : disabled ? { title: text, "data-tooltip": text } : {},
  );
  return (
    <Tooltip
      disabled={disabled && !styled}
      actionsRef={actions}
      // Open on hover only: a focused text field must not keep a popup up over
      // its neighbours, and a focused control has a visible focus ring instead.
      // The popup stays hoverable (Base UI's default) because it now takes the
      // pointer — click-to-dismiss (owner ruling 2026-12-02, CMT-858) needs a
      // popup that can be reached and clicked, which an inert one never is.
      // Hovering the popup holds it open (Base UI's safe polygon), and leaving
      // both the trigger and the popup closes it, so no popup is left covering
      // a control.
      onOpenChange={(open, details) => {
        if (open && details.reason === "trigger-focus") details.cancel();
      }}
    >
      <TooltipPrimitive.Trigger render={target} data-tooltip={text} />
      {/* A click closes through Base UI's own close action. Stop React's
          portal bubbling so an ancestor such as a clickable pack row
          cannot act on the popup's click. */}
      {/* pre-line: a multi-line text (the Pack list's status badge lists one issue per
          line, SPEC §6) breaks where its "\n"s are, instead of running together. */}
      <TooltipContent className="whitespace-pre-line" onClick={(event) => {
        event.stopPropagation();
        actions.current?.close();
      }}>
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The tooltip timing, mounted once per React root (the shell, every view and
 * the shared dialog have roots of their own): one delay for the whole app, and
 * Base UI's grouping keeps neighbours instant once one is showing.
 */
export function TipProvider({ children }: { children: ReactNode }) {
  return <TooltipProvider delay={TOOLTIP_OPEN_DELAY}>{children}</TooltipProvider>;
}
