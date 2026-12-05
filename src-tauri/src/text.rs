//! Нормализация текста: регистр, ё/е, диакритика, транслит, расстояние Левенштейна.

pub fn norm(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = true;
    for c in s.chars().flat_map(|c| c.to_lowercase()) {
        let mapped: Option<&str> = match c {
            'ё' => Some("е"),
            'é' | 'è' | 'ê' | 'ë' | 'ē' => Some("e"),
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' => Some("a"),
            'í' | 'ì' | 'î' | 'ï' | 'ī' => Some("i"),
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' => Some("o"),
            'ú' | 'ù' | 'û' | 'ü' | 'ū' => Some("u"),
            'ñ' | 'ń' => Some("n"),
            'ç' | 'ć' | 'č' => Some("c"),
            'š' | 'ś' => Some("s"),
            'ž' | 'ź' | 'ż' => Some("z"),
            'ß' => Some("ss"),
            _ => None,
        };
        if let Some(m) = mapped {
            out.push_str(m);
            last_space = false;
        } else if c.is_alphanumeric() {
            out.push(c);
            last_space = false;
        } else if !last_space {
            out.push(' ');
            last_space = true;
        }
    }
    out.trim().to_string()
}

pub fn translit(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 4);
    for c in s.chars() {
        let r: &str = match c {
            'а' => "a",
            'б' => "b",
            'в' => "v",
            'г' => "g",
            'д' => "d",
            'е' | 'э' => "e",
            'ж' => "zh",
            'з' => "z",
            'и' => "i",
            'й' => "y",
            'к' => "k",
            'л' => "l",
            'м' => "m",
            'н' => "n",
            'о' => "o",
            'п' => "p",
            'р' => "r",
            'с' => "s",
            'т' => "t",
            'у' => "u",
            'ф' => "f",
            'х' => "kh",
            'ц' => "ts",
            'ч' => "ch",
            'ш' => "sh",
            'щ' => "shch",
            'ъ' | 'ь' => "",
            'ы' => "y",
            'ю' => "yu",
            'я' => "ya",
            'і' => "i",
            'ї' => "yi",
            'є' => "ye",
            _ => {
                out.push(c);
                continue;
            }
        };
        out.push_str(r);
    }
    out
}

pub fn tokens(s: &str) -> Vec<String> {
    norm(s).split_whitespace().map(|t| t.to_string()).collect()
}

/// Текст для индексации FTS: нормализованный оригинал + латинский транслит (если отличается).
pub fn search_text(title: &str, artist: &str, album: &str, genre: &str) -> String {
    let n = norm(&format!("{title} {artist} {album} {genre}"));
    let t = translit(&n);
    if t == n {
        n
    } else {
        format!("{n} {t}")
    }
}

pub fn levenshtein(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() {
        return b.len();
    }
    if b.is_empty() {
        return a.len();
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0usize; b.len() + 1];
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

/// Убирает скобки, "feat." и т.п. — для сравнения названий/исполнителей.
pub fn clean_title(s: &str) -> String {
    let mut buf = String::new();
    let mut depth = 0;
    for c in s.chars() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                if depth > 0 {
                    depth -= 1
                }
            }
            _ if depth == 0 => buf.push(c),
            _ => {}
        }
    }
    let mut words: Vec<String> = Vec::new();
    for w in norm(&buf).split_whitespace() {
        if w == "feat" || w == "ft" || w == "featuring" {
            break;
        }
        words.push(w.to_string());
    }
    words.join(" ")
}

pub fn similarity(a: &str, b: &str) -> f32 {
    let x = clean_title(a);
    let y = clean_title(b);
    if x.is_empty() || y.is_empty() {
        return 0.0;
    }
    let (tx, ty) = (translit(&x), translit(&y));
    let pairs = [(x.as_str(), y.as_str()), (tx.as_str(), ty.as_str())];
    let mut best = 0.0f32;
    for (p, q) in pairs {
        if p == q {
            return 1.0;
        }
        let (lp, lq) = (p.chars().count(), q.chars().count());
        if lp.min(lq) >= 3 && (p.contains(q) || q.contains(p)) {
            best = best.max(0.9);
        }
        let d = levenshtein(p, q) as f32;
        let m = lp.max(lq) as f32;
        best = best.max(1.0 - d / m);
    }
    best
}

pub fn matches_pair(artist: &str, title: &str, cand_artist: &str, cand_title: &str) -> bool {
    similarity(artist, cand_artist) >= 0.8 && similarity(title, cand_title) >= 0.8
}

pub fn urlenc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn fnv(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", h)
}

/// Маленький детерминированный ГПСЧ (xorshift64*) — без внешних зависимостей.
pub struct Rng(pub u64);
impl Rng {
    pub fn from_str(s: &str) -> Self {
        let mut h = 0x9E3779B97F4A7C15u64;
        for b in s.bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        Rng(h | 1)
    }
    pub fn from_time() -> Self {
        let n = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(1);
        Rng(n | 1)
    }
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }
    pub fn f(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn shuffle<T>(&mut self, v: &mut Vec<T>) {
        for i in (1..v.len()).rev() {
            let j = (self.next() % (i as u64 + 1)) as usize;
            v.swap(i, j);
        }
    }
}
