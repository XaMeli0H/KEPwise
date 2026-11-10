# Выпуск оболочки KEPwise для Windows

## Ключ подписи обновлений

Установленная программа ставит обновление, только если оно подписано нашим ключом:
открытая половина ключа зашита в `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`),
закрытой подписывается каждый выпуск.

- **Где лежит ключ:** `~/.tauri/kepwise.key` (закрытый) и `~/.tauri/kepwise.key.pub`
  (открытый) на Mac владельца. Закрытый ключ — **никогда не в репозиторий**; держать
  резервную копию в менеджере паролей.
- **Пароль ключа — пустой** (так проще для сборки в CI).
- **Секреты GitHub** (репозиторий сборки, Settings → Secrets and variables → Actions):
  - `TAURI_SIGNING_PRIVATE_KEY` — содержимое файла `~/.tauri/kepwise.key` целиком;
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — **не заводить**: пустой секрет GitHub не сохраняет,
    а отсутствующий секрет Actions подставляет пустой строкой — это и есть пустой пароль.
- **Потеря закрытого ключа = установленные копии больше не обновятся.** Новый ключ
  они не примут: каждому пользователю придётся вручную скачать и поставить новый
  установщик. Ключ не перевыпускать без этой цены.
- **Установщик — только «для пользователя».** Тихая установка обновления
  (`plugins.updater.windows.installMode: "quiet"`) работает лишь при установке в профиль
  пользователя (по умолчанию NSIS — `currentUser`). Не менять
  `bundle.windows.nsis.installMode` на `perMachine` или `both`: обновлению понадобятся права
  администратора, и тихо оно не встанет.

Откуда программа берёт обновления:
`https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/latest.json`.
Проверка — через 30 с после запуска и затем каждые 6 ч, плюс пункт меню значка
«Проверить обновления». Скачанное ставится, только когда главное окно спрятано в трей.

## Выпуск: что делает автоматика

Файл `.github/workflows/desktop.yml` на тег `desktop-vX.Y.Z` (или ручной запуск):

1. собирает установщик NSIS на `windows-latest` и подписывает его ключом из секретов;
2. публикует релиз `vX.Y.Z` в **публичном** репозитории `XaMeli0H/kepwise-desktop`
   с активами `KEPwise_X.Y.Z_x64-setup.exe`, `.sig` и `latest.json` (его читает самообновление);
3. кладёт в тот же релиз копию `KEPwise-Setup-x64.exe` — под этим неизменным именем
   работает ссылка для сайта:
   `https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/KEPwise-Setup-x64.exe`.

Версия релиза берётся из `desktop/package.json`, а не из имени тега: тег лишь запускает сборку
(и обязан ей равняться — workflow это проверяет первым шагом).

## Единоразовая настройка (владелец)

Репозитория и секретов пока нет — без них workflow упадёт. Один раз:

1. **Репозиторий.** GitHub → New repository `kepwise-desktop`, владелец `XaMeli0H`,
   **Public**. Создать с README из одной строки: «Установщики KEPwise для Windows — https://kepwise.de».
   (Нужна хотя бы одна ветка `main` — релиз цепляется к ней.)
2. **Токен.** GitHub → Settings → Developer settings → Fine-grained tokens → Generate:
   - Resource owner: `XaMeli0H`;
   - Repository access: Only select repositories → `kepwise-desktop`;
   - Permissions → Repository → **Contents: Read and write**;
   - срок — по вкусу (по истечении выпуск упадёт на публикации: перевыпустить токен
     и обновить секрет).
3. **Секреты** в репозитории `XaMeli0H/KEPwise` (Settings → Secrets and variables → Actions → New repository secret):
   - `DESKTOP_RELEASE_TOKEN` — токен из шага 2;
   - `TAURI_SIGNING_PRIVATE_KEY` — содержимое `~/.tauri/kepwise.key` целиком;
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — не заводить (пустое значение GitHub не принимает,
     а отсутствующий секрет и так приходит пустой строкой; `gh secret set … --body ""` зависает).
4. **Пробная сборка без релиза.** Actions → desktop → Run workflow → ветка с оболочкой,
   галка `dry_run` включена. Ожидаемо: зелёный прогон, релиза нет. Так проверяется
   сборка и подпись до того, как репозиторий выпуска вообще понадобился.
5. **Первый настоящий выпуск.** Тот же запуск с выключенной `dry_run` (или тег, см. ниже).
   Ожидаемо: в `kepwise-desktop` релиз `v1.0.0` с четырьмя активами. Проверка:
   `curl -I https://github.com/XaMeli0H/kepwise-desktop/releases/latest/download/KEPwise-Setup-x64.exe`
   → `302`, а `…/latest/download/latest.json` открывается и содержит `signature` и `url`.

## Порядок выпуска новой версии

1. Поднять `version` в `desktop/package.json` (и `desktop/package-lock.json`: `npm install --package-lock-only` в `desktop`). Версия обязана
   быть выше предыдущей — иначе установленные копии не увидят обновление. **Тег обязан
   совпадать с версией:** версия `X.Y.Z` → тег `desktop-vX.Y.Z`; иначе первый шаг сборки
   упадёт с понятной ошибкой. `version` в `desktop/src-tauri/Cargo.toml` сборка не
   использует (`tauri.conf.json` читает `../package.json`) — его не трогаем.
2. Коммит и слияние в `main`.
3. Тег и push тега:
   ```sh
   git tag desktop-vX.Y.Z
   git push origin desktop-vX.Y.Z
   ```
4. Дождаться зелёного прогона `desktop` в Actions (первая сборка без кэша — до 20 минут).
5. Проверить релиз в `kepwise-desktop`: четыре актива, `latest.json` показывает новую версию.
6. Проверить обновление на установленной копии: старая версия программы при следующей
   проверке (через 30 с после запуска или пункт меню значка «Проверить обновления»)
   скачивает новую и ставит её, когда окно спрятано в трей.

Если сборка упала на публикации: релиз и тег `vX.Y.Z` могли создаться частично — удалить их
в `kepwise-desktop` и запустить прогон заново (копия `KEPwise-Setup-x64.exe` перезаписывается сама).
