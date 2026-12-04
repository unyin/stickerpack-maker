//! O-05 (CHECKLIST "Owner-only on the real platform", W5 scope): a real
//! Editor save through the real encoder. An image opens in the Editor —
//! proven by the layer list carrying it — saves twice — PNG then WEBP — and
//! both files land on disk at their order-encoded names as real images
//! within SPEC §7's sticker limits, DECODING to exactly the pixels the
//! source image places on the 512×512 canvas, then show up in the Pack
//! Manager afterwards. The second save goes through "Save as a new sticker":
//! the first save makes the session edit the sticker it just saved
//! (editor/app/commands.ts `saveSession`: `this.origin = originAfterSave(...)`),
//! so the next dialog opens on Replace (save-dialog.tsx `StickerSaveBody`),
//! and saving there again would overwrite sticker #1 instead of adding #2.
//! (The checklist line's remaining parts — the 128 KB / 100 px thumbnail
//! rules, the too-large give-up flow and the remembered next-format — stay
//! manual; the line says exactly that.)

use spm_real_app_e2e as h;
use spm_real_app_e2e::fixtures::{
    dimensions, is_png, is_webp, png_sized, sticker_names, STICKER_SIDE,
};
use std::path::{Path, PathBuf};

const TITLE: &str = "Save Pack";
/// The pack folder: its Short Name, the folder name on disk.
const FOLDER: &str = "savepack";
const MAX_BYTES: u64 = 512 * 1024; // SPEC §7: the sticker size cap.
/// The source image, deliberately wider than the canvas so the save's
/// flatten and the constraint set are both really exercised.
const SOURCE_W: u32 = 768;
const SOURCE_H: u32 = 512;
/// A lossy WEBP (the encoder's fallback when the lossless one is over the
/// cap, encode.rs) may round channels slightly; the PNG round trip is
/// lossless end to end, so it is compared exactly.
const WEBP_TOLERANCE: u8 = 8;

h::suite_test!(
    o05_editor_saves_a_real_png_and_webp_within_limits,
    "o05",
    body
);

async fn body(env: &h::TestEnv) -> h::R {
    // The source image: bigger than the canvas on purpose.
    let source = env.dir.join("source.png");
    std::fs::write(&source, png_sized(SOURCE_W, SOURCE_H, 77, "unused"))
        .expect("write the source image");
    let expected = expected_canvas(&source);

    let library: PathBuf = env.dir.join("library");
    env.set_answers(&[
        serde_json::json!(library.to_string_lossy()),
        serde_json::json!(source.to_string_lossy()),
    ]);
    let app = h::App::launch(env, true).await?;
    app.run_checked("o05-save", async {
        h::create_library(&app, &library.to_string_lossy()).await?;
        h::show_tab(&app, "pack-manager").await?;
        // Ends INSIDE the new pack: the app opens it (PL-03).
        h::create_pack(&app, TITLE, FOLDER).await?;

        // The Editor starts on an empty session; open the source image.
        h::show_tab(&app, "editor").await?;
        h::click_unique(&app.client, h::by_text("button", "Open image"), 30).await?;
        // The image REALLY opened (round-1 review item 2): the layer
        // list carries it — an Image layer named after the source
        // file's base name (LayersPanel; editor/app/commands.ts names
        // the layer `baseName(path)`).
        h::wait_for(
            &app.client,
            h::Locator::XPath(
                "//span[contains(@class,'editor-layer-kind')][normalize-space(.)='Image']",
            ),
            60,
        )
        .await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::Css(".editor-layer-name"),
            "source",
            60,
        )
        .await?;
        h::wait_for(&app.client, h::by_text("button", "Save…"), 60).await?;

        // First save: PNG, into the pack the save dialog remembers. The
        // session comes from an image file, so the dialog offers no Replace.
        save_to_pack(&app, "png", false).await?;
        let pack_dir = library.join(FOLDER);
        h::wait_disk(&pack_dir, 30, |dir| dir.join("001.png").is_file()).await?;
        assert_sticker(&pack_dir.join("001.png"), is_png, STICKER_SIDE).await;
        assert_canvas_is(&pack_dir.join("001.png"), &expected, 0);

        // Second save: WEBP, the format switched here, as a NEW sticker —
        // the dialog opens on Replace since the first save (see the file
        // header), so `save_to_pack` leaves Replace for "Save as a new
        // sticker" and asserts the choice before saving.
        save_to_pack(&app, "webp", true).await?;
        h::wait_disk(&pack_dir, 30, |dir| dir.join("002.webp").is_file()).await?;
        assert_sticker(&pack_dir.join("002.webp"), is_webp, STICKER_SIDE).await;
        assert_canvas_is(&pack_dir.join("002.webp"), &expected, WEBP_TOLERANCE);

        // Exactly the two saved files, at their order-encoded names.
        assert_eq!(
            sticker_names(&pack_dir),
            ["001.png", "002.webp"],
            "the pack folder holds the two saves"
        );

        // Visible in the Pack Manager afterwards: switching back lands
        // in the still-open pack (the create flow opened it, and the
        // Editor does not close it), so no list row is clicked — the
        // pack's own count line reads the two stickers.
        h::show_tab(&app, "pack-manager").await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::Css(".pm-count-text"),
            "2 stickers",
            60,
        )
        .await?;
        Ok(())
    })
    .await
}

