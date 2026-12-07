//! Remembers where each window of the app was, and puts it back there: whether it was maximized, and its
//! position on the screen and its size when it isn't maximized. Asked for directly, for every window the app
//! opens: the admin-app's main window, every web app's and system app's window, and every external web site's.
//! Not the small windows that show a page's own `alert`/`confirm`/`prompt` (`page_dialogs.rs`): they are placed
//! over the window that asked, and gone once answered.
//!
//! **Keyed per window**: `main` for the admin-app, a window entry's guid for a web app's or system app's window,
//! an external site's guid for its window. So a window that is suspended and reopened comes back where it was, and
//! a brand-new window of the same app starts at the default size like any new window. The row goes with the entry
//! (`secondary_windows::delete_window_rows`, `external_sites::delete_where`).
//!
//! **The normal rectangle and a maximized flag.** On Windows the rectangle is the OS's own record of where the window
//! goes when it isn't maximized (`GetWindowPlacement`/`SetWindowPlacement`, outer rectangle, frame included) — read
//! whatever state the window is in, so maximizing never overwrites it. Elsewhere it is the window's outer position and
//! inner size, kept as they were while it is maximized and not recorded while it is minimized.
//!
//! **Kept in memory, written a moment later**: windows are built synchronously, so what was saved is read once at
//! startup into memory; moving or resizing updates memory at once, and a background task writes what changed every
//! half second (a drag raises an event per pixel). A window that is closed writes its own row at once, so closing the
//! app right after moving a window doesn't lose it.
//!
//! **Off-screen**: a monitor may have been unplugged since. On Windows the OS moves a window that would be entirely off
//! every screen back onto one; elsewhere a saved position is used only if the window's top edge would still be on a
//! screen (`on_a_screen`), and otherwise the window gets its saved size at the default position.
//!
//! Desktop only: on Android every window is a full-screen activity, so there is nothing to remember.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

use sqlx::SqlitePool;

/// The key of the admin-app's window (its label).
pub const MAIN_KEY: &str = "main";

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Default)]
struct Store {
    saved: HashMap<String, Geometry>,
    dirty: HashSet<String>,
}

fn store() -> std::sync::MutexGuard<'static, Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(Default::default).lock().unwrap()
}

