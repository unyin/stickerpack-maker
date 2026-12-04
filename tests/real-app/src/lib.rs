//! Harness for the real-app e2e suite (SPM-110, W5).
//!
//! Each test spawns `tauri-driver` as its own child process (killed by the
//! captured PID in `Drop`), connects a WebDriver session to it, and lets it
//! launch the real app. The app inherits this process's environment, so the
//! `e2e-seams` variables (src-tauri/src/e2e_seams.rs) set on the driver reach
//! the app:
//!
//! - `SPM_E2E_DIALOG_ANSWERS`: a JSON file the native pickers consume, one
//!   answer per picker call, re-read per call.
//! - `SPM_E2E_CRASH_FILE`: a file naming a rename-engine fault point; the
//!   process exits there and the file is consumed (one-shot).
//!
//! The suite needs a WebView2 `msedgedriver` (Windows) or `WebKitWebDriver`
//! (Linux) on PATH, matching the installed WebView, and the app built with
//! `-features e2e-seams` at `SPM_E2E_APP` (defaults to the workspace's
//! `src-tauri/target/release` binary).
//!
//! Every locator and text this harness waits for is audited against the real
//! UI's source; the audit table is in the W5 review round 1 report
//! (`t-ci-briefs/fix-r1-report.md`).

use std::future::Future;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use fantoccini::elements::Element;
use fantoccini::{Client, ClientBuilder};

/// Re-exported for the tests' locators.
pub use fantoccini::Locator;
use serde_json::{json, Value};

pub mod fixtures;

/// Environment variable of the dialog answers file (mirrors the Rust seam).
pub const DIALOG_ANSWERS_VAR: &str = "SPM_E2E_DIALOG_ANSWERS";
/// Environment variable of the crash directive file (mirrors the Rust seam).
pub const CRASH_FILE_VAR: &str = "SPM_E2E_CRASH_FILE";
/// Environment variable naming the app binary to launch.
pub const APP_VAR: &str = "SPM_E2E_APP";
/// Environment variable naming the tauri-driver binary.
pub const DRIVER_VAR: &str = "SPM_E2E_TAURI_DRIVER";
/// Environment variable naming the logs directory: where the per-test
/// working directories (the seam files, the drivers' logs, the app's own
/// log) and the failure screenshots go. Default: the OS temp dir.
pub const LOGS_VAR: &str = "SPM_E2E_LOGS";

/// Every poll's interval (see `poll_until`, the suite's one wait loop).
const POLL_INTERVAL: Duration = Duration::from_millis(250);

/// One app at a time: one driver at a time, one per-user app config. Held
/// across awaits; `#[tokio::test]`'s current-thread runtime allows that.
static SERIAL: Mutex<()> = Mutex::new(());

pub fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|e| e.into_inner())
}

/// The suite's error type: strings, so failures read clearly.
pub type R = Result<(), String>;

/// Two distinct free localhost ports, chosen by binding both at once. The
/// ports are released before tauri-driver binds them; on a lost race the
/// driver exits and `App::connect` reports it.
fn free_ports() -> Result<(u16, u16), String> {
    let bind = || {
        std::net::TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("cannot find a free port: {e}"))
    };
    let (first, second) = (bind()?, bind()?);
    let port = |l: &std::net::TcpListener| {
        l.local_addr()
            .map(|addr| addr.port())
            .map_err(|e| format!("cannot read the free port: {e}"))
    };
    Ok((port(&first)?, port(&second)?))
}

fn err<E: std::fmt::Display>(e: E) -> String {
    format!("{e}")
}

fn locator_text(locator: Locator<'_>) -> String {
    match locator {
        Locator::XPath(x) => x.to_string(),
        Locator::Css(x) => x.to_string(),
        other => format!("{other:?}"),
    }
}

/// The suite's shared test entry: one app at a time, a fresh per-test
/// working directory, and the body's error reported as the test's failure.
/// `body` is a function taking `&TestEnv`, like each test file's `body`.
#[macro_export]
macro_rules! suite_test {
    ($test:ident, $name:literal, $body:expr) => {
        #[tokio::test]
        async fn $test() {
            let _one_at_a_time = $crate::serial();
            let env = $crate::TestEnv::new($name);
            $body(&env).await.unwrap();
        }
    };
}

