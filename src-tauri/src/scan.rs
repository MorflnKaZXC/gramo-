use crate::db::{self, NewTrack};
use crate::AppState;
use lofty::config::ParseOptions;
use lofty::prelude::*;
use lofty::probe::Probe;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

pub const EXTS: &[&str] = &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"];

/// Запускает сканирование в фоновом потоке (если оно ещё не идёт).
pub fn start(app: AppHandle) {
    {
        let st = app.state::<AppState>();
        if st.scanning.swap(true, Ordering::SeqCst) {
            return;
        }
    }
    let _ = app.emit("scan-started", ());
    std::thread::spawn(move || {
        run(&app);
        app.state::<AppState>().scanning.store(false, Ordering::SeqCst);
        let _ = app.emit("scan-done", ());
    });
}

fn read_meta(p: &Path, mtime: i64) -> NewTrack {
    let mut t = NewTrack {
        path: p.to_string_lossy().to_string(),
        source: "local".into(),
        remote_id: None,
        title: p
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default(),
        artist: String::new(),
        album: String::new(),
        genre: String::new(),
        duration_ms: 0,
        cover_url: None,
        web_url: None,
        mtime,
    };
    let tagged = Probe::open(p)
        .ok()
        .map(|pr| pr.options(ParseOptions::new().read_cover_art(false)))
        .and_then(|pr| pr.guess_file_type().ok())
        .and_then(|pr| pr.read().ok());
    if let Some(tf) = tagged {
        t.duration_ms = tf.properties().duration().as_millis() as i64;
        if let Some(tag) = tf.primary_tag().or_else(|| tf.first_tag()) {
            if let Some(s) = tag.title() {
                if !s.trim().is_empty() {
                    t.title = s.trim().to_string();
                }
            }
            if let Some(s) = tag.artist() {
                t.artist = s.trim().to_string();
            }
            if let Some(s) = tag.album() {
                t.album = s.trim().to_string();
            }
            if let Some(s) = tag.genre() {
                t.genre = s.trim().to_string();
            }
        }
    }
    t
}

fn flush(app: &AppHandle, batch: &mut Vec<NewTrack>) {
    if batch.is_empty() {
        return;
    }
    let st = app.state::<AppState>();
    let db = st.db.lock().unwrap();
    if let Ok(tx) = db.unchecked_transaction() {
        for t in batch.iter() {
            let _ = db::upsert(&tx, t);
        }
        let _ = tx.commit();
    }
    batch.clear();
}

fn run(app: &AppHandle) {
    let st = app.state::<AppState>();
    let folders = crate::music_folders(&st.settings.lock().unwrap());
    let dl = crate::downloads_dir(app, &st);
    let mut roots: Vec<PathBuf> = folders;
    roots.push(dl);

    let existing: HashMap<String, i64> = {
        let db = st.db.lock().unwrap();
        let mut stmt = match db.prepare("SELECT path,mtime FROM tracks WHERE source='local'") {
            Ok(s) => s,
            Err(_) => return,
        };
        let m: HashMap<String, i64> = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default();
        m
    };

    // 1. обход файловой системы
    let mut files: Vec<(PathBuf, i64)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for root in &roots {
        if !root.exists() {
            continue;
        }
        for e in WalkDir::new(root).follow_links(true).into_iter().filter_map(|e| e.ok()) {
            if !e.file_type().is_file() {
                continue;
            }
            let p = e.path();
            let ext = p
                .extension()
                .and_then(|x| x.to_str())
                .map(|x| x.to_lowercase())
                .unwrap_or_default();
            if !EXTS.contains(&ext.as_str()) {
                continue;
            }
            let key = p.to_string_lossy().to_string();
            if !seen.insert(key) {
                continue;
            }
            let mtime = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            files.push((p.to_path_buf(), mtime));
        }
    }

    // 2. читаем теги только у новых/изменённых файлов (в нескольких потоках)
    let todo: Vec<(PathBuf, i64)> = files
        .iter()
        .filter(|(p, m)| existing.get(&p.to_string_lossy().to_string()) != Some(m))
        .cloned()
        .collect();
    let total = todo.len();
    let _ = app.emit("scan-progress", serde_json::json!({ "done": 0, "total": total }));

    if total > 0 {
        let todo = Arc::new(todo);
        let counter = Arc::new(AtomicUsize::new(0));
        let (tx, rx) = std::sync::mpsc::channel::<NewTrack>();
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2)
            .clamp(1, 3);
        let mut handles = Vec::new();
        for _ in 0..workers {
            let tx = tx.clone();
            let todo = todo.clone();
            let counter = counter.clone();
            handles.push(std::thread::spawn(move || loop {
                let i = counter.fetch_add(1, Ordering::SeqCst);
                if i >= todo.len() {
                    break;
                }
                let (p, m) = &todo[i];
                if tx.send(read_meta(p, *m)).is_err() {
                    break;
                }
            }));
        }
        drop(tx);
        let mut batch: Vec<NewTrack> = Vec::new();
        let mut done = 0usize;
        for t in rx {
            batch.push(t);
            done += 1;
            if batch.len() >= 100 {
                flush(app, &mut batch);
            }
            if done % 25 == 0 || done == total {
                let _ = app.emit("scan-progress", serde_json::json!({ "done": done, "total": total }));
            }
        }
        flush(app, &mut batch);
        for h in handles {
            let _ = h.join();
        }
    }

    // 3. удаляем из библиотеки файлы, которых больше нет (кроме корней, которые сейчас недоступны)
    let missing_roots: Vec<&PathBuf> = roots.iter().filter(|r| !r.exists()).collect();
    let db = st.db.lock().unwrap();
    let stale: Vec<i64> = {
        let mut stmt = match db.prepare("SELECT id,path FROM tracks WHERE source='local'") {
            Ok(s) => s,
            Err(_) => return,
        };
        let v: Vec<(i64, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default();
        v.into_iter()
            .filter(|(_, p)| {
                !seen.contains(p) && !missing_roots.iter().any(|r| Path::new(p).starts_with(r))
            })
            .map(|(id, _)| id)
            .collect()
    };
    for id in stale {
        let _ = db.execute("DELETE FROM tracks WHERE id=?1", [id]);
    }
}
