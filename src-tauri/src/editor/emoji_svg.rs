//! The bundled Noto's glyphs drawn from its OT-SVG table with resvg (SPM-126),
//! Tauri-free like the rest of the editor core (ADR-0005).
//!
//! Why: a COLRv1 painter got Noto's paint graphs wrong (transforms, gradients:
//! 🔥 blank, 🌍 missing blue, 🏳️‍🌈 mirrored). The bundled `Noto-SVG.ttf`
//! carries an SVG document for every colour glyph and no COLR or CPAL (both
//! dropped for the WebKit VS16 fix, see public/fonts/README.md), and resvg
//! draws those documents like a browser does. Only that font takes this path
//! (`EmojiSource::Noto`): a user's custom emoji font, the COLRv0 Twemoji and
//! the system fonts keep the COLR and bitmap painters. A Noto glyph without a
//! usable SVG has no colour drawing at all: it is not colour-covered, so a run
//! containing it falls through the chain (emoji.rs `resolve_in`).
//!
//! The documents are font units, y down, baseline at y = 0. Two shapes occur:
//! - Most emoji (flags, people, faces) have their own small per-glyph
//!   document (a few KB gzipped), parsed whole.
//! - Glyph ids 4-2666 (symbols, arrows, some shapes) share ONE 14 MB document
//!   (3.2 MB gzipped): parsing it whole costs ~140 ms and ~90 MB of heap per
//!   glyph. It is gunzipped once and indexed by byte offsets (the direct
//!   children of `<svg>` and `<defs>`, by id), and a glyph is parsed from a
//!   standalone mini document made of the root tag, the glyph's
//!   `<g id="glyph{gid}">` and everything it references through `href="#…"`
//!   and `url(#…)`, transitively. Measured: 0.07 ms per glyph, pixel-identical
//!   to the whole-tree render. The gunzipped text (~14 MB) is held for the
//!   process lifetime. A glyph the slicer cannot follow (a `<style>`, a CDATA,
//!   a reference it cannot find) is NOT parsed whole (that costs ~90 MB per
//!   cached glyph): it has no SVG, so `glyph` returns `None` (see above). A
//!   test asserts the shipped font never does.
//!
//! Known limits of the slicer, neither present in the shipped font: it cannot
//! tell attribute text from character data (an `id="x"` inside a `<text>`
//! node would count as an id), and a DOCTYPE internal subset would end at its
//! first `>`. A document that trips either slices wrongly or not at all.
//!
//! Parsed trees are cached by glyph in one process-wide cache (a text render
//! builds its `EmojiFonts` per call, so the cache cannot live there). At most
//! `MAX_TREES` are held (a tree is a few KB for a flag to tens of KB for a
//! detailed face), cleared when full.

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use resvg::usvg;
use tiny_skia::{Pixmap, Transform};
use ttf_parser::{Face, GlyphId};

/// A document whose stored (gzip) size is at or below this is a per-glyph or
/// small shared one (a few KB), parsed whole; only the shared giants (Noto's
/// is 3.2 MB) are gunzipped once and sliced.
const SMALL_DOC_LIMIT: usize = 32 * 1024;
/// The most a document may gunzip to; more counts as "no SVG". Noto's giant
/// is 14 MB.
const MAX_GUNZIPPED: u64 = 64 * 1024 * 1024;
/// Parsed glyphs kept before the cache is cleared and refilled.
const MAX_TREES: usize = 1024;

/// One glyph's parsed SVG: the tree and the glyph node's placement.
pub(in crate::editor) struct SvgGlyph {
    tree: usvg::Tree,
    node_id: String,
    /// The node's layer bounding box in font units, y DOWN: x, y, w, h.
    bbox: (f32, f32, f32, f32),
}

impl SvgGlyph {
    /// The ink box in font units, y UP, as `(left, bottom, right, top)` —
    /// the shape `colour_glyph_bounds` returns, so layout reads both alike.
    pub(in crate::editor) fn bounds(&self) -> (f32, f32, f32, f32) {
        let (x, y, w, h) = self.bbox;
        (x, -(y + h), x + w, -y)
    }

