// Browser-side stand-ins for the Rust pixel work (src-tauri/src/editor/):
// compositing, cut, wand, compose, effects, text. They reproduce the wire
// FORMATS and the structural semantics the Editor's UI depends on (sizes,
// placement, "what is selected", refusals), not Rust's exact pixels (no
// tiny-skia anti-aliasing, a simplified glow). Pixels are straight RGBA.

export interface Img {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}
export interface Tf {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
}
export interface LayerIn {
  width: number;
  height: number;
  transform: Tf;
  text?: TextSpec;
  clip?: { x: number; y: number; width: number; height: number };
}
export interface TextSpec {
  text: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  outline: { color: string; width: number } | null;
}

export function toCanvas(img: Img): OffscreenCanvas {
  const c = new OffscreenCanvas(Math.max(1, img.width), Math.max(1, img.height));
  if (img.width && img.height) {
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.pixels), img.width, img.height), 0, 0);
  }
  return c;
}

export function fromCanvas(c: OffscreenCanvas): Img {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, pixels: d.data };
}

export function frameOf(img: Img): ArrayBuffer {
  const out = new ArrayBuffer(8 + img.pixels.length);
  const v = new DataView(out);
  v.setUint32(0, img.width, true);
  v.setUint32(4, img.height, true);
  new Uint8ClampedArray(out, 8).set(img.pixels);
  return out;
}

export function concat(...parts: ArrayBuffer[]): ArrayBuffer {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(new Uint8Array(p), o);
    o += p.byteLength;
  }
  return out.buffer;
}

export function placedFrame(x: number, y: number, img: Img): ArrayBuffer {
  const head = new ArrayBuffer(8);
  const v = new DataView(head);
  v.setInt32(0, x, true);
  v.setInt32(4, y, true);
  return concat(head, frameOf(img));
}

export function maskFrame(x: number, y: number, w: number, h: number, coverage: Uint8Array): ArrayBuffer {
  const head = new ArrayBuffer(16);
  const v = new DataView(head);
  v.setInt32(0, x, true);
  v.setInt32(4, y, true);
  v.setUint32(8, w, true);
  v.setUint32(12, h, true);
  return concat(head, coverage.slice().buffer);
}

/** Konva's order: translate, rotate (degrees), scale, about the layer's top-left. */
export function matrixOf(t: Tf): DOMMatrix {
  return new DOMMatrix().translate(t.x, t.y).rotate(t.rotation).scale(t.scaleX, t.scaleY);
}

function snap(v: number): number {
  return Math.abs(v - Math.round(v)) < 1e-3 ? Math.round(v) : v;
}

export function boundsOf(m: DOMMatrix, w: number, h: number) {
  const pts = [new DOMPoint(0, 0), new DOMPoint(w, 0), new DOMPoint(0, h), new DOMPoint(w, h)].map((p) => m.transformPoint(p));
  return {
    minX: snap(Math.min(...pts.map((p) => p.x))),
    minY: snap(Math.min(...pts.map((p) => p.y))),
    maxX: snap(Math.max(...pts.map((p) => p.x))),
    maxY: snap(Math.max(...pts.map((p) => p.y))),
  };
}

export interface Placed {
  img: Img;
  transform: Tf;
}

/** Draw `layers` (bottom to top) source-over into a window of the document. */
export function renderWindow(layers: Placed[], left: number, top: number, width: number, height: number): Img {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext("2d")!;
  for (const l of layers) {
    ctx.setTransform(new DOMMatrix().translate(-left, -top).multiply(matrixOf(l.transform)));
    ctx.drawImage(toCanvas(l.img), 0, 0);
  }
  return fromCanvas(c);
}

/** The union of the layers' transformed bounds, snapped out to whole pixels. */
export function unionWindow(layers: Placed[]) {
  let b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const l of layers) {
    const o = boundsOf(matrixOf(l.transform), l.img.width, l.img.height);
    b = { minX: Math.min(b.minX, o.minX), minY: Math.min(b.minY, o.minY), maxX: Math.max(b.maxX, o.maxX), maxY: Math.max(b.maxY, o.maxY) };
  }
  const left = Math.floor(b.minX);
  const top = Math.floor(b.minY);
  return { left, top, width: Math.max(1, Math.ceil(b.maxX) - left), height: Math.max(1, Math.ceil(b.maxY) - top) };
}

