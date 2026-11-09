# KEPwise для Windows (.exe на Tauri 2) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Скачиваемый с лендинга установщик KEPwise для Windows x64, который открывает kepwise.de в своём окне, стартует мгновенно, живёт в трее и обновляет оболочку сам.

**Architecture:** Папка `desktop/` по образцу `mobile/`: Rust-оболочка Tauri 2 с WebView2, главное окно грузит `https://kepwise.de/fleet`, локально лежат только заставка и страница «Нет соединения». Всё поведение (UA-метка, перехват чужих доменов и загрузок, трей, обновления) — на стороне Rust, сайт меняется минимально: узнаёт оболочку по User-Agent, прячет неуместные баннеры, даёт кнопку «Скачать для Windows» и стабильную ссылку `/download/windows`. Сборка — GitHub Actions по тегу, раздача и `latest.json` — публичный репозиторий `XaMeli0H/kepwise-desktop`.

**Tech Stack:** Tauri 2.x (Rust ≥ 1.90, crate `tauri` с features `tray-icon`, `image-png`), плагины `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tauri-plugin-updater`, `tauri-plugin-opener`, `tauri-plugin-process`; `reqwest` для пробы сети; `@tauri-apps/cli` через npm; NSIS-установщик; GitHub Actions `windows-latest` + `tauri-apps/tauri-action`; сайт — Next.js, vitest.

**Spec:** `docs/superpowers/specs/2026-11-09-windows-desktop-app-design.md`

## Global Constraints

- Идентификатор `de.kepwise.desktop`, имя продукта `KEPwise`, версия оболочки начинается с `1.0.0` и живёт в `desktop/package.json` (tauri.conf.json ссылается на него).
- Главное окно: стартовый размер 1366×860, минимум 1024×700 логических px, масштаб Ctrl+/− выключен, меню окна нет.
- User-Agent оболочки заканчивается на ` KEPwiseDesktop/<версия>`; сайт узнаёт оболочку только по этой метке.
- Свои домены (навигация остаётся в окне): `kepwise.de`, `*.kepwise.de`, `*.supabase.co`, `challenges.cloudflare.com`, `api.kepgeo.de`, локальные `tauri://localhost` / `tauri.localhost`; `blob:`, `data:`, `about:blank` — не чужие. Всё прочее — системный браузер.
- Крестик = скрыть в трей; выход только через меню трея «Выйти». Автозапуска нет. Единственный экземпляр.
- Обновления: проверка через 30 с после старта и каждые 6 ч; установка `installMode: quiet` только когда главное окно скрыто; NSIS ставит «для пользователя» (режим по умолчанию, без прав администратора).
- Раздача: `https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/KEPwise-Setup-x64.exe` и `…/latest.json`. Только x64 в 1.0.
- `desktop/` исключена из `tsconfig.json`, `eslint.config.mjs`; сайт её не собирает.
- Тексты для людей — 6 локалей (de/ru/ro/en/tr/pl); лендинговая копия — в `src/lib/landing/copy.ts`, не в `messages.ts`.
- Коммиты — только по просьбе владельца; сообщения заканчивать строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

## Review Focus

1. Сеть пропала уже после старта (страница открыта, человек жмёт ссылку): WebView2 показывает свою ошибку, не наш `offline.html` — ожидание: «Повторить» снова ведёт на `/fleet`. Тест в Task 3: `probe_or_timeout` только при старте, а `on_page_load Started` → ничего не делаем; ручная проверка в VM с выключенной сетью.
2. Файл с тем же именем уже есть в «Загрузках» (второй PDF акта за день) — ожидание: сохранён как `Имя (2).pdf`, не перезаписан. Тест `unique_path_appends_counter` в Task 2.
3. Ссылка `target=_blank` на свой домен (открыть PDF в новой вкладке) — ожидание: открывается во втором окне приложения, не в Edge. Тест `new_window_same_origin_stays_in_app` в Task 2.
4. Человек свернул в трей, вышло обновление, ставится тихо — ожидание: после установки приложение снова в трее или хотя бы ярлык запускает новую версию, сессия жива. Ручная проверка в VM в Task 5 (две версии подряд).
5. Окно установки на ноутбуке с масштабом 150 % шире экрана — известное ограничение 1.0; ожидание: окно хотя бы можно двигать, `window-state` не запоминает положение за краем. Ручная проверка в VM с масштабом 150 % в Task 4.

