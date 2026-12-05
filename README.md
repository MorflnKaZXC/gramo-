# Gramo — чёрно-белый музыкальный плеер для Windows 10/11

Tauri 2 (Rust + WebView2) + React + TypeScript + Vite. Установщик ~5–8 МБ, RAM в простое обычно 60–120 МБ.

**Почему Tauri, а не WPF:** WebView2 уже есть в Windows 10/11, интерфейс на CSS даёт лёгкие GPU-анимации и адаптивную вёрстку, а Rust выносит сканирование, теги, SQLite и сеть в фоновые потоки. Медиаклавиши и SMTC обеспечивает Media Session API самого WebView2.

> Важно: код написан и **не компилировался** в среде разработки (нет Windows и доступа к crates.io/npm). Первая сборка у вас может потребовать мелких правок — см. раздел «Проблемы».

## Архитектура

```
gramo/
├─ package.json, vite.config.ts, tsconfig.json, index.html
├─ scripts/make-release.mjs        # собирает release/: установщики + portable .exe
├─ .github/workflows/build.yml     # сборка в GitHub Actions
├─ src/                            # фронтенд
│  ├─ main.tsx, App.tsx, styles.css
│  ├─ lib/ api.ts (invoke-обёртки) · store.ts (настройки, библиотека) · player.ts (аудио, очередь, Media Session, хоткеи)
│  │       i18n.ts (RU/EN) · actions.ts (меню, загрузки) · format.ts · types.ts
│  ├─ components/ Sidebar · PlayerBar · NowPlaying (очередь + текст/LRC) · TrackList · VList (виртуализация)
│  │              Cover (ленивые обложки) · Slider · overlays (меню, модалка, тост) · icons
│  ├─ pages/ Home · Search · Library · Playlists · Settings
│  └─ providers/ types.ts (интерфейс Provider) · jamendo · audius · archive · fma · soundcloud · youtube · index.ts
└─ src-tauri/
   ├─ Cargo.toml, tauri.conf.json, build.rs, capabilities/default.json, icons/
   └─ src/ lib.rs (состояние, трей, watcher, окно) · db.rs (SQLite) · scan.rs (фоновый сканер)
           cmds.rs (команды: настройки, библиотека, плейлисты, обложки, тексты, HTTP-кэш, загрузки)
```

## Что нужно установить (Windows)

1. **Node.js 20+** — https://nodejs.org
2. **Rust** (stable, MSVC) — https://rustup.rs
3. **Visual Studio Build Tools 2022** с компонентом «Разработка классических приложений на C++» и Windows SDK
4. **WebView2 Runtime** — есть в Windows 11 и обновлённой Windows 10 (установщик при необходимости ставит его сам)

## Запуск и сборка

```powershell
npm install
npm run app:dev        # dev-режим с горячей перезагрузкой
npm run dist           # сборка: NSIS + MSI + portable
```

Результат в `release/`:
- `Gramo_1.0.0_x64-setup.exe` — установщик NSIS (RU/EN, без прав администратора)
- `Gramo_1.0.0_x64_ru-RU.msi` — MSI
- `Gramo_1.0.0_portable.exe` — portable: слово `portable` в имени включает режим, где БД, настройки и данные WebView2 лежат в `GramoData` рядом с exe. Файл можно переименовать, главное — оставить слово `portable`.

Если WiX для MSI не скачивается, оставьте в `tauri.conf.json` `"targets": ["nsis"]`.

## Что реализовано

- Форматы: mp3, flac, wav, ogg, m4a, aac, opus (декодирует WebView2); теги и обложки читает `lofty`; миниатюры 512 px кэшируются.
- SQLite (WAL): треки, плейлисты, избранное, кэш поиска. Сканер в 3 потоках, прогресс-события, `notify`-наблюдатель за папками (автообновление через 4 с тишины).
- Интерфейс: сайдбар (сворачивается в иконки при ширине < 1000 px), нижняя панель, «Сейчас играет» с очередью и текстом (теги или `.lrc` рядом с файлом, с подсветкой строк), виртуализированные списки.
- Окно: минимум 800×500, размер и позиция сохраняются (`window-state`), масштаб интерфейса через `clamp()` от ширины окна, чёткость при DPI 100–200%.
- Настройки: папки музыки, пути данных/кэша/загрузок, тема, язык, автозапуск, трей, уведомления, лимит и очистка кэша, провайдеры и ключи. Применяются сразу; смена папки данных — после перезапуска.
- Трей: Play/Pause, Next, Prev, Открыть, Выход; закрытие сворачивает в трей (настраивается); в трее окно «замораживается» (анимации и обновление позиции отключаются).
- Медиаклавиши Windows и экран SMTC: через Media Session. Хоткеи внутри приложения: Space, ←/→, Ctrl+←/→, Ctrl+↑/↓, M, S, R, L, Ctrl+F.
- Онлайн: единый поиск по включённым провайдерам с пометкой источника, кэш ответов в SQLite, откат на кэш и баннер при отсутствии сети, «Добавить в библиотеку», «Скачать офлайн» только при разрешающей лицензии (Jamendo — флаг `audiodownload_allowed`, Internet Archive — CC/public domain, FMA — CC).

