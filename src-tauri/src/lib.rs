mod cmds;
mod covers;
mod db;
mod reco;
mod scan;
mod search;
mod text;

use notify::{RecursiveMode, Watcher};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub settings: Mutex<Value>,
    pub data_dir: PathBuf,
    pub portable: bool,
    pub scanning: Arc<AtomicBool>,
    pub pending_scan: Arc<Mutex<Option<Instant>>>,
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub http: reqwest::Client,
}

// ───────────── вспомогательные функции настроек/путей ─────────────

pub fn setting_str(v: &Value, key: &str) -> Option<String> {
    v.get(key)?.as_str().filter(|s| !s.is_empty()).map(|s| s.to_string())
}

pub fn music_folders(v: &Value) -> Vec<PathBuf> {
    v.get("musicFolders")
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(|s| s.as_str()).map(PathBuf::from).collect())
        .unwrap_or_default()
}

pub fn cache_dir(st: &AppState) -> PathBuf {
    let custom = setting_str(&st.settings.lock().unwrap(), "cacheDir");
    custom.map(PathBuf::from).unwrap_or_else(|| st.data_dir.join("cache"))
}

pub fn downloads_dir(app: &AppHandle, st: &AppState) -> PathBuf {
    let custom = setting_str(&st.settings.lock().unwrap(), "downloadsDir");
    custom.map(PathBuf::from).unwrap_or_else(|| {
        app.path()
            .audio_dir()
            .map(|p| p.join("Gramo"))
            .unwrap_or_else(|_| st.data_dir.join("downloads"))
    })
}

fn is_portable_exe() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let name = exe.file_name()?.to_string_lossy().to_lowercase();
    if name.contains("portable") {
        Some(exe.parent()?.join("GramoData"))
    } else {
        None
    }
}

fn resolve_data_dir(app: &AppHandle) -> (PathBuf, bool) {
    if let Some(d) = is_portable_exe() {
        return (d, true);
    }
    let default = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    if let Ok(s) = fs::read_to_string(default.join("bootstrap.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&s) {
            if let Some(d) = setting_str(&v, "dataDir") {
                return (PathBuf::from(d), false);
            }
        }
    }
    (default, false)
}

/// Разрешает WebView читать файлы из папок музыки, кэша и загрузок через asset:// протокол.
pub fn sync_scope(app: &AppHandle) {
    let st = app.state::<AppState>();
    let scope = app.asset_protocol_scope();
    let mut dirs = music_folders(&st.settings.lock().unwrap());
    let cache = cache_dir(&st);
    let dl = downloads_dir(app, &st);
    let _ = fs::create_dir_all(&cache);
    let _ = fs::create_dir_all(&dl);
    let pl = covers::playlist_covers_dir(&st);
    let _ = fs::create_dir_all(&pl);
    dirs.push(cache);
    dirs.push(dl);
    dirs.push(pl);
    for d in dirs {
        let _ = scope.allow_directory(&d, true);
    }
}

pub fn restart_watcher(app: &AppHandle) {
    let st = app.state::<AppState>();
    let folders = music_folders(&st.settings.lock().unwrap());
    let pending = st.pending_scan.clone();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            use notify::event::ModifyKind;
            use notify::EventKind::*;
            if matches!(ev.kind, Create(_) | Remove(_) | Modify(ModifyKind::Name(_)) | Modify(ModifyKind::Data(_))) {
                *pending.lock().unwrap() = Some(Instant::now());
            }
        }
    });
    let Ok(mut w) = watcher else { return };
    for f in folders {
        if f.exists() {
            let _ = w.watch(&f, RecursiveMode::Recursive);
        }
    }
    *st.watcher.lock().unwrap() = Some(w);
}

// ───────────── трей ─────────────

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        let _ = app.emit("window-visible", true);
    }
}

