//! O-13 (CHECKLIST "Owner-only on the real platform"): the window chrome.
//! Switching the Appearance choice in Settings must call the real
//! `set_theme`: the window's theme, as the app reports it through Tauri
//! (`plugin:window|theme`), follows Light and Dark, and Follow system hands
//! the window back to the OS's theme. The page's own `data-theme` is
//! asserted alongside: what the owner sees follows the same choice.

use spm_real_app_e2e as h;

#[tokio::test]
async fn o13_switching_appearance_sets_the_real_window_theme() {
    let _one_at_a_time = h::serial();
    let env = h::TestEnv::new("o13");
    body(&env).await.unwrap();
}

async fn body(env: &h::TestEnv) -> h::R {
    let library = env.dir.join("library");
    env.set_answers(&[serde_json::json!(library.to_string_lossy())]);
    let app = h::App::launch(env, true).await?;
    let check = async {
        // The Settings tab needs a configured Library (the first-run screen
        // has no shell), so create one through the real flow first.
        h::create_library(&app, &library.to_string_lossy()).await?;
        h::show_tab(&app, "Settings").await?;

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
        assert_eq!(
            h::window_theme(&app.client).await?,
            "dark",
            "the window follows the Dark choice"
        );
        assert_eq!(
            h::page_theme(&app.client).await?,
            "dark",
            "the page follows the Dark choice"
        );

        // Light: same, through the real set_theme call.
        pick_appearance(&app, "Light").await?;
        assert_eq!(
            h::window_theme(&app.client).await?,
            "light",
            "the window follows the Light choice"
        );
        assert_eq!(
            h::page_theme(&app.client).await?,
            "light",
            "the page follows the Light choice"
        );

        // Follow system: the window hands the theme back to the OS.
        pick_appearance(&app, "Follow system").await?;
        assert_eq!(
            h::window_theme(&app.client).await?,
            system,
            "Follow system hands the window back to the OS's theme ({system})"
        );
        assert_eq!(
            h::page_theme(&app.client).await?,
            system,
            "the page resolves the system theme again"
        );
        Ok(())
    };
    let result = check.await;
    if result.is_err() {
        app.screenshot("o13-theme").await;
    }
    result
}

/// Choose `label` in the Appearance select (settings.tsx NativeSelect).
async fn pick_appearance(app: &h::App, label: &str) -> h::R {
    // The Appearance select is the one offering "Follow system".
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
