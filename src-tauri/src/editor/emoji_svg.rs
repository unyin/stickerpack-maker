//! Emoji glyphs drawn from a font's OT-SVG table with resvg (SPM-126), Tauri-free
//! like the rest of the editor core (ADR-0005).
//!
//! Why: the COLRv1 painter (emoji.rs) gets the bundled Noto's paint graphs
//! wrong (transforms, gradients: 🔥 blank, 🌍 missing blue, 🏳️‍🌈 mirrored). The
//! bundled `Noto-COLRv1-SVG.ttf` also carries an SVG document for every
//! colour glyph (SPM-117), and resvg draws those like a browser does. A face
//! with an SVG document for a glyph is drawn from it; every other glyph (the
//! COLRv0 Twemoji, bitmap fonts, a glyph with no SVG) keeps the COLR and
//! bitmap paths.
//!
//! The documents are font units, y down, baseline at y = 0. Noto packs glyph
//! ids 4-2666 into ONE 14 MB document (3.2 MB gzipped): parsing it whole
//! costs ~140 ms and ~90 MB of heap. So a big document is gunzipped once and
//! indexed by byte offsets (the direct children of `<svg>` and `<defs>`, by
//! id), and a glyph is parsed from a standalone mini document made of the
//! root tag, the glyph's `<g id="glyph{gid}">` and everything it references
//! through `href="#…"` and `url(#…)`, transitively. Measured: 0.07 ms per
//! glyph, pixel-identical to the whole-tree render. A document the slicer
//! cannot follow (a `<style>`, a CDATA, a reference it cannot find) is parsed
//! whole instead: slower, never wrong.
//!
//! Parsed trees are cached per (font bytes, glyph) in a process-wide cache
//! (a text render builds its `EmojiFonts` per call, so the cache cannot live
//! there). It keeps the font bytes' `Arc` alive, so the address it keys on is
//! never reused for another font; at most `MAX_FONTS` fonts and `MAX_TREES`
//! glyphs per font are held (a tree is a few KB for a flag to tens of KB for
//! a detailed face, so a full cache is a few MB), cleared when full.

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock};

use resvg::usvg;
use tiny_skia::{Pixmap, Transform};
use ttf_parser::{Face, GlyphId};

/// A document whose stored (gzip) size is at or below this is a per-glyph or
/// small shared one (a few KB), parsed whole; only the shared giants (Noto's
/// is 3.2 MB) are gunzipped once and sliced.
const SMALL_DOC_LIMIT: usize = 32 * 1024;
/// Fonts whose parsed glyphs stay cached (bundled Noto, a custom font, ...).
const MAX_FONTS: usize = 4;
/// Parsed glyphs kept per font before the cache is cleared and refilled.
const MAX_TREES: usize = 1024;

/// One glyph's parsed SVG: the tree and the glyph node's placement.
pub(crate) struct SvgGlyph {
    tree: usvg::Tree,
    node_id: String,
    /// The node's layer bounding box in font units, y DOWN: x, y, w, h.
    bbox: (f32, f32, f32, f32),
}

impl SvgGlyph {
    /// The ink box in font units, y UP, as `(left, bottom, right, top)` —
    /// the shape `colour_glyph_bounds` returns, so layout reads both alike.
    pub(crate) fn bounds(&self) -> (f32, f32, f32, f32) {
        let (x, y, w, h) = self.bbox;
        (x, -(y + h), x + w, -y)
    }

    /// Draw the glyph into `canvas`. `place` maps the glyph's pen origin on
    /// the baseline (px) to the canvas; `scale` is px per font unit. The SVG
    /// is already y-down like the canvas, so it is only scaled, not flipped.
    pub(crate) fn paint(&self, canvas: &mut Pixmap, scale: f32, place: Transform) {
        let Some(node) = self.tree.node_by_id(&self.node_id) else { return };
        // render_node pre-translates by (-bbox.x, -bbox.y); undo that so the
        // glyph's own origin lands on `place`.
        let t = place.pre_scale(scale, scale).pre_translate(self.bbox.0, self.bbox.1);
        resvg::render_node(node, t, &mut canvas.as_mut());
    }
}

