//! The row counter in picture in picture: a small window on top of every
//! other, and a key of its own that counts while another program is in front.
//!
//! The key is taken with Windows' `RegisterHotKey`, which is told of that one
//! key only -- never of anything else typed -- and keeps it from the program in
//! front while it is held. It is held only while the window is open and not
//! paused, and given back the moment it closes. The usual count keys (J, K)
//! are never taken: they stay the app's own, so typing elsewhere is untouched.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::db;
use crate::models::AppError;

use super::state::AppState;

type CmdResult<T> = Result<T, AppError>;

/// The window's label: one picture-in-picture counter at a time.
pub const LABEL: &str = "counter-pip";

/// Its size when nothing is remembered, and the smallest it can be made.
const SIZE: (f64, f64) = (280.0, 170.0);
const MIN_SIZE: (f64, f64) = (190.0, 120.0);

/// The keys the window counts with, as `KeyboardEvent.code`s; `down` may be "".
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PipKeys {
    pub up: String,
    pub down: String,
}

impl Default for PipKeys {
    fn default() -> Self {
        // The numpad's + and −: typed by nothing else at work, and on most keyboards.
        Self { up: "NumpadAdd".into(), down: "NumpadSubtract".into() }
    }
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

/// What the window shows of its key: the keys, whether it is open and
/// listening, and which of the keys another program holds ("up", "down").
#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PipStatus {
    pub keys: PipKeys,
    pub open: bool,
    pub listening: bool,
    pub taken: Vec<String>,
}

/// The key being held, while it is.
#[derive(Default)]
pub struct PipState {
    hotkeys: Mutex<Option<hotkeys::Hotkeys>>,
    /// The keys another program held when they were last asked for.
    taken: Mutex<Vec<String>>,
}

impl PipState {
    /// Gives the keys back.
    pub fn stop(&self) {
        let held = self.hotkeys.lock().unwrap_or_else(|e| e.into_inner()).take();
        drop(held);
    }

    fn listening(&self) -> bool {
        self.hotkeys.lock().unwrap_or_else(|e| e.into_inner()).is_some()
    }
}

/// The ids the keys are registered under.
const UP_ID: i32 = 1;
const DOWN_ID: i32 = 2;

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

/// Keys that can be taken: up one of the known keys, down none or another.
fn valid_keys(keys: &PipKeys) -> Result<(), String> {
    if virtual_key(&keys.up).is_none() {
        return Err("That key can't count in picture in picture. Choose another.".into());
    }
    if !keys.down.is_empty() && virtual_key(&keys.down).is_none() {
        return Err("That key can't count back in picture in picture. Choose another.".into());
    }
    if keys.up == keys.down {
        return Err("Count up and count down need two different keys.".into());
    }
    Ok(())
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

fn status(app: &AppHandle, pip: &PipState, keys: PipKeys) -> PipStatus {
    PipStatus {
        keys,
        open: app.get_webview_window(LABEL).is_some(),
        listening: pip.listening(),
        taken: pip.taken.lock().unwrap_or_else(|e| e.into_inner()).clone(),
    }
}

/// Takes the keys, for the window to count with. Keys another program holds
/// are said in `taken`, and none is taken then: half a pair would count up
/// and never back.
fn listen(app: &AppHandle, pip: &PipState, keys: &PipKeys) {
    pip.stop();
    let mut wanted = vec![(UP_ID, virtual_key(&keys.up))];
    if !keys.down.is_empty() {
        wanted.push((DOWN_ID, virtual_key(&keys.down)));
    }
    let wanted: Vec<(i32, u32)> = wanted.into_iter().filter_map(|(id, vk)| vk.map(|vk| (id, vk))).collect();
    let handle = app.clone();
    let result = hotkeys::Hotkeys::start(&wanted, move |id| {
        // Always one of two fixed calls: nothing from outside goes into it.
        let call = if id == DOWN_ID { "window.__pipKey && window.__pipKey('down')" } else { "window.__pipKey && window.__pipKey('up')" };
        if let Some(window) = handle.get_webview_window(LABEL) {
            let _ = window.eval(call);
        }
    });
    let taken = match result {
        Ok(held) => {
            *pip.hotkeys.lock().unwrap_or_else(|e| e.into_inner()) = Some(held);
            Vec::new()
        }
        Err(failed) => failed.into_iter().map(|id| if id == DOWN_ID { "down".to_string() } else { "up".to_string() }).collect(),
    };
    *pip.taken.lock().unwrap_or_else(|e| e.into_inner()) = taken;
}

/// Opens the counter of a pattern (and project) in picture in picture, or
/// moves the one open to it, and starts listening for its key. Async, as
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
    if !plain_id(&pattern_id) || project_id.as_deref().is_some_and(|p| !plain_id(p)) {
        return Err(AppError::Message("That counter no longer exists.".into()));
    }
    let keys: PipKeys = {
        let conn = state.db();
        db::get_pattern(&conn, &pattern_id)?;
        if let Some(p) = &project_id {
            db::get_project(&conn, p)?;
        }
        db::get_setting(&conn, "pip_keys")?
    };
    let mut address = format!("index.html?pip=1&pattern={pattern_id}");
    if let Some(p) = &project_id {
        address.push_str(&format!("&project={p}"));
    }
    // One at a time: the one open gives way, where it was.
    let mut bounds = bounds;
    if let Some(old) = app.get_webview_window(LABEL) {
        if let (Ok(pos), Ok(size), Ok(scale)) = (old.outer_position(), old.inner_size(), old.scale_factor()) {
            bounds = Some(PipBounds { x: pos.x as f64 / scale, y: pos.y as f64 / scale, width: size.width as f64 / scale, height: size.height as f64 / scale });
        }
        let _ = old.destroy();
    }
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
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            // Closed by its ✕, or with the app: the key goes back at once.
            handle.state::<PipState>().stop();
        }
    });
    listen(&app, &pip, &keys);
    Ok(status(&app, &pip, keys))
}