/// The expected 512×512 saved canvas: the source image sits on the sticker
/// canvas at its NATIVE size, centred (editor/model/document.ts `newDocument`
/// + `centeredPlacement`: x = round((512-768)/2) = -128, y = 0), so the
/// saved sticker is the source's middle 512 columns, rows 0..512, pixel
/// for pixel — the opaque layer composites over the blank canvas exactly.
fn expected_canvas(source: &Path) -> image::RgbaImage {
    let image = image::open(source)
        .unwrap_or_else(|e| panic!("decode the source image: {e}"))
        .to_rgba8();
    assert_eq!(
        (image.width(), image.height()),
        (SOURCE_W, SOURCE_H),
        "the source image's size"
    );
    assert_eq!(
        STICKER_SIDE, SOURCE_H,
        "the source covers the canvas's rows"
    );
    image::imageops::crop_imm(
        &image,
        (SOURCE_W - STICKER_SIDE) / 2,
        0,
        STICKER_SIDE,
        STICKER_SIDE,
    )
    .to_image()
}

/// Compare the saved sticker against the expected canvas, pixel for pixel:
/// every channel of every pixel within `tolerance` (0 for PNG). A blank or
/// wrong canvas — the round-1 review's "checks WHAT was saved" — fails
/// here, whatever the file's name, magic and size said.
fn assert_canvas_is(path: &Path, expected: &image::RgbaImage, tolerance: u8) {
    let saved = image::open(path)
        .unwrap_or_else(|e| panic!("decode the saved sticker {}: {e}", path.display()))
        .to_rgba8();
    assert_eq!(
        (saved.width(), saved.height()),
        (expected.width(), expected.height()),
        "the saved sticker {} decodes at the canvas's size",
        path.display()
    );
    for (x, y, got) in saved.enumerate_pixels() {
        let want = expected.get_pixel(x, y);
        for (channel, (got, want)) in got.0.iter().zip(want.0.iter()).enumerate() {
            let diff = got.abs_diff(*want);
            assert!(
                diff <= tolerance,
                "the saved sticker {} differs from the expected canvas at \
                 ({x}, {y}) channel {channel}: {got} vs {want} (tolerance {tolerance})",
                path.display()
            );
        }
    }
}

