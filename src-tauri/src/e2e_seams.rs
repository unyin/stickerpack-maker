//! Test seams for the real-app e2e suite (tests/real-app, SPM-110, W5).
//!
//! Compiled ONLY when the `e2e-seams` cargo feature is on, which no normal or
//! release build sets: the CI e2e job is the only build that does, and it
//! greps the plain release binary for the markers below to prove they are
//! absent there (see `.github/workflows/real-app-e2e.yml`).
//!
//! The suite drives the real app through WebDriver (`tauri-driver`), which
//! cannot operate native OS dialogs. The seams mark the webview (the
//! `__SPM_E2E_SEAMS__` initialization script, set in `lib.rs`
//! `build_main_window`) and replace the webview's picker calls, and only
//! those, with answers the test runner controls:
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
use std::sync::OnceLock;

use serde_json::Value;

/// Environment variable naming the dialog answers file.
pub const DIALOG_ANSWERS_VAR: &str = "SPM_E2E_DIALOG_ANSWERS";
/// Environment variable naming the crash directive file.
pub const CRASH_FILE_VAR: &str = "SPM_E2E_CRASH_FILE";

/// The exit code of a simulated crash at a fault point (below): a number the
/// suite and the driver log can tell apart from a panic (101) or a runtime
/// abort, instead of a bare magic 80.
pub const CRASH_EXIT_CODE: i32 = 80;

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
/// engine's phase boundaries (library/files.rs `production_fault`) with the
/// TYPED fault point, not a pre-formatted name: the directive file holds the
/// `FaultPoint` Debug form ("AfterCommit", "Phase2Step(3)", …) because that
/// is what the suite writes and the e2e_seams module owns the comparison.
/// Removing the file first keeps the directive one-shot even though the
/// environment variable stays set in the driver.
pub fn maybe_crash_at(point: crate::library::files::FaultPoint) {
    let Ok(path) = std::env::var(CRASH_FILE_VAR) else { return };
    let Ok(named) = fs::read_to_string(&path) else { return };
    if named.trim() != format!("{point:?}") {
        return;
    }
    if let Err(e) = fs::remove_file(&path) {
        eprintln!("e2e-seams: cannot remove the crash file: {e}");
    }
    eprintln!("e2e-seams: exiting at fault point {point:?} as {CRASH_FILE_VAR} requested");
    std::process::exit(CRASH_EXIT_CODE);
}

// The CI grep proves the plain release binary contains none of this module.
// Its markers are the `SPM_E2E_*` environment variable NAMES above: those
// strings exist only in this Rust module, so a plain build genuinely cannot
// contain them. The webview flag (`__SPM_E2E_SEAMS__`) and the
// `e2e_dialog_open` command name are NOT markers: both also appear in the
// frontend bundle (src/dialog-seam.ts) — brotli-compressed into the binary's
// embedded assets, so a byte grep would pass while the string is really
// there (see `.github/workflows/real-app-e2e.yml`).

// ---- msedgedriver's WebView2 variables (SPM-110, W5 CI round 3) ----

// The Windows CI leg failed with "session not created: DevToolsActivePort
// file doesn't exist": since the WebView2 runtime 133 regression
// (MicrosoftEdge/WebView2Feedback#5415), msedgedriver's channel to a
// WebView2 app — the WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS and
// WEBVIEW2_USER_DATA_FOLDER variables it sets on the app process — is
// ignored whenever the host passes its own browser arguments, and wry
// always does (its defaults below). The driver's DevTools port never
// reaches the webview, so DevToolsActivePort is never written. The fix:
// when the driver's variables are set (only ever inside a WebDriver
// session), carry them into the webview's own options.

/// wry's WebView2 default browser arguments (wry's `create_environment`;
/// passing our own arguments replaces them, so they are repeated here).
const WEBVIEW2_DEFAULT_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// The driver's browser arguments, prefixed with wry's defaults. None when
/// the variable is unset or blank: outside a WebDriver session nothing sets
/// it, and the window is built exactly like a release build's.
fn webview2_driver_args(extra: Option<&str>) -> Option<String> {
    let extra = extra?.trim();
    (!extra.is_empty()).then(|| format!("{WEBVIEW2_DEFAULT_ARGS} {extra}"))
}

/// Give the webview what msedgedriver asked for: its DevTools port (through
/// `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, appended to wry's defaults) and
/// its profile folder (`WEBVIEW2_USER_DATA_FOLDER`, where the driver waits
/// for the DevToolsActivePort file). Called for the `main` window before it
/// exists — a built webview's browser arguments cannot change.
pub fn webview2_driver_overrides<'a>(
    mut builder: tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle> {
    let extra = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
    if let Some(args) = webview2_driver_args(extra.as_deref()) {
        builder = builder.additional_browser_args(&args);
    }
    if let Some(dir) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        builder = builder.data_directory(PathBuf::from(dir));
    }
    builder
}

// ---- the seam build's own log ----

/// Where the seam build's log lines go: the SUITE'S PER-TEST DIRECTORY,
/// derived as the answers file's parent — the file this process and the
/// harness share through `SPM_E2E_DIALOG_ANSWERS` (tests/real-app/src/lib.rs
/// `TestEnv` writes it there; the workflow's smoke step does the same), so
/// no extra variable is needed. The log file is `app.log` beside the
/// answers file.
static APP_LOG: OnceLock<PathBuf> = OnceLock::new();

/// Start the seam build's log and capture its panics. The app is a
/// GUI-subsystem exe: under msedgedriver its stderr reaches no console, so
/// start-up panics were invisible (CI round 3 had no artifacts to read).
/// A no-op when the answers variable is unset (the app is not being driven).
pub fn init_log() {
    let Some(dir) = std::env::var(DIALOG_ANSWERS_VAR)
        .ok()
        .map(PathBuf::from)
        .and_then(|path| path.parent().map(|dir| dir.to_path_buf()))
    else {
        return;
    };
    if APP_LOG.set(dir.join("app.log")).is_err() {
        return; // already initialized
    }
    note(&format!("app starting (pid {})", std::process::id()));
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        note(&format!("panic: {info}"));
        default_hook(info);
    }));
}

/// Append a milestone to the seam log (a no-op before `init_log`, or when
/// the app is not being driven).
pub fn note(text: &str) {
    if let Some(path) = APP_LOG.get() {
        append_line(path, text);
    }
}

fn append_line(path: &std::path::Path, text: &str) {
    use std::io::Write;
    let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) else {
        return;
    };
    let _ = writeln!(file, "e2e-seams: {text}");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The driver's arguments must keep wry's defaults: dropping them
    /// would re-enable the mini menu and SmartScreen in the e2e webview.
    #[test]
    fn driver_args_keep_the_wry_defaults() {
        assert_eq!(webview2_driver_args(None), None);
        assert_eq!(webview2_driver_args(Some("   ")), None);
        assert_eq!(
            webview2_driver_args(Some("--remote-debugging-port=0")),
            Some(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
                 --remote-debugging-port=0"
                    .to_string()
            )
        );
    }
}

