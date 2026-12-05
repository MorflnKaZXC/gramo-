use crate::text;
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
    pub genre: String,
    pub web_url: Option<String>,
}

pub const COLS: &str =
    "id,path,source,remote_id,title,artist,album,duration_ms,cover_url,favorite,added_at,genre,web_url";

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
        genre: r.get(11)?,
        web_url: r.get(12)?,
    })
}

pub struct NewTrack {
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
    pub mtime: i64,
}

// ───────────────────────── миграции ─────────────────────────
//
//  v1  исходная схема (tracks, playlists, playlist_tracks, search_cache) — идемпотентно, данные не трогаются
//  v2  tracks: genre, web_url, play_count, skip_count, last_played; FTS5 (tracks_fts + tracks_vocab); kv;
//      принудительный пересмотр тегов (mtime=0), чтобы подтянуть жанры
//  v3  playlists: cover (аватарка)
//  v4  plays (история прослушиваний и скипов) + индексы
//  v5  индексы по artist/genre для рекомендаций и автопродолжения

pub const SCHEMA_VERSION: i64 = 5;

fn has_column(conn: &Connection, table: &str, col: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(|x| x.ok())
        .collect();
    Ok(names.iter().any(|n| n == col))
}

fn add_column(conn: &Connection, table: &str, col: &str, ddl: &str) -> rusqlite::Result<()> {
    if !has_column(conn, table, col)? {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {ddl};"))?;
    }
    Ok(())
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let mut reindex = false;

    if v < 1 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS tracks(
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
             );
             PRAGMA user_version=1;",
        )?;
    }

    if v < 2 {
        let tx = conn.unchecked_transaction()?;
        add_column(&tx, "tracks", "genre", "TEXT NOT NULL DEFAULT ''")?;
        add_column(&tx, "tracks", "web_url", "TEXT")?;
        add_column(&tx, "tracks", "play_count", "INTEGER NOT NULL DEFAULT 0")?;
        add_column(&tx, "tracks", "skip_count", "INTEGER NOT NULL DEFAULT 0")?;
        add_column(&tx, "tracks", "last_played", "INTEGER NOT NULL DEFAULT 0")?;
        tx.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(text, tokenize='unicode61', prefix='2 3');
             CREATE VIRTUAL TABLE IF NOT EXISTS tracks_vocab USING fts5vocab(tracks_fts, 'row');
             CREATE TRIGGER IF NOT EXISTS tracks_fts_del AFTER DELETE ON tracks
               BEGIN DELETE FROM tracks_fts WHERE rowid=old.id; END;
             CREATE TABLE IF NOT EXISTS kv(
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                ts INTEGER NOT NULL
             );
             UPDATE tracks SET mtime=0 WHERE source='local';
             PRAGMA user_version=2;",
        )?;
        tx.commit()?;
        reindex = true;
    }

    if v < 3 {
        let tx = conn.unchecked_transaction()?;
        add_column(&tx, "playlists", "cover", "TEXT")?;
        tx.execute_batch("PRAGMA user_version=3;")?;
        tx.commit()?;
    }

    if v < 4 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS plays(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id INTEGER,
                path TEXT NOT NULL,
                source TEXT NOT NULL,
                remote_id TEXT,
                title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '',
                album TEXT NOT NULL DEFAULT '',
                genre TEXT NOT NULL DEFAULT '',
                duration_ms INTEGER NOT NULL DEFAULT 0,
                cover_url TEXT,
                web_url TEXT,
                ts INTEGER NOT NULL,
                day TEXT NOT NULL,
                listened_ms INTEGER NOT NULL DEFAULT 0,
                counted INTEGER NOT NULL DEFAULT 1,
                skipped INTEGER NOT NULL DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS idx_plays_day ON plays(day, ts);
             CREATE INDEX IF NOT EXISTS idx_plays_ts ON plays(ts);
             PRAGMA user_version=4;",
        )?;
        tx.commit()?;
    }

    if v < 5 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist COLLATE NOCASE);
             CREATE INDEX IF NOT EXISTS idx_tracks_genre ON tracks(genre COLLATE NOCASE);
             PRAGMA user_version=5;",
        )?;
        tx.commit()?;
    }

    if v < 6 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS playlist_groups(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                cover TEXT,
                created_at INTEGER NOT NULL DEFAULT 0
             );",
        )?;
        add_column(&tx, "playlists", "group_id", "INTEGER")?;
        tx.execute_batch("PRAGMA user_version=6;")?;
        tx.commit()?;
    }

    if reindex {
        reindex_all(conn)?;
    }
    Ok(())
}

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;",
    )?;
    migrate(&conn)?;
    conn.execute(
        "DELETE FROM search_cache WHERE ts < ?1",
        [now() - 7 * 24 * 3600],
    )?;
    Ok(conn)
}

// ───────────────────────── FTS ─────────────────────────

pub fn index_track(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    let (title, artist, album, genre): (String, String, String, String) = conn.query_row(
        "SELECT title,artist,album,genre FROM tracks WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    conn.execute("DELETE FROM tracks_fts WHERE rowid=?1", [id])?;
    conn.execute(
        "INSERT INTO tracks_fts(rowid,text) VALUES(?1,?2)",
        params![id, text::search_text(&title, &artist, &album, &genre)],
    )?;
    Ok(())
}

pub fn reindex_all(conn: &Connection) -> rusqlite::Result<()> {
    let rows: Vec<(i64, String, String, String, String)> = {
        let mut stmt = conn.prepare("SELECT id,title,artist,album,genre FROM tracks")?;
        let v: Vec<_> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
            .filter_map(|x| x.ok())
            .collect();
        v
    };
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM tracks_fts", [])?;
    for (id, t, a, al, g) in rows {
        tx.execute(
            "INSERT INTO tracks_fts(rowid,text) VALUES(?1,?2)",
            params![id, text::search_text(&t, &a, &al, &g)],
        )?;
    }
    tx.commit()
}

pub fn upsert(conn: &Connection, t: &NewTrack) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO tracks(path,source,remote_id,title,artist,album,genre,duration_ms,cover_url,web_url,mtime,added_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
         ON CONFLICT(path) DO UPDATE SET
            title=excluded.title, artist=excluded.artist, album=excluded.album, genre=excluded.genre,
            duration_ms=excluded.duration_ms,
            cover_url=COALESCE(excluded.cover_url, tracks.cover_url),
            web_url=COALESCE(excluded.web_url, tracks.web_url),
            mtime=excluded.mtime",
        params![
            t.path,
            t.source,
            t.remote_id,
            t.title,
            t.artist,
            t.album,
            t.genre,
            t.duration_ms,
            t.cover_url,
            t.web_url,
            t.mtime,
            now()
        ],
    )?;
    let id: i64 = conn.query_row("SELECT id FROM tracks WHERE path=?1", [&t.path], |r| r.get(0))?;
    index_track(conn, id)?;
    Ok(id)
}

pub fn get_track(conn: &Connection, id: i64) -> rusqlite::Result<Track> {
    conn.query_row(
        &format!("SELECT {COLS} FROM tracks WHERE id=?1"),
        [id],
        row_to_track,
    )
}
