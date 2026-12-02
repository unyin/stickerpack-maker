// The effect tools' settings (SPEC §6, SPM-8; the panel since SPM-15 D2):
// Outline and Glow show their settings with Apply and Cancel; Warp shows its
// brush. SPM-56 ported the settings' DOM onto React + shadcn components
// (views/editor/EffectControls.tsx) — the horizontal bar they once lived in is
// gone, and so is the imperative island's DOM. What stays HERE is the settings
// themselves, one instance per app run so the values survive a tab switch, and
// the small handlers surface the Editor wires once (change, a canvas pick,
// Apply, Cancel). Settings are not undo steps (CMT-183). Only the values live
// here; the Editor decides what they do.
import {
  GLOW_DEFAULTS,
  OUTLINE_DEFAULTS,
  glowEffect,
  outlineEffect,
  type Effect,
  type EffectKind,
  type GlowSettings,
  type OutlineSettings,
} from "../model/effects";
import { WARP_DEFAULTS, type WarpSettings } from "../model/warp";

export interface EffectControlHandlers {
  /** A setting changed (live, while a slider moves). */
  change(): void;
  /**
   * Start a canvas colour pick (CMT-296); the completed sample lands in
   * `apply`, which fires `change` as typing the colour would.
   */
  pick(apply: (hex: string) => void): void;
  apply(): void;
  cancel(): void;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export class EffectControls {
  private readonly outline: Mutable<OutlineSettings> = { ...OUTLINE_DEFAULTS };
  private readonly glow: Mutable<GlowSettings> = { ...GLOW_DEFAULTS };
  private readonly brush: Mutable<WarpSettings> = { ...WARP_DEFAULTS };

  constructor(private readonly handlers: EffectControlHandlers) {}

  /** Outline's current settings. */
  get outlineSettings(): Readonly<OutlineSettings> {
    return this.outline;
  }

  /** Glow's current settings. */
  get glowSettings(): Readonly<GlowSettings> {
    return this.glow;
  }

  /** The warp brush's current settings. */
  get warp(): WarpSettings {
    return { ...this.brush };
  }

  /** The current settings of an outline or glow, as Rust takes them. */
  effect(kind: EffectKind): Effect {
    return kind === "outline" ? outlineEffect(this.outline) : glowEffect(this.glow);
  }

  /** An outline setting changed in the panel (live, while its slider moves). */
  setOutline(patch: Partial<OutlineSettings>): void {
    Object.assign(this.outline, patch);
    this.handlers.change();
  }

  /** A glow setting changed in the panel (live, while its slider moves). */
  setGlow(patch: Partial<GlowSettings>): void {
    Object.assign(this.glow, patch);
    this.handlers.change();
  }

  /**
   * Take the warp settings a drag ended with. It does not notify: the caller is
   * the drag's command, whose own exit flush re-renders the panel's sliders.
   */
  setWarp(settings: WarpSettings): void {
    Object.assign(this.brush, settings);
  }

  /** A warp setting changed in the panel (live, while its slider moves). */
  setWarpSetting(patch: Partial<WarpSettings>): void {
    Object.assign(this.brush, patch);
    this.handlers.change();
  }

  /** Start a canvas colour pick; the sample lands exactly as typing the hex would. */
  pick(apply: (hex: string) => void): void {
    this.handlers.pick(apply);
  }

  apply(): void {
    this.handlers.apply();
  }

  cancel(): void {
    this.handlers.cancel();
  }
}
