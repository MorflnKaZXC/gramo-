//! Локальный поиск: SQLite FTS5 (префиксы), нормализация ё/е/регистра/транслит,
//! исправление опечаток по словарю индекса и ранжирование.

use crate::db::{self, Track, COLS};
use crate::text;
use crate::AppState;
use rusqlite::Connection;
use std::collections::HashSet;
use tauri::State;

fn match_expr(tokens: &[String]) -> String {
    let mut groups: Vec<String> = Vec::new();
    for t in tokens {
        let tr = text::translit(t);
        let mut alts = vec![t.clone()];
        if tr != *t {
            alts.push(tr);
        }
        let parts: Vec<String> = alts.iter().map(|a| format!("\"{a}\"*")).collect();
        groups.push(format!("({})", parts.join(" OR ")));
    }
    groups.join(" AND ")
}

fn fts_ids(db: &Connection, tokens: &[String], limit: i64) -> Vec<i64> {
    if tokens.is_empty() {
        return vec![];
    }
    let expr = match_expr(tokens);
    let mut stmt = match db.prepare("SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?1 ORDER BY rank LIMIT ?2") {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let rows = match stmt.query_map(rusqlite::params![expr, limit], |r| r.get::<_, i64>(0)) {
        Ok(r) => r,
        Err(_) => return vec![],
    };
    let v: Vec<i64> = rows.filter_map(|x| x.ok()).collect();
    v
}

fn prefix_exists(db: &Connection, tok: &str) -> bool {
    let mut hi = tok.to_string();
    hi.push('\u{10FFFF}');
    db.query_row(
        "SELECT 1 FROM tracks_vocab WHERE term>=?1 AND term<?2 LIMIT 1",
        rusqlite::params![tok, hi],
        |_| Ok(()),
    )
    .is_ok()
}

/// Подменяет слова с опечатками на ближайшие термины из индекса (расстояние Левенштейна 1–2).
fn fix_tokens(db: &Connection, tokens: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut vocab: Option<Vec<(String, i64)>> = None;
    for t in tokens {
        let len = t.chars().count();
        if len < 3 || prefix_exists(db, t) || prefix_exists(db, &text::translit(t)) {
            out.push(t.clone());
            continue;
        }
        if vocab.is_none() {
            let mut v = Vec::new();
            if let Ok(mut stmt) = db.prepare("SELECT term,doc FROM tracks_vocab") {
                if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
                    v = rows.filter_map(|x| x.ok()).collect();
                }
            }
            vocab = Some(v);
        }
        let max_d = if len <= 4 { 1 } else { 2 };
        let mut best: Option<(usize, i64, &String)> = None;
        for (term, doc) in vocab.as_ref().unwrap() {
            let lt = term.chars().count();
            if lt.abs_diff(len) > max_d {
                continue;
            }
            let d = text::levenshtein(t, term);
            if d == 0 || d > max_d {
                continue;
            }
            let better = match best {
                None => true,
                Some((bd, bdoc, _)) => d < bd || (d == bd && *doc > bdoc),
            };
            if better {
                best = Some((d, *doc, term));
            }
        }
        out.push(best.map(|b| b.2.clone()).unwrap_or_else(|| t.clone()));
    }
    out
}

fn contains_all(hay: &str, toks: &[String]) -> bool {
    let th = text::translit(hay);
    toks.iter().all(|t| {
        let tt = text::translit(t);
        hay.contains(t.as_str()) || th.contains(tt.as_str())
    })
}

fn score(t: &Track, q: &str, toks: &[String], extra: (i64, i64)) -> f64 {
    let tt = text::norm(&t.title);
    let ta = text::norm(&t.artist);
    let tl = text::norm(&t.album);
    let tg = text::norm(&t.genre);
    let tq = text::translit(q);
    let eq = |f: &str| f == q || text::translit(f) == tq;
    let sw = |f: &str| f.starts_with(q) || text::translit(f).starts_with(&tq);
    let mut s = if eq(&tt) {
        100.0
    } else if eq(&ta) {
        90.0
    } else if eq(&tl) {
        85.0
    } else if sw(&tt) {
        80.0
    } else if sw(&ta) {
        70.0
    } else if contains_all(&tt, toks) {
        60.0
    } else if contains_all(&format!("{tt} {ta}"), toks) {
        55.0
    } else if contains_all(&format!("{tt} {ta} {tl} {tg}"), toks) {
        40.0
    } else {
        20.0
    };
    // популярность: прослушивания и избранное
    s += ((1.0 + extra.0 as f64).ln() * 2.0).min(10.0);
    if t.favorite {
        s += 3.0;
    }
    s
}

#[tauri::command]
pub async fn search_library(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<Track>, String> {
    let q = text::norm(&query);
    let toks = text::tokens(&query);
    if toks.is_empty() {
        return Ok(vec![]);
    }
    let limit = limit.unwrap_or(300).min(1000);
    let db = state.db.lock().unwrap();

    let mut ids = fts_ids(&db, &toks, 600);
    let mut used = toks.clone();
    if ids.len() < 8 {
        let fixed = fix_tokens(&db, &toks);
        if fixed != toks {
            let more = fts_ids(&db, &fixed, 600);
            let seen: HashSet<i64> = ids.iter().cloned().collect();
            ids.extend(more.into_iter().filter(|i| !seen.contains(i)));
            used = fixed;
        }
    }

    let mut scored: Vec<(f64, Track)> = Vec::with_capacity(ids.len());
    let sql = format!("SELECT {COLS}, play_count, skip_count FROM tracks WHERE id=?1");
    let mut stmt = db.prepare(&sql).map_err(|e| e.to_string())?;
    let q_used = used.join(" ");
    for id in ids {
        if let Ok((t, pc, sc)) = stmt.query_row([id], |r| {
            Ok((db::row_to_track(r)?, r.get::<_, i64>(13)?, r.get::<_, i64>(14)?))
        }) {
            let base = score(&t, &q, &toks, (pc, sc));
            // слова после исправления опечаток дают чуть меньше, чем точный ввод
            let s = if q_used != q { base.max(score(&t, &q_used, &used, (pc, sc)) - 5.0) } else { base };
            scored.push((s, t));
        }
    }
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(scored.into_iter().take(limit).map(|x| x.1).collect())
}
