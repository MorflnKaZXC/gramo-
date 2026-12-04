use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub path: String,
    pub source: String,
    pub remote_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover_url: Option<String>,
    pub favorite: bool,
    pub added_at: i64,
}

pub const COLS: &str =
    "id,path,source,remote_id,title,artist,album,duration_ms,cover_url,favorite,added_at";

pub fn row_to_track(r: &Row) -> rusqlite::Result<Track> {
    Ok(Track {
        id: r.get(0)?,
        path: r.get(1)?,
        source: r.get(2)?,
        remote_id: r.get(3)?,
        title: r.get(4)?,
        artist: r.get(5)?,
        album: r.get(6)?,
        duration_ms: r.get(7)?,
        cover_url: r.get(8)?,
        favorite: r.get::<_, i64>(9)? != 0,
        added_at: r.get(10)?,
    })
}

pub struct NewTrack {
    pub path: String,
    pub source: String,
    pub remote_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover_url: Option<String>,
    pub mtime: i64,
}

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS tracks(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL UNIQUE,
            source TEXT NOT NULL DEFAULT 'local',
            remote_id TEXT,
            title TEXT NOT NULL DEFAULT '',
            artist TEXT NOT NULL DEFAULT '',
            album TEXT NOT NULL DEFAULT '',
            duration_ms INTEGER NOT NULL DEFAULT 0,
            cover_url TEXT,
            favorite INTEGER NOT NULL DEFAULT 0,
            added_at INTEGER NOT NULL DEFAULT 0,
            mtime INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS idx_tracks_source ON tracks(source);
         CREATE TABLE IF NOT EXISTS playlists(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS playlist_tracks(
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(playlist_id, track_id)
         );
         CREATE TABLE IF NOT EXISTS search_cache(
            key TEXT PRIMARY KEY,
            body TEXT NOT NULL,
            ts INTEGER NOT NULL
         );",
    )?;
    conn.execute(
        "DELETE FROM search_cache WHERE ts < ?1",
        [now() - 7 * 24 * 3600],
    )?;
    Ok(conn)
}

pub fn upsert(conn: &Connection, t: &NewTrack) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO tracks(path,source,remote_id,title,artist,album,duration_ms,cover_url,mtime,added_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
         ON CONFLICT(path) DO UPDATE SET
            title=excluded.title, artist=excluded.artist, album=excluded.album,
            duration_ms=excluded.duration_ms, cover_url=excluded.cover_url, mtime=excluded.mtime",
        params![
            t.path,
            t.source,
            t.remote_id,
            t.title,
            t.artist,
            t.album,
            t.duration_ms,
            t.cover_url,
            t.mtime,
            now()
        ],
    )?;
    conn.query_row("SELECT id FROM tracks WHERE path=?1", [&t.path], |r| r.get(0))
}

pub fn get_track(conn: &Connection, id: i64) -> rusqlite::Result<Track> {
    conn.query_row(
        &format!("SELECT {COLS} FROM tracks WHERE id=?1"),
        [id],
        row_to_track,
    )
}