/// The suite's one wait loop. `f` is polled every `POLL_INTERVAL` until the
/// `secs` deadline:
/// - `Some(Ok(value))` — the awaited state is reached;
/// - `Some(Err(problem))` — the wait must fail now (the state can never be
///   reached, or an earlier error explains it);
/// - `None` — not yet, keep polling.
/// A deadline overrun is `timed out {what}`, so the caller controls the
/// message the failure reads as.
pub async fn poll_until<T, F, Fut>(secs: u64, what: &str, mut f: F) -> Result<T, String>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Option<Result<T, String>>>,
{
    let deadline = Instant::now() + Duration::from_secs(secs);
    loop {
        match f().await {
            Some(Ok(value)) => return Ok(value),
            Some(Err(problem)) => return Err(problem),
            None => {}
        }
        if Instant::now() > deadline {
            return Err(format!("timed out {what}"));
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
}

/// Whether a poll timeout error came from `poll_until` (so the caller
/// can enrich it, e.g. with the page-state dump) rather than failing early.
pub fn is_timeout(problem: &str) -> bool {
    problem.starts_with("timed out ")
}

// ---- the per-test working directory and the seam files ----

/// The suite's ONE logs root (round-1 review item: the two resolutions
/// disagreed): `SPM_E2E_LOGS` when set — CI points it at the workspace
/// folder the workflow uploads; a process's `%TEMP%` on the runner is NOT
/// the runner's temp dir, which is why round 3's upload found nothing —
/// else the OS temp dir.
fn logs_base() -> PathBuf {
    std::env::var(LOGS_VAR)
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
}

pub struct TestEnv {
    pub dir: PathBuf,
    pub answers: PathBuf,
    pub crash: PathBuf,
}

impl TestEnv {
    /// A fresh working directory (the previous run with this name is
    /// removed), plus the answers and crash files the seams read, all under
    /// the one logs root (`logs_base`).
    pub fn new(name: &str) -> TestEnv {
        let dir = logs_base().join(format!("spm-real-app-e2e-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create the test's working directory");
        let env = TestEnv {
            answers: dir.join("dialog-answers.json"),
            crash: dir.join("crash-point.txt"),
            dir,
        };
        env.set_answers(&[]);
        env
    }

    /// Queue what the next native pickers answer, in order. An element is
    /// what `open` would have returned: a string, an array of strings
    /// (multi-select), or null (cancel).
    pub fn set_answers(&self, answers: &[Value]) {
        let text = serde_json::to_string(answers).expect("serialize the dialog answers");
        std::fs::write(&self.answers, text).expect("write the dialog answers file");
    }

    /// Make the app exit at rename-engine fault point `point` (the FaultPoint
    /// Debug name, e.g. "AfterCommit"). One-shot: the seam consumes the file.
    pub fn arm_crash(&self, point: &str) {
        std::fs::write(&self.crash, point).expect("write the crash directive file");
    }

    /// The logs directory for failure screenshots: the same root the
    /// per-test directories live under (`logs_base`).
    pub fn logs(&self) -> PathBuf {
        let dir = logs_base();
        std::fs::create_dir_all(&dir).expect("create the logs directory");
        dir
    }
}

/// The app's per-user config directory (tauri's app_config_dir for the
/// identifier com.stickerpackmaker.desktop): `{RoamingAppData}` on Windows,
/// `$XDG_CONFIG_HOME`/`~/.config` elsewhere.
pub fn app_config_dir() -> PathBuf {
    #[cfg(windows)]
    {
        std::env::var("APPDATA")
            .map(|d| PathBuf::from(d).join("com.stickerpackmaker.desktop"))
            .expect("APPDATA is set")
    }
    #[cfg(not(windows))]
    {
        let base = std::env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                std::env::var("HOME")
                    .map(|h| PathBuf::from(h).join(".config"))
                    .expect("HOME is set")
            });
        base.join("com.stickerpackmaker.desktop")
    }
}

/// Remove the app's persisted config so the next launch is the real first
/// run. The WebView profile (the theme's localStorage) is left alone: the
/// theme test writes its own choice.
pub fn clean_app_config() {
    let _ = std::fs::remove_dir_all(app_config_dir());
}

// ---- one app launch: a tauri-driver child plus a WebDriver session ----

/// A running app: the tauri-driver child (killed with its native driver and
/// the app by the captured PID, in `Drop`) and the WebDriver client for its
/// session.
pub struct App {
    driver: Child,
    pub client: Client,
    logs: PathBuf,
}

impl App {
    /// Spawn tauri-driver with the seam variables pointing at `env`, wait for
    /// it to accept a session, and wait for the app's first screen.
    ///
    /// `fresh` removes the app config first, so the app starts unconfigured.
    pub async fn launch(env: &TestEnv, fresh: bool) -> Result<App, String> {
        if fresh {
            clean_app_config();
        }
        let driver_bin = std::env::var(DRIVER_VAR).unwrap_or_else(|_| "tauri-driver".to_string());
        // Own ports per launch, not tauri-driver's fixed 4444/4445: a killed
        // driver tree's native port can linger, and the relaunch's
        // msedgedriver then fails to bind it.
        let (port, native_port) = free_ports()?;
        let url = format!("http://127.0.0.1:{port}");
        // Append: a relaunch with the same `env.dir` keeps the first
        // launch's log, the one that diagnoses relaunch failures.
        let mut driver_log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(env.dir.join("tauri-driver.log"))
            .map_err(|e| format!("cannot open the driver log: {e}"))?;
        writeln!(
            driver_log,
            "=== launch: tauri-driver --port {port} --native-port {native_port} ==="
        )
        .map_err(|e| format!("cannot write the driver log: {e}"))?;
        let mut driver = Command::new(&driver_bin)
            .arg("--port")
            .arg(port.to_string())
            .arg("--native-port")
            .arg(native_port.to_string())
            .env(DIALOG_ANSWERS_VAR, &env.answers)
            .env(CRASH_FILE_VAR, &env.crash)
            .stdin(Stdio::null())
            .stdout(driver_log.try_clone().map_err(err)?)
            .stderr(driver_log)
            .spawn()
            .map_err(|e| format!("cannot spawn {driver_bin}: {e} (is tauri-driver installed?)"))?;

        let client = match Self::connect(&mut driver, &url).await {
            Ok(client) => client,
            Err(e) => {
                kill_tree(&mut driver);
                return Err(format!(
                    "cannot open a WebDriver session (driver port {port}, native port {native_port}): {e}"
                ));
            }
        };
        // The window takes a moment to load the bundled assets and boot.
        let candidates = [
            (
                by_text("h1", "Welcome to Stickerpack Maker"),
                "the first-run screen",
            ),
            (by_text("button", "Settings"), "the app shell"),
            (
                by_text("h1", "Stickerpack Maker could not start"),
                "the fatal screen",
            ),
        ];
        let first = match wait_for_any(&client, &candidates, 60, &env.dir).await {
            Ok(first) => first,
            Err(e) => {
                // The session and the driver tree die with the launch: a
                // failed launch used to leak them (the CI job's cleanup
                // found tauri-driver and msedgedriver as orphans).
                end_session(client, &mut driver).await;
                return Err(e);
            }
        };
        if first == "the fatal screen" {
            // Before `App` exists, the client dumps the page directly: the
            // fatal screen's message line explains the get_app_state error.
            let page = dump_page_state(&client, &env.dir).await;
            end_session(client, &mut driver).await;
            return Err(format!(
                "the app shows its fatal screen (get_app_state failed): {page}"
            ));
        }
        let logs = env.logs();
        Ok(App {
            driver,
            client,
            logs,
        })
    }

    /// Retry the session until the driver is up or `driver` exits. The
    /// exit check runs in the closure's sync part (the polled future
    /// cannot borrow the closure's captures, `driver` least of all).
    async fn connect(driver: &mut Child, url: &str) -> Result<Client, String> {
        let app = app_binary();
        let mut capabilities = serde_json::Map::new();
        capabilities.insert(
            "tauri:options".into(),
            json!({ "application": app.to_string_lossy() }),
        );
        poll_until(120, "connecting to tauri-driver", || {
            // The driver exiting is an early failure, not a retry.
            let exited = match driver.try_wait().expect("the driver child is ours") {
                Some(status) => Some(format!("tauri-driver exited with {status}")),
                None => None,
            };
            let capabilities = capabilities.clone();
            async move {
                if let Some(problem) = exited {
                    return Some(Err(problem));
                }
                match ClientBuilder::native()
                    .capabilities(capabilities)
                    .connect(url)
                    .await
                {
                    Ok(client) => Some(Ok(client)),
                    Err(_) => None,
                }
            }
        })
        .await
    }

    /// A screenshot named `what`, for the workflow's failure artifacts.
    pub async fn screenshot(&self, what: &str) {
        if let Ok(png) = self.client.screenshot().await {
            let path = self.logs.join(format!("{what}.png"));
            if std::fs::write(&path, png).is_ok() {
                eprintln!("SPM-110: screenshot at {}", path.display());
            }
        }
    }

    /// Run one leg of a test and explain its failure: when `leg` errors, the
    /// failure screenshot `what` is taken first (the workflow uploads it),
    /// then the error is handed back. This is the suite's one
    /// run/screenshot-on-error pattern; the driver tree still dies with the
    /// `App`'s `Drop`, so callers `drop(app)` before relaunching. The leg is
    /// a plain future borrowing the `App` (both shared borrows), not a
    /// closure over it: a `FnOnce(&App) -> Fut` bound cannot express the
    /// returned future borrowing its argument.
    pub async fn run_checked<F>(&self, what: &str, leg: F) -> R
    where
        F: Future<Output = R>,
    {
        match leg.await {
            Err(problem) => {
                self.screenshot(what).await;
                Err(problem)
            }
            ok => ok,
        }
    }
}

impl Drop for App {
    fn drop(&mut self) {
        kill_tree(&mut self.driver);
    }
}

/// The app binary under test: `SPM_E2E_APP`, else the workspace's release
/// build of the default src-tauri target.
pub fn app_binary() -> PathBuf {
    if let Ok(path) = std::env::var(APP_VAR) {
        return PathBuf::from(path);
    }
    let mut path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../src-tauri/target/release/stickerpack-maker");
    if cfg!(windows) {
        path.set_extension("exe");
    }
    path
}

/// Kill the driver and everything it spawned (the native driver, the app) by
/// the captured PID. Never a `pkill -f` pattern (repo rule).
fn kill_tree(driver: &mut Child) {
    #[cfg(windows)]
    {
        let pid = driver.id().to_string();
        let _ = Command::new("taskkill")
            .args(["/PID", &pid, "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = driver.kill();
    }
    let _ = driver.wait();
}

/// End a failed launch: close the WebDriver session if the driver still
/// answers (bounded — a wedged session must not add its own timeout), then
/// kill the driver tree. Round 4's job log showed the failure path leaked
/// both drivers for the job's cleanup to terminate as orphans.
async fn end_session(client: Client, driver: &mut Child) {
    let _ = tokio::time::timeout(Duration::from_secs(5), client.close()).await;
    kill_tree(driver);
}

// ---- driving the webview ----

/// An XPath string literal that evaluates to exactly `text`, whatever quotes
/// it needs. XPath 1.0 has no quote escape: a literal is `'…'` (may hold `"`)
/// or `"…"` (may hold `'`), so a text with an apostrophe is a `concat` of
/// its apostrophe-free parts, each followed by a `"'"` literal — the quote
/// goes BETWEEN the parts it splits, never after them all.
fn xpath_text(text: &str) -> String {
    if !text.contains('\'') {
        return format!("'{text}'");
    }
    let mut literal = String::from("concat(");
    for (index, part) in text.split('\'').enumerate() {
        if index > 0 {
            literal.push_str("\"'\",");
        }
        literal.push('\'');
        literal.push_str(part);
        literal.push('\'');
        literal.push(',');
    }
    // The last part's trailing comma closes the argument list instead.
    literal.pop();
    literal.push(')');
    literal
}

/// An element with this exact visible text: `//tag[normalize-space()='text']`.
pub fn by_text(tag: &str, text: &str) -> Locator<'static> {
    Locator::XPath(Box::leak(
        format!("//{tag}[normalize-space(.)={}]", xpath_text(text)).into_boxed_str(),
    ))
}

/// An element whose visible text contains `needle`.
pub fn by_contains_text(tag: &str, needle: &str) -> Locator<'static> {
    Locator::XPath(Box::leak(
        format!(
            "//{tag}[contains(normalize-space(.), {})]",
            xpath_text(needle)
        )
        .into_boxed_str(),
    ))
}

/// Wait until `locator` matches, at most `secs` seconds.
pub async fn wait_for(client: &Client, locator: Locator<'_>, secs: u64) -> Result<Element, String> {
    poll_until(
        secs,
        &format!("waiting for {}", locator_text(locator)),
        || async {
            client
                .find(locator)
                .await
                .ok()
                .map(|element| Ok::<Element, String>(element))
        },
    )
    .await
}

/// The dev server's origin (tauri.conf.json `devUrl`). A webview on it means
/// the binary under test was built WITHOUT `tauri/custom-protocol`, so tauri
/// compiled in dev mode and loads the dev server instead of the embedded
/// frontend (SPM-110, W5 CI round 5): nothing the suite waits for can ever
/// appear there.
const DEV_SERVER_ORIGIN: &str = "http://localhost:5173";

/// True when `url` is the dev server. Tolerates the trailing slash tauri
/// normalises onto the origin, so both `http://localhost:5173` and
/// `http://localhost:5173/` count.
fn is_dev_server_url(url: &str) -> bool {
    url.trim_end_matches('/') == DEV_SERVER_ORIGIN
}

/// Wait until one of `candidates` matches; returns which, by name. On a
/// timeout, the page state is dumped to `logs` (`dump_page_state`) and the
/// error carries its one-line summary: round 4's CI failure timed out with
/// nothing recorded about the page the session was actually on.
///
/// A webview on the dev server fails at once with its own message: that
/// build mistake (see `DEV_SERVER_ORIGIN`) makes every candidate impossible,
/// and a timeout would only restate it 60 s later.
pub async fn wait_for_any(
    client: &Client,
    candidates: &[(Locator<'_>, &'static str)],
    secs: u64,
    logs: &std::path::Path,
) -> Result<&'static str, String> {
    let names: Vec<&str> = candidates.iter().map(|(_, n)| *n).collect();
    let waited = poll_until(secs, &format!("waiting for one of {names:?}"), || async {
        if let Ok(url) = client.current_url().await {
            if is_dev_server_url(url.as_str()) {
                return Some(Err(format!(
                    "the app loaded the dev server (built without tauri/custom-protocol): the webview is at {url}"
                )));
            }
        }
        let mut found = None;
        for (locator, name) in candidates {
            if client.find(*locator).await.is_ok() {
                found = Some(Ok::<&'static str, String>(*name));
                break;
            }
        }
        found
    })
    .await;
    if let Err(problem) = &waited {
        if is_timeout(problem) {
            let page = dump_page_state(client, logs).await;
            return Err(format!("{problem}: {page}"));
        }
    }
    waited
}

/// Everything a wait timeout needs to explain itself, written into the
/// test's own directory: `page-state.txt` (the current URL, the document
/// title, `document.readyState`, every window handle with the current one
/// named, and the head of the page source) plus `page.png` (the client
/// writes the screenshot itself — at a launch timeout `App` does not exist
/// yet). Each query is bounded (a wedged session must not add its own
/// timeout) and records its own error, so the dump always completes. The
/// returned one-line summary goes into the timeout error.
pub async fn dump_page_state(client: &Client, dir: &std::path::Path) -> String {
    const QUERY_TIMEOUT: Duration = Duration::from_secs(5);
    async fn query<T>(
        fut: impl Future<Output = Result<T, fantoccini::error::CmdError>>,
    ) -> Result<T, String> {
        tokio::time::timeout(QUERY_TIMEOUT, fut)
            .await
            .map_err(|_| "no answer in 5 s".to_string())?
            .map_err(|e| e.to_string())
    }
    let url = query(client.current_url())
        .await
        .map(|url| url.to_string())
        .unwrap_or_else(|e| format!("<{e}>"));
    let title = query(client.title())
        .await
        .unwrap_or_else(|e| format!("<{e}>"));
    let ready = query(client.execute("return document.readyState", vec![]))
        .await
        .map(|v| match v {
            Value::String(s) => s,
            other => other.to_string(),
        })
        .unwrap_or_else(|e| format!("<{e}>"));
    let handles = query(client.windows())
        .await
        .map(|handles| handles.into_iter().map(String::from).collect::<Vec<_>>())
        .unwrap_or_else(|e| vec![format!("<{e}>")]);
    let current = query(client.window())
        .await
        .map(String::from)
        .unwrap_or_else(|e| format!("<{e}>"));
    let source = query(client.source()).await;
    let screenshot = query(client.screenshot()).await;

    let state_path = dir.join("page-state.txt");
    let png_path = dir.join("page.png");
    let mut report = format!(
        "url: {url}\ntitle: {title}\ndocument.readyState: {ready}\nwindow handles: [{}]\ncurrent window handle: {current}\n",
        handles.join(", ")
    );
    match &source {
        Ok(source) => report.push_str(&format!(
            "page source ({} bytes, head below):\n{}\n",
            source.len(),
            source_head(source)
        )),
        Err(e) => report.push_str(&format!("page source: <{e}>\n")),
    }
    match &screenshot {
        Ok(bytes) => {
            let _ = std::fs::write(&png_path, bytes);
            report.push_str(&format!(
                "screenshot: {} ({} bytes)\n",
                png_path.display(),
                bytes.len()
            ));
        }
        Err(e) => report.push_str(&format!("screenshot: <{e}>\n")),
    }
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(&state_path, &report);

    let source_bytes = source.as_ref().map(|s| s.len()).unwrap_or(0);
    format!(
        "url {url}; title {title}; readyState {ready}; window handles [{}], current {current}; \
         page source {source_bytes} bytes, screenshot {}; full dump: {}",
        handles.join(", "),
        if screenshot.is_ok() {
            "saved"
        } else {
            "failed"
        },
        state_path.display()
    )
}

/// The head of the page source for the timeout report: the first ~4 KB, cut
/// at a char boundary so a multibyte character never panics the slice.
fn source_head(source: &str) -> String {
    let mut end = source.len().min(4096);
    while !source.is_char_boundary(end) {
        end -= 1;
    }
    source[..end].to_string()
}

/// The element's visible text, or "" (for message-line assertions).
pub async fn text_of(client: &Client, locator: Locator<'_>) -> Result<String, String> {
    let element = client.find(locator).await.map_err(err)?;
    element.text().await.map_err(err)
}

/// Wait until the input matching `locator` reads exactly `value` in its
/// value property (inputs fill in asynchronously — the pack picker commits
/// its remembered pack, the pack view fills its Title — and the attribute
/// would only ever show the initial markup).
pub async fn wait_input_value(client: &Client, locator: Locator<'_>, value: &str, secs: u64) -> R {
    poll_until(
        secs,
        &format!(
            "waiting for the value {value:?} of {}",
            locator_text(locator)
        ),
        || async {
            client
                .find(locator)
                .await
                .ok()?
                .prop("value")
                .await
                .ok()
                .flatten()
                .filter(|current| current == value)
                .map(|_| Ok::<(), String>(()))
        },
    )
    .await
}

/// Click the one element with this exact text; more than one match is a
/// failure (a test names one control, never "whatever is visible").
pub async fn click_unique(client: &Client, locator: Locator<'_>, secs: u64) -> Result<(), String> {
    let what = locator_text(locator);
    poll_until(secs, &format!("waiting to click {what}"), || async {
        match client.find_all(locator).await {
            Ok(elements) if elements.len() == 1 => Some(elements[0].click().await.map_err(err)),
            Ok(elements) if !elements.is_empty() => Some(Err(format!(
                "expected one element, found {}: {}",
                elements.len(),
                locator_text(locator)
            ))),
            _ => None,
        }
    })
    .await
}

/// Wait until exactly one element matching `locator` exists and its boolean
/// property `name` reads `wanted` (a radio's `checked`, a button's `disabled`):
/// the state a click depends on is asserted, never assumed. WebDriver hands
/// a boolean property back as the string "true"/"false" (fantoccini `prop`).
pub async fn wait_prop(
    client: &Client,
    locator: Locator<'_>,
    name: &str,
    wanted: bool,
    secs: u64,
) -> R {
    let wanted = wanted.to_string();
    poll_until(
        secs,
        &format!("waiting for {name}={wanted} of {}", locator_text(locator)),
        || async {
            let element = client.find(locator).await.ok()?;
            match element.prop(name).await {
                Ok(Some(found)) if found == wanted => Some(Ok(())),
                _ => None,
            }
        },
    )
    .await
}

/// Wait until some element matching `locator` exists with text containing
/// `needle` (message lines fill in asynchronously).
pub async fn wait_text_contains(
    client: &Client,
    locator: Locator<'_>,
    needle: &str,
    secs: u64,
) -> Result<(), String> {
    poll_until(
        secs,
        &format!("waiting for {needle} in {}", locator_text(locator)),
        || async {
            text_of(client, locator)
                .await
                .ok()
                .filter(|text| text.contains(needle))
                .map(|_| Ok::<(), String>(()))
        },
    )
    .await
}

/// Click a tab of the app shell by its stable `data-view` id ("editor",
/// "pack-manager", "settings"): the Pack Manager tab's visible text carries
/// the open pack's Title after it (shell.tsx `tabButton`), so a text match
/// would miss it exactly when a pack is open.
pub async fn show_tab(app: &App, view: &str) -> R {
    click_unique(
        &app.client,
        Locator::Css(&format!("button[data-view='{view}']")),
        30,
    )
    .await
}

// ---- the app's own state, read through the real IPC ----

/// Invoke a Tauri command in the webview and return its JSON result.
/// `args` is a JS object literal, e.g. `"{ label: 'main' }"` or `"{}"`.
pub async fn invoke(client: &Client, command: &str, args: &str) -> Result<Value, String> {
    let script = format!(
        "const done = arguments[arguments.length - 1]; \
         window.__TAURI_INTERNALS__.invoke('{command}', {args})\
         .then((value) => done({{ ok: value }}), (problem) => done({{ err: String(problem) }}));"
    );
    let result = client.execute_async(&script, vec![]).await.map_err(err)?;
    let object = result
        .as_object()
        .ok_or("the invoke result is not an object")?;
    if let Some(ok) = object.get("ok") {
        Ok(ok.clone())
    } else {
        Err(format!(
            "invoke {command} failed: {}",
            object.get("err").and_then(Value::as_str).unwrap_or("?")
        ))
    }
}

/// `get_app_state`, the same snapshot the webview boots from.
pub async fn app_state(client: &Client) -> Result<Value, String> {
    invoke(client, "get_app_state", "{}").await
}

/// The window theme Tauri reports for the main window: "light", "dark", or
/// "null" (theme.ts, O-13).
pub async fn window_theme(client: &Client) -> Result<String, String> {
    let theme = invoke(client, "plugin:window|theme", "{ label: 'main' }").await?;
    Ok(match theme {
        Value::Null => "null".to_string(),
        Value::String(s) => s,
        other => format!("{other:?}"),
    })
}

/// The resolved theme applied to the page (`data-theme` on <html>).
pub async fn page_theme(client: &Client) -> Result<String, String> {
    let theme = client
        .execute("return document.documentElement.dataset.theme", vec![])
        .await
        .map_err(err)?;
    theme
        .as_str()
        .map(String::from)
        .ok_or_else(|| "no data-theme on <html>".into())
}

/// Submit the first-run flow with the picker's answer `path`: wait for the
/// screen, click Choose folder…, wait until the picked path shows, click
/// Create Library. Returns BEFORE the create resolves: a refusal keeps the
/// first-run screen (first-run.tsx), and the refusal leg must observe
/// exactly that instead of waiting for a shell that never comes.
pub async fn first_run_pick(app: &App, path: &str) -> R {
    wait_for(
        &app.client,
        by_text("h1", "Welcome to Stickerpack Maker"),
        30,
    )
    .await?;
    click_unique(&app.client, by_text("button", "Choose folder…"), 30).await?;
    wait_text_contains(&app.client, Locator::Css("code.path"), path, 30).await?;
    click_unique(&app.client, by_text("button", "Create Library"), 30).await?;
    Ok(())
}

/// Wait for the app shell: main.tsx boots onto it once the Library exists.
pub async fn expect_shell(app: &App) -> R {
    wait_for(&app.client, by_text("button", "Settings"), 60).await?;
    Ok(())
}

/// Run the first-run flow with one picker answer: create the Library and
/// wait for the app shell (the success path; a refusal keeps the first-run
/// screen, so the refusal leg uses `first_run_pick` and asserts that).
pub async fn create_library(app: &App, path: &str) -> R {
    first_run_pick(app, path).await?;
    expect_shell(app).await
}

/// Create a pack from the Pack Manager list and wait for the app to OPEN it
/// (PL-03, pack-list.tsx `newPack`: `if (pack) onOpen(pack.id)` — the app
/// lands in the new pack's view, not back on the list): New pack…, Title, an
/// explicit Short Name (the pack folder's name on disk), Create.
///
/// The Short Name field is PREFILLED with the Title-derived suggestion
/// (PL-03, dialogs.tsx `NewPackFields`), so the field is selected all and
/// typed over — the raw WebDriver Control (round-1 review item 16: a plain
/// `send_keys` appended to the suggestion, and the pack's folder became
/// `savepacksavepack`) — and both fields' values are asserted before Create.
pub async fn create_pack(app: &App, title: &str, short_name: &str) -> R {
    click_unique(&app.client, by_text("button", "New pack…"), 30).await?;
    let field = wait_for(&app.client, Locator::Css("input[aria-label='Title']"), 30).await?;
    field.send_keys(title).await.map_err(err)?;
    wait_input_value(
        &app.client,
        Locator::Css("input[aria-label='Title']"),
        title,
        30,
    )
    .await?;
    let short = wait_for(
        &app.client,
        Locator::Css("input[aria-label='Short Name']"),
        30,
    )
    .await?;
    // Select all and type over, whatever the prefilled suggestion holds
    // by now — through the one key sequence that types the text
    // (`select_all_then_type`).
    short
        .send_keys(&select_all_then_type(short_name))
        .await
        .map_err(err)?;
    wait_input_value(
        &app.client,
        Locator::Css("input[aria-label='Short Name']"),
        short_name,
        30,
    )
    .await?;
    click_unique(&app.client, by_text("button", "Create"), 30).await?;
    // The app OPENS the new Draft pack: its view is up when the toolbar
    // offers Add images… and the header's Title field reads the new title.
    // The header's Title is a TEXTAREA (pack-view.tsx `<Textarea
    // aria-label="Title">`, a one-row field so a long Title wraps), not
    // the dialog's `<input>`: the old wait on `input[aria-label='Title']`
    // could never match once the dialog had closed.
    wait_for(&app.client, by_text("button", "Add images…"), 30).await?;
    wait_input_value(
        &app.client,
        Locator::Css("textarea[aria-label='Title']"),
        title,
        30,
    )
    .await?;
    Ok(())
}

/// The WebDriver key sequence that replaces an input's whole content with
/// `text`: the raw Control key (\u{E009}), `a`, then the NULL key (\u{E000}),
/// then the text. The NULL key RELEASES Control before the text: WebDriver
/// keeps a modifier held until the NULL key or the end of the whole call, so
/// without it every letter of `text` arrives as a Control shortcut and the
/// field keeps its old value (CI round 7: o05 and o16 timed out waiting for
/// the Short Name field to read the typed Short Name).
pub fn select_all_then_type(text: &str) -> String {
    format!("\u{e009}a\u{e000}{text}")
}

/// The list row's open button for the pack titled `title`
/// (pack-list.tsx `.pm-pack-open`): clicking the row itself is not promised
/// to anything — it also holds Open in explorer and Delete.
pub fn pack_open_button(title: &str) -> Locator<'static> {
    Locator::XPath(Box::leak(
        format!(
            "//button[contains(@class,'pm-pack-open')][.//span[contains(@class,'pm-pack-title')][normalize-space(.)={}]]",
            xpath_text(title)
        )
        .into_boxed_str(),
    ))
}

