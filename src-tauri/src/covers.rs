//! Обложки из открытых источников (MusicBrainz + Cover Art Archive, iTunes, Deezer)
//! и аватарки плейлистов.

use crate::db;
use crate::text;
use crate::AppState;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

static MB_NEXT: Mutex<Option<Instant>> = Mutex::new(None);

/// MusicBrainz разрешает не чаще 1 запроса в секунду.
async fn mb_throttle() {
    let wait = {
        let mut g = MB_NEXT.lock().unwrap();
        let now = Instant::now();
        let slot = match *g {
            Some(t) if t > now => t,
            _ => now,
        };
        *g = Some(slot + Duration::from_millis(1100));
        slot.saturating_duration_since(now)
    };
    if !wait.is_zero() {
        tokio::time::sleep(wait).await;
    }
}

async fn fetch_json(client: &reqwest::Client, url: &str) -> Option<Value> {
    let r = client.get(url).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let t = r.text().await.ok()?;
    serde_json::from_str(&t).ok()
}

async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Option<Vec<u8>> {
    let r = client.get(url).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    if r.content_length().unwrap_or(0) > 15 * 1024 * 1024 {
        return None;
    }
    let b = r.bytes().await.ok()?;
    if b.len() < 500 {
        return None;
    }
    Some(b.to_vec())
}

fn save_square_jpeg(bytes: &[u8], out: &Path, max_side: u32) -> bool {
    let Ok(img) = image::load_from_memory(bytes) else { return false };
    let th = img.thumbnail(max_side, max_side);
    image::DynamicImage::ImageRgb8(th.to_rgb8())
        .save_with_format(out, image::ImageFormat::Jpeg)
        .is_ok()
}

fn esc(s: &str) -> String {
    s.replace('"', " ").replace('\\', " ")
}

async fn from_musicbrainz(client: &reqwest::Client, artist: &str, title: &str) -> Option<Vec<u8>> {
    mb_throttle().await;
    let q = format!("recording:\"{}\" AND artist:\"{}\"", esc(title), esc(artist));
    let url = format!(
        "https://musicbrainz.org/ws/2/recording/?query={}&fmt=json&limit=5",
        text::urlenc(&q)
    );
    let v = fetch_json(client, &url).await?;
    let recs = v["recordings"].as_array()?.clone();
    for rec in recs {
        let rt = rec["title"].as_str().unwrap_or("");
        let artist_ok = rec["artist-credit"]
            .as_array()
            .map(|a| a.iter().any(|c| text::similarity(artist, c["name"].as_str().unwrap_or("")) >= 0.8))
            .unwrap_or(false);
        if !artist_ok || text::similarity(title, rt) < 0.8 {
            continue;
        }
        if let Some(rels) = rec["releases"].as_array() {
            for rel in rels.iter().take(3) {
                if let Some(id) = rel["id"].as_str() {
                    let url = format!("https://coverartarchive.org/release/{id}/front-500");
                    if let Some(b) = fetch_bytes(client, &url).await {
                        return Some(b);
                    }
                }
            }
        }
    }
    None
}

async fn from_itunes(client: &reqwest::Client, artist: &str, title: &str) -> Option<Vec<u8>> {
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=6",
        text::urlenc(&format!("{artist} {title}"))
    );
    let v = fetch_json(client, &url).await?;
    let results = v["results"].as_array()?.clone();
    for r in results {
        let ca = r["artistName"].as_str().unwrap_or("");
        let ct = r["trackName"].as_str().unwrap_or("");
        if !text::matches_pair(artist, title, ca, ct) {
            continue;
        }
        if let Some(art) = r["artworkUrl100"].as_str() {
            let big = art.replace("100x100bb", "600x600bb");
            if let Some(b) = fetch_bytes(client, &big).await {
                return Some(b);
            }
        }
    }
    None
}

