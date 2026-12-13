//! Drag-out (SPM-21, owner decision 2026-11-25): the Upload list's sticker
//! previews start a native OS file drag, so a sticker file can be dropped
//! straight into the @Stickers chat in Telegram Desktop.
//!
//! The webview passes only a sticker id (or a pack id for the thumbnail);
//! the path is resolved here exactly like `reveal_sticker` /
//! `reveal_thumbnail` do, so the webview can never name an arbitrary file to
//! drag. The CrabNebula `drag` crate is wrapped by these two commands rather
//! than exposed through a plugin permission, for that reason.
//!
//! Windows (OLE `DoDragDrop` with a `CF_HDROP` file list) and macOS
//! (`beginDraggingSession` with a file URL, SPM-80). On Linux the commands
//! resolve the path and do nothing (see `start_native_drag`).

use std::io::Cursor;
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::time::Duration;

use image::ImageFormat;
use tauri::{State, WebviewWindow};

use crate::library::desync;
use crate::pack_commands::{with_library, LibraryLock};
use crate::SharedConfig;

/// How long a macOS drag may run before the command thread stops waiting for
/// its end callback (the drag itself is unaffected). A safety net only: a
/// lost callback must not pin the command thread forever, and no real drag
/// lasts ten minutes.
#[cfg(target_os = "macos")]
const DRAG_END_TIMEOUT: Duration = Duration::from_secs(600);

/// The drag preview's longest side in px: the cursor image, not the file.
const PREVIEW_SIDE: u32 = 96;

/// A small PNG of the sticker for the drag cursor, or empty when the file
/// cannot be decoded (see `macos_preview_png` for the macOS fallback).
///
/// Always PNG, always small: a 512 px bitmap is far too big for a cursor
/// image, and PNG is the one format both platforms' decoders read for sure.
/// NSImage reads WEBP itself (macOS 11+), but the Windows imaging component
/// only does with the optional "WebP Image Extensions" installed. The app
/// decodes with its own `image` crate (PNG, JPEG and WEBP) instead.
// Only the Windows and macOS drags use it (and the tests).
#[cfg_attr(not(any(test, windows, target_os = "macos")), allow(dead_code))]
fn drag_preview_png(path: &Path) -> Vec<u8> {
    let Ok(img) = image::open(path) else { return Vec::new() };
    let mut out = Cursor::new(Vec::new());
    match img.thumbnail(PREVIEW_SIDE, PREVIEW_SIDE).write_to(&mut out, ImageFormat::Png) {
        Ok(()) => out.into_inner(),
        Err(_) => Vec::new(),
    }
}

/// The macOS drag preview: `preview` itself, or a 1x1 transparent PNG when it
/// is empty. The `drag` crate builds an NSImage from these bytes and panics
/// on a nil one, so an undecodable file must still hand it a valid image;
/// the file then drags without a meaningful cursor picture. (Windows copes
/// with empty bytes and keeps them.)
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn macos_preview_png(preview: Vec<u8>) -> Vec<u8> {
    if !preview.is_empty() {
        return preview;
    }
    let mut out = Cursor::new(Vec::new());
    image::RgbaImage::new(1, 1)
        .write_to(&mut out, ImageFormat::Png)
        .expect("encoding a 1x1 PNG into memory cannot fail");
    out.into_inner()
}

/// Start the native drag of `path`. The drag itself is handed to the main
/// thread because both platforms need the thread that owns the window
/// (`tauri-plugin-drag` does the same); the command runs off the UI thread.
///
/// - Windows: `drag::start_drag` runs OLE `DoDragDrop`, which blocks until
///   the drag ends (dropped or cancelled), so the pointer stays with the OS
///   for the whole gesture.
/// - macOS: `drag::start_drag` only calls `beginDraggingSession` and returns
///   at once; AppKit then runs the drag from the main run loop and reports
///   the end through the callback. This function waits for that callback so
///   the command, like the Windows one, resolves when the drag ends. Waiting
///   here never blocks the main thread (the command thread waits, the main
///   thread has already returned to its event loop). If the session never
///   starts, the callback is dropped unfired and the wait ends at once.
#[cfg(any(windows, target_os = "macos"))]
fn start_native_drag(window: &WebviewWindow, path: PathBuf) -> Result<(), String> {
    let preview = drag_preview_png(&path);
    #[cfg(target_os = "macos")]
    let preview = macos_preview_png(preview);
    let (tx, rx) = std::sync::mpsc::channel();
    // The end-of-drag callback, per platform: macOS reports the end through
    // it (and the command waits below); Windows' DoDragDrop blocks instead.
    #[cfg(target_os = "macos")]
    let (ended_tx, ended_rx) = std::sync::mpsc::channel::<()>();
    #[cfg(target_os = "macos")]
    let on_end = move |_result, _cursor| {
        let _ = ended_tx.send(());
    };
    #[cfg(windows)]
    let on_end = |_result, _cursor| {};
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let result = drag::start_drag(
                &target,
                drag::DragItem::Files(vec![path]),
                drag::Image::Raw(preview),
                on_end,
                drag::Options::default(),
            )
            .map_err(|e| format!("cannot start the drag: {e}"));
            let _ = tx.send(result);
        })
        .map_err(|e| format!("cannot start the drag: {e}"))?;
    rx.recv().map_err(|e| format!("the drag ended unexpectedly: {e}"))??;
    #[cfg(target_os = "macos")]
    {
        // Ends on the callback, or with Err when AppKit released the drag
        // source without firing it; the timeout only frees this thread if a
        // session somehow never reports back.
        let _ = ended_rx.recv_timeout(DRAG_END_TIMEOUT);
        release_webview_press(window);
    }
    Ok(())
}

