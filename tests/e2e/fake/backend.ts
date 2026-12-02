// The in-memory fake of the Rust backend, browser side. install.ts wires it
// into Tauri's IPC seam (mockIPC); tests steer it through `window.__e2e`.
import * as im from "./imaging";

export interface FakeFile {
  bytes: Uint8Array;
  mime: string;
  /** Declared size; an over-cap file is a thin real image so it stays cheap. */
  width: number;
  height: number;
}
interface Pack {
  id: number;
  title: string;
  shortName: string;
  status: "draft" | "live";
  thumbnail: string | null;
  folderRenameFrom: string | null;
}
interface Sticker {
  id: number;
  packId: number;
  position: number;
  fileName: string;
  format: "png" | "webp";
  emojiString: string;
}

export const CAP_SIDE = 2000;
const LIB = "C:\\Library";

export class Backend {
  libraryPath = LIB;
  generation = 1;
  files = new Map<string, FakeFile>();
  packs: Pack[] = [];
  stickers: Sticker[] = [];
  nextId = 100;
  /** Every command the app invoked, in order (name plus a small summary). */
  calls: { cmd: string; info?: unknown; meta?: Record<string, string> }[] = [];
  /** What the native pickers answer, one entry per call; an empty queue answers cancel (null). */
  dialogAnswers: unknown[] = [];
  /** Forced encoded sizes in bytes for the next saves: png and webp, consumed per call (last entry repeats). */
  forcedSizes: { png?: number[]; webp?: number[] } = {};
  /** What the last save request carried (target, format, emojiString, canvas). */
  lastSave: Record<string, unknown> | null = null;
  fonts = ["Arial", "Georgia", "Courier New", "DejaVu Sans", "Noto Sans", "Verdana"];

  // ---- files ----

