//! История прослушиваний, автопродолжение (похожие треки) и рекомендации.
//! Профиль вкуса строится локально: жанры и исполнители с весами, скипы вычитаются, свежие прослушивания весомее.

use crate::db::{self, row_to_track, Track, COLS};
use crate::text::{self, Rng};
use crate::AppState;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use tauri::State;

type Res<T> = Result<T, String>;
fn e2s<E: ToString>(e: E) -> String {
    e.to_string()
}

// ───────────────────────── история ─────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayRec {
    pub track_id: Option<i64>,
    pub path: String,
    pub source: String,
    pub remote_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub duration_ms: i64,
    pub cover_url: Option<String>,
    pub web_url: Option<String>,
    pub listened_ms: i64,
    pub counted: bool,
    pub skipped: bool,
    pub day: String,
}

#[tauri::command]
pub async fn record_play(state: State<'_, AppState>, p: PlayRec) -> Res<()> {
    let db = state.db.lock().unwrap();
    let ts = db::now();
    db.execute(
        "INSERT INTO plays(track_id,path,source,remote_id,title,artist,album,genre,duration_ms,cover_url,web_url,ts,day,listened_ms,counted,skipped)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
        params![
            p.track_id,
            p.path,
            p.source,
            p.remote_id,
            p.title,
            p.artist,
            p.album,
            p.genre,
            p.duration_ms,
            p.cover_url,
            p.web_url,
            ts,
            p.day,
            p.listened_ms,
            p.counted as i64,
            p.skipped as i64
        ],
    )
    .map_err(e2s)?;
    if let Some(id) = p.track_id.filter(|i| *i > 0) {
        if p.counted {
            db.execute(
                "UPDATE tracks SET play_count=play_count+1,last_played=?1 WHERE id=?2",
                params![ts, id],
            )
            .map_err(e2s)?;
        } else if p.skipped {
            db.execute("UPDATE tracks SET skip_count=skip_count+1 WHERE id=?1", [id])
                .map_err(e2s)?;
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistEntry {
    id: i64,
    track_id: Option<i64>,
    path: String,
    source: String,
    remote_id: Option<String>,
    title: String,
    artist: String,
    album: String,
    genre: String,
    duration_ms: i64,
    cover_url: Option<String>,
    web_url: Option<String>,
    ts: i64,
    day: String,
}

#[tauri::command]
pub async fn history_all(state: State<'_, AppState>, limit: i64) -> Res<Vec<HistEntry>> {
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare(
            "SELECT id,track_id,path,source,remote_id,title,artist,album,genre,duration_ms,cover_url,web_url,ts,day
             FROM plays WHERE counted=1 ORDER BY ts DESC, id DESC LIMIT ?1",
        )
        .map_err(e2s)?;
    let rows = stmt
        .query_map([limit.clamp(1, 100000)], |r| {
            Ok(HistEntry {
                id: r.get(0)?,
                track_id: r.get(1)?,
                path: r.get(2)?,
                source: r.get(3)?,
                remote_id: r.get(4)?,
                title: r.get(5)?,
                artist: r.get(6)?,
                album: r.get(7)?,
                genre: r.get(8)?,
                duration_ms: r.get(9)?,
                cover_url: r.get(10)?,
                web_url: r.get(11)?,
                ts: r.get(12)?,
                day: r.get(13)?,
            })
        })
        .map_err(e2s)?;
    Ok(rows.filter_map(|x| x.ok()).collect())
}

fn resync_counters(db: &rusqlite::Connection) {
    let _ = db.execute(
        "UPDATE tracks SET
           play_count=(SELECT COUNT(*) FROM plays WHERE plays.track_id=tracks.id AND plays.counted=1),
           last_played=COALESCE((SELECT MAX(ts) FROM plays WHERE plays.track_id=tracks.id AND plays.counted=1),0),
           skip_count=(SELECT COUNT(*) FROM plays WHERE plays.track_id=tracks.id AND plays.skipped=1)",
        [],
    );
}

#[tauri::command]
pub async fn history_clear_day(state: State<'_, AppState>, day: String) -> Res<()> {
    let db = state.db.lock().unwrap();
    db.execute("DELETE FROM plays WHERE day=?1", [&day]).map_err(e2s)?;
    resync_counters(&db);
    Ok(())
}

#[tauri::command]
pub async fn history_clear_all(state: State<'_, AppState>) -> Res<()> {
    let db = state.db.lock().unwrap();
    db.execute("DELETE FROM plays", []).map_err(e2s)?;
    resync_counters(&db);
    Ok(())
}

// ───────────────────────── автопродолжение ─────────────────────────

#[derive(Deserialize)]
pub struct Seed {
    pub artist: String,
    pub genre: String,
    pub album: String,
}

/// Подбирает похожие треки из библиотеки по исполнителю, жанру и альбому последних прослушанных.
#[tauri::command]
pub async fn similar_tracks(
    state: State<'_, AppState>,
    seeds: Vec<Seed>,
    exclude: Vec<i64>,
    limit: usize,
) -> Res<Vec<Track>> {
    let mut aw: HashMap<String, f64> = HashMap::new();
    let mut gw: HashMap<String, f64> = HashMap::new();
    let mut lw: HashMap<String, f64> = HashMap::new();
    let mut w = 1.0;
    for s in &seeds {
        for (map, v) in [(&mut aw, &s.artist), (&mut gw, &s.genre), (&mut lw, &s.album)] {
            let n = text::norm(v);
            if !n.is_empty() {
                *map.entry(n).or_insert(0.0) += w;
            }
        }
        w *= 0.8;
    }
    if aw.is_empty() && gw.is_empty() {
        return Ok(vec![]);
    }
    let excl: HashSet<i64> = exclude.into_iter().collect();
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare(&format!("SELECT {COLS}, play_count FROM tracks"))
        .map_err(e2s)?;
    let rows = stmt
        .query_map([], |r| Ok((row_to_track(r)?, r.get::<_, i64>(13)?)))
        .map_err(e2s)?;
    let mut rng = Rng::from_time();
    let mut cand: Vec<(f64, Track)> = Vec::new();
    for row in rows.filter_map(|x| x.ok()) {
        let (t, pc) = row;
        if excl.contains(&t.id) {
            continue;
        }
        let a = aw.get(&text::norm(&t.artist)).copied().unwrap_or(0.0);
        let g = gw.get(&text::norm(&t.genre)).copied().unwrap_or(0.0);
        if a == 0.0 && g == 0.0 {
            continue;
        }
        let l = lw.get(&text::norm(&t.album)).copied().unwrap_or(0.0);
        let mut s = a * 3.0 + g * 2.0 + l;
        if pc == 0 {
            s += 0.3;
        }
        if t.favorite {
            s += 0.5;
        }
        s += rng.f() * 1.2;
        cand.push((s, t));
    }
    cand.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut per_artist: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();
    for (_, t) in cand {
        let n = per_artist.entry(text::norm(&t.artist)).or_insert(0);
        if *n >= 3 {
            continue;
        }
        *n += 1;
        out.push(t);
        if out.len() >= limit.clamp(1, 50) {
            break;
        }
    }
    rng.shuffle(&mut out);
    Ok(out)
}

// ───────────────────────── рекомендации ─────────────────────────

struct Row {
    t: Track,
    pc: i64,
    lp: i64,
    na: String,
    ng: String,
    aff: f64,
}

fn block(id: &str, kind: &str, param: Option<String>, rows: &[&Row]) -> Option<Value> {
    if rows.len() < 3 {
        return None;
    }
    Some(json!({
        "id": id,
        "kind": kind,
        "param": param,
        "tracks": rows.iter().map(|r| serde_json::to_value(&r.t).unwrap_or(Value::Null)).collect::<Vec<_>>(),
    }))
}

fn compute(db: &rusqlite::Connection, day: &str) -> Res<Value> {
    let now = db::now();
    let mut stmt = db
        .prepare(&format!("SELECT {COLS}, play_count, last_played FROM tracks"))
        .map_err(e2s)?;
    let mut rows: Vec<Row> = stmt
        .query_map([], |r| {
            Ok((row_to_track(r)?, r.get::<_, i64>(13)?, r.get::<_, i64>(14)?))
        })
        .map_err(e2s)?
        .filter_map(|x| x.ok())
        .map(|(t, pc, lp)| Row {
            na: text::norm(&t.artist),
            ng: text::norm(&t.genre),
            t,
            pc,
            lp,
            aff: 0.0,
        })
        .collect();

    // профиль вкуса: свежие прослушивания весомее (полураспад 21 день), скипы вычитают вес
    let mut aw: HashMap<String, f64> = HashMap::new();
    let mut gw: HashMap<String, f64> = HashMap::new();
    {
        let mut st = db
            .prepare("SELECT artist,genre,ts,counted,skipped FROM plays WHERE ts>?1")
            .map_err(e2s)?;
        let it = st
            .query_map([now - 120 * 86400], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })
            .map_err(e2s)?;
        for (artist, genre, ts, counted, skipped) in it.filter_map(|x| x.ok()) {
            let age = (now - ts).max(0) as f64 / 86400.0;
            let w = 0.5f64.powf(age / 21.0);
            let delta = if counted == 1 {
                1.0
            } else if skipped == 1 {
                -0.6
            } else {
                0.0
            };
            let a = text::norm(&artist);
            let g = text::norm(&genre);
            if !a.is_empty() {
                *aw.entry(a).or_insert(0.0) += delta * w;
            }
            if !g.is_empty() {
                *gw.entry(g).or_insert(0.0) += delta * w;
            }
        }
    }
    for r in rows.iter_mut() {
        r.aff = aw.get(&r.na).copied().unwrap_or(0.0) + 0.5 * gw.get(&r.ng).copied().unwrap_or(0.0);
    }

    let mut rng = Rng::from_str(day);
    let mut blocks: Vec<Value> = Vec::new();

    // Микс дня
    {
        let mut keyed: Vec<(f64, &Row)> = rows.iter().map(|r| (r.aff.max(-1.0) + rng.f() * 0.8, r)).collect();
        keyed.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut pick: Vec<&Row> = keyed.into_iter().take(30).map(|x| x.1).collect();
        rng.shuffle(&mut pick);
        if let Some(b) = block("daily", "daily", None, &pick) {
            blocks.push(b);
        }
    }

    // Больше от [исполнитель]
    {
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for r in &rows {
            if !r.na.is_empty() {
                *counts.entry(r.na.as_str()).or_insert(0) += 1;
            }
        }
        let top = aw
            .iter()
            .filter(|(k, v)| **v > 0.0 && counts.get(k.as_str()).copied().unwrap_or(0) >= 3)
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(k, _)| k.clone());
        if let Some(name) = top {
            let mut pick: Vec<&Row> = rows.iter().filter(|r| r.na == name).collect();
            rng.shuffle(&mut pick);
            pick.truncate(30);
            let display = pick.first().map(|r| r.t.artist.clone());
            if let Some(b) = block("artist", "artist", display, &pick) {
                blocks.push(b);
            }
        }
    }

    // Жанр [название]
    {
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for r in &rows {
            if !r.ng.is_empty() {
                *counts.entry(r.ng.as_str()).or_insert(0) += 1;
            }
        }
        let top = gw
            .iter()
            .filter(|(k, v)| **v > 0.0 && counts.get(k.as_str()).copied().unwrap_or(0) >= 5)
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(k, _)| k.clone());
        if let Some(name) = top {
            let mut pick: Vec<&Row> = rows.iter().filter(|r| r.ng == name).collect();
            pick.sort_by(|a, b| b.aff.partial_cmp(&a.aff).unwrap_or(std::cmp::Ordering::Equal));
            pick.truncate(30);
            rng.shuffle(&mut pick);
            let display = pick.first().map(|r| r.t.genre.clone());
            if let Some(b) = block("genre", "genre", display, &pick) {
                blocks.push(b);
            }
        }
    }

    // Давно не слушали
    {
        let mut pick: Vec<&Row> = rows
            .iter()
            .filter(|r| r.pc >= 1 && r.lp > 0 && now - r.lp > 30 * 86400)
            .collect();
        pick.sort_by(|a, b| b.pc.cmp(&a.pc));
        pick.truncate(30);
        if let Some(b) = block("forgotten", "forgotten", None, &pick) {
            blocks.push(b);
        }
    }

    // Новое для вас: ещё не слушали, но похоже на ваш вкус
    {
        let mut pick: Vec<&Row> = rows.iter().filter(|r| r.pc == 0).collect();
        pick.sort_by(|a, b| {
            b.aff
                .partial_cmp(&a.aff)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(b.t.added_at.cmp(&a.t.added_at))
        });
        pick.truncate(30);
        if let Some(b) = block("new", "new", None, &pick) {
            blocks.push(b);
        }
    }

    Ok(json!({ "blocks": blocks, "updatedAt": now }))
}

