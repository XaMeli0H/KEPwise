# KEPwise — оболочка для Windows (Tauri 2)

Оболочка на Tauri 2 открывает **https://kepwise.de/fleet** в нативном окне. Всё
содержимое — тот же сайт: обновления едут обычным деплоем Vercel, без новой сборки
приложения. Пересобирать и выпускать установщик нужно, только когда меняется сама
оболочка (иконка, окна, нативные функции).

Сайт эту папку не собирает и не проверяет (исключена в `tsconfig.json` и
`eslint.config.mjs`), у неё свой `package.json`. Фреймворка и сборки фронтенда нет:
локальны только `splash.html` и `offline.html`.

## Что внутри

| Файл | Зачем |
|---|---|
| `src-tauri/tauri.conf.json` | Идентификатор `de.kepwise.desktop`, версия из `package.json`, цель сборки `nsis`, языки установщика, окон в конфиге нет |
| `src-tauri/src/lib.rs` | `run()`: создаёт главное окно (1366×860, минимум 1024×700, масштаб Ctrl +/− выключен) с адресом `SITE_URL` |
| `src-tauri/src/main.rs` | Точка входа, зовёт `kepwise_desktop_lib::run()` |
| `src-tauri/capabilities/default.json` | Права окон `main`, `splash`, `child-*`; плагины добавляют свои |
| `src-tauri/icons/` | Иконки, генерируются `npm run icons` из `kepwise-logo/NEW2/deliver/02-app-icons/ios-1024.png` |
| `ui/splash.html` | Заставка: фон `#0f1b35` и логотип, без текста |
| `ui/offline.html` | Экран «Нет соединения» с кнопкой «Повторить» (6 языков по `navigator.language`) |

## Запуск на Mac

Нужны Rust (`rustup`), Xcode Command Line Tools и Node 22+.

```sh
cd desktop
npm install
npm run dev     # первая сборка Rust качает крейты, дальше быстро
```

Откроется окно «KEPwise» с сайтом. Установщик Windows собирается на Windows или в CI
(`npm run build`); порядок выпуска — в разделе «Выпуск» ниже.

## Что меняется на сайте, а что в оболочке

- **На сайте (деплой Vercel):** все экраны, тексты, права, данные. Оболочка ничего из этого не знает.
- **В оболочке (новый установщик):** иконка, размеры и поведение окна, заставка, экран «Нет соединения», нативные функции.

## Выпуск

Установщик собирает GitHub Actions (`.github/workflows/desktop.yml`) по тегу
`desktop-vX.Y.Z` и публикует в публичный репозиторий `XaMeli0H/kepwise-desktop`
вместе с `latest.json` для самообновления. Пошаговый порядок, единоразовая настройка
секретов и правила ключа подписи — в [`RELEASE.md`](RELEASE.md).
