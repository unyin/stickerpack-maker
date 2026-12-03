//! O-13 (CHECKLIST "Owner-only on the real platform"): the window chrome.
//! Switching the Appearance choice in Settings must call the real
//! `set_theme`: the window's theme, as the app reports it through Tauri
//! (`plugin:window|theme`), follows Light and Dark, and Follow system hands
//! the window back to the OS's theme — each POLLED to under a deadline, not
//! read once right after the click: the set_theme call is async and a
//! single read races it. The page's own `data-theme` is asserted alongside:
//! what the owner sees follows the same choice.

use spm_real_app_e2e as h;

h::suite_test!(
    o13_switching_appearance_sets_the_real_window_theme,
    "o13",
    body
);

async fn body(env: &h::TestEnv) -> h::R {
    let library = env.dir.join("library");
    env.set_answers(&[serde_json::json!(library.to_string_lossy())]);
    let app = h::App::launch(env, true).await?;
    app.run_checked("o13-theme", async {
        // The Settings tab needs a configured Library (the first-run screen
        // has no shell), so create one through the real flow first.
        h::create_library(&app, &library.to_string_lossy()).await?;

        // The theme preference lives in the WebView's localStorage
        // (theme.ts, key "stickerpack.theme"), which survives both the
        // config wipe and this process: a previous run that failed after a
        // choice left it behind, and booting on it would make the
        // "Follow system" expectation compare against a stale override.
        // Clear it and reload, so the boot state is the OS's own theme.
        app.client
            .execute(
                "window.localStorage.removeItem('stickerpack.theme')",
                vec![],
            )
            .await
            .map_err(|e| format!("clear the stored theme preference: {e}"))?;
        app.client
            .refresh()
            .await
            .map_err(|e| format!("reload the app: {e}"))?;
        h::wait_for(&app.client, h::by_text("button", "Settings"), 30).await?;

        h::show_tab(&app, "settings").await?;

        // The window theme before any choice: the OS's own (Follow system).
        let system = h::window_theme(&app.client).await?;
        assert!(
            system == "light" || system == "dark",
            "the window reports a concrete theme while following the system: {system}"
        );
        assert_eq!(
            h::page_theme(&app.client).await?,
            system,
            "the page follows the system theme"
        );

        // Dark: the window theme the app reports must become dark.
        pick_appearance(&app, "Dark").await?;
        wait_window_theme(&app, "dark").await?;
        assert_eq!(
            h::page_theme(&app.client).await?,
            "dark",
            "the page follows the Dark choice"
        );

        // Light: same, through the real set_theme call.
        pick_appearance(&app, "Light").await?;
        wait_window_theme(&app, "light").await?;
        assert_eq!(
            h::page_theme(&app.client).await?,
            "light",
            "the page follows the Light choice"
        );

        // Follow system: the window hands the theme back to the OS.
        pick_appearance(&app, "Follow system").await?;
        wait_window_theme(&app, &system).await?;
        assert_eq!(
            h::page_theme(&app.client).await?,
            system,
            "the page resolves the system theme again"
        );
        Ok(())
    })
    .await
}

/// Wait until the window theme the app reports reads `expected`
/// (`plugin:window|theme` on window `main`): the Appearance select's
/// set_theme call resolves asynchronously, so the theme is polled under a
/// deadline instead of read once right after the click.
async fn wait_window_theme(app: &h::App, expected: &str) -> h::R {
    h::poll_until(
        30,
        &format!("waiting for the window theme to become {expected}"),
        || async {
            h::window_theme(&app.client)
                .await
                .ok()
                .filter(|theme| theme == expected)
                .map(|_| Ok::<(), String>(()))
        },
    )
    .await
}

/// Choose `label` in the Appearance select (settings.tsx NativeSelect).
async fn pick_appearance(app: &h::App, label: &str) -> h::R {
    // The Appearance select is the one offering "Follow system" (the
    // THEME_CHOICES labels, theme.ts).
    let select = h::wait_for(
        &app.client,
        h::Locator::XPath("//select[option='Follow system']"),
        30,
    )
    .await?;
    select
        .find(h::Locator::XPath(&format!(
            "option[normalize-space()='{label}']"
        )))
        .await
        .map_err(|e| format!("find the {label} option: {e}"))?
        .click()
        .await
        .map_err(|e| format!("choose {label}: {e}"))?;
    Ok(())
}