/// Open the pack titled `title` from the list, and wait for its view. Only
/// on the list screen: after `create_pack` the app is already inside the
/// new pack.
pub async fn open_pack(app: &App, title: &str) -> R {
    click_unique(&app.client, pack_open_button(title), 30).await?;
    wait_for(&app.client, by_text("button", "Add images…"), 30).await?;
    Ok(())
}

/// The pack view's sticker count as the owner reads it ("2 stickers").
pub async fn sticker_count(app: &App) -> Result<String, String> {
    text_of(&app.client, Locator::Css(".pm-count-text")).await
}

/// Poll until `cond` over the path holds, at most `secs` seconds.
pub async fn wait_disk(path: &PathBuf, secs: u64, cond: impl Fn(&PathBuf) -> bool) -> R {
    poll_until(
        secs,
        &format!("waiting for the disk state of {}", path.display()),
        || {
            // `cond` cannot ride into the polled future (it is not Copy);
            // evaluate it in the closure's sync part, once per poll,
            // exactly as the loop it replaced did.
            let held = cond(path);
            async move { held.then_some(Ok::<(), String>(())) }
        },
    )
    .await
}

/// Append a line to the test log (shown in CI output).
pub fn note(text: &str) {
    let mut out = std::io::stderr().lock();
    let _ = writeln!(out, "SPM-110: {text}");
}

