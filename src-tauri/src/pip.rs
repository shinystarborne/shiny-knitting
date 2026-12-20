//! The row counter in picture in picture: a small window on top of every
//! other, and the counter's own keys counting while another program is in front.
//!
//! The keys are the ones chosen under the counter's ⚙: count up, count down,
//! and each counter's own key (Shift with it counts that counter down). They
//! are taken with Windows' `RegisterHotKey`, which is told of those keys only
//! -- never of anything else typed -- and keeps them from the program in front
//! while they are held. They are held only while the window is open and not
//! paused, and given back the moment it closes.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::db;
use crate::models::{AppError, CountKeys};

use super::state::AppState;

type CmdResult<T> = Result<T, AppError>;

/// The window's label: one picture-in-picture counter at a time.
pub const LABEL: &str = "counter-pip";

/// Its size when nothing is remembered, and the smallest it can be made.
const SIZE: (f64, f64) = (280.0, 170.0);
const MIN_SIZE: (f64, f64) = (190.0, 120.0);

/// A key the window counts with while it listens, as a `KeyboardEvent.code`;
/// `id` is what Windows reports it by.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PipKey {
    pub id: i32,
    pub code: String,
    /// Held with Shift: a counter's own key, counting it down.
    pub shift: bool,
    /// The counter it counts on its own; "" for the total.
    pub counter: String,
    /// 1 or -1.
    pub step: i32,
}

/// Where the window is, in logical pixels, as the page remembered it.
#[derive(Debug, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct PipBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What the window shows of its keys: the keys, whether it is open and
/// listening, the ids of those another program holds, and the codes of keys
/// that can't be taken from other programs at all.
#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PipStatus {
    pub keys: Vec<PipKey>,
    pub open: bool,
    pub listening: bool,
    pub taken: Vec<i32>,
    pub unknown: Vec<String>,
    /// The pattern and project ("" for none) it counts; both "" when closed.
    pub pattern_id: String,
    pub project_id: String,
}

/// The keys being held, while they are, and what the window counts.
#[derive(Default)]
pub struct PipState {
    hotkeys: Mutex<Option<hotkeys::Hotkeys>>,
    /// The pattern and project ("" for none) the open window counts.
    target: Mutex<Option<(String, String)>>,
    /// Paused by its ⏸: the keys go to other programs.
    paused: Mutex<bool>,
    /// The ids another program held when the keys were last asked for.
    taken: Mutex<Vec<i32>>,
    /// Counts windows made and closes asked for: a window is the live one
    /// while it is the last thing counted, and one closing gives no keys back
    /// that a newer one holds.
    generation: AtomicU64,
    /// The count when the window open now was made.
    shown: AtomicU64,
}

impl PipState {
    /// Gives the keys back.
    pub fn stop(&self) {
        let held = self.hotkeys.lock().unwrap_or_else(|e| e.into_inner()).take();
        drop(held);
    }

