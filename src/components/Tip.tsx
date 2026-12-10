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
import { cloneElement, useCallback, useRef, type ReactElement, type ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent } from "./ui/tooltip";

/**
 * Hover delay before a tooltip opens, in ms: the one place to change it (owner
 * decision 2026-12-10, SPM-118: 2 s, on every tooltip, never shortened by a
 * neighbour having shown; it was 500, parked decision CMT-837, then 1000).
 */
export const TOOLTIP_OPEN_DELAY = 2000;

/**
 * Whether a control's tooltip may open (owner 2026-12-10, SPM-118): any
 * interaction with the control (press, wheel, key, drag) suppresses it until
 * the pointer leaves the control and comes back. One gate per Tip.
 */
export interface TipGate {
  /** The control was used: the tooltip stays shut until `rearm`. */
  interact(): void;
  /**
   * The pointer entered or left the control (entering counts: a popup click or
   * wheel suppresses while the pointer was off the control, and it comes back
   * onto it from elsewhere): the next hover may open it again.
   */
  rearm(): void;
  /** Whether an opening may go ahead now. */
  allows(): boolean;
}

/** The events that count as using a control. */
const USE_EVENTS = ["pointerdown", "wheel", "keydown", "dragstart"] as const;

export function createTipGate(): TipGate {
  let suppressed = false;
  return {
    interact: () => void (suppressed = true),
    rearm: () => void (suppressed = false),
    allows: () => !suppressed,
  };
}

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
  // close it without making `open` ours to drive: hover stays Base UI's, and
  // the open delay is set per trigger (TOOLTIP_OPEN_DELAY; no delay group).
  const actions = useRef<TooltipPrimitive.Root.Actions | null>(null);
  const gate = useRef<TipGate | null>(null);
  const unwatch = useRef<(() => void) | null>(null);
  gate.current ??= createTipGate();
  // Stable across renders (they read refs only), so the callback ref below
  // attaches its native listeners once per element, not on every render.
  const used = useCallback(() => {
    gate.current!.interact();
    actions.current?.close();
  }, []);
  const watch = useCallback(
    (el: HTMLElement | null) => {
      unwatch.current?.();
      unwatch.current = null;
      if (el === null) return;
      for (const type of USE_EVENTS) el.addEventListener(type, used, { capture: true, passive: true });
      unwatch.current = () => {
        for (const type of USE_EVENTS) el.removeEventListener(type, used, true);
      };
    },
    [used],
  );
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
      // An opening that comes due after the control was used (its timer was
      // pending) is cancelled here; one already open is closed by `used`.
      onOpenChange={(open, details) => {
        if (open && (details.reason === "trigger-focus" || !gate.current!.allows())) details.cancel();
      }}
    >
      {/* Every interaction with the control (a press or drag, a wheel, a key)
          closes its tooltip and keeps it shut until the pointer leaves the
          control and returns (owner 2026-12-10, SPM-118). The listeners are
          native, in the capture phase, so they run before the control's own
          handlers and before any ancestor's (a scroll-stepping row may
          swallow the wheel), and also on a styled-disabled Button, whose
          React handlers Base UI drops. They never cancel or stop the event. */}
      <TooltipPrimitive.Trigger
        render={target}
        data-tooltip={text}
        delay={TOOLTIP_OPEN_DELAY}
        ref={watch}
        onMouseEnter={() => gate.current!.rearm()}
        onMouseLeave={() => gate.current!.rearm()}
      />
      {/* A click closes through Base UI's own close action. Stop React's
          portal bubbling so an ancestor such as a clickable pack row
          cannot act on the popup's click. */}
      {/* pre-line: a multi-line text (the Pack list's status badge lists one issue per
          line, SPEC §6) breaks where its "\n"s are, instead of running together. */}
      <TooltipContent className="whitespace-pre-line" onWheel={used} onClick={(event) => {
        event.stopPropagation();
        used();
      }}>
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Mounted once per React root (the shell, every view and the shared dialog have
 * roots of their own). It deliberately mounts no Base UI `Tooltip.Provider`: its
 * delay group opens a neighbour instantly while another tooltip is showing, and
 * even `timeout={0}` leaves that window open (the previous tooltip is still open,
 * held by its safe polygon, when the pointer enters the next control, and
 * `getOpenDelay` in TooltipTrigger.js returns 0 while the group's active id is
 * set). Without a provider `hasProvider` is false, so every trigger waits its own
 * `delay` (TOOLTIP_OPEN_DELAY): owner 2026-12-10, SPM-118, no grouping.
 */
export function TipProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