#[cfg(test)]
mod tests {
    use super::{
        is_dev_server_url, is_timeout, poll_until, select_all_then_type, source_head, xpath_text,
    };

    /// `xpath_text` builds a literal that evaluates to EXACTLY the text. The
    /// oracle is XPath 1.0's own rule, read straight off the output: `concat`
    /// of plain `'…'` and `"…"` literals (no escapes exist, so each literal
    /// ends at its first matching quote), everything else a literal on its
    /// own. Any placement of the quote other than between the parts it
    /// splits — the round-2 defect put it after the LAST part — reads back
    /// as a different text.
    fn xpath_literal_value(literal: &str) -> String {
        let body = literal
            .strip_prefix("concat(")
            .and_then(|inner| inner.strip_suffix(')'))
            .unwrap_or(literal);
        let mut value = String::new();
        let mut rest = body;
        while !rest.is_empty() {
            let quote = rest.chars().next().expect("a literal starts with a quote");
            let end = rest[1..]
                .find(quote)
                .unwrap_or_else(|| panic!("unterminated literal in {literal:?}"));
            value.push_str(&rest[1..1 + end]);
            rest = &rest[end + 2..];
            if rest.starts_with(',') {
                rest = &rest[1..];
            } else {
                assert!(rest.is_empty(), "unexpected tail {rest:?} in {literal:?}");
            }
        }
        value
    }

