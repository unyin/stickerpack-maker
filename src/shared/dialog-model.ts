// Pure rules of the app's two-option confirmation (SPEC §2 UI conventions, owner decision
// 2026-11-21): one design for every two-option question. The safe choice is the
// default (focused, primary); Esc and closing choose it.
import type { ReactNode } from "react";

export type Choice = "action" | "keep";

/** The safe choice: the default button, and what Esc and closing resolve to. */
export const SAFE_CHOICE: Choice = "keep";

export interface ConfirmSpec {
  /** Label of the action button (what the question proposes). */
  actionLabel: string;
  /** Label of the keep/cancel button. */
  keepLabel: string;
  /** Style the action as destructive. */
  danger?: boolean;
  /**
   * Put the keep button first. The convention is action first, keep last;
   * the "even WEBP is too large" question is the one exception (owner
   * decision 2026-11-22: "Maybe I can fix it" first).
   */
  keepFirst?: boolean;
  /**
   * A line centred under the button row: the quit question's "Press ⌘Q a second
   * time to quit" (SPM-115, owner 2026-12-09), which the quit guard switches on
   * and off while the question is open. Left out, the footer looks as it did.
   */
  actionNote?: ReactNode;
}

export interface ConfirmButton {
  label: string;
  value: Choice;
  variant: "primary" | "danger" | "secondary";
  /** A line shown centred under the button row; see `ConfirmSpec.actionNote`. */
  note?: ReactNode;
}

/** The two buttons, action first, keep last (unless `keepFirst`); the keep button is primary. */
export function confirmButtons(spec: ConfirmSpec): ConfirmButton[] {
  const action: ConfirmButton = { label: spec.actionLabel, value: "action", variant: spec.danger ? "danger" : "secondary" };
  if (spec.actionNote !== undefined) action.note = spec.actionNote;
  const keep: ConfirmButton = { label: spec.keepLabel, value: "keep", variant: "primary" };
  return spec.keepFirst ? [keep, action] : [action, keep];
}