/// The SVG for glyph `id` of the font whose bytes are `bytes` (`face` is that
/// font parsed), parsed once and cached; `None` when the face has no SVG
/// document for it or the document does not parse (the caller falls back to
/// the COLR painter).
pub(super) fn glyph(bytes: &Arc<Vec<u8>>, face: &Face, id: GlyphId) -> Option<Arc<SvgGlyph>> {
    // The cheap negative first: a COLRv0 or bitmap font has no SVG table.
    face.glyph_svg_image(id)?;
    font_cache(bytes).glyph(face, id)
}

/// The cache entry for `bytes`, created (and the oldest evicted) on a miss.
fn font_cache(bytes: &Arc<Vec<u8>>) -> Arc<FontSvg> {
    static FONTS: OnceLock<Mutex<Vec<Arc<FontSvg>>>> = OnceLock::new();
    let mut fonts = FONTS.get_or_init(|| Mutex::new(Vec::new())).lock().unwrap_or_else(|e| e.into_inner());
    if let Some(found) = fonts.iter().find(|f| Arc::ptr_eq(&f.bytes, bytes)) {
        return found.clone();
    }
    if fonts.len() >= MAX_FONTS {
        fonts.remove(0);
    }
    let created = Arc::new(FontSvg::new(bytes.clone()));
    fonts.push(created.clone());
    created
}

/// One font's SVG state: its big documents (gunzipped, indexed) and the
/// parsed glyph trees.
pub(super) struct FontSvg {
    /// Held so the key (its address) stays unique for as long as this lives.
    bytes: Arc<Vec<u8>>,
    state: Mutex<State>,
    /// How many glyph documents have been parsed (the cache's own test).
    parsed: std::sync::atomic::AtomicUsize,
}

#[derive(Default)]
struct State {
    /// Big documents by their first glyph id; `None` when unusable.
    docs: HashMap<u16, Option<Arc<BigDoc>>>,
    /// Parsed glyphs; `None` caches a glyph that did not parse.
    trees: HashMap<u16, Option<Arc<SvgGlyph>>>,
}

impl FontSvg {
    pub(super) fn new(bytes: Arc<Vec<u8>>) -> Self {
        Self { bytes, state: Mutex::new(State::default()), parsed: 0.into() }
    }

    /// Glyph documents parsed so far.
    #[cfg(test)]
    pub(super) fn parsed(&self) -> usize {
        self.parsed.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub(super) fn glyph(&self, face: &Face, id: GlyphId) -> Option<Arc<SvgGlyph>> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(hit) = state.trees.get(&id.0) {
            return hit.clone();
        }
        let built = self.build(&mut state, face, id).map(Arc::new);
        if state.trees.len() >= MAX_TREES {
            state.trees.clear();
        }
        state.trees.insert(id.0, built.clone());
        built
    }

    fn build(&self, state: &mut State, face: &Face, id: GlyphId) -> Option<SvgGlyph> {
        let doc = face.glyph_svg_image(id)?;
        let node_id = format!("glyph{}", id.0);
        if doc.data.len() <= SMALL_DOC_LIMIT {
            return self.parse(&gunzip_if_needed(doc.data)?, node_id);
        }
        let start = doc.start_glyph_id.0;
        let big = match state.docs.get(&start) {
            Some(found) => found.clone(),
            None => {
                let made = gunzip_if_needed(doc.data).and_then(BigDoc::new).map(Arc::new);
                state.docs.insert(start, made.clone());
                made
            }
        }?;
        // The mini document first; the whole one when the slicer could not
        // follow the document or the mini one does not parse.
        big.slice(&node_id)
            .and_then(|mini| self.parse(mini.as_bytes(), node_id.clone()))
            .or_else(|| self.parse(big.text.as_bytes(), node_id))
    }