---

### Task 1: Каркас `desktop/` и первый запуск на Mac

**Files:**
- Create: `desktop/package.json`, `desktop/README.md`, `desktop/.gitignore`
- Create: `desktop/ui/splash.html`, `desktop/ui/offline.html`
- Create: `desktop/src-tauri/Cargo.toml`, `desktop/src-tauri/build.rs`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/capabilities/default.json`, `desktop/src-tauri/src/main.rs`, `desktop/src-tauri/src/lib.rs`
- Create: `desktop/src-tauri/icons/*` (через `tauri icon`)
- Modify: `tsconfig.json:33` (exclude), `eslint.config.mjs:16` (ignores), `.gitignore:72-73`

**Interfaces:**
- Produces: `desktop::run()` в `lib.rs` — точка входа, вызывается из `main.rs`; константа `SITE_URL: &str = "https://kepwise.de/fleet"`; `pub mod` для последующих задач: `window`, `downloads`, `tray`, `updater` (пустые заглушки не нужны — модули появляются в своих задачах).

- [ ] **Step 1: Поставить инструменты разработчика на Mac**

Run:
```bash
curl --proto '=https' --tlsv1.2 https://sh.rustup.rs -sSf | sh -s -- -y
source ~/.cargo/env && rustc --version
xcode-select -p || xcode-select --install
```
Expected: `rustc 1.9x`; Xcode CLT на месте.

- [ ] **Step 2: Создать `desktop/package.json`**

Поля: `"name": "kepwise-desktop"`, `"version": "1.0.0"`, `"private": true`, `"scripts": {"tauri": "tauri", "dev": "tauri dev", "build": "tauri build", "icons": "tauri icon ../kepwise-logo/NEW2/deliver/02-app-icons/<исходник 1024×1024>.png"}`, `"devDependencies": {"@tauri-apps/cli": "^2"}`. Затем `cd desktop && npm install`.

- [ ] **Step 3: Создать `src-tauri/Cargo.toml`, `build.rs`, `main.rs`, `lib.rs`**

`Cargo.toml`: package `kepwise-desktop` 1.0.0, edition 2021; `[lib] name = "kepwise_desktop_lib"`; зависимости `tauri = { version = "2", features = ["tray-icon", "image-png"] }`, `tauri-build` (build-dep), `serde`, `serde_json`, `url`. Плагины добавляются в своих задачах.
`build.rs`: `fn main() { tauri_build::build() }`.
`main.rs`: `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")] fn main() { kepwise_desktop_lib::run() }`.
`lib.rs`: `pub const SITE_URL: &str = "https://kepwise.de/fleet"; pub fn run()` — `tauri::Builder::default().setup(|app| { … создать главное окно: WebviewWindowBuilder::new(app, "main", WebviewUrl::External(SITE_URL.parse()?)).title("KEPwise").inner_size(1366.0, 860.0).min_inner_size(1024.0, 700.0).zoom_hotkeys_enabled(false).build()?; Ok(()) }).run(tauri::generate_context!())`.

- [ ] **Step 4: Создать `tauri.conf.json`**

Ключевые поля: `"productName": "KEPwise"`, `"version": "../package.json"`, `"identifier": "de.kepwise.desktop"`, `"build": {"frontendDist": "../ui"}` (devUrl не задаём — локальная папка с заставкой), `"app": {"windows": []}` (окна создаём в коде), `"bundle": {"active": true, "targets": ["nsis"], "icon": [...], "createUpdaterArtifacts": true, "windows": {"webviewInstallMode": {"type": "downloadBootstrapper", "silent": true}, "nsis": {"languages": ["German", "English", "Russian", "Romanian", "Turkish", "Polish"], "displayLanguageSelector": true}}}`. Плагин updater (`plugins.updater`) добавляется в Task 5.
`capabilities/default.json`: `{"identifier": "default", "windows": ["main", "splash", "child-*"], "permissions": ["core:default"]}` — плагины добавят свои permissions в своих задачах.

- [ ] **Step 5: Заставка и «Нет соединения»**

`ui/splash.html`: `<html>` с фоном `#0f1b35`, логотип KEPwise по центру (inline SVG или PNG из `kepwise-logo/NEW2/deliver/03-web`), без текста.
`ui/offline.html`: перенести смысл `mobile/www/offline.html` — заголовок и кнопка «Повторить» на 6 языках по `navigator.language`; кнопка делает `location.href = "https://kepwise.de/fleet"`.

- [ ] **Step 6: Иконки**

Run: `cd desktop && npm run icons` → `src-tauri/icons/` (icon.ico, 32x32.png, 128x128.png, 128x128@2x.png, icon.icns, icon.png).
Expected: файлы созданы, `tauri.conf.json` ссылается на них в `bundle.icon`.

- [ ] **Step 7: Исключить `desktop/` из сборки сайта**

`tsconfig.json` exclude: добавить `"desktop"`; `eslint.config.mjs` ignores: `"desktop/**"`; `.gitignore`: `/desktop/node_modules`, `/desktop/src-tauri/target`.

- [ ] **Step 8: Первый запуск на Mac**

Run: `cd desktop && npm run dev`
Expected: окно «KEPwise» 1366×860 открывает экран входа kepwise.de (или /fleet, если куки есть); Cmd+/− масштаб не меняют; окно не ужимается меньше 1024×700.

- [ ] **Step 9: README**

`desktop/README.md` по образцу `mobile/README.md`: что это, таблица файлов, «Запуск на Mac», «Что меняется на сайте, а что в оболочке». Раздел «Выпуск» заполняется в Task 6.

- [ ] **Step 10: Проверить сайт не задет**

Run: `npm run lint && npx tsc --noEmit`
Expected: зелёные, `desktop/` не попала.

- [ ] **Step 11: Commit**

```bash
git add desktop tsconfig.json eslint.config.mjs .gitignore
git commit -m "feat(desktop): каркас оболочки KEPwise для Windows на Tauri 2"
```

---

### Task 2: Поведение главного окна — UA, навигация, новые окна, загрузки

**Files:**
- Create: `desktop/src-tauri/src/window.rs` (сборка главного окна и правила), `desktop/src-tauri/src/downloads.rs`
- Modify: `desktop/src-tauri/src/lib.rs` (использовать `window::build_main`)
- Modify: `desktop/src-tauri/Cargo.toml` (+ `tauri-plugin-opener`), `capabilities/default.json` (+ `opener:default`)
- Test: юнит-тесты внутри `window.rs` и `downloads.rs` (`#[cfg(test)]`)

**Interfaces:**
- Produces: `window::user_agent(version: &str) -> String`; `window::is_own_url(url: &Url) -> bool`; `window::build_main(app: &AppHandle, visible: bool) -> tauri::Result<WebviewWindow>`; `downloads::unique_path(dir: &Path, file_name: &str) -> PathBuf`; `downloads::file_name_from(url: &Url, suggested: &Path) -> String`.
- Consumes: `SITE_URL` из Task 1.

- [ ] **Step 1: Тесты правил навигации и UA**

В `window.rs`:
```rust
#[test] fn own_hosts() {
  for u in ["https://kepwise.de/fleet","https://gps.kepwise.de/x","https://abc.supabase.co/storage/v1/o","https://challenges.cloudflare.com/turnstile","https://api.kepgeo.de/v1","blob:https://kepwise.de/uuid","about:blank","tauri://localhost/offline.html","http://tauri.localhost/offline.html"] { assert!(is_own_url(&u.parse().unwrap()), "{u}"); }
}
#[test] fn foreign_hosts() {
  for u in ["https://apps.apple.com/app/id6822888608","https://kepwise.de.evil.com/","https://google.com/","mailto:info@kepwise.de","https://example.supabase.com/"] { assert!(!is_own_url(&u.parse().unwrap()), "{u}"); }
}
#[test] fn ua_has_marker() { assert!(user_agent("1.0.0").ends_with(" KEPwiseDesktop/1.0.0")); assert!(user_agent("1.0.0").contains("Windows NT 10.0")); }
```

- [ ] **Step 2: Запустить — упасть**

Run: `cd desktop/src-tauri && cargo test`
Expected: FAIL, функции не определены.

- [ ] **Step 3: Реализовать `is_own_url`, `user_agent`, `build_main`**

`is_own_url`: схемы `blob`, `data`, `about`, `tauri` → true; хост равен `kepwise.de` или оканчивается на `.kepwise.de` / `.supabase.co`, либо равен `challenges.cloudflare.com`, `api.kepgeo.de`, `tauri.localhost` → true; иначе false.
`user_agent`: `"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0 KEPwiseDesktop/{version}"` (версия из `app.package_info().version`).
`build_main`: `WebviewWindowBuilder::new(app, "main", WebviewUrl::External(SITE_URL))` + параметры из Task 1 + `.visible(visible)` + `.user_agent(&ua)` + `.on_navigation(|url| if is_own_url(url) { true } else { opener открыть url в системном браузере; false })` + `.on_new_window(|url, _features| if is_own_url(&url) { NewWindowResponse::Create { window: WebviewWindowBuilder::new(app, format!("child-{n}"), WebviewUrl::External(url)).user_agent(&ua).inner_size(1100.0, 800.0).build()? } else { opener; <вариант «отклонить» из NewWindowResponse — сверить по docs.rs> })` + `.on_download(…)` из Step 6. Для открытия в браузере — `tauri_plugin_opener::open_url(url, None::<&str>)`.

- [ ] **Step 4: Тесты прошли**

Run: `cargo test` → PASS.

- [ ] **Step 5: Тесты имён файлов загрузки**

В `downloads.rs`:
```rust
#[test] fn unique_path_appends_counter() { let d = tempdir(); touch(d,"Akt.pdf"); touch(d,"Akt (2).pdf"); assert_eq!(unique_path(d,"Akt.pdf").file_name(), "Akt (3).pdf"); assert_eq!(unique_path(d,"New.xlsx").file_name(), "New.xlsx"); }
#[test] fn file_name_prefers_suggested_then_url() { assert_eq!(file_name_from(&"https://kepwise.de/api/x/report.pdf".parse().unwrap(), Path::new("")), "report.pdf"); assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("Übergabe.pdf")), "Übergabe.pdf"); assert_eq!(file_name_from(&"blob:https://kepwise.de/uuid".parse().unwrap(), Path::new("")), "KEPwise-Download"); }
```
(`tempfile` в dev-dependencies.)

- [ ] **Step 6: Реализовать загрузки**

`unique_path(dir, name)`: если `dir/name` нет — он; иначе ` (n)` перед расширением, n от 2.
`file_name_from(url, suggested)`: имя из `suggested` (WebView2 кладёт в `destination` предложенное имя), иначе последний сегмент пути URL, иначе `KEPwise-Download`.
В `build_main` `.on_download(|webview, ev| match ev { DownloadEvent::Requested { url, destination } => { let dir = dirs::download_dir(); *destination = unique_path(&dir, &file_name_from(url, destination)); true } DownloadEvent::Finished { path: Some(p), success: true, .. } => { opener::open_path(p); true } _ => true })`. Крейт `dirs` для папки «Загрузки».

- [ ] **Step 7: Тесты прошли и ручная проверка на Mac**

Run: `cargo test` → PASS. `npm run dev`: кнопка App Store на лендинге открывается в Safari, а не в окне; «Печать» в Tourenplanung открывает второе окно приложения; выгрузка XLSX падает в «Загрузки» и открывается.

- [ ] **Step 8: Commit**

```bash
git add desktop
git commit -m "feat(desktop): UA-метка, свои домены в окне, чужие в браузере, загрузки в «Загрузки»"
```

---

### Task 3: Заставка и «Нет соединения»

**Files:**
- Create: `desktop/src-tauri/src/startup.rs`
- Modify: `desktop/src-tauri/src/lib.rs`, `Cargo.toml` (+ `reqwest` с `rustls-tls`, `tokio`)
- Test: `#[cfg(test)]` в `startup.rs`

**Interfaces:**
- Produces: `startup::show_splash(app) -> Result<WebviewWindow>` (окно `splash`, `WebviewUrl::App("splash.html")`, 420×300, без рамки, по центру, поверх); `startup::reveal_main(app)` — показать `main`, закрыть `splash`, идемпотентно; `startup::probe(url: &str, timeout: Duration) -> bool` (HEAD `https://kepwise.de/offline`, 2xx/3xx → true); `startup::offline_url() -> Url` — локальный `offline.html` (`tauri://localhost/offline.html` на macOS, `http://tauri.localhost/offline.html` на Windows).
- Consumes: `window::build_main(app, visible=false)`.

- [ ] **Step 1: Тест пробы**

```rust
#[tokio::test] async fn probe_false_on_unreachable() { assert!(!probe("https://127.0.0.1:9/", Duration::from_millis(500)).await); }
#[test] fn offline_url_is_local() { assert!(offline_url().as_str().contains("offline.html")); }
```

- [ ] **Step 2: Упасть** — `cargo test` FAIL.

- [ ] **Step 3: Реализовать и связать в `run()`**

Порядок в `setup`: `show_splash` → `build_main(visible=false)`; у главного окна `.on_page_load(|w, p| if p.event()==Finished && revealed==false { reveal_main })`; параллельно `tauri::async_runtime::spawn`: `if !probe(…, 15 s) && !revealed { main.navigate(offline_url()); reveal_main }`. Флаг `revealed` — `Arc<AtomicBool>` в `app.manage(StartupState)`. Кнопка «Повторить» в `offline.html` ведёт на `SITE_URL` — проходит `is_own_url`.

- [ ] **Step 4: Прошли** — `cargo test` PASS.

- [ ] **Step 5: Ручная проверка на Mac**

`npm run dev` с сетью: заставка ≤ 1 с, затем экран входа, заставка исчезла. Без сети (выключить Wi-Fi): через ≤ 15 с `offline.html`, «Повторить» после включения сети открывает /fleet.

- [ ] **Step 6: Commit**

```bash
git add desktop
git commit -m "feat(desktop): заставка при старте и страница «Нет соединения» с пробой сети"
```

---

### Task 4: Трей, крестик в трей, единственный экземпляр, память окна

**Files:**
- Create: `desktop/src-tauri/src/tray.rs`
- Modify: `desktop/src-tauri/src/lib.rs`, `Cargo.toml` (+ `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tauri-plugin-process`), `capabilities/default.json` (+ `window-state:default`, `process:default`)
- Modify: `desktop/src-tauri/src/window.rs` (обработчик `CloseRequested`)

**Interfaces:**
- Produces: `tray::install(app) -> Result<()>` — значок, подсказка «KEPwise», меню «Открыть KEPwise» / «Выйти», левый клик показывает окно; `window::show_main(app)` — `show` + `unminimize` + `set_focus`.
- Consumes: `reveal_main` из Task 3 (после старта «Открыть» = `show_main`).

- [ ] **Step 1: Реализовать**

`lib.rs`: первым плагином `tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app))`; затем `tauri_plugin_window_state::Builder::default().build()`; `tauri_plugin_process::init()`.
`window.rs`: `.on_window_event(|w, e| if let WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); w.hide() })` только для `main`; дочерние окна закрываются обычно.
`tray.rs`: `TrayIconBuilder::with_id("main").icon(app.default_window_icon()).tooltip("KEPwise").menu(&menu).show_menu_on_left_click(false).on_menu_event(open → show_main; quit → app.save_window_state(StateFlags::all()); app.exit(0)).on_tray_icon_event(Click{button: Left, button_state: Up} → show_main)`. Тексты меню — по языку системы (`sys_locale`), 6 языков в `tray.rs`: Открыть KEPwise / Выйти.

- [ ] **Step 2: Ручная проверка на Mac**

Крестик → окно исчезло, процесс жив, значок в строке меню; клик по значку → окно на месте мгновенно; повторный запуск `npm run dev` второй копией → поднимает первую; «Выйти» → процесс завершён; после перезапуска окно того же размера и положения.

- [ ] **Step 3: Commit**

```bash
git add desktop
git commit -m "feat(desktop): трей, крестик сворачивает, единственный экземпляр, память окна"
```

---

### Task 5: Авто-обновление оболочки

**Files:**
- Create: `desktop/src-tauri/src/updater.rs`
- Modify: `lib.rs`, `Cargo.toml` (+ `tauri-plugin-updater`), `tauri.conf.json` (`plugins.updater`), `capabilities/default.json` (+ `updater:default`)
- Create: `desktop/RELEASE.md` (раздел про ключи)

**Interfaces:**
- Produces: `updater::schedule(app)` — через 30 с и затем каждые 6 ч: `app.updater()?.check()`; найдено → `update.download(...)` сразу, затем каждые 60 с: если `main.is_visible()==false` (или окна нет) → `update.install()` (приложение выйдет само по правилу Windows). `updater::check_now(app)` для меню трея (пункт «Проверить обновления» — добавить в `tray.rs`).
- Consumes: `window::show_main` не нужен; `StartupState.revealed`.

- [ ] **Step 1: Сгенерировать ключ подписи (один раз, у владельца)**

Run: `cd desktop && npm run tauri signer generate -- -w ~/.tauri/kepwise.key`
Expected: `~/.tauri/kepwise.key` (закрытый, НЕ в репозиторий) и `~/.tauri/kepwise.key.pub`. Открытый ключ → `plugins.updater.pubkey`; закрытый и пароль → секреты GitHub `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (Task 6). В `RELEASE.md`: «потеря закрытого ключа = установленные копии не обновятся».

- [ ] **Step 2: Конфигурация**

`tauri.conf.json`: `"plugins": {"updater": {"pubkey": "<из .pub>", "endpoints": ["https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/latest.json"], "windows": {"installMode": "quiet"}}}`. `bundle.windows.nsis.installMode` оставить по умолчанию (для пользователя) — иначе quiet не сработает.

- [ ] **Step 3: Реализовать `updater.rs`**

По Interfaces. `install()` и `download()` раздельно (документация плагина допускает; сверить сигнатуры по docs.rs, если раздельного `install` нет — `download_and_install` в момент, когда окно скрыто). `on_before_exit` — `save_window_state`.

- [ ] **Step 4: Ручная проверка**

На Mac — только что `check()` не падает без релиза (404 → `Ok(None)` или ошибка в лог, не паника). Полная проверка — в Task 7 на Windows: поставить 1.0.0, выпустить 1.0.1, свернуть в трей, дождаться установки, убедиться, что запускается 1.0.1 и сессия жива.

- [ ] **Step 5: Commit**

```bash
git add desktop
git commit -m "feat(desktop): тихое авто-обновление оболочки, когда окно в трее"
```

---

### Task 6: Сборка в GitHub Actions и раздача

**Files:**
- Create: `.github/workflows/desktop.yml`
- Modify: `desktop/RELEASE.md`, `desktop/README.md`

**Interfaces:**
- Produces: релиз `v<версия>` в `XaMeli0H/kepwise-desktop` с активами `KEPwise_<версия>_x64-setup.exe`, `.sig`, `latest.json` и копией под стабильным именем `KEPwise-Setup-x64.exe`.
- Consumes: секреты `DESKTOP_RELEASE_TOKEN` (fine-grained PAT владельца: репозиторий `kepwise-desktop`, `Contents: Read and write`), `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

- [ ] **Step 1: Владелец создаёт публичный репозиторий и секреты**

Чек-лист в `RELEASE.md`: GitHub → New repository `kepwise-desktop`, Public, README с одной строкой «Установщики KEPwise для Windows — https://kepwise.de». Fine-grained PAT → секрет `DESKTOP_RELEASE_TOKEN` в `XaMeli0H/KEPwise`. Два секрета ключа подписи из Task 5.

- [ ] **Step 2: Workflow**

`desktop.yml`: `on: push: tags: ["desktop-v*"]`, `workflow_dispatch`; `permissions: contents: read`; job `build` на `windows-latest`, `timeout-minutes: 40`; шаги: checkout; `dtolnay/rust-toolchain@stable`; `actions/setup-node@v4` (node 24, cache npm с `desktop/package-lock.json`); `swatinem/rust-cache@v2` с `workspaces: desktop/src-tauri`; `npm ci` в `desktop`; `tauri-apps/tauri-action@v0` с `projectPath: desktop`, `owner: XaMeli0H`, `repo: kepwise-desktop`, `tagName: v__VERSION__`, `releaseName: "KEPwise für Windows __VERSION__"`, `releaseBody: "Установщик KEPwise для Windows. Подробности: https://kepwise.de"`, `releaseDraft: false`, `prerelease: false`, `releaseCommitish: main`, env `GITHUB_TOKEN: ${{ secrets.DESKTOP_RELEASE_TOKEN }}`, `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; затем шаг «стабильное имя»: из `steps.tauri.outputs.artifactPaths` взять `*-setup.exe`, скопировать в `KEPwise-Setup-x64.exe`, `gh release upload --clobber -R XaMeli0H/kepwise-desktop v<версия> KEPwise-Setup-x64.exe` с `GH_TOKEN: DESKTOP_RELEASE_TOKEN`.

- [ ] **Step 3: Прогон вручную**

Запустить `workflow_dispatch` на ветке. Expected: зелёный, в `kepwise-desktop` релиз `v1.0.0` с тремя активами + стабильная копия; `curl -I https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/KEPwise-Setup-x64.exe` → 302 на объект.

- [ ] **Step 4: `RELEASE.md`**

Порядок выпуска: поднять версию в `desktop/package.json` → коммит → тег `desktop-vX.Y.Z` → push тега → дождаться релиза → проверить `latest.json` → проверить обновление на установленной копии. Что делает владелец (репозиторий, PAT, ключи), что автоматика.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/desktop.yml desktop/RELEASE.md desktop/README.md
git commit -m "ci(desktop): сборка установщика Windows по тегу и релиз в kepwise-desktop"
```

---

### Task 7: Сайт узнаёт приложение; кнопка и ссылка «Скачать для Windows»

**Files:**
- Create: `src/lib/native/desktop.ts`, `src/lib/native/desktop.test.ts`
- Create: `src/app/download/windows/route.ts`
- Modify: `src/lib/site.ts` (`DESKTOP_RELEASES_REPO`, `WINDOWS_DOWNLOAD_URL`), `src/proxy.ts:6` (PUBLIC_PATHS + `"/download"`)
- Modify: `src/components/pwa/InstallPrompt.tsx:35`, `src/lib/push/device.ts` (+ `desktopApp`, режим `"desktop-off"`), `src/lib/push/client.ts:15`, `src/components/chat/chat-push.tsx`, `src/components/settings/push-settings-section.tsx` (ничего не рисовать при `desktop-off`)
- Modify: `src/lib/landing/copy.ts` (`hero.windowsTop`, `hero.windows` × 6), `src/app/page.tsx:162-175` (вторая кнопка)
- Modify: `src/lib/assistant/app-guide.ts` (раздел «KEPwise на компьютере с Windows»)
- Test: `src/lib/native/desktop.test.ts`, `src/lib/push/device.test.ts`, `src/lib/landing/copy.test.ts` (паритет полей уже есть)

**Interfaces:**
- Produces: `isDesktopApp(ua: string | null | undefined): boolean` (regex `/ KEPwiseDesktop\//`), `desktopAppVersion(ua): string | null`, `isDesktopAppClient(): boolean` (navigator.userAgent, на сервере false); `WINDOWS_DOWNLOAD_URL = "https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/KEPwise-Setup-x64.exe"`; маршрут `GET /download/windows` → 302 на `WINDOWS_DOWNLOAD_URL`.
- Consumes: UA-метка из Task 2.

- [ ] **Step 1: Тесты `desktop.test.ts` и `device.test.ts`**

```ts
it("узнаёт оболочку по метке", () => { expect(isDesktopApp("Mozilla/5.0 … Edg/130 KEPwiseDesktop/1.0.0")).toBe(true); expect(desktopAppVersion("… KEPwiseDesktop/1.2.3")).toBe("1.2.3"); });
it("браузер — не оболочка", () => { expect(isDesktopApp("Mozilla/5.0 (Windows NT 10.0) … Edg/130")).toBe(false); expect(isDesktopApp(null)).toBe(false); expect(desktopAppVersion("…")).toBeNull(); });
// device.test.ts
it("в приложении Windows push не предлагается", () => { expect(pushDeviceMode({ ...facts, desktopApp: true, hasPushManager: true })).toBe("desktop-off"); });
```

- [ ] **Step 2: Упасть** — `npm run test:run -- desktop device` FAIL.

- [ ] **Step 3: Реализовать**

`desktop.ts` по Interfaces. `device.ts`: `desktopApp: boolean` в `PushDeviceFacts`, первой веткой `if (facts.desktopApp) return "desktop-off"`; `client.ts` передаёт `isDesktopAppClient()`. `chat-push.tsx`, `push-settings-section.tsx`: при `"desktop-off"` возвращают `null`. `InstallPrompt.tsx`: `nativeApp: isNativeApp() || isDesktopAppClient()`. `shouldShowPrompt` не трогаем.

- [ ] **Step 4: Прошли** — `npm run test:run -- desktop device` PASS.

- [ ] **Step 5: Маршрут и публичный путь**

`route.ts`: `export function GET() { return NextResponse.redirect(WINDOWS_DOWNLOAD_URL, 302); }` (без кэша). `proxy.ts` PUBLIC_PATHS: `"/download"`. Тест в `desktop.test.ts` не нужен; проверка — `curl -I localhost:3000/download/windows` → 302 на GitHub.

- [ ] **Step 6: Кнопка на лендинге**

`copy.ts`: в `LandingCopy.hero` поля `windowsTop: string; windows: string;` и значения в 6 локалях: de «Laden für» / «KEPwise für Windows laden», ru «Скачать для» / «KEPwise для Windows», ro «Descarcă pentru» / «KEPwise pentru Windows», en «Download for» / «KEPwise for Windows», tr «İndir:» / «Windows için KEPwise», pl «Pobierz na» / «KEPwise na Windows». `page.tsx`: рядом с кнопкой App Store такая же кнопка с иконкой Windows (четыре квадрата, inline SVG), `href="/download/windows"`, без `target=_blank`; `aria-label={t.hero.windows}`. Под обеими кнопками `ctaNote` остаётся.

- [ ] **Step 7: Справочник ассистента**

В `app-guide.ts` новый блок «═══ KEPWISE НА КОМПЬЮТЕРЕ С WINDOWS ═══»: откуда скачать (кнопка на kepwise.de → `/download/windows`), что при первом запуске Windows показывает окно SmartScreen «Защита Windows» и надо нажать «Подробнее → Выполнить в любом случае» (установщик не подписан, это ожидаемо), вход обычным паролем, крестик сворачивает в значок возле часов, выход — правый клик по значку → «Выйти», обновляется сам, уведомлений на компьютере нет (только телефон и iPad), ссылки из писем открываются в браузере.

- [ ] **Step 8: Все сторожа**

Run: `npm run lint && npm run test:run && npm run qa:map && npm run qa:routes`
Expected: зелёные (паритет `copy.test.ts`, `keys-exist`, `app-guide.test.ts`).

- [ ] **Step 9: Визуальная проверка**

`npm run build && npm run start`, лендинг на 1440 и на телефоне 390: две кнопки в hero выглядят одинаково, не ломают строку; скриншот. Открыть сайт из `npm run dev` оболочки (Task 2) — баннера «Установить» и предложений push в чате/настройках нет.

- [ ] **Step 10: Commit**

```bash
git add src/lib/native/desktop.ts src/lib/native/desktop.test.ts src/app/download src/lib/site.ts src/proxy.ts src/components/pwa/InstallPrompt.tsx src/lib/push src/components/chat/chat-push.tsx src/components/settings/push-settings-section.tsx src/lib/landing/copy.ts src/app/page.tsx src/lib/assistant/app-guide.ts
git commit -m "feat(site): кнопка «Скачать для Windows», сайт узнаёт приложение Windows"
```

---

### Task 8: Проверка в Windows 11 (UTM) и заметка «Что нового»

**Files:**
- Modify: `desktop/RELEASE.md` (раздел «Проверено»), `CHANGELOG.md`, `src/lib/whats-new.ts`, `messages.ts` (через скилл `whats-new`)

- [ ] **Step 1: Прогон в виртуалке** (владелец кликает, я веду; снимки в `qa/desktop-windows-2026-11/`)

Скачать с лендинга (localhost недоступен из VM без проброса — брать с GitHub Releases или с прода после деплоя) → SmartScreen «Подробнее → Выполнить» → установка «для пользователя» → ярлык → заставка → вход (Turnstile) → список машин → PDF акта в «Загрузки» и открылся → кнопка App Store открылась в Edge → крестик → значок у часов → клик → окно мгновенно → «Выйти» → повторный запуск: сессия жива. Три момента: без сети при старте; второй запуск при живом первом; масштаб Windows 150 %.

- [ ] **Step 2: Обновление** — выпустить `desktop-v1.0.1` (любая правка в README не считается; нужна правка в `desktop/`), свернуть 1.0.0 в трей, дождаться установки, проверить версию в «Установленные приложения».

- [ ] **Step 3: «Что нового» сайта** — скилл `whats-new`: один пункт про кнопку «Скачать для Windows» и приложение; версия выбирается в момент выпуска.

- [ ] **Step 4: Итог владельцу** одной строкой: что проверено, что ждёт (секреты, репозиторий), можно ли выпускать.
