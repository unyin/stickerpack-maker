//! Real PNG images for the suite, each tagged after its IEND chunk exactly
//! like the core's own fixtures (src-tauri/src/library/test_images.rs), so a
//! file found on disk can be told apart after the engine renumbered it. The
//! app's import copies the source bytes unchanged, so the tag survives.

use std::fs;
use std::path::Path;

use image::codecs::png::PngEncoder;
use image::{ExtendedColorType, ImageEncoder, RgbaImage};

/// The sticker canvas side (SPEC §7, shared limits.json).
pub const STICKER_SIDE: u32 = 512;

/// A real `width`x`height` PNG whose pixels depend on `shade`, with `tag`
/// appended after its IEND chunk. Distinct shades make the files differ in
/// bytes and size, which is what the recovery test tells apart.
pub fn png_sized(width: u32, height: u32, shade: u8, tag: &str) -> Vec<u8> {
    let image = RgbaImage::from_fn(width, height, |x, y| {
        let base = ((x + y) % 256) as u8;
        image::Rgba([base.wrapping_add(shade), shade, 255 - base, 255])
    });
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(image.as_raw(), width, height, ExtendedColorType::Rgba8)
        .expect("encode the fixture PNG");
    out.extend_from_slice(tag.as_bytes());
    out
}

/// A valid sticker PNG (512x512) tagged `tag`.
pub fn sticker_png(tag: &str, shade: u8) -> Vec<u8> {
    png_sized(STICKER_SIDE, STICKER_SIDE, shade, tag)
}

/// The tag written after a fixture's image data.
pub fn tag_of(bytes: &[u8]) -> String {
    const PNG_END: &[u8] = b"IEND";
    assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"), "not a PNG fixture");
    let at = bytes
        .windows(PNG_END.len())
        .rposition(|w| w == PNG_END)
        .expect("no IEND chunk");
    String::from_utf8_lossy(&bytes[at + PNG_END.len() + 4..]).into_owned()
}

/// Pixel dimensions of an image file, for the SPEC §7 assertions.
pub fn dimensions(path: &Path) -> (u32, u32) {
    image::image_dimensions(path).expect("read the image's dimensions")
}

/// True when the file starts with the PNG magic.
pub fn is_png(path: &Path) -> bool {
    fs::read(path)
        .map(|b| b.starts_with(b"\x89PNG\r\n\x1a\n"))
        .unwrap_or(false)
}

/// True when the file starts with the WEBP magic (RIFF....WEBP).
pub fn is_webp(path: &Path) -> bool {
    match fs::read(path) {
        Ok(b) => b.starts_with(b"RIFF") && b.len() >= 12 && &b[8..12] == b"WEBP",
        Err(_) => false,
    }
}

/// The file names in a folder, sorted, reserved temps included.
pub fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("read {}: {e}", dir.display()))
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// The names in a folder with the reserved engine temps (`.spm-tmp-*`) removed.
pub fn sticker_names(dir: &Path) -> Vec<String> {
    names(dir)
        .into_iter()
        .filter(|n| !n.starts_with(".spm-tmp-"))
        .collect()
}
