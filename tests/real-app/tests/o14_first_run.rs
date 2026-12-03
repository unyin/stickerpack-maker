//! O-14 (CHECKLIST "Owner-only on the real platform"): the real first-run
//! screen — the suggested default, refusing a folder that already holds
//! files, and creating the Library (folder and database) on a drive letter
//! with no spaces on ANOTHER DRIVE (`subst`, owner ruling CMT-904).
//!
//! The drive-letter part is Windows-only (a subst mapping); elsewhere the
//! Library lands in a fresh plain folder, which is the same create path.

use spm_real_app_e2e as h;
use spm_real_app_e2e::fixtures::names;
#[cfg(windows)]
use std::path::PathBuf;
#[cfg(windows)]
use std::process::Command;

h::suite_test!(
    o14_first_run_creates_the_library_where_the_picker_chose,
    "o14",
    body
);

/// A `subst` mapping that is always removed again, test failure included
/// (mirrors src-tauri/src/library/platform_tests.rs).
#[cfg(windows)]
struct Subst(char);

#[cfg(windows)]
impl Subst {
    fn map(dir: &std::path::Path) -> Subst {
        let letter = ('D'..='Z')
            .rev()
            .find(|c| !std::path::Path::new(&format!("{c}:\\")).exists())
            .expect("a free drive letter");
        let status = Command::new("subst")
            .arg(format!("{letter}:"))
            .arg(dir)
            .status()
            .expect("subst runs");
        assert!(status.success(), "subst {letter}: {} failed", dir.display());
        Subst(letter)
    }

    fn root(&self) -> PathBuf {
        PathBuf::from(format!("{}:\\", self.0))
    }
}

#[cfg(windows)]
impl Drop for Subst {
    fn drop(&mut self) {
        let _ = Command::new("subst")
            .arg(format!("{}:", self.0))
            .arg("/d")
            .status();
    }
}

async fn body(env: &h::TestEnv) -> h::R {
    // A folder that already holds files: the picker's first answer, refused.
    let occupied = env.dir.join("occupied");
    std::fs::create_dir_all(&occupied).expect("create the occupied folder");
    std::fs::write(occupied.join("do-not-touch.txt"), "the owner's file")
        .expect("seed the occupied folder");

    // The Library's destination: on Windows a subst drive letter (a path
    // with no spaces on ANOTHER DRIVE, CMT-904); elsewhere a fresh folder.
    #[cfg(windows)]
    let backing = env.dir.join("backing");
    #[cfg(windows)]
    std::fs::create_dir_all(&backing).expect("create the backing folder");
    #[cfg(windows)]
    let drive = Subst::map(&backing);
    #[cfg(windows)]
    let library = drive.root().join("spm-lib");
    #[cfg(not(windows))]
    let library = env.dir.join("spm-lib");

    // The picker's answers, consumed in order: the occupied folder, then the
    // drive-letter (or fresh) folder.
    env.set_answers(&[
        serde_json::json!(occupied.to_string_lossy()),
        serde_json::json!(library.to_string_lossy()),
    ]);
    let app = h::App::launch(env, true).await?;
    app.run_checked("o14-first-run", async {
        // The suggested default shows before any choice: Documents\Stickerpack Library.
        h::wait_text_contains(
            &app.client,
            h::Locator::Css("code.path"),
            "Stickerpack Library",
            30,
        )
        .await
        .expect("the suggested default shows before any choice");

        // First try: a folder that already holds files is refused
        // (library/mod.rs create_fresh). `first_run_pick` returns
        // BEFORE waiting for any shell: on a refusal the app stays on
        // the first-run screen (first-run.tsx), and this leg asserts
        // exactly that.
        h::first_run_pick(&app, &occupied.to_string_lossy()).await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::XPath("//p[@role='alert']"),
            "is not empty",
            30,
        )
        .await?;
        // The refusal kept the first-run screen: its heading is still
        // there and no app shell appeared.
        h::wait_for(
            &app.client,
            h::by_text("h1", "Welcome to Stickerpack Maker"),
            30,
        )
        .await?;
        assert!(
            app.client
                .find(h::by_text("button", "Settings"))
                .await
                .is_err(),
            "a refused create must not boot the app shell"
        );
        // The refusal left nothing behind: no database in the occupied folder.
        assert!(
            !occupied.join("library.db").exists(),
            "a refused create wrote nothing"
        );

        // Second try: the picker's answer, the drive-letter (or fresh) folder.
        h::create_library(&app, &library.to_string_lossy()).await?;

        // The app opened on the created Library: get_app_state says ready,
        // with the path exactly as picked.
        let state = h::app_state(&app.client).await?;
        assert_eq!(
            state["libraryStatus"], "ready",
            "state after create: {state}"
        );
        assert_eq!(
            state["libraryPath"].as_str().map(str::to_string),
            Some(library.to_string_lossy().into_owned()),
            "the app's Library path is the picked path: {state}"
        );

        // The Library is there: the marker database, and nothing else.
        assert!(
            library.join("library.db").is_file(),
            "library.db at the picked path"
        );
        assert_eq!(
            names(&library),
            vec!["library.db".to_string()],
            "a fresh Library holds only its database"
        );
        #[cfg(windows)]
        assert!(
            backing.join("spm-lib").join("library.db").is_file(),
            "the work landed in the backing folder the drive letter points at"
        );

        // The shell works on it: the Pack Manager list comes up.
        h::show_tab(&app, "pack-manager").await?;
        h::wait_for(&app.client, h::by_text("button", "New pack…"), 30).await?;
        Ok(())
    })
    .await?;
    drop(app);
    #[cfg(windows)]
    drop(drive);
    Ok(())
}