// ---- text ----

export interface TextRenderOut {
  img: Img;
  metrics: { originX: number; originY: number; ascent: number; descent: number; lineHeight: number };
}

export function renderText(spec: TextSpec): TextRenderOut {
  if (!spec.text.trim()) throw new Error("there is no text to draw");
  const lines = spec.text.split("\n");
  const font = `${spec.fontSize}px "${spec.fontFamily}", sans-serif`;
  const probe = new OffscreenCanvas(1, 1).getContext("2d")!;
  probe.font = font;
  const widest = Math.max(...lines.map((l) => probe.measureText(l).width));
  const ascent = spec.fontSize * 0.9;
  const descent = spec.fontSize * 0.25;
  const lineHeight = spec.fontSize * 1.2;
  const pad = Math.ceil((spec.outline?.width ?? 0) + 2);
  const width = Math.max(1, Math.ceil(widest) + pad * 2);
  const height = Math.max(1, Math.ceil(lineHeight * lines.length) + pad * 2);
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext("2d")!;
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  lines.forEach((line, i) => {
    const y = pad + i * lineHeight + (lineHeight - ascent - descent) / 2 + ascent;
    if (spec.outline) {
      ctx.strokeStyle = spec.outline.color;
      ctx.lineWidth = spec.outline.width * 2;
      ctx.strokeText(line, pad, y);
    }
    ctx.fillStyle = spec.color;
    ctx.fillText(line, pad, y);
  });
  return { img: fromCanvas(c), metrics: { originX: pad, originY: pad, ascent, descent, lineHeight } };
}

export function textFrame(r: TextRenderOut): ArrayBuffer {
  const head = new ArrayBuffer(20);
  const v = new DataView(head);
  [r.metrics.originX, r.metrics.originY, r.metrics.ascent, r.metrics.descent, r.metrics.lineHeight].forEach((n, i) => v.setFloat32(i * 4, n, true));
  return concat(head, frameOf(r.img));
}

// ---- request decoding ----

/** Split a merge/crop/effect body into placed layers (text layers render from their text). */
export function decodeLayers(body: Uint8Array, meta: LayerIn[]): Placed[] {
  let offset = 0;
  return meta.map((m) => {
    if (m.text) return { img: renderText(m.text).img, transform: m.transform };
    const len = m.width * m.height * 4;
    const pixels = new Uint8ClampedArray(body.buffer.slice(body.byteOffset + offset, body.byteOffset + offset + len));
    offset += len;
    return { img: { width: m.width, height: m.height, pixels }, transform: m.transform };
  });
}

export function merge(layers: Placed[]): ArrayBuffer {
  if (layers.length < 2) throw new Error("merging needs at least two layers");
  const w = unionWindow(layers);
  return placedFrame(w.left, w.top, renderWindow(layers, w.left, w.top, w.width, w.height));
}

export function crop(layers: Placed[], clips: NonNullable<LayerIn["clip"]>[]): ArrayBuffer {
  const outs = layers.map((l, i) => {
    const c = clips[i];
    const img = renderWindow([l], c.x, c.y, c.width, c.height);
    let keep = false;
    for (let p = 3; p < img.pixels.length; p += 4) if (img.pixels[p] > 0) { keep = true; break; }
    return { img, keep };
  });
  const flags = new ArrayBuffer(outs.length * 4);
  outs.forEach((o, i) => new DataView(flags).setUint32(i * 4, o.keep ? 1 : 0, true));
  return concat(flags, ...outs.filter((o) => o.keep).map((o) => o.img.pixels.slice().buffer));
}

// ---- selection masks ----

/** Even-odd point-in-polygon. */
export function inside(poly: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** A coverage grid (layer pixel grid) of the polygon (document px): whole pixels, pixel-centre rule. */
export function polygonCoverage(poly: [number, number][], width: number, height: number, t: Tf): Uint8Array {
  const inv = matrixOf(t).inverse();
  const cov = new Uint8Array(width * height);
  // The polygon is in document px; map each pixel centre to the document.
  const m = matrixOf(t);
  void inv;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = m.transformPoint(new DOMPoint(x + 0.5, y + 0.5));
      if (inside(poly, p.x, p.y)) cov[y * width + x] = 255;
    }
  }
  return cov;
}