    /// The window is gone: its keys go back, and nothing is counted.
    pub fn closed(&self) {
        self.stop();
        *self.target.lock().unwrap_or_else(|e| e.into_inner()) = None;
        self.taken.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    fn target(&self) -> Option<(String, String)> {
        self.target.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn paused(&self) -> bool {
        *self.paused.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The Windows virtual-key code for a `KeyboardEvent.code`, for the keys that
/// can be chosen. None for anything else, so nothing unknown is ever taken.
pub fn virtual_key(code: &str) -> Option<u32> {
    let c = code.as_bytes();
    if let Some(letter) = code.strip_prefix("Key") {
        if letter.len() == 1 && letter.as_bytes()[0].is_ascii_uppercase() {
            return Some(letter.as_bytes()[0] as u32);
        }
    }
    if c.len() == 6 && code.starts_with("Digit") && c[5].is_ascii_digit() {
        return Some(c[5] as u32);
    }
    if c.len() == 7 && code.starts_with("Numpad") && c[6].is_ascii_digit() {
        return Some(0x60 + (c[6] - b'0') as u32);
    }
    if let Some(n) = code.strip_prefix('F').and_then(|n| n.parse::<u32>().ok()) {
        if (1..=24).contains(&n) && !code[1..].starts_with('0') {
            return Some(0x6F + n);
        }
    }
    Some(match code {
        "Space" => 0x20,
        "Enter" | "NumpadEnter" => 0x0D,
        "Backspace" => 0x08,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "End" => 0x23,
        "Home" => 0x24,
        "ArrowLeft" => 0x25,
        "ArrowUp" => 0x26,
        "ArrowRight" => 0x27,
        "ArrowDown" => 0x28,
        "Insert" => 0x2D,
        "Delete" => 0x2E,
        "NumpadMultiply" => 0x6A,
        "NumpadAdd" => 0x6B,
        "NumpadSubtract" => 0x6D,
        "NumpadDecimal" => 0x6E,
        "NumpadDivide" => 0x6F,
        "Pause" => 0x13,
        "ScrollLock" => 0x91,
        "AudioVolumeMute" => 0xAD,
        "AudioVolumeDown" => 0xAE,
        "AudioVolumeUp" => 0xAF,
        "MediaTrackNext" => 0xB0,
        "MediaTrackPrevious" => 0xB1,
        "MediaPlayPause" => 0xB3,
        "Semicolon" => 0xBA,
        "Equal" => 0xBB,
        "Comma" => 0xBC,
        "Minus" => 0xBD,
        "Period" => 0xBE,
        "Slash" => 0xBF,
        "Backquote" => 0xC0,
        "BracketLeft" => 0xDB,
        "Backslash" => 0xDC,
        "BracketRight" => 0xDD,
        "Quote" => 0xDE,
        _ => return None,
    })
}

/// The keys for a counter: count up, count down, then each counter's own key
/// and Shift with it (`counters` is its id and key, in order). Each key once;
/// a key Windows can't be asked for is said in the second list instead.
pub fn plan_keys(count: &CountKeys, counters: &[(String, String)]) -> (Vec<PipKey>, Vec<String>) {
    let mut keys: Vec<PipKey> = Vec::new();
    let mut unknown: Vec<String> = Vec::new();
    let mut add = |code: &str, shift: bool, counter: &str, step: i32| {
        let code = code.trim();
        if code.is_empty() || keys.iter().any(|k| k.code == code && k.shift == shift) {
            return;
        }
        if virtual_key(code).is_none() {
            if !unknown.iter().any(|u| u == code) {
                unknown.push(code.to_string());
            }
            return;
        }
        let id = keys.len() as i32 + 1;
        keys.push(PipKey { id, code: code.to_string(), shift, counter: counter.to_string(), step });
    };
    add(&count.up, false, "", 1);
    add(&count.down, false, "", -1);
    for (id, code) in counters {
        add(code, false, id, 1);
        add(code, true, id, -1);
    }
    (keys, unknown)
}

/// The keys for what the window counts, from the library as it is now.
fn keys_for(state: &AppState, target: &Option<(String, String)>) -> CmdResult<(Vec<PipKey>, Vec<String>)> {
    let Some((pattern, project)) = target else {
        return Ok((Vec::new(), Vec::new()));
    };
    let conn = state.db();
    let count: CountKeys = db::get_setting(&conn, "count_keys")?;
    let counters: Vec<(String, String)> =
        db::list_counters(&conn, pattern, project)?.into_iter().filter(|c| !c.hotkey.is_empty()).map(|c| (c.id, c.hotkey)).collect();
    Ok(plan_keys(&count, &counters))
}

/// Where the window goes: where it was, when that is still on a screen
/// (screens are `(x, y, width, height)` in logical pixels), else the first
/// screen's bottom right corner, clear of the taskbar.
pub fn place(bounds: Option<PipBounds>, screens: &[(f64, f64, f64, f64)]) -> (f64, f64, f64, f64) {
    let size = |b: &PipBounds| (b.width.clamp(MIN_SIZE.0, 900.0), b.height.clamp(MIN_SIZE.1, 700.0));
    // Figures that are not numbers are as good as nothing remembered.
    let bounds = bounds.filter(|b| b.x.is_finite() && b.y.is_finite() && b.width.is_finite() && b.height.is_finite());
    if let Some(b) = bounds {
        let (w, h) = size(&b);
        // Its top bar has to be on a screen to be dragged.
        let (px, py) = (b.x + w.min(80.0), b.y + 12.0);
        if screens.iter().any(|&(sx, sy, sw, sh)| px >= sx && px < sx + sw && py >= sy && py < sy + sh) {
            return (b.x, b.y, w, h);
        }
    }
    let (w, h) = bounds.map(|b| size(&b)).unwrap_or(SIZE);
    match screens.first() {
        Some(&(sx, sy, sw, sh)) => (sx + sw - w - 24.0, sy + sh - h - 64.0, w, h),
        None => (40.0, 40.0, w, h),
    }
}

/// The screens, in logical pixels, the primary one first.
fn screens(app: &AppHandle) -> Vec<(f64, f64, f64, f64)> {
    let logical = |m: &tauri::Monitor| {
        let s = m.scale_factor();
        (m.position().x as f64 / s, m.position().y as f64 / s, m.size().width as f64 / s, m.size().height as f64 / s)
    };
    let mut out: Vec<_> = app.primary_monitor().ok().flatten().map(|m| logical(&m)).into_iter().collect();
    for m in app.available_monitors().unwrap_or_default() {
        let r = logical(&m);
        if !out.contains(&r) {
            out.push(r);
        }
    }
    out
}

/// An id as it may go into the window's address: a library id is a UUID.
fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn status(app: &AppHandle, state: &AppState, pip: &PipState) -> CmdResult<PipStatus> {
    let target = pip.target();
    let (keys, unknown) = keys_for(state, &target)?;
    let open = app.get_webview_window(LABEL).is_some() && target.is_some();
    Ok(PipStatus {
        keys,
        open,
        listening: open && !pip.paused(),
        taken: pip.taken.lock().unwrap_or_else(|e| e.into_inner()).clone(),
        unknown,
        pattern_id: target.as_ref().filter(|_| open).map(|t| t.0.clone()).unwrap_or_default(),
        project_id: target.as_ref().filter(|_| open).map(|t| t.1.clone()).unwrap_or_default(),
    })
}

/// Takes the keys, for the window to count with. Those another program holds
/// are said in `taken`; the rest count all the same.
fn listen(app: &AppHandle, state: &AppState, pip: &PipState) -> CmdResult<()> {
    pip.stop();
    let (keys, _) = keys_for(state, &pip.target())?;
    let wanted: Vec<(i32, bool, u32)> = keys.iter().filter_map(|k| virtual_key(&k.code).map(|vk| (k.id, k.shift, vk))).collect();
    let handle = app.clone();
    let (held, taken) = hotkeys::Hotkeys::start(&wanted, move |id| {
        // Only the key's number goes into the call: nothing from outside.
        let call = format!("window.__pipKey && window.__pipKey({id})");
        if let Some(window) = handle.get_webview_window(LABEL) {
            let _ = window.eval(&call);
        }
    });
    *pip.hotkeys.lock().unwrap_or_else(|e| e.into_inner()) = held;
    *pip.taken.lock().unwrap_or_else(|e| e.into_inner()) = taken;
    Ok(())
}

/// Opens the counter of a pattern (and project) in picture in picture, or
/// moves the one open to it, and starts listening for its keys. Async, as
/// making a window from a command must be on Windows.
#[tauri::command]
pub async fn open_counter_pip(
    app: AppHandle,
    state: State<'_, AppState>,
    pip: State<'_, PipState>,
    pattern_id: String,
    project_id: Option<String>,
    bounds: Option<PipBounds>,
) -> CmdResult<PipStatus> {
    let project_id = project_id.filter(|p| !p.is_empty());
    // A project without a pattern counts with an empty pattern; a pattern's
    // own counter needs the pattern.
    let pattern_ok = if pattern_id.is_empty() { project_id.is_some() } else { plain_id(&pattern_id) };
    if !pattern_ok || project_id.as_deref().is_some_and(|p| !plain_id(p)) {
        return Err(AppError::Message("That counter no longer exists.".into()));
    }
    {
        let conn = state.db();
        if !pattern_id.is_empty() {
            db::get_pattern(&conn, &pattern_id)?;
        }
        if let Some(p) = &project_id {
            db::get_project(&conn, p)?;
        }
    }
    let mut query = format!("pip=1&pattern={pattern_id}");
    if let Some(p) = &project_id {
        query.push_str(&format!("&project={p}"));
    }
    let target = Some((pattern_id.clone(), project_id.clone().unwrap_or_default()));
    // One at a time: the one open shows this counter instead, where it is --
    // unless it is closing, as a ✕ just asked.
    if let Some(open) = app.get_webview_window(LABEL) {
        let live = pip.shown.load(Ordering::SeqCst) == pip.generation.load(Ordering::SeqCst);
        let moved = open.url().ok().filter(|_| live).map(|mut url| {
            url.set_query(Some(&query));
            open.navigate(url).is_ok()
        });
        if moved == Some(true) {
            *pip.target.lock().unwrap_or_else(|e| e.into_inner()) = target;
            *pip.paused.lock().unwrap_or_else(|e| e.into_inner()) = false;
            listen(&app, &state, &pip)?;
            return status(&app, &state, &pip);
        }
        // Closing as it was asked for: gone in a moment, and then made anew.
        for _ in 0..40 {
            if app.get_webview_window(LABEL).is_none() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
    let address = format!("index.html?{query}");
    let generation = pip.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let (x, y, w, h) = place(bounds, &screens(&app));
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App(address.into()))
        .title("Row counter")
        .inner_size(w, h)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .position(x, y)
        .always_on_top(true)
        .decorations(false)
        .resizable(true)
        .skip_taskbar(true)
        // The program in front stays in front: the counter is for glancing at.
        .focused(false)
        .build()
        .map_err(|e| AppError::Message(format!("The window could not be opened: {e}")))?;
    pip.shown.store(generation, Ordering::SeqCst);
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            // Closed by its ✕, or with the app: the keys go back at once. Not
            // when it gave way to a newer one, whose keys they now are.
            let pip = handle.state::<PipState>();
            if pip.generation.load(Ordering::SeqCst) == generation {
                pip.closed();
            }
        }
    });
    *pip.target.lock().unwrap_or_else(|e| e.into_inner()) = target;
    *pip.paused.lock().unwrap_or_else(|e| e.into_inner()) = false;
    listen(&app, &state, &pip)?;
    status(&app, &state, &pip)
}

/// Closes the picture-in-picture counter; its keys go back as it closes.
#[tauri::command]
pub fn close_counter_pip(app: AppHandle, pip: State<'_, PipState>) -> CmdResult<()> {
    pip.generation.fetch_add(1, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
    pip.closed();
    Ok(())
}

#[tauri::command]
pub fn pip_status(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>) -> CmdResult<PipStatus> {
    status(&app, &state, &pip)
}

/// Listening paused, so the keys reach other programs again, or taken back.
#[tauri::command]
pub fn set_pip_listening(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>, on: bool) -> CmdResult<PipStatus> {
    *pip.paused.lock().unwrap_or_else(|e| e.into_inner()) = !on;
    if on && app.get_webview_window(LABEL).is_some() && pip.target().is_some() {
        listen(&app, &state, &pip)?;
    } else {
        pip.stop();
        pip.taken.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
    status(&app, &state, &pip)
}

/// The counter's keys were changed under its ⚙: the new ones are taken, if
/// the window is listening.
#[tauri::command]
pub fn pip_keys_changed(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>) -> CmdResult<PipStatus> {
    if app.get_webview_window(LABEL).is_some() && pip.target().is_some() && !pip.paused() {
        listen(&app, &state, &pip)?;
    }
    status(&app, &state, &pip)
}

#[cfg(windows)]
mod hotkeys {
    use std::sync::mpsc;
    use std::thread::JoinHandle;

    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_NOREPEAT, MOD_SHIFT};
    use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_HOTKEY, WM_QUIT};

    /// Keys held system-wide, on a thread of their own that waits for them.
    /// Dropped, the thread lets them go and ends.
    pub struct Hotkeys {
        thread: u32,
        join: Option<JoinHandle<()>>,
    }

    impl Hotkeys {
        /// Takes the keys in `keys` (an id, Shift or not, and a virtual-key
        /// code each) that are free. Gives back what holds them -- None when
        /// none could be taken -- and the ids another program holds.
        pub fn start(keys: &[(i32, bool, u32)], on_key: impl Fn(i32) + Send + 'static) -> (Option<Hotkeys>, Vec<i32>) {
            if keys.is_empty() {
                return (None, Vec::new());
            }
            let keys = keys.to_vec();
            let all: Vec<i32> = keys.iter().map(|k| k.0).collect();
            let (tx, rx) = mpsc::channel::<(Option<u32>, Vec<i32>)>();
            let join = std::thread::spawn(move || unsafe {
                let mut msg = MSG::default();
                // A message queue for the thread, before anything is posted to it.
                let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
                let mut held = Vec::new();
                let mut failed = Vec::new();
                for &(id, shift, vk) in &keys {
                    // MOD_NOREPEAT: a key held down counts once.
                    let mods = if shift { MOD_NOREPEAT | MOD_SHIFT } else { MOD_NOREPEAT };
                    if RegisterHotKey(None, id, mods, vk).is_ok() {
                        held.push(id);
                    } else {
                        failed.push(id);
                    }
                }
                if held.is_empty() {
                    let _ = tx.send((None, failed));
                    return;
                }
                let _ = tx.send((Some(GetCurrentThreadId()), failed));
                // 0 at WM_QUIT, -1 on an error: either ends it.
                while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                    if msg.message == WM_HOTKEY {
                        on_key(msg.wParam.0 as i32);
                    }
                }
                for id in held {
                    let _ = UnregisterHotKey(None, id);
                }
            });
            match rx.recv() {
                Ok((Some(thread), failed)) => (Some(Hotkeys { thread, join: Some(join) }), failed),
                Ok((None, failed)) => {
                    let _ = join.join();
                    (None, failed)
                }
                Err(_) => (None, all),
            }
        }
    }

    impl Drop for Hotkeys {
        fn drop(&mut self) {
            unsafe {
                let _ = PostThreadMessageW(self.thread, WM_QUIT, WPARAM(0), LPARAM(0));
            }
            // Waited for, so the keys are free again before anything asks for them anew.
            if let Some(join) = self.join.take() {
                let _ = join.join();
            }
        }
    }
}

#[cfg(not(windows))]
mod hotkeys {
    /// Keys are only taken on Windows; elsewhere the window counts by its buttons.
    pub struct Hotkeys;

