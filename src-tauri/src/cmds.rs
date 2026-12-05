use crate::db::{self, NewTrack, Track, COLS};
use crate::{scan, AppState};
use futures_util::StreamExt;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::tag::ItemKey;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

type Res<T> = Result<T, String>;
fn e2s<E: ToString>(e: E) -> String {
    e.to_string()
}

// ───────────────────────── настройки и пути ─────────────────────────

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Res<Value> {
    Ok(state.settings.lock().unwrap().clone())
}

#[tauri::command]
pub async fn save_settings(app: AppHandle, state: State<'_, AppState>, settings: Value) -> Res<()> {
    let old = state.settings.lock().unwrap().clone();
    fs::write(
        state.data_dir.join("settings.json"),
        serde_json::to_vec_pretty(&settings).map_err(e2s)?,
    )
    .map_err(e2s)?;
    *state.settings.lock().unwrap() = settings.clone();

    let folders_changed = old.get("musicFolders") != settings.get("musicFolders");
    let paths_changed = old.get("cacheDir") != settings.get("cacheDir")
        || old.get("downloadsDir") != settings.get("downloadsDir");
    if folders_changed || paths_changed {
        crate::sync_scope(&app);
        crate::restart_watcher(&app);
        scan::start(app.clone());
    }
    Ok(())
}

#[tauri::command]
pub async fn get_paths(app: AppHandle, state: State<'_, AppState>) -> Res<Value> {
    Ok(json!({
        "dataDir": state.data_dir.to_string_lossy(),
        "cacheDir": crate::cache_dir(&state).to_string_lossy(),
        "downloadsDir": crate::downloads_dir(&app, &state).to_string_lossy(),
        "portable": state.portable,
    }))
}

/// Меняет папку данных: копирует БД и настройки и записывает bootstrap.json. Применяется после перезапуска.
#[tauri::command]
pub async fn set_data_dir(app: AppHandle, state: State<'_, AppState>, path: String) -> Res<()> {
    if state.portable {
        return Err("portable".into());
    }
    let new_dir = PathBuf::from(&path);
    fs::create_dir_all(&new_dir).map_err(e2s)?;
    if new_dir != state.data_dir && !new_dir.join("library.db").exists() {
        {
            let db = state.db.lock().unwrap();
            let _ = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
        }
        for f in ["library.db", "settings.json"] {
            let src = state.data_dir.join(f);
            if src.exists() {
                fs::copy(&src, new_dir.join(f)).map_err(e2s)?;
            }
        }
    }
    let default = app.path().app_data_dir().map_err(e2s)?;
    fs::create_dir_all(&default).map_err(e2s)?;
    fs::write(
        default.join("bootstrap.json"),
        serde_json::to_vec(&json!({ "dataDir": path })).map_err(e2s)?,
    )
    .map_err(e2s)
}

#[tauri::command]
pub async fn restart_app(app: AppHandle) -> Res<()> {
    app.restart()
}