    /// Draw the glyph into `canvas`. `place` maps the glyph's pen origin on
    /// the baseline (px) to the canvas; `scale` is px per font unit. The SVG
    /// is already y-down like the canvas, so it is only scaled, not flipped.
    pub(in crate::editor) fn paint(&self, canvas: &mut Pixmap, scale: f32, place: Transform) {
        let Some(node) = self.tree.node_by_id(&self.node_id) else { return };
        // render_node pre-translates by (-bbox.x, -bbox.y); undo that so the
        // glyph's own origin lands on `place`.
        let t = place.pre_scale(scale, scale).pre_translate(self.bbox.0, self.bbox.1);
        resvg::render_node(node, t, &mut canvas.as_mut());
    }
}

/// The SVG for glyph `id` of the bundled Noto (`face` is that font parsed),
/// parsed once and cached; `None` when the font has no usable SVG document
/// for it (the glyph then counts as not colour-covered).
pub(super) fn glyph(bytes: &[u8], face: &Face, id: GlyphId) -> Option<Arc<SvgGlyph>> {
    static NOTO: OnceLock<NotoSvgCache> = OnceLock::new();
    // The cheap negative first.
    face.glyph_svg_image(id)?;
    let cache = NOTO.get_or_init(|| NotoSvgCache::new(fingerprint(bytes)));
    // The cache is keyed by glyph id alone and trusts the bytes are the
    // bundled font; a different font would be served the wrong trees.
    if cache.font != fingerprint(bytes) {
        debug_assert!(false, "emoji_svg was given a font other than the bundled Noto");
        return None;
    }
    cache.glyph(face, id)
}

