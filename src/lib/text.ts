// Нормализация для сравнения/ранжирования на клиенте (зеркалит src-tauri/src/text.rs)

const TR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', э: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k',
  л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ь: '', ы: 'y', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye',
};

export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/й/g, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(//g, 'й')
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function translit(s: string): string {
  let out = '';
  for (const c of s) out += TR[c] ?? c;
  return out;
}

export function tokens(s: string): string[] {
  return norm(s).split(' ').filter(Boolean);
}

/** Убирает скобки, feat. и т.п. для сравнения названий/исполнителей. */
export function cleanTitle(s: string): string {
  const noBr = s.replace(/[([{][^)\]}]*[)\]}]/g, ' ');
  const out: string[] = [];
  for (const w of norm(noBr).split(' ')) {
    if (w === 'feat' || w === 'ft' || w === 'featuring') break;
    if (w) out.push(w);
  }
  return out.join(' ');
}

export function dupKey(artist: string, title: string): string {
  return `${translit(cleanTitle(artist))}|${translit(cleanTitle(title))}`;
}

export interface Rankable {
  title: string;
  artist: string;
  album: string;
  popularity?: number; // 0..1
}

function lev(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Насколько слово запроса совпало с полем (0..1): слово целиком, начало слова, слитное написание («минус18»), опечатка, транслит. */
export function tokenHit(tok: string, field: string): number {
  if (!field) return 0;
  const words = field.split(' ');
  const flat = field.replace(/ /g, '');
  const tt = translit(tok);
  const ft = translit(field);
  const fw = ft.split(' ');
  const flatT = ft.replace(/ /g, '');
  let best = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === tok || fw[i] === tt) return 1;
    if (tok.length >= 2 && (w.startsWith(tok) || fw[i].startsWith(tt))) best = Math.max(best, 0.85);
    else if (tok.length >= 4 && (w.includes(tok) || fw[i].includes(tt))) best = Math.max(best, 0.6);
    if (tok.length >= 4) {
      const d = Math.min(lev(tok, w), lev(tt, fw[i]));
      if (d <= (tok.length >= 7 ? 2 : 1)) best = Math.max(best, 0.65);
    }
  }
  if (tok.length >= 3 && (flat.includes(tok) || flatT.includes(tt))) best = Math.max(best, 0.8);
  return best;
}

/**
 * Ранжирование в духе Spotify: каждое слово запроса ищется в названии, исполнителе и альбоме (разные веса),
 * поэтому запрос «море минус18» (трек + исполнитель в любом порядке) находит нужное. Плюс бонусы за точное
 * совпадение фразы / названия / «исполнитель название», штраф за слабое покрытие и популярность.
 */
export function rankScore(o: Rankable, query: string): number {
  const q = norm(query);
  const toks = q.split(' ').filter(Boolean);
  if (!toks.length) return 0;
  const t = cleanTitle(o.title) || norm(o.title);
  const a = cleanTitle(o.artist) || norm(o.artist);
  const l = norm(o.album);
  const tq = translit(q);
  let cover = 0;
  let inTitle = 0;
  let inArtist = 0;
  for (const tok of toks) {
    const ht = tokenHit(tok, t);
    const ha = tokenHit(tok, a);
    const hl = tokenHit(tok, l) * 0.35;
    const best = Math.max(ht, ha * 0.95, hl);
    cover += best;
    if (ht >= 0.6) inTitle++;
    if (ha >= 0.6) inArtist++;
  }
  cover /= toks.length;
  let s = cover * 80;
  const same = (f: string) => f === q || translit(f) === tq;
  if (same(t)) s += 30;
  else if (t.startsWith(q) || translit(t).startsWith(tq)) s += 15;
  if (same(`${a} ${t}`) || same(`${t} ${a}`)) s += 40; // «исполнитель название» целиком
  if (same(a)) s += 12;
  if (toks.length > 1 && inTitle > 0 && inArtist > 0) s += 12; // часть слов в названии, часть в исполнителе
  if (cover < 0.5) s -= 30;
  return s + (o.popularity ?? 0) * 15;
}

const EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU_KEYS = 'йцукенгшщзхъфывапролджэячсмитьбю' + 'ё';

