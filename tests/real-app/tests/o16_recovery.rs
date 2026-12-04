//! O-16 (CHECKLIST "Owner-only on the real platform"): restart and recovery.
//! The app is killed in the middle of a sticker delete (the e2e-seams crash
//! hook at the rename engine's AfterCommit point), relaunched, and the files
//! on disk must match the committed order. WHEN the journal rolls forward
//! (ADR-0004) is asserted in two steps: not at startup — right after the
//! relaunch the shell is up on its start screen (the Editor, shell-model.ts
//! `startingScreen`) and the plan is still pending on disk — and then on the
//! Pack Manager LIST's load, before any pack is opened: showing the list
//! runs `list_pack_facts` (src/pack-manager/view/pack-list-store.ts `reload`
//! → src-tauri/src/library/desync.rs `list_pack_facts` → `build_view` →
//! packs.rs `open_pack_files` → files.rs `recover`), so once the pack's row
//! is on screen the disk already reads the committed order. Opening the pack
//! then only shows it.
//!
//! The Windows part adds the held-open file: a sticker file locked by this
//! test process (share mode 0) makes the roll-forward's rename REFUSED, so
//! the pending plan stays; the pack cannot open while the file is held, and
//! the next open after the handle drops completes it. On other platforms an
//! open file does not block a rename, so the held-file leg cannot run there
//! (see src-tauri/src/library/platform_tests.rs for the OS behaviour).
//!
//! Last, the externally renamed folder (audit G6): while the app is closed,
//! the pack's folder is renamed on disk, as an outside file manager would.
//! The relaunch must recreate the expected folder empty, show every sticker
//! Missing, and leave the moved folder's files untouched — the real-app half
//! of the core test packs.rs
//! opening_an_externally_renamed_pack_recreates_its_folder_and_reports_missing_stickers.

use spm_real_app_e2e as h;
use spm_real_app_e2e::fixtures::{names, sticker_names, sticker_png, tag_of};
use std::path::{Path, PathBuf};

const TITLE: &str = "Recovery Pack";
/// The pack folder: its Short Name, the folder name on disk.
const FOLDER: &str = "recovery";

h::suite_test!(
    o16_restart_after_a_kill_recovers_to_the_committed_order,
    "o16",
    body
);

async fn body(env: &h::TestEnv) -> h::R {
    // Three source stickers, each distinct in bytes and size so the pack's
    // files can be told apart after every renumbering.
    let sources: Vec<PathBuf> = ["first", "second", "third"]
        .iter()
        .enumerate()
        .map(|(i, tag)| {
            let path = env.dir.join(format!("src-{tag}.png"));
            std::fs::write(&path, sticker_png(tag, 40 * (i as u8 + 1)))
                .expect("write the source sticker");
            path
        })
        .collect();

    let library = env.dir.join("library");
    // First run, then the multi-picker answer for Add images… (one array).
    env.set_answers(&[
        serde_json::json!(library.to_string_lossy()),
        serde_json::json!(sources
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>()),
    ]);
    let app = h::App::launch(env, true).await?;
    app.run_checked("o16-first-session", async {
        first_session(&app, env, &library).await
    })
    .await?;
    // The app died inside the delete; drop the driver tree before relaunching.
    drop(app);

    // Relaunch: the crash directive was consumed, so this launch stays up.
    env.set_answers(&[]);
    let app = h::App::launch(env, false).await?;
    app.run_checked("o16-relaunch", async {
        relaunch_recovered(&app, &library).await
    })
    .await?;
    drop(app);

    // ---- The held-open file (Windows: it refuses the rename) ----
    #[cfg(windows)]
    {
        let held_path = library.join(FOLDER).join("002.png");
        held_file_session(env, &library, &held_path).await?;
    }
    #[cfg(not(windows))]
    h::note("held-file leg skipped: POSIX does not refuse renames of open files");

    // ---- the externally renamed pack folder (audit G6, every platform) ----
    external_rename_session(env, &library).await?;

    Ok(())
}