/// A cheap identity for the font bytes: length plus an FNV-1a hash over the
/// first 4 KiB and 512 evenly spaced bytes (a few KB of work per call).
fn fingerprint(bytes: &[u8]) -> (usize, u64) {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    let mut feed = |b: u8| hash = (hash ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
    bytes.iter().take(4096).for_each(|&b| feed(b));
    let step = (bytes.len() / 512).max(1);
    bytes.iter().step_by(step).for_each(|&b| feed(b));
    (bytes.len(), hash)
}

/// The bundled Noto's SVG state: its big shared documents (gunzipped,
/// indexed) and the parsed glyph trees.
struct NotoSvgCache {
    /// The font the cache was first filled from (see `fingerprint`).
    font: (usize, u64),
    state: Mutex<CacheState>,
    /// How many glyph documents have been parsed (the cache's own test).
    parsed: AtomicUsize,
}

#[derive(Default)]
struct CacheState {
    /// Shared documents by their first glyph id; `None` when unusable.
    shared: HashMap<u16, Option<Arc<SharedDocument>>>,
    /// Parsed glyphs; `None` caches a glyph that did not parse.
    trees: HashMap<u16, Option<Arc<SvgGlyph>>>,
}

impl NotoSvgCache {
    fn new(font: (usize, u64)) -> Self {
        Self { font, state: Mutex::new(CacheState::default()), parsed: 0.into() }
    }

    /// Glyph documents parsed so far.
    #[cfg(test)]
    fn parsed(&self) -> usize {
        self.parsed.load(Ordering::Relaxed)
    }

    fn glyph(&self, face: &Face, id: GlyphId) -> Option<Arc<SvgGlyph>> {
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

    fn build(&self, state: &mut CacheState, face: &Face, id: GlyphId) -> Option<SvgGlyph> {
        let doc = face.glyph_svg_image(id)?;
        let node_id = format!("glyph{}", id.0);
        if doc.data.len() <= SMALL_DOC_LIMIT {
            return self.parse(&gunzip_if_needed(doc.data)?, node_id);
        }
        let start = doc.start_glyph_id.0;
        let shared = match state.shared.get(&start) {
            Some(found) => found.clone(),
            None => {
                let made = gunzip_if_needed(doc.data).and_then(SharedDocument::new).map(Arc::new);
                state.shared.insert(start, made.clone());
                made
            }
        }?;
        let mini = shared.slice(&node_id)?;
        self.parse(mini.as_bytes(), node_id)
    }

    fn parse(&self, data: &[u8], node_id: String) -> Option<SvgGlyph> {
        let tree = usvg::Tree::from_data(data, &usvg::Options::default(), &usvg::Resolvers::default()).ok()?;
        self.parsed.fetch_add(1, Ordering::Relaxed);
        let bb = tree.node_by_id(&node_id)?.abs_layer_bounding_box()?;
        Some(SvgGlyph { tree, node_id, bbox: (bb.x(), bb.y(), bb.width(), bb.height()) })
    }
}

/// The document's bytes, gunzipped when they start with the gzip magic;
/// `None` when it is corrupt or gunzips past `MAX_GUNZIPPED`.
fn gunzip_if_needed(data: &[u8]) -> Option<Vec<u8>> {
    if !data.starts_with(&[0x1f, 0x8b]) {
        return Some(data.to_vec());
    }
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(data).take(MAX_GUNZIPPED + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 <= MAX_GUNZIPPED).then_some(out)
}

/// A big shared document, gunzipped, with its slicing index.
struct SharedDocument {
    text: String,
    /// `None` when the document is outside what the slicer follows.
    index: Option<SliceIndex>,
}

/// Byte ranges of the elements a glyph can reference or be.
struct SliceIndex {
    /// The `<svg …>` open tag.
    root_open: (usize, usize),
    /// Direct children of `<svg>` and of `<defs>`, by id.
    by_id: HashMap<String, (usize, usize)>,
}

impl SharedDocument {
    fn new(bytes: Vec<u8>) -> Option<Self> {
        let text = String::from_utf8(bytes).ok()?;
        let index = SliceIndex::build(&text);
        Some(Self { text, index })
    }

    /// A standalone document for one glyph: the root tag, the glyph's `<g>`
    /// and everything it references, transitively, in document order. `None`
    /// when the slicer cannot follow the document or the glyph.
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
            let defined = std::iter::once(&body)
                .chain(deps.iter())
                .any(|&(s, e)| attr_values(&text[s..e], "id", false).any(|v| v == id));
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

/// Every id an element refers to: `href="#id"` (and `xlink:href`, either
/// quote) and `url(#id)` (optional whitespace and quotes inside).
fn references(markup: &str) -> Vec<&str> {
    let mut found: Vec<&str> = attr_values(markup, "href", true).filter_map(|v| v.trim().strip_prefix('#')).collect();
    let mut rest = markup;
    while let Some(at) = rest.find("url(") {
        rest = &rest[at + 4..];
        let inner = rest.trim_start().trim_start_matches(['"', '\'']);
        if let Some(id) = inner.strip_prefix('#') {
            let len = id.find(|c: char| c == ')' || c == '"' || c == '\'' || c.is_whitespace()).unwrap_or(id.len());
            found.push(&id[..len]);
        }
    }
    found
}

impl SliceIndex {
    /// Scan the markup's tags. Only the plain XML the font tools write is
    /// followed: a `<style>` or CDATA section returns `None` (no slicing).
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
            if inner.starts_with('/') {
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
                let id = attr_values(inner, "id", false).next().map(str::to_string);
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

/// The values of every attribute called `name` in `markup`: preceded by
/// whitespace (or, with `after_colon`, a namespace colon as in `xlink:href`),
/// optional whitespace around the `=`, and a single- or double-quoted value.
/// A longer name that merely ends in `name` (`foo-id`) does not match; neither
/// does `xml:id`, which the slicer deliberately ignores (the font does not use
/// it, and usvg reads only the plain `id`).
fn attr_values<'a>(markup: &'a str, name: &'a str, after_colon: bool) -> impl Iterator<Item = &'a str> + 'a {
    let mut from = 0;
    std::iter::from_fn(move || loop {
        let at = from + markup[from..].find(name)?;
        from = at + name.len();
        let preceded = match markup[..at].chars().next_back() {
            Some(c) if c.is_whitespace() => true,
            Some(':') => after_colon,
            _ => false,
        };
        if !preceded {
            continue;
        }
        if let Some(value) = quoted_value(&markup[from..]) {
            return Some(value);
        }
    })
}

/// `="value"` or `= 'value'` at the start of `rest` (whitespace allowed
/// around the `=`): the value.
fn quoted_value(rest: &str) -> Option<&str> {
    let rest = rest.trim_start().strip_prefix('=')?.trim_start();
    let quote = rest.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let body = &rest[1..];
    Some(&body[..body.find(quote)?])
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
        let cache = NotoSvgCache::new(fingerprint(&bytes));
        // Symbols and arrows sit in the shared document (Noto's emoji have
        // their own small ones); ⭐ and ☀ carry gradients, ↔ shared defs.
        for c in ['↔', '➡', '⭐', '☀', '㊗'] {
            let id = gid(&face, c);
            let doc = face.glyph_svg_image(id).unwrap();
            assert!(doc.end_glyph_id.0 > doc.start_glyph_id.0, "{c} lives in a shared document");
            let sliced = cache.glyph(&face, id).unwrap_or_else(|| panic!("{c} slices"));
            let whole = cache
                .parse(&gunzip_if_needed(doc.data).unwrap(), format!("glyph{}", id.0))
                .unwrap_or_else(|| panic!("{c} parses whole"));
            assert_eq!(sliced.bbox, whole.bbox, "{c} has the same ink box");
            assert!(draw(&sliced) == draw(&whole), "{c} draws the same pixels");
        }
    }

    #[test]
    fn every_svg_glyph_of_the_shipped_font_yields_a_tree() {
        // The slicer has no whole-document fallback (it would cost ~90 MB per
        // glyph): a glyph it cannot slice counts as not colour-covered (Noto
        // has no COLR to fall back on). For the shipped font that must never
        // happen, so every glyph of the shared giant slices and every
        // SVG-bearing glyph parses.
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let cache = NotoSvgCache::new(fingerprint(&bytes));
        let (mut svg, mut shared) = (0, 0);
        for raw in 0..face.number_of_glyphs() {
            let id = GlyphId(raw);
            let Some(doc) = face.glyph_svg_image(id) else { continue };
            svg += 1;
            assert!(cache.glyph(&face, id).is_some(), "glyph {raw} has an SVG document but no tree");
            if doc.data.len() > SMALL_DOC_LIMIT {
                shared += 1;
                let shared_doc = cache.state.lock().unwrap().shared[&doc.start_glyph_id.0].clone().unwrap();
                assert!(shared_doc.slice(&format!("glyph{raw}")).is_some(), "glyph {raw} slices");
            }
        }
        assert!(svg > 3000 && shared > 2500, "Noto has {svg} SVG glyphs, {shared} in the shared document");
    }

    #[test]
    fn a_glyph_is_parsed_once_however_often_it_is_drawn() {
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let cache = NotoSvgCache::new(fingerprint(&bytes));
        let id = gid(&face, '🔥');
        let first = cache.glyph(&face, id).unwrap();
        assert_eq!(cache.parsed(), 1);
        let again = cache.glyph(&face, id).unwrap();
        assert!(Arc::ptr_eq(&first, &again), "the second call returns the cached tree");
        assert_eq!(cache.parsed(), 1, "no re-parse");
        cache.glyph(&face, gid(&face, '🌍')).unwrap();
        assert_eq!(cache.parsed(), 2, "another glyph parses once more");
    }

    #[test]
    fn the_global_cache_serves_the_bundled_noto() {
        let bytes = noto();
        let face = Face::parse(&bytes, 0).unwrap();
        let id = gid(&face, '😀');
        let a = glyph(&bytes, &face, id).unwrap();
        assert!(Arc::ptr_eq(&a, &glyph(&bytes, &face, id).unwrap()), "one process-wide entry");
    }

    #[test]
    fn the_fingerprint_tells_other_font_bytes_apart() {
        let base = fingerprint(&noto());
        assert_eq!(base, fingerprint(&noto()), "stable");
        let mut shorter = (*noto()).clone();
        shorter.pop();
        assert_ne!(base, fingerprint(&shorter), "another length differs");
        let mut head = (*noto()).clone();
        head[100] ^= 1;
        assert_ne!(base, fingerprint(&head), "a changed header byte differs");
        let twemoji = crate::editor::emoji::bundled_bytes(crate::editor::emoji::BUNDLED_TWEMOJI);
        assert_ne!(base, fingerprint(&twemoji), "another font differs");
    }

    #[test]
    fn a_face_without_svg_has_no_svg_glyphs() {
        let bytes = crate::editor::emoji::bundled_bytes(crate::editor::emoji::BUNDLED_TWEMOJI);
        let face = Face::parse(&bytes, 0).unwrap();
        let id = gid(&face, '😀');
        assert!(glyph(&bytes, &face, id).is_none(), "Twemoji (COLRv0) keeps the COLR painter");
    }

    #[test]
    fn gunzip_is_capped() {
        use std::io::Write;
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&vec![b' '; MAX_GUNZIPPED as usize + 1]).unwrap();
        assert!(gunzip_if_needed(&gz.finish().unwrap()).is_none(), "past the cap is no SVG");
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(b"<svg/>").unwrap();
        assert_eq!(gunzip_if_needed(&gz.finish().unwrap()).unwrap(), b"<svg/>");
        assert_eq!(gunzip_if_needed(b"<svg/>").unwrap(), b"<svg/>", "plain text passes through");
    }

    #[test]
    fn the_slicer_follows_href_and_url_references_transitively() {
        let doc = "<svg xmlns=\"x\"><defs><linearGradient id=\"g1\" href=\"#g2\"/><linearGradient id=\"g2\"/>\
                   <path id=\"p\" d=\"M0,0\" fill=\"url(#g1)\"/><path id=\"unused\" d=\"M1,1\"/></defs>\
                   <g id=\"glyph9\"><use href=\"#p\"/></g><g id=\"glyph10\"/></svg>";
        let big = SharedDocument::new(doc.as_bytes().to_vec()).unwrap();
        let mini = big.slice("glyph9").unwrap();
        for kept in ["id=\"g1\"", "id=\"g2\"", "id=\"p\"", "id=\"glyph9\"", "xmlns=\"x\""] {
            assert!(mini.contains(kept), "{kept} is kept in {mini}");
        }
        for dropped in ["unused", "glyph10"] {
            assert!(!mini.contains(dropped), "{dropped} is dropped from {mini}");
        }
        // A reference nothing defines cannot be followed: no slice.
        let broken = SharedDocument::new(b"<svg><g id=\"glyph1\"><use href=\"#nowhere\"/></g></svg>".to_vec()).unwrap();
        assert!(broken.slice("glyph1").is_none());
    }

    #[test]
    fn the_slicer_accepts_single_quotes_whitespace_and_xlink() {
        let doc = "<svg xmlns='x'><defs>\n\t<linearGradient\tid = 'g1' xlink:href = '#g2'/>\
                   <linearGradient\nid='g2'/><path id='p' fill=\"url( '#g1' )\" d='M0,0'/>\
                   <path id='unused'/></defs><g id='glyph9'><use xlink:href='#p'/></g></svg>";
        let big = SharedDocument::new(doc.as_bytes().to_vec()).unwrap();
        let mini = big.slice("glyph9").unwrap();
        for kept in ["id = 'g1'", "id='g2'", "id='p'", "id='glyph9'"] {
            assert!(mini.contains(kept), "{kept} is kept in {mini}");
        }
        assert!(!mini.contains("unused"), "unused is dropped from {mini}");
        // Bare url( #x ) with whitespace and no quotes.
        assert_eq!(references("<path fill=\"url( #a )\" stroke='url(#b)'/>"), ["a", "b"]);
    }

    #[test]
    fn an_id_defined_inside_the_glyph_needs_a_real_id_attribute() {
        // `url(#inner)` points at an id nested inside the glyph: defined.
        let nested = "<svg><g id=\"glyph1\"><linearGradient\nid=\"inner\"/><path fill=\"url(#inner)\"/></g></svg>";
        assert!(SharedDocument::new(nested.as_bytes().to_vec()).unwrap().slice("glyph1").is_some());
        // `foo-id="inner"` is not an id attribute: the reference dangles.
        let fake = "<svg><g id=\"glyph1\"><linearGradient foo-id=\"inner\"/><path fill=\"url(#inner)\"/></g></svg>";
        assert!(SharedDocument::new(fake.as_bytes().to_vec()).unwrap().slice("glyph1").is_none());
        assert_eq!(attr_values("<a foo-id=\"x\" id=\"y\">", "id", false).collect::<Vec<_>>(), ["y"]);
    }
}
