import { Fragment, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { TipProvider } from "@/components/Tip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { confirmButtons, SAFE_CHOICE, type ConfirmSpec } from "../shared/dialog-model";

interface DialogButton<T> {
  label: string;
  value: T;
  variant?: "primary" | "danger" | "secondary";
  /** Close with this button's value only if the action succeeds. */
  action?: () => Promise<boolean>;
  /**
   * A line under the button row (the quit question's ⌘Q note, SPM-115),
   * centred under the pair (owner 2026-12-09). A node that subscribes to its
   * own fact changes in place while the dialog is open.
   */
  note?: ReactNode;
}

export interface DialogHandle<T> {
  readonly dialog: HTMLElement;
  readonly result: Promise<T>;
  readonly buttons: ReadonlyMap<T, HTMLButtonElement>;
  close(value: T): void;
}

interface DialogEntry {
  id: number;
  render(nested: ReactNode): ReactNode;
}

let root: Root | undefined;
let nextId = 0;
const stack: DialogEntry[] = [];

/** Paint the whole stack: every dialog, and the tooltip timing their bodies need. */
function paint(): void {
  root!.render(
    <TipProvider>
      {renderDialogs()}
    </TipProvider>,
  );
}

function renderDialogs(index = 0): ReactNode {
  const entry = stack[index];
  if (!entry) return null;
  return <Fragment key={entry.id}>{entry.render(renderDialogs(index + 1))}</Fragment>;
}

/**
 * The app's button variants on shadcn's: `primary` keeps the fill and its
 * measured boundary, `danger` is the destructive tint, and everything else is
 * the outline button — the app's plain `secondary`, which the retired dialog
 * stylesheet drew the same way.
 */
export function dialogButtonVariant(
  variant: "primary" | "danger" | "secondary" | undefined,
): "default" | "destructive" | "outline" {
  return variant === "primary" ? "default" : variant === "danger" ? "destructive" : "outline";
}

/** Callers poll this synchronously in their keyboard and drop handlers. */
export function dialogOpen(): boolean {
  return stack.length > 0;
}

/** The shared modal entry point for async commands. React owns the body and its lifetime. */
export function openDialog<T>(
  title: string,
  body: ReactNode | ((handle: DialogHandle<T>) => ReactNode),
  buttons: DialogButton<T>[],
  cancel: T,
  options: {
    defaultChoice?: T;
    className?: string;
    /**
     * The first focus target, or `false` to leave focus alone (the caller
     * focuses once it has measured the rendered body).
     */
    initialFocus?: () => HTMLElement | null | boolean;
  } = {},
): DialogHandle<T> {
  root ??= createRoot(document.createElement("div"));
  const refs = new Map<T, HTMLButtonElement>();
  const opener = document.activeElement;
  let popup: HTMLDivElement | null = null;
  let settle!: (value: T) => void;
  let done = false;
  const result = new Promise<T>((resolve) => (settle = resolve));
  const handle: DialogHandle<T> = {
    get dialog() {
      return popup!;
    },
    buttons: refs,
    result,
    close(value) {
      if (done) return;
      done = true;
      // The entry leaves the stack only in a microtask, so the click or key
      // that closed this dialog finds it still open while it bubbles to the
      // elements around it. A listener on `document` may never see that event
      // at all — the Esc a dialog dismisses itself with does not get there
      // (SPM-115 review r8) — so that order must not be the only thing keeping
      // such a listener off the canvas: the Editor's ladder also drops an Esc
      // another handler has already consumed.
      queueMicrotask(() => {
        const index = stack.indexOf(entry);
        const wasTop = index === stack.length - 1;
        stack.splice(index, 1);
        flushSync(paint);
        if (wasTop && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        settle(value);
      });
    },
  };
  const content = typeof body === "function" ? body(handle) : body;
  const entry: DialogEntry = {
    id: nextId++,
    render: (nested) => (
      <Dialog
        open
        disablePointerDismissal
        onOpenChange={(open, details) => {
          if (!open && stack.at(-1) === entry && !details.event.defaultPrevented) handle.close(cancel);
        }}
      >
        <DialogContent
          ref={(node) => { popup = node; }}
          showCloseButton={false}
          className={`app-dialog max-w-[min(560px,calc(100%-2rem))] sm:max-w-[min(560px,calc(100%-2rem))] ${options.className ?? ""}`}
          initialFocus={() => {
            if (popup?.contains(document.activeElement)) return false;
            return options.initialFocus?.() ?? (options.defaultChoice === undefined ? true : refs.get(options.defaultChoice) ?? true);
          }}
          finalFocus={false}
        >
          <DialogTitle className="m-0">{title}</DialogTitle>
          <div className="app-dialog-body flex max-h-[65vh] flex-col gap-2.5 overflow-auto p-1.5 [&_p]:m-0">{content}</div>
          {/* The buttons keep their own row; the note line is centred under the
              whole row (owner 2026-12-09), so it sits under the pair rather
              than hanging under one button. */}
          <div className="flex justify-end">
            <div className="flex flex-col items-center gap-1">
              <DialogFooter className="m-0 flex-row flex-wrap justify-end border-0 bg-transparent p-0">
                {buttons.map((button, index) => {
                  const element = (
                    <Button
                      ref={(ref) => { if (ref) refs.set(button.value, ref); }}
                      type="button"
                      variant={dialogButtonVariant(button.variant)}
                      className="disabled:pointer-events-auto dark:bg-none"
                      onClick={async (event) => {
                        if (done || stack.at(-1) !== entry) return;
                        if (!button.action) return handle.close(button.value);
                        const target = event.currentTarget;
                        target.disabled = true;
                        try {
                          if (await button.action()) handle.close(button.value);
                        } finally {
                          target.disabled = false;
                        }
                      }}
                    >
                      {button.label}
                    </Button>
                  );
                  return <Fragment key={index}>{element}</Fragment>;
                })}
              </DialogFooter>
              {buttons.map((button, index) => (button.note ? <Fragment key={index}>{button.note}</Fragment> : null))}
            </div>
          </div>
        </DialogContent>
        {nested}
      </Dialog>
    ),
  };
  stack.push(entry);
  flushSync(paint);
  return handle;
}

export async function confirmChoice(title: string, body: ReactNode, spec: ConfirmSpec): Promise<boolean> {
  const chosen = await openDialog(title, body, confirmButtons(spec), SAFE_CHOICE, { defaultChoice: SAFE_CHOICE }).result;
  return chosen === "action";
}