pub async fn ensure_schema(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS window_geometry (
            key TEXT PRIMARY KEY,
            x INTEGER NOT NULL,
            y INTEGER NOT NULL,
            width INTEGER NOT NULL,
            height INTEGER NOT NULL,
            maximized INTEGER NOT NULL
        )",
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Reads every saved geometry into memory. Run once at startup, after `ensure_schema`.
pub async fn load(pool: &SqlitePool) {
    let rows: Vec<(String, i64, i64, i64, i64, i64)> = sqlx::query_as("SELECT key, x, y, width, height, maximized FROM window_geometry")
        .fetch_all(pool)
        .await
        .unwrap_or_default();
    let mut store = store();
    for (key, x, y, width, height, maximized) in rows {
        if width > 0 && height > 0 {
            store.saved.insert(
                key,
                Geometry { x: x as i32, y: y as i32, width: width as u32, height: height as u32, maximized: maximized != 0 },
            );
        }
    }
}

/// Forgets a window's geometry, in memory and in the database: its entry is gone.
pub async fn forget(pool: &SqlitePool, key: &str) {
    {
        let mut store = store();
        store.saved.remove(key);
        store.dirty.remove(key);
    }
    let _ = sqlx::query("DELETE FROM window_geometry WHERE key = ?1").bind(key).execute(pool).await;
}

async fn write(pool: &SqlitePool, key: &str, g: Geometry) {
    let _ = sqlx::query(
        "INSERT INTO window_geometry (key, x, y, width, height, maximized) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(key) DO UPDATE SET x = excluded.x, y = excluded.y, width = excluded.width, height = excluded.height, maximized = excluded.maximized",
    )
    .bind(key)
    .bind(g.x)
    .bind(g.y)
    .bind(g.width)
    .bind(g.height)
    .bind(g.maximized)
    .execute(pool)
    .await;
}

/// Writes what changed since the last write.
async fn flush(pool: &SqlitePool) {
    let pending: Vec<(String, Geometry)> = {
        let mut store = store();
        let keys: Vec<String> = store.dirty.drain().collect();
        keys.into_iter().filter_map(|k| store.saved.get(&k).copied().map(|g| (k, g))).collect()
    };
    for (key, g) in pending {
        write(pool, &key, g).await;
    }
}

/// Writes one window's geometry now, if it changed.
async fn flush_key(pool: &SqlitePool, key: &str) {
    let pending = {
        let mut store = store();
        if store.dirty.remove(key) { store.saved.get(key).copied() } else { None }
    };
    if let Some(g) = pending {
        write(pool, key, g).await;
    }
}

/// Whether a window placed at `g` would have its top edge on one of the screens (`screens`: x, y, width, height).
/// The top edge is what a person drags a window by, so as long as some of it shows, the window can be moved back.
#[cfg_attr(windows, allow(dead_code))] // Windows puts an off-screen window back by itself
pub fn on_a_screen(g: &Geometry, screens: &[(i32, i32, u32, u32)]) -> bool {
    const EDGE: i64 = 40; // about a title bar's height
    const MIN_VISIBLE: i64 = 60; // how much of that edge must be on a screen, sideways
    let (left, top, right) = (g.x as i64, g.y as i64, g.x as i64 + g.width as i64);
    screens.iter().any(|&(sx, sy, sw, sh)| {
        let (sl, st, sr, sb) = (sx as i64, sy as i64, sx as i64 + sw as i64, sy as i64 + sh as i64);
        let overlap_x = right.min(sr) - left.max(sl);
        let overlap_y = (top + EDGE).min(sb) - top.max(st);
        overlap_x >= MIN_VISIBLE && overlap_y > 0
    })
}

#[cfg(desktop)]
mod desktop {
    use super::*;
    use tauri::{Manager, Runtime, WebviewWindow, WindowEvent};

    /// Starts the background writer. Run once at startup, after the database is managed.
    pub fn start_writer(app: &tauri::AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                let pool = app.state::<crate::app_state::AppDbState>().pool.clone();
                flush(&pool).await;
            }
        });
    }

    /// Puts a window where it was last time (if it has been seen before), shows it, and from then on remembers where it
    /// goes. The window must have been built hidden (`.visible(false)`), so it never shows at the default place first.
    pub fn restore_and_track<R: Runtime>(window: &WebviewWindow<R>, key: &str) {
        let saved = store().saved.get(key).copied();
        if let Some(g) = saved {
            platform::put_back(window, &g);
            if g.maximized {
                let _ = window.maximize();
            }
        }
        let _ = window.show();

        let (handle, key_owned) = (window.clone(), key.to_string());
        window.on_window_event(move |event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => record(&handle, &key_owned),
            WindowEvent::Destroyed => {
                let pool = handle.app_handle().state::<crate::app_state::AppDbState>().pool.clone();
                let key = key_owned.clone();
                // On the main thread, which is not one of the async runtime's: waiting here is fine, and it makes sure
                // the last move is written even when this is the last window and the app is about to exit.
                tauri::async_runtime::block_on(async move { flush_key(&pool, &key).await });
            }
            _ => {}
        });
    }

    fn record<R: Runtime>(window: &WebviewWindow<R>, key: &str) {
        // Hidden: still being put back (`restore_and_track`), not moved by the person.
        if !window.is_visible().unwrap_or(true) {
            return;
        }
        let mut store = store();
        let previous = store.saved.get(key).copied();
        let Some(next) = platform::read(window, previous) else { return };
        if next.width == 0 || next.height == 0 {
            return;
        }
        if previous != Some(next) {
            store.saved.insert(key.to_string(), next);
            store.dirty.insert(key.to_string());
        }
    }

    /// **Windows**: the OS keeps every window's "normal" rectangle — where it goes when it isn't maximized or
    /// minimized — and `GetWindowPlacement` reads it whatever state the window is in. That matters: when a window
    /// is maximized, the move to the maximized position is reported *before* the window says it is maximized
    /// (found live: the maximized rectangle was being saved as the normal one). The rectangle is the outer one
    /// (frame included), in the coordinates `SetWindowPlacement` takes back; and if it would leave the window
    /// entirely off every screen, Windows moves it back on by itself.
    #[cfg(windows)]
    mod platform {
        use super::*;
        use windows::Win32::Foundation::RECT;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowPlacement, SetWindowPlacement, SW_HIDE, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
        };

        pub fn read<R: Runtime>(window: &WebviewWindow<R>, _previous: Option<Geometry>) -> Option<Geometry> {
            let hwnd = window.hwnd().ok()?;
            let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            unsafe { GetWindowPlacement(hwnd, &mut wp) }.ok()?;
            let r = wp.rcNormalPosition;
            let show = wp.showCmd as i32;
            // Minimized: whether it comes back maximized is in the flags.
            let maximized = show == SW_SHOWMAXIMIZED.0 || (show == SW_SHOWMINIMIZED.0 && (wp.flags.0 & WPF_RESTORETOMAXIMIZED.0) != 0);
            Some(Geometry { x: r.left, y: r.top, width: (r.right - r.left).max(0) as u32, height: (r.bottom - r.top).max(0) as u32, maximized })
        }

        /// Sets the normal rectangle while the window is still hidden (`SW_HIDE`), so it shows there directly.
        pub fn put_back<R: Runtime>(window: &WebviewWindow<R>, g: &Geometry) {
            let Ok(hwnd) = window.hwnd() else { return };
            let wp = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                showCmd: SW_HIDE.0 as u32,
                rcNormalPosition: RECT { left: g.x, top: g.y, right: g.x + g.width as i32, bottom: g.y + g.height as i32 },
                ..Default::default()
            };
            let _ = unsafe { SetWindowPlacement(hwnd, &wp) };
        }
    }

    /// **Other desktops**: the window's outer position and inner size, as the window gives them. While it is
    /// maximized only the flag changes, keeping the size it had before; minimized, nothing is recorded.
    #[cfg(not(windows))]
    mod platform {
        use super::*;
        use tauri::{PhysicalPosition, PhysicalSize};

        pub fn read<R: Runtime>(window: &WebviewWindow<R>, previous: Option<Geometry>) -> Option<Geometry> {
            if window.is_minimized().unwrap_or(false) {
                return None;
            }
            let maximized = window.is_maximized().unwrap_or(false);
            if maximized {
                if let Some(g) = previous {
                    return Some(Geometry { maximized: true, ..g });
                }
            }
            let (pos, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
            Some(Geometry { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized })
        }

        pub fn put_back<R: Runtime>(window: &WebviewWindow<R>, g: &Geometry) {
            let screens: Vec<(i32, i32, u32, u32)> = window
                .available_monitors()
                .unwrap_or_default()
                .iter()
                .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
                .collect();
            if on_a_screen(g, &screens) {
                let _ = window.set_position(PhysicalPosition::new(g.x, g.y));
            }
            let _ = window.set_size(PhysicalSize::new(g.width, g.height));
        }
    }
}