    #[test]
    fn xpath_text_reads_back_as_the_text_with_an_apostrophe() {
        // The exact shape for the simple case: the quote sits between the
        // two parts it splits.
        assert_eq!(xpath_text("it's"), "concat('it',\"'\",'s')");
        assert_eq!(xpath_text("plain"), "'plain'");
        // And the shape is right because it reads back as the text.
        for text in [
            "it's",
            "'",
            "''",
            "'leading",
            "trailing'",
            "a'b'c",
            "both \"quotes\" and 'apostrophes'",
            "Sticker #1 of “Cats” isn't there",
        ] {
            assert_eq!(
                xpath_literal_value(&xpath_text(text)),
                text,
                "literal for {text:?}"
            );
        }
    }

    /// The select-all sequence releases Control (the NULL key) BEFORE the
    /// typed text, and the text itself carries no WebDriver key code.
    #[test]
    fn select_all_then_type_releases_control_before_the_text() {
        assert_eq!(
            select_all_then_type("savepack"),
            "\u{e009}a\u{e000}savepack"
        );
        let typed = select_all_then_type("savepack");
        assert!(
            typed.starts_with("\u{e009}a\u{e000}"),
            "Control+a, then NULL: {typed:?}"
        );
        assert!(
            typed
                .chars()
                .skip(3)
                .all(|c| !('\u{e000}'..='\u{f8ff}').contains(&c)),
            "the text arrives as itself: {typed:?}"
        );
    }