/// Session one: create the Library and the pack, add three stickers, then
/// delete sticker #1 with the crash hook armed. The app exits right after
/// the journal commits, before any file moves.
async fn first_session(app: &h::App, env: &h::TestEnv, library: &Path) -> h::R {
    h::create_library(app, &library.to_string_lossy()).await?;
    h::show_tab(app, "pack-manager").await?;
    // Ends INSIDE the new pack: the app opens it (PL-03), so no list row
    // is clicked and no open_pack follows.
    h::create_pack(app, TITLE, FOLDER).await?;

    // Add images… answers with the array of three sources (natural filename
    // order: src-first, src-second, src-third, import-order.ts).
    h::click_unique(&app.client, h::by_text("button", "Add images…"), 30).await?;
    h::wait_for(&app.client, h::by_text("button", "Refresh"), 30).await?;
    h::wait_text_contains(
        &app.client,
        h::Locator::Css(".pm-count-text"),
        "3 stickers",
        60,
    )
    .await?;
    let pack_dir = library.join(FOLDER);
    assert_eq!(
        sticker_names(&pack_dir),
        ["001.png", "002.png", "003.png"],
        "the pack after import"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("001.png")).unwrap()),
        "first"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("002.png")).unwrap()),
        "second"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("003.png")).unwrap()),
        "third"
    );

    // Kill in the middle of the delete: the commit lands, the moves do not.
    env.arm_crash("AfterCommit");
    select_and_delete(app, 1).await?;
    // The app is dead only once the crash hook consumed the directive.
    confirm_delete_and_crash(app, env).await?;
    // The files must still be in their pre-move places.
    assert_eq!(
        sticker_names(&pack_dir),
        ["001.png", "002.png", "003.png"],
        "no file moved before the kill (the journal alone is committed)"
    );
    Ok(())
}

/// Click sticker tile #position, then Delete in the panel: the confirmation
/// ("Delete sticker #n?") is up, nothing is deleted yet.
async fn select_and_delete(app: &h::App, position: u32) -> h::R {
    h::click_unique(
        &app.client,
        h::Locator::XPath(&format!("//li[@aria-label='Sticker {position}']")),
        30,
    )
    .await?;
    h::click_unique(&app.client, h::by_text("button", "Delete"), 30).await?;
    Ok(())
}

/// Press the confirmation's Delete sticker button with the crash hook
/// armed, and prove the app died there: the crash file is consumed. The
/// click's own answer is NOT the proof — the app exits inside the delete,
/// a few milliseconds after the page handled the click, so the driver may
/// lose the answer (a transport error that says nothing about the app).
/// The file is: consumed means the delete reached the fault point.
async fn confirm_delete_and_crash(app: &h::App, env: &h::TestEnv) -> h::R {
    let clicked = h::click_unique(&app.client, h::by_text("button", "Delete sticker"), 30).await;
    let consumed = h::wait_disk(&env.crash, 30, |file| !file.exists()).await;
    match (consumed, clicked) {
        (Ok(()), _) => Ok(()),
        (Err(unconsumed), Ok(())) => Err(format!(
            "the delete did not crash the app at the armed fault point ({unconsumed})"
        )),
        (Err(unconsumed), Err(problem)) => Err(format!(
            "the confirmation click failed and the app never crashed: {problem} ({unconsumed})"
        )),
    }
}