/// Рекомендации с кэшем: пересчитываются при смене дня, +5 прослушиваний или изменении библиотеки.
#[tauri::command]
pub async fn recommendations(state: State<'_, AppState>, day: String, force: bool) -> Res<Value> {
    let db = state.db.lock().unwrap();
    let plays: i64 = db
        .query_row("SELECT COUNT(*) FROM plays WHERE counted=1", [], |r| r.get(0))
        .unwrap_or(0);
    let tracks: i64 = db
        .query_row("SELECT COUNT(*) FROM tracks", [], |r| r.get(0))
        .unwrap_or(0);

    if !force {
        if let Ok(raw) = db.query_row("SELECT value FROM kv WHERE key='reco:v1'", [], |r| r.get::<_, String>(0)) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                let sig = &v["sig"];
                let same_day = sig["day"].as_str() == Some(day.as_str());
                let dp = (sig["plays"].as_i64().unwrap_or(-100) - plays).abs();
                let same_tracks = sig["tracks"].as_i64() == Some(tracks);
                if same_day && dp < 5 && same_tracks {
                    return Ok(v["body"].clone());
                }
            }
        }
    }

    let body = compute(&db, &day)?;
    let cached = json!({ "sig": { "day": day, "plays": plays, "tracks": tracks }, "body": body });
    let _ = db.execute(
        "INSERT OR REPLACE INTO kv(key,value,ts) VALUES('reco:v1',?1,?2)",
        params![cached.to_string(), db::now()],
    );
    Ok(body)
}