export function boundsOfCoverage(cov: Uint8Array, width: number, height: number) {
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (cov[y * width + x]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
  if (x1 === 0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function cropBytes(src: Uint8Array, sw: number, r: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(r.width * r.height);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) out[y * r.width + x] = src[(r.y + y) * sw + r.x + x];
  return out;
}

/** Erase `cov` (0-255, the layer grid) from the layer: each pixel keeps its uncovered share of alpha. */
export function eraseCoverage(img: Img, cov: Uint8Array): Img {
  const pixels = new Uint8ClampedArray(img.pixels);
  for (let i = 0; i < cov.length; i++) pixels[i * 4 + 3] = Math.round((pixels[i * 4 + 3] * (255 - cov[i])) / 255);
  return { width: img.width, height: img.height, pixels };
}

/** The covered pixels as a cutout cropped to the coverage bounds. */
export function liftCoverage(img: Img, cov: Uint8Array) {
  const b = boundsOfCoverage(cov, img.width, img.height);
  if (!b) throw new Error("nothing visible is selected");
  const pixels = new Uint8ClampedArray(b.width * b.height * 4);
  let any = false;
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
    const s = (b.y + y) * img.width + b.x + x;
    const d = y * b.width + x;
    pixels.set(img.pixels.subarray(s * 4, s * 4 + 3), d * 4);
    pixels[d * 4 + 3] = Math.round((img.pixels[s * 4 + 3] * cov[s]) / 255);
    if (pixels[d * 4 + 3] > 0) any = true;
  }
  if (!any) throw new Error("nothing visible is selected");
  return { hole: eraseCoverage(img, cov), cutout: { width: b.width, height: b.height, pixels } as Img, x: b.x, y: b.y };
}

export function wand(img: Img, t: Tf, seed: [number, number], tolerancePct: number, feather: boolean) {
  const { width, height } = img;
  if (t.scaleX === 0 || t.scaleY === 0) throw new Error("the layer is scaled to nothing, so it cannot be selected");
  const local = matrixOf(t).inverse().transformPoint(new DOMPoint(seed[0], seed[1]));
  if (!(local.x >= 0 && local.x < width && local.y >= 0 && local.y < height)) throw new Error("Nothing to select there: that spot is outside the layer.");
  const sx = Math.floor(local.x), sy = Math.floor(local.y);
  const base = (sy * width + sx) * 4;
  if (img.pixels[base + 3] === 0) throw new Error("Nothing to select there: that spot is fully transparent.");
  const max = Math.floor((tolerancePct * 255) / 100);
  const s = [img.pixels[base], img.pixels[base + 1], img.pixels[base + 2]];
  const ok = (i: number) => Math.abs(img.pixels[i * 4] - s[0]) <= max && Math.abs(img.pixels[i * 4 + 1] - s[1]) <= max && Math.abs(img.pixels[i * 4 + 2] - s[2]) <= max;
  const filled = new Uint8Array(width * height);
  const stack = [sy * width + sx];
  while (stack.length) {
    const i = stack.pop()!;
    if (filled[i] || !ok(i)) continue;
    filled[i] = 1;
    const x = i % width, y = (i / width) | 0;
    if (x > 0) stack.push(i - 1);
    if (x + 1 < width) stack.push(i + 1);
    if (y > 0) stack.push(i - width);
    if (y + 1 < height) stack.push(i + width);
  }
  const cov = new Uint8Array(width * height);
  for (let i = 0; i < cov.length; i++) {
    if (!filled[i]) continue;
    const x = i % width, y = (i / width) | 0;
    const edge = (x > 0 && !filled[i - 1]) || (x + 1 < width && !filled[i + 1]) || (y > 0 && !filled[i - width]) || (y + 1 < height && !filled[i + width]);
    cov[i] = edge && feather ? 128 : 255;
  }
  const b = boundsOfCoverage(cov, width, height)!;
  return maskFrame(b.x, b.y, b.width, b.height, cropBytes(cov, width, b));
}

// ---- effects ----

function tinted(img: Img, color: string): OffscreenCanvas {
  const c = toCanvas(img);
  const ctx = c.getContext("2d")!;
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Outline or glow: the result is larger than the layer by the effect's reach, with its new transform. */
export function effect(layer: Placed, fx: Record<string, unknown>): ArrayBuffer {
  const t = layer.transform;
  const scale = Math.sqrt(Math.abs(t.scaleX * t.scaleY));
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("the layer is scaled to nothing, so the effect cannot be drawn");
  const reach = fx.kind === "outline" ? Number(fx.width) : Number(fx.radius) * 2;
  const pad = Math.ceil(reach / scale) + 1;
  const w = layer.img.width + pad * 2, h = layer.img.height + pad * 2;
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const color = String(fx.color);
  if (fx.kind === "outline") {
    const sil = tinted(layer.img, color);
    const r = reach / scale;
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      ctx.drawImage(sil, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
      ctx.drawImage(sil, pad + Math.cos(a) * r * 0.5, pad + Math.sin(a) * r * 0.5);
    }
  } else {
    const blur = (Number(fx.radius) / scale) * (Number(fx.softness) ?? 0.5);
    ctx.filter = `blur(${Math.max(0.5, blur)}px)`;
    ctx.globalAlpha = Number(fx.opacity);
    ctx.drawImage(tinted(layer.img, color), pad, pad);
    ctx.filter = "none";
    ctx.globalAlpha = 1;
  }
  ctx.drawImage(toCanvas(layer.img), pad, pad);
  const origin = matrixOf(t).transformPoint(new DOMPoint(-pad, -pad));
  const head = new ArrayBuffer(20);
  const v = new DataView(head);
  [origin.x, origin.y, t.scaleX, t.scaleY, t.rotation].forEach((n, i) => v.setFloat32(i * 4, n, true));
  return concat(head, frameOf(fromCanvas(c)));
}

/** Background removal stand-in: border-connected pixels close to the corner colour turn transparent. */
export function removeBackground(img: Img): Img {
  const { width, height } = img;
  const pixels = new Uint8ClampedArray(img.pixels);
  const ref = [pixels[0], pixels[1], pixels[2]];
  const near = (i: number) => Math.abs(pixels[i * 4] - ref[0]) < 24 && Math.abs(pixels[i * 4 + 1] - ref[1]) < 24 && Math.abs(pixels[i * 4 + 2] - ref[2]) < 24;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i] || !near(i)) continue;
    seen[i] = 1;
    pixels[i * 4 + 3] = 0;
    const x = i % width, y = (i / width) | 0;
    if (x > 0) stack.push(i - 1);
    if (x + 1 < width) stack.push(i + 1);
    if (y > 0) stack.push(i - width);
    if (y + 1 < height) stack.push(i + width);
  }
  return { width, height, pixels };
}