#[tauri::command]
pub async fn set_tray_language(app: AppHandle, lang: String) -> Res<()> {
    if let Some(tray) = app.tray_by_id("main") {
        let menu = crate::build_tray_menu(&app, &lang).map_err(e2s)?;
        tray.set_menu(Some(menu)).map_err(e2s)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_tray_tooltip(app: AppHandle, text: String) -> Res<()> {
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_tooltip(Some(text)).map_err(e2s)?;
    }
    Ok(())
}

// ───────────────────────── библиотека ─────────────────────────

#[tauri::command]
pub async fn scan_library(app: AppHandle) -> Res<()> {
    scan::start(app);
    Ok(())
}

#[tauri::command]
pub async fn is_scanning(state: State<'_, AppState>) -> Res<bool> {
    Ok(state.scanning.load(std::sync::atomic::Ordering::SeqCst))
}

#[tauri::command]
pub async fn list_tracks(state: State<'_, AppState>) -> Res<Vec<Track>> {
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare(&format!(
            "SELECT {COLS} FROM tracks ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, title COLLATE NOCASE"
        ))
        .map_err(e2s)?;
    let rows = stmt.query_map([], db::row_to_track).map_err(e2s)?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

#[tauri::command]
pub async fn set_favorite(state: State<'_, AppState>, id: i64, favorite: bool) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE tracks SET favorite=?1 WHERE id=?2", params![favorite as i64, id])
        .map_err(e2s)?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMeta {
    pub source: String,
    pub remote_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover_url: Option<String>,
    pub genre: Option<String>,
    pub web_url: Option<String>,
}

#[tauri::command]
pub async fn add_remote_track(state: State<'_, AppState>, meta: RemoteMeta) -> Res<Track> {
    let db = state.db.lock().unwrap();
    let id = db::upsert(
        &db,
        &NewTrack {
            path: format!("{}:{}", meta.source, meta.remote_id),
            source: meta.source,
            remote_id: Some(meta.remote_id),
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            genre: meta.genre.unwrap_or_default(),
            duration_ms: meta.duration_ms,
            cover_url: meta.cover_url,
            web_url: meta.web_url,
            mtime: 0,
        },
    )
    .map_err(e2s)?;
    db::get_track(&db, id).map_err(e2s)
}

#[tauri::command]
pub async fn remove_track(state: State<'_, AppState>, id: i64) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM tracks WHERE id=?1 AND source<>'local'", [id])
        .map_err(e2s)?;
    Ok(())
}

// ───────────────────────── плейлисты ─────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    id: i64,
    name: String,
    count: i64,
    cover: Option<String>,
    cover_full: Option<String>,
    group_id: Option<i64>,
}

#[tauri::command]
pub async fn list_playlists(state: State<'_, AppState>) -> Res<Vec<Playlist>> {
    let dir = crate::covers::playlist_covers_dir(&state);
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare(
            "SELECT p.id,p.name,(SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id=p.id),p.cover,p.group_id
             FROM playlists p ORDER BY p.created_at, p.id",
        )
        .map_err(e2s)?;
    let rows = stmt
        .query_map([], |r| {
            let stem: Option<String> = r.get(3)?;
            Ok(Playlist {
                id: r.get(0)?,
                name: r.get(1)?,
                count: r.get(2)?,
                cover: stem.as_ref().map(|s| dir.join(format!("{s}_t.jpg")).to_string_lossy().to_string()),
                cover_full: stem.as_ref().map(|s| dir.join(format!("{s}.jpg")).to_string_lossy().to_string()),
                group_id: r.get(4)?,
            })
        })
        .map_err(e2s)?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

#[derive(Serialize)]
pub struct BulkResult {
    added: i64,
    skipped: i64,
}

/// Массовое добавление (до 100 треков за раз). Дубликаты пропускаются.
#[tauri::command]
pub async fn add_tracks_to_playlist(
    state: State<'_, AppState>,
    playlist_id: i64,
    track_ids: Vec<i64>,
) -> Res<BulkResult> {
    if track_ids.len() > 100 {
        return Err("max 100".into());
    }
    let db = state.db.lock().unwrap();
    let tx = db.unchecked_transaction().map_err(e2s)?;
    let (mut added, mut skipped) = (0i64, 0i64);
    for id in track_ids {
        let n = tx
            .execute(
                "INSERT OR IGNORE INTO playlist_tracks(playlist_id,track_id,position)
                 VALUES(?1,?2,(SELECT COALESCE(MAX(position),0)+1 FROM playlist_tracks WHERE playlist_id=?1))",
                params![playlist_id, id],
            )
            .map_err(e2s)?;
        if n > 0 {
            added += 1;
        } else {
            skipped += 1;
        }
    }
    tx.commit().map_err(e2s)?;
    Ok(BulkResult { added, skipped })
}

#[tauri::command]
pub async fn create_playlist(state: State<'_, AppState>, name: String) -> Res<i64> {
    let db = state.db.lock().unwrap();
    db.execute(
        "INSERT INTO playlists(name,created_at) VALUES(?1,?2)",
        params![name.trim(), db::now()],
    )
    .map_err(e2s)?;
    Ok(db.last_insert_rowid())
}

#[tauri::command]
pub async fn rename_playlist(state: State<'_, AppState>, id: i64, name: String) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE playlists SET name=?1 WHERE id=?2", params![name.trim(), id])
        .map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_playlist(state: State<'_, AppState>, id: i64) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM playlists WHERE id=?1", [id])
        .map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub async fn playlist_tracks(state: State<'_, AppState>, id: i64) -> Res<Vec<Track>> {
    let db = state.db.lock().unwrap();
    let cols = COLS
        .split(',')
        .map(|c| format!("t.{c}"))
        .collect::<Vec<_>>()
        .join(",");
    let mut stmt = db
        .prepare(&format!(
            "SELECT {cols} FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id
             WHERE pt.playlist_id=?1 ORDER BY pt.position"
        ))
        .map_err(e2s)?;
    let rows = stmt.query_map([id], db::row_to_track).map_err(e2s)?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

#[tauri::command]
pub async fn add_to_playlist(state: State<'_, AppState>, playlist_id: i64, track_id: i64) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute(
            "INSERT OR IGNORE INTO playlist_tracks(playlist_id,track_id,position)
             VALUES(?1,?2,(SELECT COALESCE(MAX(position),0)+1 FROM playlist_tracks WHERE playlist_id=?1))",
            params![playlist_id, track_id],
        )
        .map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub async fn remove_from_playlist(state: State<'_, AppState>, playlist_id: i64, track_id: i64) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute(
            "DELETE FROM playlist_tracks WHERE playlist_id=?1 AND track_id=?2",
            params![playlist_id, track_id],
        )
        .map_err(e2s)?;
    Ok(())
}

// ───────────────────────── обложки и тексты ─────────────────────────

const FOLDER_COVERS: &[&str] = &[
    "cover.jpg", "cover.jpeg", "cover.png", "folder.jpg", "folder.png", "front.jpg", "front.png",
    "album.jpg", "album.png", "Cover.jpg", "Folder.jpg",
];

fn cover_bytes(path: &Path) -> Option<Vec<u8>> {
    if let Ok(tf) = lofty::read_from_path(path) {
        if let Some(tag) = tf.primary_tag().or_else(|| tf.first_tag()) {
            let pic = tag
                .pictures()
                .iter()
                .find(|p| p.pic_type() == PictureType::CoverFront)
                .or_else(|| tag.pictures().first());
            if let Some(p) = pic {
                return Some(p.data().to_vec());
            }
        }
    }
    let dir = path.parent()?;
    for n in FOLDER_COVERS {
        if let Ok(b) = fs::read(dir.join(n)) {
            return Some(b);
        }
    }
    None
}

/// Возвращает путь к миниатюре обложки (512px JPEG) в кэше; создаёт её лениво.
#[tauri::command]
pub async fn get_cover(state: State<'_, AppState>, id: i64) -> Res<Option<String>> {
    let dir = crate::cache_dir(&state).join("covers");
    let out = dir.join(format!("{id}.jpg"));
    if out.exists() {
        return Ok(Some(out.to_string_lossy().to_string()));
    }
    let none_marker = dir.join(format!("{id}.none"));
    if none_marker.exists() {
        return Ok(None);
    }
    let path: Option<String> = {
        let db = state.db.lock().unwrap();
        db.query_row("SELECT path FROM tracks WHERE id=?1 AND source='local'", [id], |r| r.get(0))
            .ok()
    };
    let Some(path) = path else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || -> Option<String> {
        fs::create_dir_all(&dir).ok()?;
        let made = (|| -> Option<()> {
            let bytes = cover_bytes(Path::new(&path))?;
            let img = image::load_from_memory(&bytes).ok()?;
            let th = img.thumbnail(512, 512);
            image::DynamicImage::ImageRgb8(th.to_rgb8())
                .save_with_format(&out, image::ImageFormat::Jpeg)
                .ok()
        })();
        if made.is_some() {
            Some(out.to_string_lossy().to_string())
        } else {
            let _ = fs::write(&none_marker, b"");
            None
        }
    })
    .await
    .map_err(e2s)
}

#[tauri::command]
pub async fn get_lyrics(state: State<'_, AppState>, id: i64) -> Res<Option<String>> {
    let path: Option<String> = {
        let db = state.db.lock().unwrap();
        db.query_row("SELECT path FROM tracks WHERE id=?1 AND source='local'", [id], |r| r.get(0))
            .ok()
    };
    let Some(path) = path else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || -> Option<String> {
        if let Ok(tf) = lofty::read_from_path(&path) {
            for tag in tf.tags() {
                for item in tag.items() {
                    if matches!(item.key(), ItemKey::Lyrics) {
                        if let Some(t) = item.value().text() {
                            if !t.trim().is_empty() {
                                return Some(t.to_string());
                            }
                        }
                    }
                }
            }
        }
        fs::read_to_string(Path::new(&path).with_extension("lrc")).ok()
    })
    .await
    .map_err(e2s)
}

// ───────────────────────── сеть, кэш, загрузки ─────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResp {
    body: String,
    stale: bool,
}

/// GET с кэшем в SQLite. При ошибке сети отдаёт устаревший кэш (режим офлайн) или ошибку "offline: ...".
#[tauri::command]
pub async fn http_get_cached(
    state: State<'_, AppState>,
    url: String,
    headers: Option<HashMap<String, String>>,
    ttl_secs: Option<i64>,
) -> Res<HttpResp> {
    let ttl = ttl_secs.unwrap_or(600);
    let cached: Option<(String, i64)> = if ttl > 0 {
        let db = state.db.lock().unwrap();
        db.query_row("SELECT body,ts FROM search_cache WHERE key=?1", [&url], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .ok()
    } else {
        None
    };
    if let Some((b, ts)) = &cached {
        if db::now() - ts < ttl {
            return Ok(HttpResp { body: b.clone(), stale: false });
        }
    }
    let client = state.http.clone();
    let mut req = client.get(&url);
    for (k, v) in headers.unwrap_or_default() {
        req = req.header(k, v);
    }
    match req.send().await {
        Ok(r) => {
            if !r.status().is_success() {
                return Err(format!("http {}", r.status().as_u16()));
            }
            let body = r.text().await.map_err(|e| format!("offline: {e}"))?;
            if ttl > 0 {
                let db = state.db.lock().unwrap();
                let _ = db.execute(
                    "INSERT OR REPLACE INTO search_cache(key,body,ts) VALUES(?1,?2,?3)",
                    params![url, body, db::now()],
                );
            }
            Ok(HttpResp { body, stale: false })
        }
        Err(e) => match cached {
            Some((b, _)) => Ok(HttpResp { body: b, stale: true }),
            None => Err(format!("offline: {e}")),
        },
    }
}

fn dir_size(p: &Path) -> u64 {
    walkdir::WalkDir::new(p)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

#[tauri::command]
pub async fn cache_size(state: State<'_, AppState>) -> Res<u64> {
    let dir = crate::cache_dir(&state);
    tauri::async_runtime::spawn_blocking(move || dir_size(&dir)).await.map_err(e2s)
}

#[tauri::command]
pub async fn clear_cache(state: State<'_, AppState>) -> Res<()> {
    let cache = crate::cache_dir(&state);
    for d in ["covers", "covers_ext", "tmp"] {
        let _ = fs::remove_dir_all(cache.join(d));
    }
    let db = state.db.lock().unwrap();
    db.execute("DELETE FROM search_cache", []).map_err(e2s)?;
    db.execute("DELETE FROM kv WHERE key LIKE 'cover:%'", []).map_err(e2s)?;
    Ok(())
}

/// Удаляет самые старые обложки, пока кэш не уложится в лимит.
pub fn prune_cache(cache: &Path, limit_mb: u64) {
    let covers = cache.join("covers");
    let covers_ext = cache.join("covers_ext");
    let limit = limit_mb * 1024 * 1024;
    if dir_size(&covers) + dir_size(&covers_ext) <= limit {
        return;
    }
    let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = walkdir::WalkDir::new(&covers)
        .into_iter()
        .chain(walkdir::WalkDir::new(&covers_ext).into_iter())
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            Some((m.modified().ok()?, m.len(), e.path().to_path_buf()))
        })
        .collect();
    files.sort_by_key(|f| f.0);
    let mut size: u64 = files.iter().map(|f| f.1).sum();
    for (_, len, p) in files {
        if size <= limit {
            break;
        }
        if fs::remove_file(p).is_ok() {
            size = size.saturating_sub(len);
        }
    }
}

#[tauri::command]
pub async fn prune_cache_cmd(state: State<'_, AppState>, limit_mb: u64) -> Res<()> {
    let dir = crate::cache_dir(&state);
    tauri::async_runtime::spawn_blocking(move || prune_cache(&dir, limit_mb))
        .await
        .map_err(e2s)
}

fn sanitize(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let s = s.trim().trim_end_matches('.').to_string();
    if s.is_empty() { "track.mp3".into() } else { s }
}

#[tauri::command]
pub async fn download_track(
    app: AppHandle,
    state: State<'_, AppState>,
    key: String,
    url: String,
    filename: String,
    headers: Option<HashMap<String, String>>,
    meta: RemoteMeta,
) -> Res<Track> {
    let dir = crate::downloads_dir(&app, &state);
    fs::create_dir_all(&dir).map_err(e2s)?;
    crate::sync_scope(&app);

    let mut path = dir.join(sanitize(&filename));
    let mut n = 1;
    while path.exists() {
        let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let ext = path.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        path = dir.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }

    let client = state.http.clone();
    let mut req = client.get(&url);
    for (k, v) in headers.unwrap_or_default() {
        req = req.header(k, v);
    }
    let resp = req.send().await.map_err(|e| format!("offline: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("http {}", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(0);
    let tmp = path.with_extension("part");
    let mut file = fs::File::create(&tmp).map_err(e2s)?;
    let mut stream = resp.bytes_stream();
    let mut received: u64 = 0;
    let mut last = Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&tmp);
                return Err(format!("offline: {e}"));
            }
        };
        file.write_all(&chunk).map_err(e2s)?;
        received += chunk.len() as u64;
        if last.elapsed() > Duration::from_millis(250) {
            last = Instant::now();
            let _ = app.emit("download-progress", json!({ "key": key, "received": received, "total": total }));
        }
    }
    file.flush().map_err(e2s)?;
    drop(file);
    fs::rename(&tmp, &path).map_err(e2s)?;
    let _ = app.emit("download-progress", json!({ "key": key, "received": total, "total": total }));

    let mtime = fs::metadata(&path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let db = state.db.lock().unwrap();
    let id = db::upsert(
        &db,
        &NewTrack {
            path: path.to_string_lossy().to_string(),
            source: "local".into(),
            remote_id: None,
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            genre: meta.genre.unwrap_or_default(),
            duration_ms: meta.duration_ms,
            cover_url: meta.cover_url,
            web_url: meta.web_url,
            mtime,
        },
    )
    .map_err(e2s)?;
    db::get_track(&db, id).map_err(e2s)
}


// ───────────────────────── группы плейлистов ─────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistGroup {
    id: i64,
    name: String,
    count: i64,
    cover: Option<String>,
    cover_full: Option<String>,
}