/// The relaunch: recovery does NOT run at startup, and runs on the Pack
/// Manager LIST's load, before the pack is opened.
///
/// Right after the launch — the shell is up on its start screen, the Editor
/// (shell-model.ts `startingScreen`), and no pack has been touched — the
/// committed plan is still PENDING on disk (the files in their pre-move
/// places).
///
/// Showing the Pack Manager then runs the open check for EVERY pack:
/// `packManagerShown` → the list store's `reload` → `list_pack_facts`
/// (src-tauri/src/library/desync.rs) → `build_view` → packs.rs
/// `open_pack_files` → files.rs `recover`. The list paints its rows only
/// after that call answers, so once the pack's row is on screen the disk
/// already reads the committed order — asserted here BEFORE the pack is
/// opened. The open (the same `open_pack_files`, nothing left to roll
/// forward) then shows the survivors, renumbered into place.
async fn relaunch_recovered(app: &h::App, library: &Path) -> h::R {
    let pack_dir = library.join(FOLDER);
    // The plan is still pending: nothing ran at startup.
    assert_eq!(
        sticker_names(&pack_dir),
        ["001.png", "002.png", "003.png"],
        "right after the relaunch the plan is still pending: no file moved"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("001.png")).unwrap()),
        "first",
        "the pending plan's 001 is still the deleted sticker's old file"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("002.png")).unwrap()),
        "second",
        "the pending plan's 002 is still old #2"
    );

    h::show_tab(app, "pack-manager").await?;
    // The list paints a row only after list_pack_facts answered, and that
    // call rolled the journal forward: the disk reads the committed order
    // already, with no pack opened.
    h::wait_for(&app.client, h::by_contains_text("li", TITLE), 60).await?;
    assert_committed_order(&pack_dir, "recovery ran on the Pack Manager list's load");
    h::open_pack(app, TITLE).await?;
    h::wait_text_contains(
        &app.client,
        h::Locator::Css(".pm-count-text"),
        "2 stickers",
        60,
    )
    .await?;

    // Still the committed order after the open: nothing left to roll forward.
    assert_committed_order(&pack_dir, "the committed order after the open");
    // The journal is gone with its temps: nothing pending remains.
    assert!(
        names(&pack_dir).iter().all(|n| !n.starts_with(".spm-tmp-")),
        "no leftover temps after recovery"
    );
    Ok(())
}

/// The disk after this pack's delete of sticker #1 was rolled forward:
/// sticker #1 gone, #2 and #3 moved up, each file still the original bytes
/// (told apart by its after-IEND tag).
fn assert_committed_order(pack_dir: &Path, what: &str) {
    assert_eq!(
        sticker_names(pack_dir),
        ["001.png", "002.png"],
        "{what}: the file names"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("001.png")).unwrap()),
        "second",
        "{what}: old #2 at 001"
    );
    assert_eq!(
        tag_of(&std::fs::read(pack_dir.join("002.png")).unwrap()),
        "third",
        "{what}: old #3 at 002"
    );
}

/// Windows only: a second kill, then a file held open so the roll-forward's
/// rename is refused and the plan stays pending; releasing completes it.
#[cfg(windows)]
async fn held_file_session(env: &h::TestEnv, library: &Path, held: &Path) -> h::R {
    use std::fs::OpenOptions;
    use std::os::windows::fs::OpenOptionsExt;

    // Delete sticker #1 (the file at 001.png) with the crash armed: the
    // committed plan is delete 001.png, rename 002.png -> 001.png.
    env.set_answers(&[]);
    let app = h::App::launch(env, false).await?;
    app.run_checked("o16-held-crash", async {
        h::show_tab(&app, "pack-manager").await?;
        h::open_pack(&app, TITLE).await?;
        env.arm_crash("AfterCommit");
        select_and_delete(&app, 1).await?;
        confirm_delete_and_crash(&app, env).await?;
        Ok(())
    })
    .await?;
    drop(app);

    // Hold the file the pending plan must move: nobody can rename or delete
    // it until the handle drops (share_mode(0), platform_tests.rs).
    let lock = OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(held)
        .expect("open the sticker to hold it");

    // Relaunch, then the Pack Manager list: its load starts the recovery
    // (001.png is vacated into its temp) and the held file's rename is
    // REFUSED, so the plan stays pending.
    let app = h::App::launch(env, false).await?;
    let pack_dir = library.join(FOLDER);
    app.run_checked("o16-held-open", async {
        h::show_tab(&app, "pack-manager").await?;
        // The list runs the pack's open check; it fails on the held file.
        h::wait_for(&app.client, h::by_contains_text("li", TITLE), 60).await?;
        // Vacate moved 001.png to its deterministic temp; the held 002.png stayed.
        let pending = names(&pack_dir);
        h::note(&format!("held-open mid-recovery disk state: {pending:?}"));
        assert!(
            pending.iter().any(|n| n.starts_with(".spm-tmp-")),
            "the refused rename left the plan pending"
        );
        assert!(
            pending.contains(&"002.png".to_string()),
            "the held file is still under its name"
        );

        // Opening the pack reports the failure and stays on the list
        // (views/pack-manager.tsx: showList + the list's message line).
        h::click_unique(&app.client, h::pack_open_button(TITLE), 30).await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::XPath("//p[@role='alert']"),
            "Cannot open the pack",
            30,
        )
        .await?;
        Ok(())
    })
    .await?;
    drop(app);

    // Release the handle: the next open settles the pending plan.
    drop(lock);
    let app = h::App::launch(env, false).await?;
    app.run_checked("o16-settled", async {
        h::show_tab(&app, "pack-manager").await?;
        h::open_pack(&app, TITLE).await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::Css(".pm-count-text"),
            "1 sticker",
            60,
        )
        .await?;
        assert_eq!(
            sticker_names(&pack_dir),
            ["001.png"],
            "the plan completed to the committed order"
        );
        assert_eq!(
            tag_of(&std::fs::read(pack_dir.join("001.png")).unwrap()),
            "third",
            "old #3 at 001"
        );
        let all = names(&pack_dir);
        assert!(
            all.iter().all(|n| !n.starts_with(".spm-tmp-")),
            "no leftover temps after the settle"
        );
        Ok(())
    })
    .await?;
    drop(app);
    Ok(())
}