async fn from_deezer(client: &reqwest::Client, artist: &str, title: &str) -> Option<Vec<u8>> {
    let q = format!("artist:\"{}\" track:\"{}\"", esc(artist), esc(title));
    let url = format!("https://api.deezer.com/search?q={}&limit=6", text::urlenc(&q));
    let v = fetch_json(client, &url).await?;
    let data = v["data"].as_array()?.clone();
    for r in data {
        let ct = r["title"].as_str().unwrap_or("");
        let ca = r["artist"]["name"].as_str().unwrap_or("");
        if !text::matches_pair(artist, title, ca, ct) {
            continue;
        }
        let cover = r["album"]["cover_xl"]
            .as_str()
            .or_else(|| r["album"]["cover_big"].as_str());
        if let Some(c) = cover {
            if let Some(b) = fetch_bytes(client, c).await {
                return Some(b);
            }
        }
    }
    None
}

/// Ищет обложку по исполнителю и названию, проверяя совпадение, и кэширует результат на диск.
/// Порядок: MusicBrainz + Cover Art Archive → iTunes → Deezer.
#[tauri::command]
pub async fn lookup_cover(
    state: State<'_, AppState>,
    artist: String,
    title: String,
    album: String,
) -> Result<Option<String>, String> {
    let _ = album;
    let a = text::norm(&artist);
    let t = text::norm(&title);
    if a.is_empty() || t.is_empty() {
        return Ok(None);
    }
    let key = format!("cover:{}", text::fnv(&format!("{a}|{t}")));
    {
        let db = state.db.lock().unwrap();
        if let Ok((v, ts)) = db.query_row("SELECT value,ts FROM kv WHERE key=?1", [&key], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        }) {
            if !v.is_empty() && Path::new(&v).exists() {
                return Ok(Some(v));
            }
            if v.is_empty() && db::now() - ts < 7 * 86400 {
                return Ok(None);
            }
        }
    }
    let dir = crate::cache_dir(&state).join("covers_ext");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let out = dir.join(format!("{}.jpg", text::fnv(&key)));
    let client = state.http.clone();

    let mut bytes = from_musicbrainz(&client, &artist, &title).await;
    if bytes.is_none() {
        bytes = from_itunes(&client, &artist, &title).await;
    }
    if bytes.is_none() {
        bytes = from_deezer(&client, &artist, &title).await;
    }
    let ok = match bytes {
        Some(b) => {
            let out2 = out.clone();
            tauri::async_runtime::spawn_blocking(move || save_square_jpeg(&b, &out2, 512))
                .await
                .unwrap_or(false)
        }
        None => false,
    };
    let value = if ok { out.to_string_lossy().to_string() } else { String::new() };
    {
        let db = state.db.lock().unwrap();
        let _ = db.execute(
            "INSERT OR REPLACE INTO kv(key,value,ts) VALUES(?1,?2,?3)",
            rusqlite::params![key, value, db::now()],
        );
    }
    Ok(if ok { Some(value) } else { None })
}

// ───────────────────────── аватарки плейлистов ─────────────────────────

pub fn playlist_covers_dir(state: &AppState) -> PathBuf {
    state.data_dir.join("playlist_covers")
}