    /// The dev-server detector matches the origin with and without the
    /// trailing slash tauri normalises onto it, and nothing else — the
    /// production custom-protocol URL (`http://tauri.localhost/`) and a
    /// transient `about:blank` must not trip the fail-fast.
    #[test]
    fn dev_server_url_detector() {
        assert!(is_dev_server_url("http://localhost:5173"));
        assert!(is_dev_server_url("http://localhost:5173/"));
        assert!(!is_dev_server_url("http://tauri.localhost/"));
        assert!(!is_dev_server_url("http://localhost:5174/"));
        assert!(!is_dev_server_url("about:blank"));
    }

    /// The timeout report carries the head of the page source: bounded at
    /// ~4 KB, and never cut inside a multibyte character.
    #[test]
    fn source_head_is_bounded_and_char_safe() {
        let ascii = "a".repeat(10_000);
        assert_eq!(source_head(&ascii).len(), 4096);
        // 3-byte characters straddling the 4096-byte cut: the head ends
        // before the straddler, never inside it.
        let euros = "€".repeat(2000);
        let head = source_head(&euros);
        assert!(head.len() < 4096);
        assert!(head.chars().all(|c| c == '€'));
        assert_eq!(source_head("short"), "short");
        assert_eq!(source_head(""), "");
    }

    /// `poll_until`: returns the first Some(Ok), fails early on Some(Err),
    /// and reports its own timeout; `is_timeout` tells those apart.
    #[tokio::test]
    async fn poll_until_returns_fails_early_and_times_out() {
        let mut polls = 0;
        let value = poll_until(30, "waiting for the counter", || {
            polls += 1;
            let (done, value) = (polls >= 2, polls as u8);
            async move { done.then_some(Ok::<u8, String>(value)) }
        })
        .await
        .unwrap();
        assert_eq!(value, 2);
        let early = poll_until(30, "waiting for the early failure", || async {
            Some(Err::<&'static str, String>(
                "the state is impossible".to_string(),
            ))
        })
        .await
        .unwrap_err();
        assert_eq!(early, "the state is impossible");
        assert!(!is_timeout(&early));
        let timed = poll_until(0, "waiting for nothing", || async {
            None::<Result<(), String>>
        })
        .await
        .unwrap_err();
        assert_eq!(timed, "timed out waiting for nothing");
        assert!(is_timeout(&timed));
    }
}