    fn parse(&self, data: &[u8], node_id: String) -> Option<SvgGlyph> {
        let tree = usvg::Tree::from_data(data, &usvg::Options::default(), &usvg::Resolvers::default()).ok()?;
        self.parsed.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let bb = tree.node_by_id(&node_id)?.abs_layer_bounding_box()?;
        Some(SvgGlyph { tree, node_id, bbox: (bb.x(), bb.y(), bb.width(), bb.height()) })
    }
}

/// The document's bytes, gunzipped when they start with the gzip magic.
fn gunzip_if_needed(data: &[u8]) -> Option<Vec<u8>> {
    if data.starts_with(&[0x1f, 0x8b]) {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(data).read_to_end(&mut out).ok()?;
        Some(out)
    } else {
        Some(data.to_vec())
    }
}

/// A big shared document, gunzipped, with its slicing index.
struct BigDoc {
    text: String,
    /// `None` when the document is outside what the slicer follows.
    index: Option<Index>,
}

/// Byte ranges of the elements a glyph can reference or be.
struct Index {
    /// The `<svg …>` open tag.
    root_open: (usize, usize),
    /// Direct children of `<svg>` and of `<defs>`, by id.
    by_id: HashMap<String, (usize, usize)>,
}

impl BigDoc {
    fn new(bytes: Vec<u8>) -> Option<Self> {
        let text = String::from_utf8(bytes).ok()?;
        let index = Index::build(&text);
        Some(Self { text, index })
    }

    /// A standalone document for one glyph: the root tag, the glyph's `<g>`
    /// and everything it references, transitively, in document order.
    fn slice(&self, node_id: &str) -> Option<String> {
        let index = self.index.as_ref()?;
        let text = &self.text;
        let body = *index.by_id.get(node_id)?;
        // Referenced top-level elements by start offset (document order).
        let mut deps: BTreeSet<(usize, usize)> = BTreeSet::new();
        let mut pending: Vec<(usize, usize)> = vec![body];
        let mut unresolved: Vec<String> = Vec::new();
        while let Some((start, end)) = pending.pop() {
            for reference in references(&text[start..end]) {
                match index.by_id.get(reference) {
                    Some(&range) if range != body => {
                        if deps.insert(range) {
                            pending.push(range);
                        }
                    }
                    Some(_) => {}
                    None => unresolved.push(reference.to_string()),
                }
            }
        }
        // An id with no top-level element must be defined inside the glyph's
        // own markup; otherwise the slicer cannot follow it.
        for id in &unresolved {
            let needle = format!("id=\"{id}\"");
            let defined = std::iter::once(&body).chain(deps.iter()).any(|&(s, e)| text[s..e].contains(&needle));
            if !defined {
                return None;
            }
        }
        let mut out = String::with_capacity(body.1 - body.0 + 512);
        out.push_str(&text[index.root_open.0..index.root_open.1]);
        out.push_str("<defs>");
        for &(s, e) in &deps {
            out.push_str(&text[s..e]);
        }
        out.push_str("</defs>");
        out.push_str(&text[body.0..body.1]);
        out.push_str("</svg>");
        Some(out)
    }
}

/// Every id an element refers to: `href="#id"` (and `xlink:href`) and
/// `url(#id)` / `url('#id')`.
fn references(markup: &str) -> Vec<&str> {
    let mut found = Vec::new();
    for (marker, end) in [("href=\"#", '"'), ("url(#", ')'), ("url('#", '\''), ("url(\"#", '"')] {
        let mut rest = markup;
        while let Some(at) = rest.find(marker) {
            rest = &rest[at + marker.len()..];
            if let Some(stop) = rest.find(end) {
                found.push(&rest[..stop]);
            }
        }
    }
    found
}