/// The AppKit message-send bindings and helpers `release_webview_press` uses.
#[cfg(target_os = "macos")]
mod appkit {
    use objc2::encode::{Encode, Encoding};

    /// `NSPoint` (a `CGPoint`), spelled out so no AppKit or Foundation
    /// bindings come with it.
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct CGPoint {
        pub x: f64,
        pub y: f64,
    }
    // SAFETY: `repr(C)` over two doubles is `CGPoint`'s layout.
    unsafe impl Encode for CGPoint {
        const ENCODING: Encoding = Encoding::Struct("CGPoint", &[Encoding::Double, Encoding::Double]);
    }

    /// `NSEventTypeLeftMouseUp`.
    pub const LEFT_MOUSE_UP: usize = 2;
}

/// macOS: tell the webview the mouse button is up. AppKit's drag session
/// swallows the real mouse-up, so WKWebView would still count the button as
/// down and turn the next press into a mouse move (the page would see no
/// `mousedown`). Chromium sends the same synthetic event after a native drag.
/// A failure to send leaves only that old quirk, so nothing is reported.
#[cfg(target_os = "macos")]
fn release_webview_press(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use appkit::{CGPoint, LEFT_MOUSE_UP};
        use objc2::msg_send;
        use objc2::runtime::{AnyClass, AnyObject};

        let view = webview.inner().cast::<AnyObject>();
        let ns_window = webview.ns_window().cast::<AnyObject>();
        if view.is_null() || ns_window.is_null() {
            return;
        }
        let Some(event_class) = AnyClass::get(c"NSEvent") else { return };
        // SAFETY: both pointers are live AppKit objects owned by the window,
        // and this closure runs on the main thread (`with_webview`). The
        // selectors and argument types are AppKit's documented ones.
        unsafe {
            let at: CGPoint = msg_send![ns_window, mouseLocationOutsideOfEventStream];
            let number: isize = msg_send![ns_window, windowNumber];
            let event: *mut AnyObject = msg_send![
                event_class,
                mouseEventWithType: LEFT_MOUSE_UP,
                location: at,
                modifierFlags: 0usize,
                timestamp: 0.0f64,
                windowNumber: number,
                context: std::ptr::null_mut::<AnyObject>(),
                eventNumber: 0isize,
                clickCount: 1isize,
                pressure: 0.0f32
            ];
            if !event.is_null() {
                let _: () = msg_send![view, mouseUp: event];
            }
        }
    });
}

/// Linux: a no-op. The `drag` crate's GTK path needs a live GTK drag gesture
/// that the webview's own event handling owns, so it is not wired; the dev
/// build on Linux still runs the Upload list, its previews simply do not drag
/// out.
#[cfg(not(any(windows, target_os = "macos")))]
fn start_native_drag(_window: &WebviewWindow, _path: PathBuf) -> Result<(), String> {
    Ok(())
}

/// Drag a sticker's file out of the app (Upload list).
#[tauri::command(async)]
pub fn drag_sticker(
    sticker_id: i64,
    window: WebviewWindow,
    config: State<'_, SharedConfig>,
    lock: State<'_, LibraryLock>,
) -> Result<(), String> {
    // The Library lock is released before the drag starts: the drag blocks
    // until the user drops, and must not hold up every other command.
    let path = with_library(&config, &lock, |conn, dir| desync::sticker_file_path(conn, dir, sticker_id))?;
    start_native_drag(&window, path)
}

/// Drag the pack's thumbnail file out of the app (Upload list).
#[tauri::command(async)]
pub fn drag_thumbnail(
    pack_id: i64,
    window: WebviewWindow,
    config: State<'_, SharedConfig>,
    lock: State<'_, LibraryLock>,
) -> Result<(), String> {
    let path = with_library(&config, &lock, |conn, dir| desync::thumbnail_file_path(conn, dir, pack_id))?;
    start_native_drag(&window, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::test_images::{png_sized, webp_sized};

    fn decode(png: &[u8]) -> image::DynamicImage {
        image::load_from_memory_with_format(png, ImageFormat::Png).unwrap()
    }

    #[test]
    fn preview_of_a_png_is_a_small_png() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("001.png");
        std::fs::write(&file, png_sized(512, 300, "x")).unwrap();
        let img = decode(&drag_preview_png(&file));
        assert_eq!((img.width(), img.height()), (PREVIEW_SIDE, 56));
    }

    #[test]
    fn preview_of_a_webp_is_a_png() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("002.webp");
        std::fs::write(&file, webp_sized(512, 512, "x")).unwrap();
        let img = decode(&drag_preview_png(&file));
        assert_eq!((img.width(), img.height()), (PREVIEW_SIDE, PREVIEW_SIDE));
    }

    #[test]
    fn macos_preview_is_never_empty_and_always_a_png() {
        let fallback = decode(&macos_preview_png(Vec::new()));
        assert_eq!((fallback.width(), fallback.height()), (1, 1));
        let real = vec![1, 2, 3];
        assert_eq!(macos_preview_png(real.clone()), real);
    }

    #[test]
    fn preview_of_an_unreadable_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let junk = dir.path().join("003.png");
        std::fs::write(&junk, b"not an image").unwrap();
        assert!(drag_preview_png(&junk).is_empty());
        assert!(drag_preview_png(&dir.path().join("absent.png")).is_empty());
    }
}
