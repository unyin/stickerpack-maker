//! O-05 (CHECKLIST "Owner-only on the real platform", W5 scope): a real
//! Editor save through the real encoder. An image opens in the Editor, saves
//! twice — PNG then WEBP — and both files land on disk at their
//! order-encoded names as real images within SPEC §7's sticker limits, then
//! show up in the Pack Manager afterwards. (The checklist line's remaining
//! parts — the too-large give-up flow and the remembered next-format — are
//! listed as still-manual in the W5 report.)

use spm_real_app_e2e as h;
use spm_real_app_e2e::fixtures::{
    dimensions, is_png, is_webp, png_sized, sticker_names, STICKER_SIDE,
};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const TITLE: &str = "Save Pack";
/// The pack folder: its Short Name, the folder name on disk.
const FOLDER: &str = "savepack";
const MAX_BYTES: u64 = 512 * 1024; // SPEC §7: the sticker size cap.

#[tokio::test]
async fn o05_editor_saves_a_real_png_and_webp_within_limits() {
    let _one_at_a_time = h::serial();
    let env = h::TestEnv::new("o05");
    body(&env).await.unwrap();
}

async fn body(env: &h::TestEnv) -> h::R {
    // The source image: bigger than the canvas on purpose, so the save's
    // flatten and the constraint set are both really exercised.
    let source = env.dir.join("source.png");
    std::fs::write(&source, png_sized(768, 512, 77, "unused")).expect("write the source image");

    let library: PathBuf = env.dir.join("library");
    env.set_answers(&[
        serde_json::json!(library.to_string_lossy()),
        serde_json::json!(source.to_string_lossy()),
    ]);
    let app = h::App::launch(env, true).await?;
    let check = async {
        h::create_library(&app, &library.to_string_lossy()).await?;
        h::show_tab(&app, "Pack Manager").await?;
        h::create_pack(&app, TITLE, FOLDER).await?;

        // The Editor starts on an empty session; open the source image.
        h::show_tab(&app, "Editor").await?;
        h::click_unique(&app.client, h::by_text("button", "Open image"), 30).await?;
        // The session is up once the toolbar offers Save.
        h::wait_for(&app.client, h::by_text("button", "Save…"), 60).await?;

        // First save: PNG, into the pack chosen in the save dialog's picker.
        save_to_pack(&app, "png").await?;
        let pack_dir = library.join(FOLDER);
        h::wait_disk(&pack_dir, 30, |dir| dir.join("001.png").is_file()).await?;
        assert_sticker(&pack_dir.join("001.png"), is_png, STICKER_SIDE).await;

        // Second save: WEBP, the remembered pack, the format switched here.
        save_to_pack(&app, "webp").await?;
        h::wait_disk(&pack_dir, 30, |dir| dir.join("002.webp").is_file()).await?;
        assert_sticker(&pack_dir.join("002.webp"), is_webp, STICKER_SIDE).await;

        // Exactly the two saved files, at their order-encoded names.
        assert_eq!(
            sticker_names(&pack_dir),
            ["001.png", "002.webp"],
            "the pack folder holds the two saves"
        );

        // Visible in the Pack Manager afterwards: the pack shows both stickers.
        h::show_tab(&app, "Pack Manager").await?;
        h::open_pack(&app, TITLE).await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::Css(".pm-count-text"),
            "2 stickers",
            60,
        )
        .await?;
        Ok(())
    };
    let result = check.await;
    if result.is_err() {
        app.screenshot("o05-save").await;
    }
    result
}

/// Open the save dialog, pick the pack the first time, switch the format,
/// and press the dialog's Save. Waits for the dialog to close: a refusal
/// keeps it open, and the caller's file wait would never fire.
async fn save_to_pack(app: &h::App, format: &str) -> h::R {
    h::click_unique(&app.client, h::by_text("button", "Save…"), 30).await?;
    h::wait_for(
        &app.client,
        h::Locator::XPath("//h2[normalize-space()='Save sticker']"),
        30,
    )
    .await?;
    // The pack picker: only when it still says "Choose a pack…" does it need
    // a pick (the second save remembers the pack, save-dialog.tsx).
    let field = app
        .client
        .find(h::Locator::Css("input[aria-label='Target pack']"))
        .await;
    if let Ok(field) = field {
        let placeholder = field
            .attr("placeholder")
            .await
            .ok()
            .flatten()
            .unwrap_or_default();
        if placeholder == "Choose a pack…" {
            field
                .click()
                .await
                .map_err(|e| format!("open the pack picker: {e}"))?;
            let option = format!(
                "//*[@data-picker-popup='pack']//*[contains(normalize-space(.), '{TITLE}')]"
            );
            h::click_unique(&app.client, h::Locator::XPath(&option), 30).await?;
        }
    }
    // The format toggle: click the label wrapping the chosen radio.
    h::click_unique(
        &app.client,
        h::Locator::Css(&format!(
            "label.editor-format-half:has(input[name='save-format'][value='{format}'])"
        )),
        30,
    )
    .await?;
    h::click_unique(&app.client, h::by_text("button", "Save"), 30).await?;
    // The dialog closes when the save went through; a refusal keeps it.
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if app
            .client
            .find(h::Locator::XPath("//h2[normalize-space()='Save sticker']"))
            .await
            .is_err()
        {
            return Ok(());
        }
        if Instant::now() > deadline {
            let message = h::text_of(&app.client, h::Locator::XPath("//div[@role='alert']"))
                .await
                .unwrap_or_default();
            return Err(format!("the save dialog stayed open: {message}"));
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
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