/** Compose: contributions merged into the grid's coverage (the wand's algebra: add = stronger, subtract = remove). */
export function compose(width: number, height: number, t: Tf, contributions: Array<Record<string, any>>, body: Uint8Array): ArrayBuffer {
  const cov = new Uint8Array(width * height);
  let bodyAt = 0;
  const m = matrixOf(t);
  contributions.forEach((c, n) => {
    let layer: Uint8Array;
    if (c.kind === "poly") {
      layer = polygonCoverage(c.points as [number, number][], width, height, t);
    } else {
      const src = body.subarray(bodyAt, bodyAt + c.width * c.height);
      bodyAt += c.width * c.height;
      const inv = matrixOf(c.transform).inverse();
      layer = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const d = m.transformPoint(new DOMPoint(x + 0.5, y + 0.5));
        const s = inv.transformPoint(d);
        const sx = Math.floor(s.x) - c.x, sy = Math.floor(s.y) - c.y;
        if (sx >= 0 && sy >= 0 && sx < c.width && sy < c.height) layer[y * width + x] = src[sy * c.width + sx];
      }
    }
    if (c.op === "subtract") {
      if (n === 0) throw new Error("a selection cannot start by subtracting: there is nothing to take from");
      for (let i = 0; i < cov.length; i++) if (layer[i]) cov[i] = 0;
    } else for (let i = 0; i < cov.length; i++) cov[i] = Math.max(cov[i], layer[i]);
  });
  const b = boundsOfCoverage(cov, width, height);
  if (!b) return maskFrame(0, 0, 0, 0, new Uint8Array(0));
  return maskFrame(b.x, b.y, b.width, b.height, cropBytes(cov, width, b));
}