#[tauri::command]
pub async fn list_groups(state: State<'_, AppState>) -> Res<Vec<PlaylistGroup>> {
    let dir = crate::covers::playlist_covers_dir(&state);
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare(
            "SELECT g.id,g.name,(SELECT COUNT(*) FROM playlists p WHERE p.group_id=g.id),g.cover
             FROM playlist_groups g ORDER BY g.created_at, g.id",
        )
        .map_err(e2s)?;
    let rows = stmt
        .query_map([], |r| {
            let stem: Option<String> = r.get(3)?;
            Ok(PlaylistGroup {
                id: r.get(0)?,
                name: r.get(1)?,
                count: r.get(2)?,
                cover: stem.as_ref().map(|s| dir.join(format!("{s}_t.jpg")).to_string_lossy().to_string()),
                cover_full: stem.as_ref().map(|s| dir.join(format!("{s}.jpg")).to_string_lossy().to_string()),
            })
        })
        .map_err(e2s)?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

#[tauri::command]
pub async fn create_group(state: State<'_, AppState>, name: String) -> Res<i64> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("empty name".into());
    }
    let db = state.db.lock().unwrap();
    db.execute(
        "INSERT INTO playlist_groups(name,created_at) VALUES(?1,?2)",
        params![name, db::now()],
    )
    .map_err(e2s)?;
    Ok(db.last_insert_rowid())
}