## Онлайн-источники и ключи

| Источник | Ключ | Воспроизведение | Скачивание |
|---|---|---|---|
| Jamendo | Client ID (devportal.jamendo.com) | да | если разрешено треком |
| Audius | не нужен | да | нет |
| Internet Archive | не нужен | да | только CC / public domain |
| Free Music Archive | API key | да | только CC |
| SoundCloud | OAuth access token (developers.soundcloud.com) | где разрешает API | нет |
| YouTube Music | YouTube Data API key | нет (только поиск, трек открывается на сайте) | нет |

Ограничения: старый API FMA может не работать — источник по умолчанию выключен. Spotify и Apple Music не подключены; их можно добавить как ещё один `Provider` (только метаданные и превью). Чтобы добавить источник: реализуйте `Provider` из `src/providers/types.ts` и зарегистрируйте в `PROVIDERS`.

## Возможные проблемы

- **`link.exe not found` / ошибки MSVC** — установите Build Tools с C++ и перезапустите терминал.
- **Ошибки API lofty/notify/rusqlite** — версии в `Cargo.toml` закреплены на мажорных; при расхождении сигнатур выполните `cargo update` либо поправьте вызов по тексту ошибки (чаще всего `lofty::tag::ItemKey` и `lofty::config::ParseOptions`).
- **Ошибка схемы capabilities** — запустите `npm run tauri -- dev` один раз, чтобы сгенерировать `src-tauri/gen/schemas`.
- **`tsc` падает на типах** — `npm run build` включает проверку типов; исправьте сообщённое место или временно уберите `tsc --noEmit` из скрипта `build`.
- **Нет звука для файла** — WebView2 не декодирует часть редких кодеков (например, ALAC в m4a); в журнале появится тост «Не удалось воспроизвести».
- **MSI не собирается** — WiX скачивается с GitHub; проверьте прокси/антивирус или соберите только NSIS.
- **Обложки SMTC не показываются** — SMTC иногда не читает `asset://`-адреса; название и исполнитель работают всегда.
- **Антивирус ругается на portable .exe** — нормально для неподписанных файлов; для распространения подпишите exe сертификатом.

## Идеи для следующей версии

Эквалайзер и нормализация громкости (Web Audio), gapless/crossfade, Last.fm-скробблинг, синхронные тексты из LRCLIB, теги-редактор, смарт-плейлисты, импорт M3U, мини-плеер, Discord Rich Presence, глобальные хоткеи через `tauri-plugin-global-shortcut`, подпись exe и автообновление (`tauri-plugin-updater`), провайдеры Spotify/Apple Music (метаданные и превью).


## Обновление 2: что нового

- Поиск: FTS5 (ё/е, транслит, опечатки, префиксы), параллельный онлайн-поиск с таймаутом и отменой, дедупликация, фильтры.
- Тонкие чёрно-белые скроллбары, не заходящие в скруглённые углы.
- Выделение треков (Shift+клик, «Выбрать всё», до 100 за раз) и массовое добавление в плейлисты.
- Обложки плейлистов (png/jpg/webp, обрезка до квадрата, миниатюра), обложки треков из тегов / провайдера / MusicBrainz+CAA / iTunes / Deezer.
- Настройки — шестерёнка в правом верхнем углу; настраиваемые горячие клавиши (локальные и глобальные).
- История по дням, автовоспроизведение, рекомендации на главной.
- Источники: SoundCloud, Jamendo, Audius, Internet Archive, YouTube (официальные API, без обхода DRM).

### Миграции БД (PRAGMA user_version, данные пользователя сохраняются)
1. v1 — базовая схема (идемпотентно)
2. v2 — tracks: genre, web_url, play_count, skip_count, last_played; FTS5 `tracks_fts` + `tracks_vocab`; таблица `kv`; повторное сканирование тегов
3. v3 — playlists.cover
4. v4 — таблица `plays` (история) + индексы
5. v5 — индексы по artist/genre

### Пересборка
`npm install && npm run dist` (или GitHub → Actions → build-windows → Run workflow).

### Поиск без ключей
iTunes Search + Deezer (метаданные, обложки, популярность, 30-секундные превью), Audius, Internet Archive и YouTube (выдача сайта, только ссылки) работают без API-ключей. Запрос «море минус18» разбирается как название + исполнитель; результаты ранжируются по совпадению слов в названии/исполнителе/альбоме, опечаткам, транслиту и популярности.
