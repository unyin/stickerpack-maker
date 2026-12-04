// The S-02 reference-pixel comparison's decode-and-diff (harness half): both
// PNGs decode IN THE PAGE through the browser's own Image — no Node-side PNG
// decoder — and the mean per-channel delta and the outlier share come back
// for the test to assert. The mean absorbs the renderer's rounding; the
// outlier share catches any real shift.
import type { Page } from "playwright-core";

export interface PngDiff {
  width: number;
  height: number;
  refWidth: number;
  refHeight: number;
  /** Mean per-pixel channel delta, 0-255. */
  mean: number;
  /** The share of pixels moved by more than a rounding step (any channel delta > 16). */
  outliers: number;
}

/** Decode both PNGs in the page and measure how far `shot` sits from `reference`. */
export async function diffPngs(page: Page, shot: Buffer, reference: Buffer): Promise<PngDiff> {
  return page.evaluate(
    async ([shotB64, refB64]) => {
      const decode = async (b64: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height);
      };
      const a = await decode(shotB64 as string);
      const b = await decode(refB64 as string);
      if (a.width !== b.width || a.height !== b.height) return { width: a.width, height: a.height, refWidth: b.width, refHeight: b.height, mean: 255, outliers: 1 };
      let total = 0;
      let outliers = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        const d = Math.max(Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!));
        total += d;
        if (d > 16) outliers += 1;
      }
      const pixels = a.width * a.height;
      return { mean: total / pixels, outliers: outliers / pixels, width: a.width, height: a.height, refWidth: b.width, refHeight: b.height };
    },
    [shot.toString("base64"), reference.toString("base64")] as const,
  );
}
