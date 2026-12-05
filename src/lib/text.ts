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

/** Ранжирование: точное совпадение → начало → все слова → частичное → популярность. */
export function rankScore(o: Rankable, query: string): number {
  const q = norm(query);
  const toks = q.split(' ').filter(Boolean);
  if (!toks.length) return 0;
  const tq = translit(q);
  const t = norm(o.title);
  const a = norm(o.artist);
  const l = norm(o.album);
  const eq = (f: string) => f === q || translit(f) === tq;
  const sw = (f: string) => f.startsWith(q) || translit(f).startsWith(tq);
  const hasAll = (hay: string) => {
    const th = translit(hay);
    return toks.every((x) => hay.includes(x) || th.includes(translit(x)));
  };
  let s: number;
  if (eq(t)) s = 100;
  else if (eq(a)) s = 90;
  else if (eq(l)) s = 85;
  else if (sw(t)) s = 80;
  else if (sw(a)) s = 70;
  else if (hasAll(t)) s = 60;
  else if (hasAll(`${t} ${a}`)) s = 55;
  else if (hasAll(`${t} ${a} ${l}`)) s = 40;
  else s = 20;
  return s + (o.popularity ?? 0) * 10;
}