pub fn build_tray_menu(app: &AppHandle, lang: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let l: [&str; 5] = if lang == "en" {
        ["Play / Pause", "Next", "Previous", "Open Gramo", "Quit"]
    } else {
        ["Пуск / Пауза", "Следующий", "Предыдущий", "Открыть Gramo", "Выход"]
    };
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(app, "playpause", l[0], true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "next", l[1], true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "prev", l[2], true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "open", l[3], true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", l[4], true, None::<&str>)?)?;
    Ok(menu)
}

fn build_tray(app: &AppHandle, lang: &str) -> tauri::Result<()> {
    let menu = build_tray_menu(app, lang)?;
    let mut b = TrayIconBuilder::with_id("main")
        .tooltip("Gramo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            id => {
                let _ = app.emit("tray-action", id);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

// ───────────── запуск ─────────────

pub fn run() {
    // В portable-режиме (exe содержит "portable" в имени) всё, включая данные WebView2, лежит рядом с exe.
    if let Some(d) = is_portable_exe() {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", d.join("webview"));
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let (data_dir, portable) = resolve_data_dir(&handle);
            fs::create_dir_all(&data_dir)?;
            let settings: Value = fs::read_to_string(data_dir.join("settings.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| json!({}));
            let conn = db::open(&data_dir.join("library.db"))?;
            let http = reqwest::Client::builder()
                .user_agent("Gramo/1.0 (music player)")
                .timeout(Duration::from_secs(20))
                .build()?;
            let lang = setting_str(&settings, "language").unwrap_or_else(|| "ru".into());
            app.manage(AppState {
                db: Arc::new(Mutex::new(conn)),
                settings: Mutex::new(settings),
                data_dir,
                portable,
                scanning: Arc::new(AtomicBool::new(false)),
                pending_scan: Arc::new(Mutex::new(None)),
                watcher: Mutex::new(None),
                http,
            });

            sync_scope(&handle);
            build_tray(&handle, &lang)?;
            restart_watcher(&handle);

            // автообновление библиотеки: ждём 4 с тишины после изменений в папках
            let h = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(3));
                let st = h.state::<AppState>();
                let due = {
                    let mut p = st.pending_scan.lock().unwrap();
                    match *p {
                        Some(t) if t.elapsed() >= Duration::from_secs(4) => {
                            *p = None;
                            true
                        }
                        _ => false,
                    }
                };
                if due {
                    scan::start(h.clone());
                }
            });

            // стартовое сканирование и подрезка кэша в фоне
            scan::start(handle.clone());
            let h = handle.clone();
            std::thread::spawn(move || {
                let st = h.state::<AppState>();
                let limit = st
                    .settings
                    .lock()
                    .unwrap()
                    .get("cacheLimitMb")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(500);
                cmds::prune_cache(&cache_dir(&st), limit);
            });

            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                    let _ = app.emit("window-visible", false);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                let app = window.app_handle();
                let to_tray = app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .unwrap()
                    .get("closeToTray")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                if to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = app.emit("window-visible", false);
                }
            }
            tauri::WindowEvent::Resized(_) => {
                let minimized = window.is_minimized().unwrap_or(false);
                let _ = window.app_handle().emit("window-visible", !minimized);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            cmds::get_settings,
            cmds::save_settings,
            cmds::get_paths,
            cmds::set_data_dir,
            cmds::restart_app,
            cmds::set_tray_language,
            cmds::set_tray_tooltip,
            cmds::scan_library,
            cmds::is_scanning,
            cmds::list_tracks,
            cmds::set_favorite,
            cmds::add_remote_track,
            cmds::remove_track,
            cmds::list_playlists,
            cmds::create_playlist,
            cmds::rename_playlist,
            cmds::delete_playlist,
            cmds::list_groups,
            cmds::create_group,
            cmds::rename_group,
            cmds::delete_group,
            cmds::set_playlist_group,
            cmds::playlist_tracks,
            cmds::add_to_playlist,
            cmds::remove_from_playlist,
            cmds::get_cover,
            cmds::get_lyrics,
            cmds::http_get_cached,
            cmds::cache_size,
            cmds::clear_cache,
            cmds::prune_cache_cmd,
            cmds::download_track,
            cmds::add_tracks_to_playlist,
            search::search_library,
            covers::lookup_cover,
            covers::playlist_cover_preview,
            covers::playlist_cover_save,
            covers::playlist_cover_delete,
            covers::group_cover_save,
            covers::group_cover_delete,
            reco::record_play,
            reco::history_all,
            reco::history_clear_day,
            reco::history_clear_all,
            reco::similar_tracks,
            reco::recommendations,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gramo");
}