#[cfg(desktop)]
pub use desktop::{restore_and_track, start_writer};

#[cfg(test)]
mod tests {
    use super::*;

    fn g(x: i32, y: i32, width: u32, height: u32) -> Geometry {
        Geometry { x, y, width, height, maximized: false }
    }

    #[test]
    fn a_window_counts_as_on_a_screen_only_when_its_top_edge_shows() {
        let one = [(0, 0, 1920, 1080)];
        assert!(on_a_screen(&g(100, 100, 800, 600), &one));
        assert!(on_a_screen(&g(-700, 10, 800, 600), &one), "100px of its top edge still shows on the left");
        assert!(!on_a_screen(&g(-790, 10, 800, 600), &one), "only 10px of it would show");
        assert!(!on_a_screen(&g(2000, 100, 800, 600), &one), "right of the only screen");
        assert!(!on_a_screen(&g(100, 1080, 800, 600), &one), "below it");
        assert!(!on_a_screen(&g(100, -100, 800, 600), &one), "its top edge above the screen, even if the rest shows");
        // A second screen to the left, at a negative position, as Windows places one.
        let two = [(0, 0, 1920, 1080), (-1280, 0, 1280, 1024)];
        assert!(on_a_screen(&g(-1000, 50, 800, 600), &two));
        assert!(!on_a_screen(&g(-1000, 50, 800, 600), &one), "that screen unplugged");
    }

    #[test]
    fn geometry_is_saved_loaded_and_forgotten() {
        tauri::async_runtime::block_on(async {
            let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
            ensure_schema(&pool).await.unwrap();
            let key = "test-geometry-window";
            let saved = Geometry { x: -5, y: 20, width: 900, height: 700, maximized: true };
            {
                let mut store = store();
                store.saved.insert(key.into(), saved);
                store.dirty.insert(key.into());
            }
            flush_key(&pool, key).await;
            store().saved.remove(key);
            load(&pool).await;
            assert_eq!(store().saved.get(key).copied(), Some(saved));
            forget(&pool, key).await;
            assert!(store().saved.get(key).is_none());
            let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM window_geometry").fetch_one(&pool).await.unwrap();
            assert_eq!(rows, 0);
        });
    }
}