impl Index {
    /// Scan the markup's tags. Only the plain XML the font tools write is
    /// followed: a `<style>` or CDATA section returns `None` (parse whole).
    fn build(text: &str) -> Option<Self> {
        if text.contains("<style") || text.contains("<![CDATA[") {
            return None;
        }
        let bytes = text.as_bytes();
        let mut by_id = HashMap::new();
        let mut root_open = None;
        // Open elements, and the one (direct child of svg/defs) being recorded.
        let mut depth = 0usize;
        let mut in_defs = false;
        let mut open: Option<(Option<String>, usize, usize)> = None;
        let mut at = 0;
        while let Some(rel) = text[at..].find('<') {
            let start = at + rel;
            if text[start..].starts_with("<!--") {
                at = start + text[start..].find("-->")? + 3;
                continue;
            }
            let end = tag_end(bytes, start)?;
            at = end + 1;
            let inner = &text[start + 1..end];
            if inner.starts_with('?') || inner.starts_with('!') {
                continue;
            }
            if let Some(closing) = inner.strip_prefix('/') {
                let _ = closing;
                depth = depth.checked_sub(1)?;
                match open.take() {
                    Some((id, s, d)) if depth == d => {
                        if let Some(id) = id {
                            by_id.insert(id, (s, end + 1));
                        }
                    }
                    other => {
                        open = other;
                        if depth == 1 && in_defs {
                            in_defs = false;
                        }
                    }
                }
                continue;
            }
            let self_closing = inner.ends_with('/');
            let name = inner.split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
            if depth == 0 {
                if name != "svg" || self_closing {
                    return None;
                }
                root_open = Some((start, end + 1));
                depth = 1;
            } else if depth == 1 && name == "defs" {
                in_defs = !self_closing;
                if !self_closing {
                    depth += 1;
                }
            } else if depth == 1 || (depth == 2 && in_defs && open.is_none()) {
                let id = attr(inner, "id").map(str::to_string);
                if self_closing {
                    if let Some(id) = id {
                        by_id.insert(id, (start, end + 1));
                    }
                } else {
                    open = Some((id, start, depth));
                    depth += 1;
                }
            } else if !self_closing {
                depth += 1;
            }
        }
        Some(Self { root_open: root_open?, by_id })
    }
}

/// The index of the `>` that ends the tag opened at `start`, skipping quoted
/// attribute values.
fn tag_end(bytes: &[u8], start: usize) -> Option<usize> {
    let mut quote = None;
    for (i, &b) in bytes.iter().enumerate().skip(start + 1) {
        match (quote, b) {
            (Some(q), _) if b == q => quote = None,
            (Some(_), _) => {}
            (None, b'"' | b'\'') => quote = Some(b),
            (None, b'>') => return Some(i),
            _ => {}
        }
    }
    None
}