    impl Hotkeys {
        pub fn start(keys: &[(i32, bool, u32)], _on_key: impl Fn(i32) + Send + 'static) -> (Option<Hotkeys>, Vec<i32>) {
            (None, keys.iter().map(|k| k.0).collect())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_code_becomes_its_virtual_key_and_nothing_unknown_does() {
        assert_eq!(virtual_key("KeyJ"), Some(0x4A));
        assert_eq!(virtual_key("Digit7"), Some(0x37));
        assert_eq!(virtual_key("Numpad5"), Some(0x65));
        assert_eq!(virtual_key("NumpadAdd"), Some(0x6B));
        assert_eq!(virtual_key("F1"), Some(0x70));
        assert_eq!(virtual_key("F13"), Some(0x7C));
        assert_eq!(virtual_key("F24"), Some(0x87));
        assert_eq!(virtual_key("PageDown"), Some(0x22));
        assert_eq!(virtual_key("MediaPlayPause"), Some(0xB3));
        for bad in ["", "F0", "F25", "F01", "Keyj", "KeyJJ", "Digit", "Numpad", "Tab", "Escape", "ControlLeft", "MetaLeft", "x"] {
            assert_eq!(virtual_key(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_keys_are_the_counters_own_each_once_and_unknown_ones_said() {
        let count = CountKeys { up: "KeyJ".into(), down: "KeyK".into() };
        let counters = vec![("sleeve".to_string(), "KeyS".to_string()), ("same".to_string(), "KeyS".to_string()), ("odd".to_string(), "IntlRo".to_string())];
        let (keys, unknown) = plan_keys(&count, &counters);
        let seen: Vec<(i32, &str, bool, &str, i32)> = keys.iter().map(|k| (k.id, k.code.as_str(), k.shift, k.counter.as_str(), k.step)).collect();
        assert_eq!(
            seen,
            vec![(1, "KeyJ", false, "", 1), (2, "KeyK", false, "", -1), (3, "KeyS", false, "sleeve", 1), (4, "KeyS", true, "sleeve", -1)]
        );
        assert_eq!(unknown, vec!["IntlRo".to_string()]);
        // The usual J and K, and nothing else when no counter has a key.
        let (keys, unknown) = plan_keys(&CountKeys::default(), &[]);
        assert_eq!(keys.iter().map(|k| k.code.as_str()).collect::<Vec<_>>(), ["KeyJ", "KeyK"]);
        assert!(unknown.is_empty());
    }

    #[test]
    fn the_window_goes_where_it_was_if_that_is_on_a_screen() {
        let screens = [(0.0, 0.0, 1920.0, 1080.0), (1920.0, 0.0, 2560.0, 1440.0)];
        let was = PipBounds { x: 3000.0, y: 200.0, width: 300.0, height: 180.0 };
        assert_eq!(place(Some(was), &screens), (3000.0, 200.0, 300.0, 180.0));
        // A screen unplugged since: back to the first one's corner, its size kept.
        assert_eq!(place(Some(was), &screens[..1]), (1920.0 - 300.0 - 24.0, 1080.0 - 180.0 - 64.0, 300.0, 180.0));
        // Nothing remembered: the usual size, in the corner.
        assert_eq!(place(None, &screens), (1920.0 - SIZE.0 - 24.0, 1080.0 - SIZE.1 - 64.0, SIZE.0, SIZE.1));
        // Not a number: as if nothing were remembered. A size out of reason is brought within it.
        let broken = PipBounds { x: 10.0, y: 10.0, width: 5.0, height: f64::NAN };
        assert_eq!(place(Some(broken), &screens), place(None, &screens));
        assert_eq!(place(Some(PipBounds { x: 10.0, y: 10.0, width: 5.0, height: 5.0 }), &screens), (10.0, 10.0, MIN_SIZE.0, MIN_SIZE.1));
    }

    /// A real key, held through Windows: F24, which no keyboard has, pressed
    /// by SendInput. It reaches the window's call, a second hold of it is
    /// refused while a free key beside it is taken, and let go it is free again.
    #[cfg(windows)]
    #[test]
    fn a_key_held_is_heard_refused_to_another_and_free_once_let_go() {
        use std::sync::mpsc;
        use std::time::Duration;
        use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY};

        const F24: u32 = 0x87;
        let (tx, rx) = mpsc::channel();
        let (held, taken) = hotkeys::Hotkeys::start(&[(1, false, F24), (2, true, F24)], move |id| {
            let _ = tx.send(id);
        });
        assert!(taken.is_empty(), "F24 and Shift+F24 are free");
        let key = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(F24 as u16), dwFlags: flags, ..Default::default() } },
        };
        unsafe {
            SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], std::mem::size_of::<INPUT>() as i32);
        }
        assert_eq!(rx.recv_timeout(Duration::from_secs(3)), Ok(1));
        // Pressed again, and again: each press is heard, not only the first.
        for _ in 0..2 {
            std::thread::sleep(Duration::from_millis(150));
            unsafe {
                SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], std::mem::size_of::<INPUT>() as i32);
            }
            assert_eq!(rx.recv_timeout(Duration::from_secs(3)), Ok(1), "a second press");
        }
        // Held: refused to another, which still gets the keys that are free.
        let (other, taken) = hotkeys::Hotkeys::start(&[(1, false, F24), (5, false, 0x86)], |_| {});
        assert_eq!(taken, vec![1]);
        assert!(other.is_some(), "F23 was free");
        drop(other);
        drop(held);
        let (again, taken) = hotkeys::Hotkeys::start(&[(1, false, F24)], |_| {});
        assert!(again.is_some() && taken.is_empty());
    }

    #[test]
    fn only_a_plain_id_goes_into_the_address() {
        assert!(plain_id("0b6f1c9e-8d2a-4f1e-9a7b-3c5d2e1f0a9b"));
        assert!(!plain_id(""));
        assert!(!plain_id("abc&project=x"));
        assert!(!plain_id("../x"));
        assert!(!plain_id(&"a".repeat(65)));
    }
}