/// Обрезает по центру до квадрата, при размере > 2048 уменьшает, делает оптимизированную копию (≤1024 px).
/// Возвращает путь к временному файлу для превью. Оригинал не сохраняется.
#[tauri::command]
pub async fn playlist_cover_preview(state: State<'_, AppState>, src: String) -> Result<String, String> {
    let tmp_dir = crate::cache_dir(&state).join("tmp");
    fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let p = Path::new(&src);
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();
        if !["png", "jpg", "jpeg", "webp"].contains(&ext.as_str()) {
            return Err("unsupported".into());
        }
        let meta = fs::metadata(p).map_err(|e| e.to_string())?;
        if meta.len() > 60 * 1024 * 1024 {
            return Err("too_large".into());
        }
        let bytes = fs::read(p).map_err(|e| e.to_string())?;
        let img = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
        drop(bytes);
        let (w, h) = (img.width(), img.height());
        let side = w.min(h);
        let mut sq = img.crop_imm((w - side) / 2, (h - side) / 2, side, side);
        if side > 2048 {
            sq = sq.resize_exact(2048, 2048, image::imageops::FilterType::Lanczos3);
        }
        let opt = if sq.width() > 1024 {
            sq.resize_exact(1024, 1024, image::imageops::FilterType::Lanczos3)
        } else {
            sq
        };
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let out = tmp_dir.join(format!("plcover_{stamp}.jpg"));
        image::DynamicImage::ImageRgb8(opt.to_rgb8())
            .save_with_format(&out, image::ImageFormat::Jpeg)
            .map_err(|e| e.to_string())?;
        Ok(out.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn remove_playlist_files(dir: &Path, stem: &str) {
    let _ = fs::remove_file(dir.join(format!("{stem}.jpg")));
    let _ = fs::remove_file(dir.join(format!("{stem}_t.jpg")));
}

async fn save_cover_for(state: &State<'_, AppState>, table: &'static str, id: i64, tmp: String) -> Result<(), String> {
    let dir = playlist_covers_dir(state);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let prefix = if table == "playlist_groups" { "g" } else { "" };
    let stem = format!("{prefix}{id}_{}", db::now());
    let tmp_path = PathBuf::from(&tmp);
    let dir2 = dir.clone();
    let stem2 = stem.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let bytes = fs::read(&tmp_path).map_err(|e| e.to_string())?;
        fs::write(dir2.join(format!("{stem2}.jpg")), &bytes).map_err(|e| e.to_string())?;
        if !save_square_jpeg(&bytes, &dir2.join(format!("{stem2}_t.jpg")), 256) {
            return Err("thumb".into());
        }
        let _ = fs::remove_file(&tmp_path);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;

    let old: Option<String> = {
        let db = state.db.lock().unwrap();
        let old = db
            .query_row(&format!("SELECT cover FROM {table} WHERE id=?1"), [id], |r| r.get::<_, Option<String>>(0))
            .ok()
            .flatten();
        db.execute(&format!("UPDATE {table} SET cover=?1 WHERE id=?2"), rusqlite::params![stem, id])
            .map_err(|e| e.to_string())?;
        old
    };
    if let Some(o) = old {
        remove_playlist_files(&dir, &o);
    }
    Ok(())
}

async fn delete_cover_for(state: &State<'_, AppState>, table: &'static str, id: i64) -> Result<(), String> {
    let dir = playlist_covers_dir(state);
    let old: Option<String> = {
        let db = state.db.lock().unwrap();
        let old = db
            .query_row(&format!("SELECT cover FROM {table} WHERE id=?1"), [id], |r| r.get::<_, Option<String>>(0))
            .ok()
            .flatten();
        db.execute(&format!("UPDATE {table} SET cover=NULL WHERE id=?1"), [id])
            .map_err(|e| e.to_string())?;
        old
    };
    if let Some(o) = old {
        remove_playlist_files(&dir, &o);
    }
    Ok(())
}

/// Сохраняет аватарку: оптимизированная копия + миниатюра 256 px; старые файлы удаляются.
#[tauri::command]
pub async fn playlist_cover_save(state: State<'_, AppState>, id: i64, tmp: String) -> Result<(), String> {
    save_cover_for(&state, "playlists", id, tmp).await
}

#[tauri::command]
pub async fn playlist_cover_delete(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    delete_cover_for(&state, "playlists", id).await
}

#[tauri::command]
pub async fn group_cover_save(state: State<'_, AppState>, id: i64, tmp: String) -> Result<(), String> {
    save_cover_for(&state, "playlist_groups", id, tmp).await
}

#[tauri::command]
pub async fn group_cover_delete(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    delete_cover_for(&state, "playlist_groups", id).await
}