/// The pack folder renamed outside the app (audit G6): with the app closed,
/// the folder moves under a new name on disk. The relaunch must recreate the
/// expected folder empty, report every sticker Missing in the pack view, and
/// leave the moved folder's files byte-for-byte intact — the same behaviour
/// the core test packs.rs
/// opening_an_externally_renamed_pack_recreates_its_folder_and_reports_missing_stickers
/// proves on the Rust core, here through the real app and WebView2.
async fn external_rename_session(env: &h::TestEnv, library: &Path) -> h::R {
    // What the pack holds before the outside rename; the count depends on the
    // legs that ran before (the held-file leg only runs on Windows).
    let pack_dir = library.join(FOLDER);
    let before: Vec<(String, Vec<u8>)> = sticker_names(&pack_dir)
        .into_iter()
        .map(|name| {
            let bytes = std::fs::read(pack_dir.join(&name))
                .unwrap_or_else(|e| panic!("read {}: {e}", pack_dir.join(&name).display()));
            (name, bytes)
        })
        .collect();
    assert!(
        !before.is_empty(),
        "the pack must hold stickers for the external-rename leg"
    );

    // The outside rename, with the app closed.
    let moved = library.join(format!("{FOLDER}-moved"));
    std::fs::rename(&pack_dir, &moved)
        .unwrap_or_else(|e| panic!("rename the pack folder away: {e}"));

    env.set_answers(&[]);
    let app = h::App::launch(env, false).await?;
    let count = before.len();
    app.run_checked("o16-external-rename", async {
        h::show_tab(&app, "pack-manager").await?;
        h::open_pack(&app, TITLE).await?;
        h::wait_text_contains(
            &app.client,
            h::Locator::Css(".pm-count-text"),
            &format!("{count} sticker"),
            60,
        )
        .await?;

        // Every tile reads Missing: the tile's aria-label carries the flag
        // (pack-view.tsx), and the panel shows the File Missing art.
        for position in 1..=count {
            h::wait_for(
                &app.client,
                h::Locator::XPath(&format!("//li[@aria-label='Sticker {position}, Missing']")),
                30,
            )
            .await?;
        }
        h::click_unique(
            &app.client,
            h::Locator::XPath("//li[@aria-label='Sticker 1, Missing']"),
            30,
        )
        .await?;
        h::wait_for(&app.client, h::by_contains_text("div", "File Missing"), 30).await?;

        // The expected folder exists again and is empty (recreated by the
        // open check); nothing else was touched by the recreate.
        assert_eq!(
            names(&pack_dir),
            Vec::<String>::new(),
            "the recreated folder should be empty"
        );
        // The moved folder keeps exactly the files, byte for byte.
        let mut moved_names = sticker_names(&moved);
        let mut expected: Vec<String> = before.iter().map(|(name, _)| name.clone()).collect();
        moved_names.sort();
        expected.sort();
        assert_eq!(moved_names, expected, "the moved folder's file names");
        for (name, bytes) in &before {
            assert_eq!(
                &std::fs::read(moved.join(name)).unwrap(),
                bytes,
                "the moved folder's {name} must be untouched"
            );
        }
        Ok(())
    })
    .await?;
    drop(app);
    Ok(())
}
