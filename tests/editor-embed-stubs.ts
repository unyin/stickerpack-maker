// Import for its side effect, before anything that loads TextControls: the
// eyedropper button builds DOM, and these tests render the React markup
// server-side with no document. The eyedropper is an ImperativeNode embed
// (its node is never rendered here), so an inert stand-in is enough. The font
// picker needs no mock: since T2 it is a React component (the shadcn Command
// picker), and it renders in static markup like the rest of the panel. The
// mock is process-wide in bun: a test that needs the REAL eyedropper must run
// in its own bun process, never alongside a test that imports this file.
import { mock } from "bun:test";

mock.module("../src/editor/view/eyedropper", () => ({
  EYEDROPPER_STEM: "Eyedropper",
  EYEDROPPER_TITLE: "Eyedropper — Pick a colour from the canvas",
  eyedropperButton: (_pick: () => void, enroll: { disabled: boolean }[]) => {
    const button = { disabled: false, title: "" };
    enroll.push(button);
    return button as unknown as HTMLButtonElement;
  },
}));