/// The value of attribute `name` in a tag's inner text.
fn attr<'a>(inner: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!(" {name}=\"");
    let at = inner.find(&needle)? + needle.len();
    let len = inner[at..].find('"')?;
    Some(&inner[at..at + len])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noto() -> Arc<Vec<u8>> {
        crate::editor::emoji::bundled_bytes(crate::editor::emoji::BUNDLED_NOTO)
    }

    fn gid(face: &Face, c: char) -> GlyphId {
        face.glyph_index(c).expect("Noto maps the emoji")
    }

    /// The glyph drawn alone at 64 px, as raw premultiplied RGBA.
    fn draw(glyph: &SvgGlyph) -> Vec<u8> {
        let mut canvas = Pixmap::new(96, 96).unwrap();
        // Pen origin 16 px in from the left, baseline 72 px down.
        glyph.paint(&mut canvas, 64.0 / 2048.0, Transform::from_translate(16.0, 72.0));
        canvas.data().to_vec()
    }

    #[test]
    fn a_sliced_glyph_renders_identically_to_the_whole_document() {
        // Glyph ids 4-2666 share one 14 MB document that is sliced per
        // glyph; the mini document must draw exactly what the whole tree
        // does (gradients and shared defs included).
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let font = FontSvg::new(bytes.clone());
        // Symbols and arrows sit in the shared document (Noto's emoji have
        // their own small ones); ⭐ and ☀ carry gradients, ↔ shared defs.
        for c in ['↔', '➡', '⭐', '☀', '㊗'] {
            let id = gid(&face, c);
            let doc = face.glyph_svg_image(id).unwrap();
            assert!(doc.end_glyph_id.0 > doc.start_glyph_id.0, "{c} lives in a shared document");
            let sliced = font.glyph(&face, id).unwrap_or_else(|| panic!("{c} slices"));
            let whole = font
                .parse(&gunzip_if_needed(doc.data).unwrap(), format!("glyph{}", id.0))
                .unwrap_or_else(|| panic!("{c} parses whole"));
            assert_eq!(sliced.bbox, whole.bbox, "{c} has the same ink box");
            assert!(draw(&sliced) == draw(&whole), "{c} draws the same pixels");
        }
    }

    #[test]
    fn a_glyph_is_parsed_once_however_often_it_is_drawn() {
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let font = FontSvg::new(bytes.clone());
        let id = gid(&face, '🔥');
        let first = font.glyph(&face, id).unwrap();
        assert_eq!(font.parsed(), 1);
        let again = font.glyph(&face, id).unwrap();
        assert!(Arc::ptr_eq(&first, &again), "the second call returns the cached tree");
        assert_eq!(font.parsed(), 1, "no re-parse");
        font.glyph(&face, gid(&face, '🌍')).unwrap();
        assert_eq!(font.parsed(), 2, "another glyph parses once more");
    }

    #[test]
    fn the_global_cache_is_shared_per_font_bytes() {
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let id = gid(&face, '😀');
        assert!(glyph(&bytes, &face, id).is_some());
        // Same bytes, same entry (another font would get its own).
        assert!(Arc::ptr_eq(&font_cache(&bytes), &font_cache(&bytes)));
    }

    #[test]
    fn a_face_without_svg_has_no_svg_glyphs() {
        let bytes = crate::editor::emoji::bundled_bytes(crate::editor::emoji::BUNDLED_TWEMOJI);
        let face = Face::parse(&bytes, 0).unwrap();
        let id = gid(&face, '😀');
        assert!(glyph(&bytes, &face, id).is_none(), "Twemoji (COLRv0) keeps the COLR painter");
    }

    #[test]
    fn the_slicer_follows_href_and_url_references_transitively() {
        let doc = "<svg xmlns=\"x\"><defs><linearGradient id=\"g1\" href=\"#g2\"/><linearGradient id=\"g2\"/>\
                   <path id=\"p\" d=\"M0,0\" fill=\"url(#g1)\"/><path id=\"unused\" d=\"M1,1\"/></defs>\
                   <g id=\"glyph9\"><use href=\"#p\"/></g><g id=\"glyph10\"/></svg>";
        let big = BigDoc::new(doc.as_bytes().to_vec()).unwrap();
        let mini = big.slice("glyph9").unwrap();
        for kept in ["id=\"g1\"", "id=\"g2\"", "id=\"p\"", "id=\"glyph9\"", "xmlns=\"x\""] {
            assert!(mini.contains(kept), "{kept} is kept in {mini}");
        }
        for dropped in ["unused", "glyph10"] {
            assert!(!mini.contains(dropped), "{dropped} is dropped from {mini}");
        }
        // A reference nothing defines cannot be followed: no slice, so the
        // caller parses the whole document.
        let broken = BigDoc::new(b"<svg><g id=\"glyph1\"><use href=\"#nowhere\"/></g></svg>".to_vec()).unwrap();
        assert!(broken.slice("glyph1").is_none());
    }
}