/// Open the save dialog and save into the pack `TITLE` as `format`
/// ("png"/"webp").
///
/// `again` is the dialog after an earlier save in the same session. The pack
/// field DETERMINISTICALLY carries the pack — the create flow left it open
/// (`packMemory.openPackId`, pack-manager/model/pack-memory.ts) and the first
/// save sets `lastSavedPackId` too (editor/app/commands.ts) — so its value is
/// asserted, never probed-and-optionally-picked: a picker that failed to
/// remember the pack is a failure, not a skip.
///
/// What else the first save leaves behind, and what this asserts about it:
/// the session now edits the saved sticker (`this.origin = originAfterSave(...)`,
/// commands.ts `saveSession`), so the second dialog shows the "Save as"
/// choice and opens on Replace (save-dialog.tsx `StickerSaveBody`: the start
/// state is "replace" whenever the session has an origin sticker), with the
/// pack section hidden (`hidden={replacing}`). Both are asserted: the
/// Replace radio is checked when that dialog opens, "Save as a new sticker"
/// is then chosen and its radio is asserted checked, and the pack field is
/// asserted again now that it shows. A dialog with no earlier save shows no
/// "Save as" choice at all (no origin sticker): asserted too. The saved
/// note, the Emoji tab's value and the remembered format the save also sets
/// are not read by anything here.
///
/// The dialog closing is the save's success signal: a refusal keeps it open
/// with its message line.
async fn save_to_pack(app: &h::App, format: &str, again: bool) -> h::R {
    h::click_unique(&app.client, h::by_text("button", "Save…"), 30).await?;
    h::wait_for(
        &app.client,
        h::Locator::XPath("//h2[normalize-space()='Save sticker']"),
        30,
    )
    .await?;
    // The "Save as" radios (save-dialog.tsx: name="save-target").
    let replace = h::Locator::Css("input[name='save-target'][value='replace']");
    let new = h::Locator::Css("input[name='save-target'][value='new']");
    if again {
        // Opens on Replace: saving now would overwrite the first sticker.
        h::wait_prop(&app.client, replace, "checked", true, 30).await?;
        // "Save as a new sticker" (the label wrapping the `new` radio).
        h::click_unique(&app.client, new, 30).await?;
        h::wait_prop(&app.client, new, "checked", true, 30).await?;
    } else {
        assert!(
            app.client.find(replace).await.is_err(),
            "a session from an image file offers no Replace: the dialog shows no Save as choice"
        );
    }
    // The pack picker field shows the remembered pack's Title once the pack
    // list loads (components/picker.tsx: the field's value is the committed
    // choice's text).
    h::wait_input_value(
        &app.client,
        h::Locator::Css("input[aria-label='Target pack']"),
        TITLE,
        30,
    )
    .await?;
    // The format toggle: click the label wrapping the chosen radio.
    h::click_unique(
        &app.client,
        h::Locator::Css(&format!(
            "label.editor-format-half:has(input[name='save-format'][value='{format}'])"
        )),
        30,
    )
    .await?;
    // Save is enabled only with a pack chosen (save-dialog.tsx: disabled
    // while `pack === null` on a new sticker, or while the origin is being
    // checked on a replace).
    h::wait_prop(
        &app.client,
        h::by_text("button", "Save"),
        "disabled",
        false,
        30,
    )
    .await?;
    h::click_unique(&app.client, h::by_text("button", "Save"), 30).await?;
    // The dialog closes when the save went through; a refusal keeps it open
    // with its message line (save-dialog.tsx).
    let closed = h::poll_until(30, "waiting for the save dialog to close", || async {
        app.client
            .find(h::Locator::XPath("//h2[normalize-space()='Save sticker']"))
            .await
            .is_err()
            .then_some(Ok::<(), String>(()))
    })
    .await;
    if let Err(problem) = &closed {
        if h::is_timeout(problem) {
            let message =
                h::text_of(&app.client, h::Locator::XPath("//div[@role='alert']")).await?;
            return Err(format!("the save dialog stayed open: {message}"));
        }
    }
    closed
}

/// The file is a real image of the right format, decodes at the sticker
/// side, and is within SPEC §7's size cap.
async fn assert_sticker(path: &Path, format_ok: fn(&Path) -> bool, side: u32) {
    assert!(path.is_file(), "the saved file exists: {}", path.display());
    assert!(
        format_ok(path),
        "the saved file carries its format's magic: {}",
        path.display()
    );
    assert_eq!(
        dimensions(path),
        (side, side),
        "the saved sticker decodes at the sticker side"
    );
    let bytes = std::fs::metadata(path)
        .expect("the saved file's metadata")
        .len();
    assert!(
        bytes <= MAX_BYTES,
        "the saved sticker is within the {MAX_BYTES} byte cap: {bytes}"
    );
}