/** Запрос в неверной раскладке («vjht» → «море»), если буквы выглядят как латиница, а не слова. */
export function fixLayout(s: string): string | null {
  const low = s.toLowerCase();
  if (!/^[a-z\[\];',.` ]+$/.test(low) || !/[a-z]/.test(low)) return null;
  let out = '';
  for (const c of low) {
    const i = EN_KEYS.indexOf(c);
    out += c === ' ' ? ' ' : i >= 0 ? RU_KEYS[i] : c;
  }
  return out;
}

/** Варианты запроса: как есть, «минус18» → «минус 18», исправленная раскладка. Первый — основной. */
export function expandQuery(query: string): string[] {
  const base = query.trim().replace(/\s+/g, ' ');
  const out = [base];
  const spaced = base.replace(/(\p{L})(\d)/gu, '$1 $2').replace(/(\d)(\p{L})/gu, '$1 $2');
  if (spaced !== base) out.push(spaced);
  const fixed = fixLayout(base);
  if (fixed && fixed !== base) out.push(fixed);
  return out;
}

// ───────────── операторы запроса: исполнитель:… трек:… альбом:… жанр:… ─────────────

export interface ParsedQuery {
  search: string; // свободный текст + значения полей — уходит в источники и в ранжирование
  fields: { artist?: string; title?: string; album?: string; genre?: string };
  hasOps: boolean;
}

const OPS: Record<string, 'artist' | 'title' | 'album' | 'genre'> = {
  artist: 'artist', by: 'artist', исполнитель: 'artist', артист: 'artist', автор: 'artist',
  title: 'title', track: 'title', song: 'title', трек: 'title', название: 'title', песня: 'title',
  album: 'album', альбом: 'album',
  genre: 'genre', tag: 'genre', жанр: 'genre', тег: 'genre', стиль: 'genre',
};

export function parseQuery(raw: string): ParsedQuery {
  const fields: ParsedQuery['fields'] = {};
  const rest = raw.replace(/([\p{L}]+):(?:"([^"]+)"|(\S+))/gu, (m, k: string, qv?: string, v?: string) => {
    const f = OPS[k.toLowerCase()];
    if (!f) return m;
    fields[f] = (qv ?? v ?? '').trim();
    return ' ';
  });
  const text = rest.replace(/\s+/g, ' ').trim();
  const search = [text, fields.artist, fields.title, fields.album].filter(Boolean).join(' ').trim();
  return { search, fields, hasOps: Object.keys(fields).length > 0 };
}

const GENRE_SYN: [RegExp, string[]][] = [
  [/^(рэп|реп|rap|хип.?хоп|hip.?hop)$/i, ['rap', 'hip', 'рэп', 'реп', 'хип']],
  [/^(рок|rock)$/i, ['rock', 'рок']],
  [/^(поп|pop)$/i, ['pop', 'поп']],
  [/^(электроника|electronic|edm|dance|танцевальная)$/i, ['electronic', 'dance', 'edm', 'techno', 'house', 'электрон']],
  [/^(метал|metal)$/i, ['metal', 'метал']],
  [/^(джаз|jazz)$/i, ['jazz', 'джаз']],
  [/^(классика|classical)$/i, ['classical', 'классик']],
  [/^(инди|indie)$/i, ['indie', 'инди', 'alternative']],
  [/^(шансон|chanson)$/i, ['chanson', 'шансон']],
];

export function genreMatches(genre: string | undefined, want: string): boolean {
  if (!genre) return false;
  const g = norm(genre);
  const w = norm(want);
  if (g.includes(w) || tokenHit(w, g) >= 0.6) return true;
  const syn = GENRE_SYN.find(([re]) => re.test(w));
  return !!syn && syn[1].some((x) => g.includes(x));
}

/** Строгая проверка полей из операторов. Для жанра трек без жанра (например, YouTube) не отбрасывается. */
export function fieldPass(
  o: { title: string; artist: string; album: string; genre?: string },
  f: ParsedQuery['fields'],
): boolean {
  const ok = (field: string, want?: string) => !want || want.split(' ').filter(Boolean).every((tk) => tokenHit(norm(tk), norm(field)) >= 0.6);
  if (!ok(o.artist, f.artist) || !ok(o.title, f.title) || !ok(o.album, f.album)) return false;
  if (f.genre && o.genre && !genreMatches(o.genre, f.genre)) return false;
  return true;
}
