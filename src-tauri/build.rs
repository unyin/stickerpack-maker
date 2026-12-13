use std::path::{Path, PathBuf};
use std::{env, fs, process::Command};

fn main() {
    limits();
    // tauri-build embeds icons/icon.ico in the .exe and generate_context!
    // embeds the window icon, but neither watches the icon files: without
    // this, an icon-only change keeps the old icon until a clean build.
    println!("cargo:rerun-if-changed=icons");
    let target = env::var("TARGET").unwrap_or_default();
    let msvc = target.contains("windows") && target.contains("msvc");
    // macOS: the static ONNX Runtime needs compiler-rt (link_compiler_rt).
    if target.contains("apple-darwin") {
        link_compiler_rt();
    }
    let attributes = tauri_build::Attributes::new();
    // On Windows MSVC the app manifest moves from tauri-build's resource
    // compiler to linker arguments (embed_manifest below): the resource
    // compiler reaches only bin targets, so the lib's test executable ran
    // without one and died on load (STATUS_ENTRYPOINT_NOT_FOUND, the dialog
    // plugin's Common Controls v6 entry points). Off Windows, or off MSVC,
    // tauri-build's own embedding is untouched.
    let attributes = if msvc {
        embed_manifest();
        attributes.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest())
    } else {
        attributes
    };
    tauri_build::try_build(attributes)
        .unwrap_or_else(|error| panic!("tauri_build::try_build failed: {error:#}"))
}

/// Give EVERY executable this crate links — the app binary, the lib's test
/// binary, benches — the app manifest, by passing it to the MSVC linker
/// instead of tauri-build's resource compiler (the documented Tauri approach
/// for manifests that must also reach test targets). The file mirrors
/// tauri-build's own default manifest exactly: the Common Controls v6
/// dependency the dialog plugin needs. The embedded RESULT is that file
/// plus link.exe's default UAC fragment (asInvoker): the linker merges the
/// input into the manifest it generates instead of embedding the file as
/// it is. The CI workflow's manifest step proves the embedded manifest is
/// exactly that (real-app-e2e.yml, "Check the plain exe's embedded app
/// manifest").
fn embed_manifest() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}

