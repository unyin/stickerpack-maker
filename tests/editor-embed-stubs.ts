// Import for its side effect, before anything that loads TextControls: the
// FontPicker and the eyedropper button build DOM, and these tests render the
// React markup server-side with no document. Both are ImperativeNode embeds
// (their nodes are never rendered here), so inert stand-ins are enough. The
// mock is process-wide in bun: a test that needs the REAL FontPicker or
// eyedropper must run in its own bun process, never alongside a test that
// imports this file.
import { mock } from "bun:test";

mock.module("../src/editor/view/font-picker", () => ({
  FontPicker: class {
    element = {} as HTMLElement;
    disabled = false;
    title = "";
    value = "";
    onChange(): void {}
    setFonts(): void {}
  },
}));
mock.module("../src/editor/view/eyedropper", () => ({
  EYEDROPPER_STEM: "Eyedropper",
  EYEDROPPER_TITLE: "Eyedropper — Pick a colour from the canvas",
  eyedropperButton: (_pick: () => void, enroll: { disabled: boolean }[]) => {
    const button = { disabled: false, title: "" };
    enroll.push(button);
    return button as unknown as HTMLButtonElement;
  },
}));
