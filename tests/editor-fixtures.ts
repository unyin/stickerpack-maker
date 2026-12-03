// Shared fixtures for the Editor's unit tests (not a test file itself: bun test only runs *.test.ts).
import type { RgbaImage } from "../src/editor/model/image";

/** A transparent image of the given size: every pixel 0,0,0,0. */
export function blankImage(width: number, height = width): RgbaImage {
  return { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
}
