// Собирает все результаты сборки в папку release/:
//   - установщики NSIS (.exe) и MSI
//   - portable .exe (одиночный файл; имя содержит "portable" -> данные хранятся рядом с exe)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ver = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const rel = join(root, 'src-tauri', 'target', 'release');
const out = join(root, 'release');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const [dir, ext] of [['nsis', '.exe'], ['msi', '.msi']]) {
  const d = join(rel, 'bundle', dir);
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d).filter((x) => x.endsWith(ext))) {
    copyFileSync(join(d, f), join(out, f));
    console.log('installer :', f);
  }
}

const exe = join(rel, 'gramo.exe');
if (existsSync(exe)) {
  const name = `Gramo_${ver}_portable.exe`;
  copyFileSync(exe, join(out, name));
  console.log('portable  :', name);
} else {
  console.warn('gramo.exe не найден — portable-версия не создана');
}
console.log('\nГотово: ' + out);
