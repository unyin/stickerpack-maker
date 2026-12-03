//! Test seams for the real-app e2e suite (tests/real-app, SPM-110, W5).
//!
//! Compiled ONLY when the `e2e-seams` cargo feature is on, which no normal or
//! release build sets: the CI e2e job is the only build that does, and it
//! greps the plain release binary for the markers below to prove they are
//! absent there (see `.github/workflows/real-app-e2e.yml`).
//!
//! The suite drives the real app through WebDriver (`tauri-driver`), which
//! cannot operate native OS dialogs. The seam replaces the webview's picker
//! calls, and only those, with answers the test runner controls:
//!
//! - `SPM_E2E_DIALOG_ANSWERS` names a JSON file holding an array of answers,
//!   consumed first in, first out: each picker call pops one. An element is
//!   whatever `open` would have returned (a string, an array of strings for
//!   multi-select, or `null` for cancel). The file is re-read per call, so the
//!   runner can append answers while the app runs. Missing file, unreadable
//!   JSON or an empty array all count as cancel (`null`) — a feature build
//!   with the variable unset behaves exactly like a release build.
//!
//! - `SPM_E2E_CRASH_FILE` names a file holding a rename-engine fault point
//!   (the `FaultPoint` Debug name: `AfterCommit`, `AfterPhase1`, …). When the
//!   engine reaches that point it deletes the file and exits the process —
//!   a crash between the journal commit and the file moves, exactly what the
//!   recovery tests need (ADR-0004). Deleting the file makes it one-shot:
//!   the relaunched app does not inherit the crash.
//!
//! Both variables are inherited from `tauri-driver`, which the test crate
//! spawns with its own environment (tauri-driver passes no env itself).

use std::fs;
use std::path::PathBuf;

use serde_json::Value;

/// Environment variable naming the dialog answers file.
pub const DIALOG_ANSWERS_VAR: &str = "SPM_E2E_DIALOG_ANSWERS";
/// Environment variable naming the crash directive file.
pub const CRASH_FILE_VAR: &str = "SPM_E2E_CRASH_FILE";

/// True whenever the seam build is running; lets the webview route picker
/// calls to `e2e_dialog_open` instead of the native dialog (src/dialog-seam.ts).
#[tauri::command]
pub fn e2e_seam_enabled() -> bool {
    true
}

/// One popped answer, as `open` would have returned it; None is cancel.
#[tauri::command]
pub fn e2e_dialog_open() -> Option<Value> {
    let path = PathBuf::from(std::env::var(DIALOG_ANSWERS_VAR).ok()?);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) => {
            eprintln!("e2e-seams: cannot read the answers file (counting as cancel): {e}");
            return None;
        }
    };
    let mut answers: Vec<Value> = match serde_json::from_str(&text) {
        Ok(answers) => answers,
        Err(e) => {
            eprintln!("e2e-seams: answers file is not a JSON array (counting as cancel): {e}");
            return None;
        }
    };
    let answer = if answers.is_empty() {
        eprintln!("e2e-seams: no dialog answers left (counting as cancel)");
        None
    } else {
        Some(answers.remove(0))
    };
    if let Err(e) = fs::write(&path, serde_json::to_string(&answers).unwrap_or_default()) {
        eprintln!("e2e-seams: cannot write the answers file back: {e}");
    }
    answer
}

/// Kill the process if the crash file names this fault point. Called at the
/// engine's phase boundaries (library/files.rs `production_fault`); `point` is
/// the `FaultPoint` Debug name. Removing the file first keeps the directive
/// one-shot even though the environment variable stays set in the driver.
pub fn maybe_crash_at(point: &str) {
    let Ok(path) = std::env::var(CRASH_FILE_VAR) else { return };
    let Ok(named) = fs::read_to_string(&path) else { return };
    if named.trim() != point {
        return;
    }
    if let Err(e) = fs::remove_file(&path) {
        eprintln!("e2e-seams: cannot remove the crash file: {e}");
    }
    eprintln!("e2e-seams: exiting at fault point {point} as {CRASH_FILE_VAR} requested");
    std::process::exit(80);
}

// The CI grep uses the `DIALOG_ANSWERS_VAR`/`CRASH_FILE_VAR` strings (and the
// `e2e_seam_enabled` command name) as markers: all three live only in this
// module, so a release binary built without the feature contains none of
// them (see `.github/workflows/real-app-e2e.yml`).