  async makeImage(width: number, height: number, mime = "image/png", paint = "quadrants"): Promise<{ bytes: Uint8Array; mime: string }> {
    const c = new OffscreenCanvas(width, height);
    const ctx = c.getContext("2d")!;
    if (paint === "quadrants") {
      const half = (x: number, y: number, w: number, h: number, col: string) => {
        ctx.fillStyle = col;
        ctx.fillRect(x, y, w, h);
      };
      const w2 = Math.ceil(width / 2), h2 = Math.ceil(height / 2);
      half(0, 0, w2, h2, "#e53935");
      half(w2, 0, width - w2, h2, "#43a047");
      half(0, h2, w2, height - h2, "#1e88e5");
      half(w2, h2, width - w2, height - h2, "#fdd835");
      // a flat black dot in the middle, so the wand has a region of its own
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.max(2, Math.min(width, height) / 5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = paint;
      ctx.fillRect(0, 0, width, height);
    }
    const blob = await c.convertToBlob({ type: mime });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
  }

  async addFile(path: string, width: number, height: number, mime = "image/png", paint = "quadrants"): Promise<void> {
    const { bytes, mime: m } = await this.makeImage(width, height, mime, paint);
    this.files.set(path, { bytes, mime: m, width, height });
  }

  /** A pack with `count` stickers (512 px, quadrants), for the Library. */
  async addPack(title: string, shortName: string, count: number, emoji = "😀"): Promise<number> {
    const id = this.nextId++;
    this.packs.push({ id, title, shortName, status: "draft", thumbnail: null, folderRenameFrom: null });
    for (let i = 1; i <= count; i++) await this.addSticker(id, 512, 512, emoji);
    return id;
  }

  async addSticker(packId: number, w: number, h: number, emoji: string, format: "png" | "webp" = "png"): Promise<Sticker> {
    const position = this.stickers.filter((s) => s.packId === packId).length + 1;
    const fileName = `${String(position).padStart(2, "0")}.${format}`;
    const s: Sticker = { id: this.nextId++, packId, position, fileName, format, emojiString: emoji };
    this.stickers.push(s);
    await this.addFile(this.stickerPath(s), w, h, format === "png" ? "image/png" : "image/webp");
    return s;
  }

  private pack(id: number): Pack {
    const p = this.packs.find((q) => q.id === id);
    if (!p) throw new Error(`pack ${id} not found`);
    return p;
  }
  stickerPath(s: Sticker): string {
    return `${this.libraryPath}\\${this.pack(s.packId).shortName}\\${s.fileName}`;
  }
  private sticker(id: number): Sticker {
    const s = this.stickers.find((q) => q.id === id);
    if (!s) throw new Error(`sticker ${id} not found`);
    return s;
  }
  private fileOf(path: string): FakeFile {
    const f = this.files.get(path);
    if (!f) throw new Error(`cannot read ${path}: no such file`);
    return f;
  }

  /** Stickers whose Library record vanishes right after the Editor imports their file (a "gone origin" at session start). */
  vanishOnImport = new Set<number>();

  /** Test control: remove a sticker as if the Pack Manager deleted it. */
  deleteSticker(id: number): void {
    const s = this.sticker(id);
    this.stickers = this.stickers.filter((q) => q.id !== id);
    this.files.delete(this.stickerPath(s));
    let n = 1;
    for (const q of this.stickers.filter((x) => x.packId === s.packId).sort((a, b) => a.position - b.position)) q.position = n++;
  }

  // ---- views ----

  private fileInfo(path: string) {
    const f = this.files.get(path);
    return f ? { bytes: f.bytes.length, width: f.width, height: f.height } : null;
  }
  private packView(id: number) {
    const pack = this.pack(id);
    const stickers = this.stickers
      .filter((s) => s.packId === id)
      .sort((a, b) => a.position - b.position)
      .map((s) => {
        const file = this.fileInfo(this.stickerPath(s));
        return { ...s, missing: file === null, emojiWarning: null, file };
      });
    const thumbPath = pack.thumbnail ? `${this.libraryPath}\\${pack.shortName}\\${pack.thumbnail}` : null;
    return {
      pack,
      stickers,
      thumbnailMissing: pack.thumbnail !== null && !this.files.has(thumbPath!),
      thumbnailFile: thumbPath ? this.fileInfo(thumbPath) : null,
      packSizeWarning: null,
    };
  }
  private summary(p: Pack) {
    return { ...p, stickerCount: this.stickers.filter((s) => s.packId === p.id).length };
  }
  private appState() {
    return {
      libraryPath: this.libraryPath,
      libraryStatus: "ready",
      libraryError: null,
      emojiStyle: "android",
      customEmojiFontPath: null,
    };
  }

  // ---- IPC ----

  /** Commands held until released: the next call of each waits (to keep the Editor busy on purpose). */
  gates = new Map<string, { promise: Promise<void>; release: () => void }>();
  hold(cmd: string): void {
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    this.gates.set(cmd, { promise, release });
  }
  release(cmd: string): void {
    this.gates.get(cmd)?.release();
  }

  async handle(cmd: string, args: any, headers: Record<string, string> | undefined): Promise<unknown> {
    const gate = this.gates.get(cmd);
    if (gate) {
      this.calls.push({ cmd: `${cmd} (held)` });
      await gate.promise;
      this.gates.delete(cmd);
    }
    this.calls.push({ cmd, info: cmd.startsWith("editor_") && args instanceof Uint8Array ? `[${args.length} bytes]` : args, meta: headers });
    const header = (name: string) => JSON.parse(headers?.[name] ?? "null");
    const body = args instanceof Uint8Array ? args : new Uint8Array(0);
    switch (cmd) {
      // ---- app ----
      case "get_app_state":
        return this.appState();
      case "default_library_path":
        return LIB;
      case "create_library":
        this.libraryPath = args.path;
        this.generation++;
        return this.appState();
      case "repoint_library":
        this.libraryPath = args.path;
        this.generation++;
        // The new Library here is the same data restored elsewhere: ids still resolve in the
        // backend, so "gone" can only come from the app's own Library-generation bookkeeping.
        return this.appState();
      case "set_emoji_style":
        return this.appState();
      case "plugin:dialog|open":
      case "plugin:dialog|save":
        return this.dialogAnswers.length ? this.dialogAnswers.shift() : null;
      case "plugin:dialog|message":
        return "Ok";
      // ---- pack manager ----
      case "list_packs":
        return this.packs.map((p) => this.summary(p));
      case "list_pack_facts":
        return this.packs.map((p) => {
          const stickers = this.stickers.filter((s) => s.packId === p.id).sort((a, b) => a.position - b.position);
          return {
            ...this.summary(p),
            missingCount: 0,
            thumbnailMissing: false,
            emojiStrings: stickers.map((s) => s.emojiString),
            firstSticker: stickers[0] ? { id: stickers[0].id, format: stickers[0].format, missing: false } : null,
            checkError: null,
          };
        });
      case "open_pack":
      case "load_pack_view":
        return this.packView(args.packId);
      case "sticker_image": {
        const s = this.sticker(args.stickerId);
        return this.fileOf(this.stickerPath(s)).bytes.slice().buffer;
      }
      case "thumbnail_image": {
        const p = this.pack(args.packId);
        return this.fileOf(`${this.libraryPath}\\${p.shortName}\\${p.thumbnail}`).bytes.slice().buffer;
      }
      case "sticker_file_path":
        return this.stickerPath(this.sticker(args.stickerId));
      case "check_sticker_file":
        return null;
      case "suggest_short_name":
        return String(args.title).toLowerCase().replace(/\W+/g, "_");
      // ---- editor: files ----
      case "editor_probe_image": {
        const f = this.fileOf(args.path);
        return { width: f.width, height: f.height, exceedsCap: Math.max(f.width, f.height) > CAP_SIDE };
      }
      case "editor_import_image": {
        const f = this.fileOf(args.path);
        const out = im.frameOf(await this.decode(f.bytes, f.mime, args.scaleToFit));
        for (const id of [...this.vanishOnImport]) {
          const s = this.stickers.find((q) => q.id === id);
          if (s && this.stickerPath(s) === args.path) {
            this.stickers = this.stickers.filter((q) => q.id !== id);
            this.vanishOnImport.delete(id);
          }
        }
        return out;
      }
      case "editor_probe_pasted": {
        const bmp = await createImageBitmap(new Blob([body]));
        return { width: bmp.width, height: bmp.height, exceedsCap: Math.max(bmp.width, bmp.height) > CAP_SIDE };
      }
      case "editor_import_pasted":
        return im.frameOf(await this.decode(body, "", header("x-scale-to-fit") === true));
      case "editor_list_fonts":
        return this.fonts;
      // ---- editor: pixels ----
      case "editor_render_text":
        return im.textFrame(im.renderText(args.spec));
      case "editor_merge_layers":
        return im.merge(im.decodeLayers(body, header("x-merge-layers")));
      case "editor_crop_layers": {
        const meta = header("x-crop-layers") as im.LayerIn[];
        return im.crop(im.decodeLayers(body, meta), meta.map((m) => m.clip!));
      }
      case "editor_cut_layer": {
        const m = header("x-cut-layer");
        const img = this.rasterOf(body, m);
        const cov = im.polygonCoverage(m.polygon, m.width, m.height, m.transform);
        if (m.mode === "erase") return im.frameOf(im.eraseCoverage(img, cov));
        const out = im.liftCoverage(img, cov);
        return im.concat(out.hole.pixels.slice().buffer, im.placedFrame(out.x, out.y, out.cutout));
      }
      case "editor_wand_select": {
        const m = header("x-wand-select");
        return im.wand(this.rasterOf(body, m), m.transform, m.seed, m.tolerance, m.feather !== false);
      }
      case "editor_cut_mask": {
        const m = header("x-cut-mask");
        const img = this.rasterOf(body, m);
        const place = m.mask;
        const covPart = body.subarray(m.width * m.height * 4);
        const cov = new Uint8Array(m.width * m.height);
        for (let y = 0; y < place.height; y++) for (let x = 0; x < place.width; x++) cov[(place.y + y) * m.width + place.x + x] = covPart[y * place.width + x];
        if (m.mode === "erase") return im.frameOf(im.eraseCoverage(img, cov));
        const out = im.liftCoverage(img, cov);
        return im.concat(out.hole.pixels.slice().buffer, im.placedFrame(out.x, out.y, out.cutout));
      }
      case "editor_compose_mask": {
        const m = header("x-compose-mask");
        return im.compose(m.width, m.height, m.transform, m.contributions, body);
      }
      case "editor_apply_effect": {
        const m = header("x-effect");
        const [layer] = im.decodeLayers(body, [m]);
        return im.effect(layer, m.effect);
      }
      case "editor_background_model_status":
        return { downloaded: true, sizeBytes: 176_000_000 };
      case "editor_remove_background": {
        const m = header("x-remove-background");
        return im.frameOf(im.removeBackground(this.rasterOf(body, m)));
      }
      case "editor_save_image":
        return this.save(body, header("x-save-image"));
      case "reveal_sticker":
      case "reveal_thumbnail":
      case "reveal_pack":
        return null;
      default:
        if (cmd.startsWith("plugin:")) return null;
        throw new Error(`e2e fake backend: command "${cmd}" is not implemented`);
    }
  }

  private rasterOf(body: Uint8Array, m: { width: number; height: number }): im.Img {
    const len = m.width * m.height * 4;
    return { width: m.width, height: m.height, pixels: new Uint8ClampedArray(body.buffer.slice(body.byteOffset, body.byteOffset + len)) };
  }

  private async decode(bytes: Uint8Array, mime: string, scaleToFit: boolean): Promise<im.Img> {
    const bmp = await createImageBitmap(new Blob([bytes], mime ? { type: mime } : undefined));
    let { width, height } = bmp;
    if (Math.max(width, height) > CAP_SIDE) {
      if (!scaleToFit) throw new Error(`the image is ${width}x${height}, larger than ${CAP_SIDE}x${CAP_SIDE}`);
      const k = CAP_SIDE / Math.max(width, height);
      width = Math.max(1, Math.round(width * k));
      height = Math.max(1, Math.round(height * k));
    }
    const c = new OffscreenCanvas(width, height);
    c.getContext("2d")!.drawImage(bmp, 0, 0, width, height);
    return im.fromCanvas(c);
  }

  private nextForced(kind: "png" | "webp"): number | undefined {
    const list = this.forcedSizes[kind];
    if (!list || !list.length) return undefined;
    return list.length > 1 ? list.shift() : list[0];
  }

  private async save(body: Uint8Array, m: any): Promise<unknown> {
    this.lastSave = { width: m.width, height: m.height, format: m.format, target: m.target, emojiString: m.emojiString, layers: m.layers.map((l: any) => ({ text: l.text?.text ?? null, textColor: l.text?.color ?? null, fontFamily: l.text?.fontFamily ?? null, transform: l.transform })) };
    const thumb = m.target.kind === "thumbnail";
    const side = thumb ? 100 : 512;
    const ok = thumb ? m.width === side && m.height === side : Math.max(m.width, m.height) === side;
    if (!ok) throw new Error(`the canvas is ${m.width}x${m.height}, which does not meet the ${thumb ? "thumbnail" : "sticker"} size rule`);
    const maxKilobytes = thumb ? 128 : 512;
    const layers = im.decodeLayers(body, m.layers);
    const flat = im.renderWindow(layers, 0, 0, m.width, m.height);
    const mime = m.format === "png" ? "image/png" : "image/webp";
    const blob = await im.toCanvas(flat).convertToBlob({ type: mime });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const forced = this.nextForced(m.format);
    const size = forced ?? bytes.length;
    if (size > maxKilobytes * 1024) return { kind: "tooLarge", format: m.format, bytes: size, maxKilobytes };
    const quality = m.format === "webp" ? 100 : null;
    const file: FakeFile = { bytes, mime: blob.type, width: m.width, height: m.height };
    const t = m.target;
    if (t.kind === "thumbnail") {
      const p = this.pack(t.packId);
      p.thumbnail = `thumbnail.${m.format}`;
      this.files.set(`${this.libraryPath}\\${p.shortName}\\${p.thumbnail}`, file);
      return { kind: "savedThumbnail", pack: p, bytes: size, quality };
    }
    if (t.kind === "append") {
      this.pack(t.packId);
      const position = this.stickers.filter((s) => s.packId === t.packId).length + 1;
      const s: Sticker = { id: this.nextId++, packId: t.packId, position, fileName: `${String(position).padStart(2, "0")}.${m.format}`, format: m.format, emojiString: m.emojiString ?? "" };
      this.stickers.push(s);
      this.files.set(this.stickerPath(s), file);
      return { kind: "saved", sticker: s, bytes: size, quality };
    }
    const s = this.sticker(t.stickerId);
    this.files.delete(this.stickerPath(s));
    s.format = m.format;
    s.fileName = `${String(s.position).padStart(2, "0")}.${m.format}`;
    this.files.set(this.stickerPath(s), file);
    return { kind: "saved", sticker: s, bytes: size, quality };
  }
}