/// Closes the picture-in-picture counter; its key goes back as it closes.
#[tauri::command]
pub fn close_counter_pip(app: AppHandle, pip: State<'_, PipState>) -> CmdResult<()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
    pip.stop();
    Ok(())
}

#[tauri::command]
pub fn pip_status(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>) -> CmdResult<PipStatus> {
    let keys: PipKeys = db::get_setting(&state.db(), "pip_keys")?;
    Ok(status(&app, &pip, keys))
}

/// Listening paused, so the key reaches other programs again, or taken back.
#[tauri::command]
pub fn set_pip_listening(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>, on: bool) -> CmdResult<PipStatus> {
    let keys: PipKeys = db::get_setting(&state.db(), "pip_keys")?;
    if on && app.get_webview_window(LABEL).is_some() {
        listen(&app, &pip, &keys);
    } else {
        pip.stop();
        pip.taken.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
    Ok(status(&app, &pip, keys))
}

/// New keys for picture in picture; taken at once when it is listening.
#[tauri::command]
pub fn save_pip_keys(app: AppHandle, state: State<'_, AppState>, pip: State<'_, PipState>, keys: PipKeys) -> CmdResult<PipStatus> {
    valid_keys(&keys).map_err(AppError::Message)?;
    db::set_setting(&state.db(), "pip_keys", &keys)?;
    if pip.listening() || !pip.taken.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
        listen(&app, &pip, &keys);
    }
    Ok(status(&app, &pip, keys))
}

#[cfg(windows)]
mod hotkeys {
    use std::sync::mpsc;
    use std::thread::JoinHandle;

    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_NOREPEAT};
    use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_HOTKEY, WM_QUIT};

    /// Keys held system-wide, on a thread of their own that waits for them.
    /// Dropped, the thread lets them go and ends.
    pub struct Hotkeys {
        thread: u32,
        join: Option<JoinHandle<()>>,
    }

    impl Hotkeys {
        /// Takes every key in `keys` (an id and a virtual-key code each), or
        /// none: the ids another program holds come back as the error.
        pub fn start(keys: &[(i32, u32)], on_key: impl Fn(i32) + Send + 'static) -> Result<Hotkeys, Vec<i32>> {
            let keys = keys.to_vec();
            let all: Vec<i32> = keys.iter().map(|k| k.0).collect();
            let (tx, rx) = mpsc::channel::<Result<u32, Vec<i32>>>();
            let join = std::thread::spawn(move || unsafe {
                let mut msg = MSG::default();
                // A message queue for the thread, before anything is posted to it.
                let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
                let mut held = Vec::new();
                let mut failed = Vec::new();
                for &(id, vk) in &keys {
                    // MOD_NOREPEAT: a key held down counts once.
                    if RegisterHotKey(None, id, MOD_NOREPEAT, vk).is_ok() {
                        held.push(id);
                    } else {
                        failed.push(id);
                    }
                }
                if !failed.is_empty() {
                    for id in held {
                        let _ = UnregisterHotKey(None, id);
                    }
                    let _ = tx.send(Err(failed));
                    return;
                }
                let _ = tx.send(Ok(GetCurrentThreadId()));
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
                Ok(Ok(thread)) => Ok(Hotkeys { thread, join: Some(join) }),
                Ok(Err(failed)) => {
                    let _ = join.join();
                    Err(failed)
                }
                Err(_) => Err(all),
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
        pub fn start(keys: &[(i32, u32)], _on_key: impl Fn(i32) + Send + 'static) -> Result<Hotkeys, Vec<i32>> {
            Err(keys.iter().map(|k| k.0).collect())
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
    fn keys_are_known_and_two_different_ones() {
        assert!(valid_keys(&PipKeys::default()).is_ok());
        assert!(valid_keys(&PipKeys { up: "PageDown".into(), down: String::new() }).is_ok());
        assert!(valid_keys(&PipKeys { up: "".into(), down: "KeyK".into() }).is_err());
        assert!(valid_keys(&PipKeys { up: "Tab".into(), down: "".into() }).is_err());
        assert!(valid_keys(&PipKeys { up: "KeyJ".into(), down: "Escape".into() }).is_err());
        assert!(valid_keys(&PipKeys { up: "KeyJ".into(), down: "KeyJ".into() }).is_err());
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
    /// refused, and let go it is free again.
    #[cfg(windows)]
    #[test]
    fn a_key_held_is_heard_refused_to_another_and_free_once_let_go() {
        use std::sync::mpsc;
        use std::time::Duration;
        use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY};

        const F24: u32 = 0x87;
        let (tx, rx) = mpsc::channel();
        let held = hotkeys::Hotkeys::start(&[(UP_ID, F24)], move |id| {
            let _ = tx.send(id);
        })
        .expect("F24 is free");
        let key = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(F24 as u16), dwFlags: flags, ..Default::default() } },
        };
        unsafe {
            SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], std::mem::size_of::<INPUT>() as i32);
        }
        assert_eq!(rx.recv_timeout(Duration::from_secs(3)), Ok(UP_ID));
        assert_eq!(hotkeys::Hotkeys::start(&[(UP_ID, F24)], |_| {}).err(), Some(vec![UP_ID]));
        drop(held);
        assert!(hotkeys::Hotkeys::start(&[(UP_ID, F24)], |_| {}).is_ok());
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