#[tauri::command]
pub async fn rename_group(state: State<'_, AppState>, id: i64, name: String) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE playlist_groups SET name=?1 WHERE id=?2", params![name.trim(), id])
        .map_err(e2s)?;
    Ok(())
}

/// Удаляет группу; плейлисты внутри не удаляются, а возвращаются на верхний уровень.
#[tauri::command]
pub async fn delete_group(state: State<'_, AppState>, id: i64) -> Res<()> {
    let dir = crate::covers::playlist_covers_dir(&state);
    let stem: Option<String> = {
        let db = state.db.lock().unwrap();
        let stem = db
            .query_row("SELECT cover FROM playlist_groups WHERE id=?1", [id], |r| r.get::<_, Option<String>>(0))
            .ok()
            .flatten();
        db.execute("UPDATE playlists SET group_id=NULL WHERE group_id=?1", [id]).map_err(e2s)?;
        db.execute("DELETE FROM playlist_groups WHERE id=?1", [id]).map_err(e2s)?;
        stem
    };
    if let Some(s) = stem {
        let _ = std::fs::remove_file(dir.join(format!("{s}.jpg")));
        let _ = std::fs::remove_file(dir.join(format!("{s}_t.jpg")));
    }
    Ok(())
}

#[tauri::command]
pub async fn set_playlist_group(state: State<'_, AppState>, playlist_id: i64, group_id: Option<i64>) -> Res<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE playlists SET group_id=?1 WHERE id=?2", params![group_id, playlist_id])
        .map_err(e2s)?;
    Ok(())
}