/// Link clang's compiler-rt on macOS. ONNX Runtime is linked statically, and
/// its CoreML objects use `@available`, which compiles to calls to
/// `__isPlatformVersionAtLeast`. That symbol lives in compiler-rt
/// (`libclang_rt.osx.a`, in the compiler's resource dir), and rustc links
/// with -nodefaultlibs, so nothing pulls it in: the link fails with
/// "Undefined symbols ... ___isPlatformVersionAtLeast". Name the archive
/// explicitly. A missing compiler or archive fails the build with a message,
/// not with the linker's symbol error.
fn link_compiler_rt() {
    const CC_QUERY: &str = "cc -print-resource-dir";
    let output = Command::new("cc")
        .arg("-print-resource-dir")
        .output()
        .unwrap_or_else(|e| panic!("cannot run `{CC_QUERY}` (needed to find clang's compiler-rt): {e}"));
    assert!(
        output.status.success(),
        "`{CC_QUERY}` failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let resource_dir = String::from_utf8(output.stdout)
        .unwrap_or_else(|e| panic!("`{CC_QUERY}` printed non-UTF-8: {e}"));
    let dir = PathBuf::from(resource_dir.trim()).join("lib/darwin");
    let archive = dir.join("libclang_rt.osx.a");
    assert!(
        archive.is_file(),
        "clang's compiler-rt archive is missing: {} (install the Xcode Command Line Tools)",
        archive.display()
    );
    println!("cargo:rustc-link-search=native={}", dir.display());
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}

/// Every sticker, thumbnail, import and text limit (SPEC §6-7) has ONE definition,
/// shared with the webview: src/shared/limits.json. The webview imports that
/// file; this generates the Rust constants from it for src/limits.rs.
fn limits() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let path = manifest.join("../src/shared/limits.json");
    println!("cargo:rerun-if-changed={}", path.display());
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    let json: serde_json::Value = serde_json::from_str(&text)
        .unwrap_or_else(|e| panic!("{} is not valid JSON: {e}", path.display()));
    let get = |pointer: &str| positive(&path, &json, pointer);
    // Free resize and the sizing tools accept sides up to the import cap, so
    // a sticker or thumbnail side above it could never be reached.
    for side in ["/sticker/side", "/thumbnail/side"] {
        assert!(
            get("/importMaxSide") >= get(side),
            "{}: importMaxSide must be at least {side}",
            path.display()
        );
    }
    assert!(
        get("/emojiString/maxEmoji") >= get("/emojiString/minEmoji"),
        "{}: emojiString.maxEmoji must be at least minEmoji",
        path.display()
    );
    // The hard cap refuses what the warning cap only flags, so it cannot sit below it; and
    // file names hold three digits ({:03}), so it cannot pass 999 (library-format.md).
    assert!(
        get("/pack/hardMaxStickers") >= get("/pack/maxStickers") && get("/pack/hardMaxStickers") <= 999,
        "{}: pack.hardMaxStickers must lie between pack.maxStickers and 999",
        path.display()
    );
    assert!(
        get("/text/minFontSize") <= get("/text/maxFontSize"),
        "{}: text.minFontSize must not exceed text.maxFontSize",
        path.display()
    );
    let code = format!(
        "/// Largest side an imported image may have without scaling (SPEC §6).\n\
         pub const IMPORT_MAX_SIDE: u32 = {};\n\
         /// Sticker mode: the longest side must be exactly this (SPEC §7).\n\
         pub const STICKER_SIDE: u32 = {};\n\
         /// Sticker mode: largest file, in KB of 1024 bytes (SPEC §7).\n\
         pub const STICKER_MAX_KB: u64 = {};\n\
         /// Thumbnail mode: exactly this many pixels square (SPEC §7).\n\
         pub const THUMBNAIL_SIDE: u32 = {};\n\
         /// Thumbnail mode: largest file, in KB of 1024 bytes (SPEC §7).\n\
         pub const THUMBNAIL_MAX_KB: u64 = {};\n\
         /// Telegram's per-pack sticker cap; exceeding it warns (SPEC §3).\n\
         pub const PACK_MAX_STICKERS: usize = {};\n\
         /// Hard cap: no pack holds more; adding past it is refused (SPEC §3).\n\
         pub const PACK_HARD_MAX_STICKERS: usize = {};\n\
         /// Fewest emoji an Emoji String should hold; fewer warns (SPEC §3).\n\
         pub const EMOJI_MIN: usize = {};\n\
         /// Most emoji an Emoji String may hold; more warns (SPEC §3).\n\
         pub const EMOJI_MAX: usize = {};\n\
         /// Longest pack Title, in characters (SPEC §7).\n\
         pub const TITLE_MAX_CHARS: usize = {};\n\
         /// Longest Short Name, in characters (SPEC §7).\n\
         pub const SHORT_NAME_MAX_CHARS: usize = {};\n\
         /// Text layers: smallest font size, in px (SPEC §6, SPM-9).\n\
         pub const TEXT_MIN_FONT_SIZE: u32 = {};\n\
         /// Text layers: largest font size, in px (SPEC §6, SPM-9).\n\
         pub const TEXT_MAX_FONT_SIZE: u32 = {};\n\
         /// Text layers: largest outline width, in px at scale 1 (SPEC §6, SPM-18).\n\
         pub const TEXT_MAX_OUTLINE_WIDTH: u32 = {};\n",
        get("/importMaxSide"),
        get("/sticker/side"),
        get("/sticker/maxKilobytes"),
        get("/thumbnail/side"),
        get("/thumbnail/maxKilobytes"),
        get("/pack/maxStickers"),
        get("/pack/hardMaxStickers"),
        get("/emojiString/minEmoji"),
        get("/emojiString/maxEmoji"),
        get("/pack/titleMaxChars"),
        get("/pack/shortNameMaxChars"),
        get("/text/minFontSize"),
        get("/text/maxFontSize"),
        get("/text/maxOutlineWidth"),
    );
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("limits.rs");
    fs::write(&out, code).unwrap_or_else(|e| panic!("cannot write {}: {e}", out.display()));
}

/// The whole number at `pointer` (1 to u32::MAX), or a build failure naming it.
fn positive(path: &Path, json: &serde_json::Value, pointer: &str) -> u64 {
    json.pointer(pointer)
        .and_then(serde_json::Value::as_u64)
        .filter(|&n| n >= 1 && n <= u64::from(u32::MAX))
        .unwrap_or_else(|| panic!("{}: {pointer} must be a whole number, 1 or more", path.display()))
}
