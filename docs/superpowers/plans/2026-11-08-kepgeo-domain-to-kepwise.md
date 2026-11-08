# Перенос адресов KEPgeo на kepwise.de — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Код KEPwise и Telematic работает с именами `gps.kepwise.de`, `geo.kepwise.de`, `geo-api.kepwise.de` и почтой `noreply@kepwise.de`, продолжая принимать старые имена `kepgeo.de` на переходный период; владелец получает пошаговую инструкцию для DNS, VPS, Resend, Vercel и FOTA.

**Architecture:** Фаза 0 спека — только код и документация, в двух репозиториях, двумя ветками. KEPwise: белый список хостов из явного списка корней, один источник адреса по умолчанию, тексты. Telematic: Caddy принимает по одному дополнительному имени на каждую площадку через отдельные переменные (правило «одно значение — одна переменная»), умолчания переезжают, инструкция владельцу живёт в `docs/vps-deploy.md`.

**Tech Stack:** KEPwise — TypeScript, Next.js, vitest (`npm run test:run`). Telematic — Python (`uv run pytest`), Caddy, docker compose.

**Spec:** `docs/superpowers/specs/2026-11-08-kepgeo-domain-to-kepwise-design.md` (в репозитории KEPwise).

## Global Constraints

- Название «KEPgeo» в интерфейсе, ключах словаря, правах и QA-карте не меняется — меняются только домены и почта.
- Новые имена ровно такие: `gps.kepwise.de`, `geo.kepwise.de`, `geo-api.kepwise.de`, `noreply@kepwise.de`.
- Белый список KEPwise принимает `kepwise.de`, `kepgeo.de` и их поддомены, только `https`; `localhost`/`127.0.0.1` — только вне `production` (как сейчас).
- `ROOM_LOGIN_DOMAIN = "rooms.kepgeo.de"` и логин `demo@kepgeo.de` не меняются (строки-логины, не DNS).
- Значения в `.env.example` без пробелов; каждая переменная с умолчанием в Caddyfile передаётся сервису `caddy` в compose с тем же умолчанием (сторожа `tests/test_deploy_config.py`).
- Словарь KEPwise: при правке значения ключа — все 6 локалей разом, затем `npm run test:run`.
- Коммиты — списком файлов, не `git add -A`: в Telematic на `main` лежат чужие незакоммиченные правки (`compose.yaml`, `src/telematic_api/link_api.py`, `tests/test_link_api.py` от 11.10) — их не трогать и не коммитить. Пуш Telematic делает владелец. Коммит/пуш KEPwise — только по команде владельца (`/ship`).
- Старые спеки и планы в `docs/superpowers/` не править.
- Сообщение коммита заканчивать строкой `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

## Review Focus

1. Адрес `https://kepwise.de.evil.com` и `https://notkepwise.de` — белый список обязан отказать (тест в задаче 1).
2. `KEPGEO_HOST_BASE_URL` в проде со старым именем — код не ловит, ловит шаг владельца; инструкция обязана содержать этот шаг до деплоя KEPwise (задача 6).
3. В `.env.example` новая переменная с пробелом или с пустым умолчанием в compose уронит Caddy — сторожа задачи 4 должны пройти без ослабления.
4. Клиент `/v1` с заголовком Authorization за 301 не ходит — инструкция фазы 3 не должна предлагать редирект для `api.kepgeo.de` (задача 6).
5. Поиск `kepgeo.de` по `src scripts supabase` в KEPwise после задач 1–3 даёт ноль (задача 3, шаг проверки).

---

## Часть A — KEPwise (ветка `chore/kepgeo-domain-kepwise` от `main`)

Перед началом: `git fetch origin && npm run prepare`, затем `git checkout -b chore/kepgeo-domain-kepwise origin/main`.

### Task 1: Белый список хостов на два домена

**Files:**
- Modify: `src/lib/telematics/hosts.ts`
- Test: `src/lib/telematics/hosts.test.ts`

**Interfaces:**
- Produces: `export const KEPGEO_ALLOWED_ROOTS: readonly string[] = ["kepwise.de", "kepgeo.de"]` и прежняя `validKepgeoBaseUrl(value, env)` с тем же контрактом.

- [ ] **Step 1: Дописать падающие проверки в `hosts.test.ts`** в существующий `it("KEPgeo: только https …")` (переименовать в «только https на kepwise.de или kepgeo.de»):

```ts
expect(validKepgeoBaseUrl("https://geo-api.kepwise.de")).toBe(true);
expect(validKepgeoBaseUrl("https://kepwise.de/v1")).toBe(true);
expect(validKepgeoBaseUrl("https://api.kepgeo.de")).toBe(true); // переходный период
expect(validKepgeoBaseUrl("https://kepwise.de.evil.com")).toBe(false);
expect(validKepgeoBaseUrl("https://notkepwise.de")).toBe(false);
expect(validKepgeoBaseUrl("http://geo-api.kepwise.de")).toBe(false);
```

- [ ] **Step 2: Запустить, убедиться в падении.** `npx vitest run src/lib/telematics/hosts.test.ts` — FAIL на `geo-api.kepwise.de`.

- [ ] **Step 3: Реализовать.** В `hosts.ts` завести `KEPGEO_ALLOWED_ROOTS` и переписать последнюю строку `validKepgeoBaseUrl`: хост равен корню или оканчивается на `"." + корень` для любого корня из списка. Обновить комментарий в шапке файла: «хост — только kepwise.de или kepgeo.de (второй — до конца переезда, см. спек 2026-11-08)».

- [ ] **Step 4: Запустить, PASS.** Та же команда.

- [ ] **Step 5: Commit** `git add src/lib/telematics/hosts.ts src/lib/telematics/hosts.test.ts && git commit -m "chore(kepgeo): белый список хостов — kepwise.de рядом с kepgeo.de"`.

### Task 2: Один адрес по умолчанию — `geo-api.kepwise.de`

**Files:**
- Modify: `src/lib/telematics/kepgeo-host.ts:20` (`KEPGEO_HOST_DEFAULT_URL`)
- Modify: `src/lib/actions/platform.ts:1079` (убрать локальную `KEPGEO_BASE_URL`, импортировать `KEPGEO_HOST_DEFAULT_URL`)
- Modify: `scripts/seed-pilot.ts:1077`, `src/lib/telematics/types.ts:125` (комментарий), `src/lib/actions/platform-kepgeo.ts:40` (комментарий), `src/lib/telematics/kepgeo-card.ts:240` (комментарий `geo.kepwise.de/s/`)
- Test: `src/lib/telematics/kepgeo-host.test.ts`, `src/lib/telematics/kepgeo.test.ts`

**Interfaces:**
- Produces: `KEPGEO_HOST_DEFAULT_URL === "https://geo-api.kepwise.de"`; `platform.ts` больше не объявляет свою константу.

- [ ] **Step 1: Поменять ожидания в тестах.** В `kepgeo-host.test.ts` все `https://api.kepgeo.de` → `https://geo-api.kepwise.de` (строки 21, 32, 55, 61, 62). В `kepgeo.test.ts` фикстуры `baseUrl` и ожидаемые URL (63, 71, 91, 308, 335, 349, 388) → `geo-api.kepwise.de`; share-url на строке 382 → `https://geo.kepwise.de/s/abc`.

- [ ] **Step 2: Запустить, FAIL.** `npx vitest run src/lib/telematics/kepgeo-host.test.ts` — падает `resolveHostBaseUrl("")`.

- [ ] **Step 3: Реализовать.** Константа → новое имя. В `platform.ts` удалить `KEPGEO_BASE_URL`, заменить все её использования на импорт `KEPGEO_HOST_DEFAULT_URL` из `@/lib/telematics/kepgeo-host` (проверить, что файл не тянет серверных зависимостей, несовместимых с `"use server"` — он уже импортируется в actions). Сид и комментарии — новое имя.

- [ ] **Step 4: Запустить, PASS.** `npx vitest run src/lib/telematics` и `npx tsc --noEmit`.

- [ ] **Step 5: Commit** списком изменённых файлов, сообщение `chore(kepgeo): адрес по умолчанию — geo-api.kepwise.de, одна константа`.

### Task 3: Тексты — словарь, юридические страницы, CHANGELOG

**Files:**
- Modify: `src/lib/i18n/messages.ts` — ключ `kgHostBadUrl` в 6 локалях (строки 4567, 12246, 19925, 27604, 35283, 42962)
- Modify: `src/app/datenschutz/page.tsx:93,270`, `src/app/legal/avv/page.tsx:114` — `api.kepgeo.de` → `geo-api.kepwise.de`
- Modify: `CHANGELOG.md` — новая секция сверху

- [ ] **Step 1: Словарь.** Значения `kgHostBadUrl` (смысл: «Адрес KEPgeo недопустим — разрешён только kepwise.de», тон «ты» не нужен, это сообщение об ошибке). DE: `Adresse KEPgeo ungültig — nur kepwise.de ist erlaubt.`; RU: `Адрес KEPgeo недопустим — разрешён только kepwise.de.`; RO: `Adresa KEPgeo e invalidă — doar kepwise.de e permis.`; EN: `KEPgeo address invalid — only kepwise.de is allowed.`; TR: `KEPgeo adresi geçersiz — yalnızca kepwise.de'ye izin var.`; PL: `Adres KEPgeo niedozwolony — dozwolone tylko kepwise.de.`

- [ ] **Step 2: Юридические страницы.** Три замены домена, слово «KEPgeo» рядом остаётся.

- [ ] **Step 3: CHANGELOG.** Секция без версии-релиза не нужна: добавить в начало после шапки

```
## Unreleased — адреса KEPgeo переезжают на kepwise.de

_Без заметки «Что нового»: для пользователя ничего не меняется — KEPwise ходит в KEPgeo по новому адресу `geo-api.kepwise.de`, старый принимается до конца переезда._
```

(версию проставит `/ship` в момент выпуска по правилу «версию выбирают в момент выпуска»).

- [ ] **Step 4: Проверка.** `npm run test:run` — зелёный (паритет, keys-exist, whats-new). Затем `grep -rI "kepgeo\.de" src scripts supabase` — пусто.

- [ ] **Step 5: Commit** `chore(kepgeo): тексты и юридические страницы — geo-api.kepwise.de`.

### Task 3a: SQL для владельца (без кода)

- [ ] Положить в конец `docs/superpowers/specs/2026-11-08-kepgeo-domain-to-kepwise-design.md` раздел «SQL для фазы 1, шаг 5»: запрос `select organization_id, provider, enabled, config->>'baseUrl' as base_url from telematics_connections where provider = 'kepgeo';` и `update telematics_connections set config = jsonb_set(config, '{baseUrl}', '"https://geo-api.kepwise.de"') where provider = 'kepgeo' and config->>'baseUrl' = 'https://api.kepgeo.de';` (таблица `telematics_connections`, провайдер `kepgeo` — проверено по миграции 075 и `platform-kepgeo.ts:124`). Коммит вместе с задачей 3.

## Часть B — Telematic (ветка `chore/domain-kepwise` от `main`)

Перед началом: `git stash` **не делать** (чужие правки остаются в рабочем дереве, они не мешают: задачи ниже не трогают `link_api.py`, `test_link_api.py`; `compose.yaml` трогают — правку вносить поверх, коммитить только свои строки через `git add -p`).

### Task 4: Caddy принимает старые и новые имена

**Files:**
- Modify: `Caddyfile:88` (площадка приложения), `Caddyfile:113` (площадка API)
- Modify: `compose.yaml:218-223`
- Modify: `.env.example:15-23,120-135`
- Test: `tests/test_deploy_config.py`

**Interfaces:**
- Produces: переменные `SITE_ALIAS_3` (пустое по умолчанию), `API_SITE_ALIAS_1` (пустое), умолчание `API_SITE_ADDRESS=geo-api.kepwise.de` в Caddyfile и compose.

- [ ] **Step 1: Тест.** В `test_deploy_config.py` добавить

```python
def test_caddy_sites_accept_transition_aliases():
    caddy = (ROOT / "Caddyfile").read_text(encoding="utf-8")
    assert "{$SITE_ALIAS_3:}" in caddy
    assert "{$API_SITE_ALIAS_1:}" in caddy
    env = _compose_environment("caddy")
    assert env["SITE_ALIAS_3"] == "${SITE_ALIAS_3:-}"
    assert env["API_SITE_ALIAS_1"] == "${API_SITE_ALIAS_1:-}"
    assert _caddy_default_values()["API_SITE_ADDRESS"] == "geo-api.kepwise.de"
```

- [ ] **Step 2: FAIL.** `uv run pytest tests/test_deploy_config.py -v`.

- [ ] **Step 3: Реализовать.** Caddyfile: строка 88 → `{$SITE_ADDRESS} {$SITE_ALIAS_1:} {$SITE_ALIAS_2:} {$SITE_ALIAS_3:} {`; строка 113 → `{$API_SITE_ADDRESS:geo-api.kepwise.de} {$API_SITE_ALIAS_1:} {`; комментарии над блоками — новое имя, упоминание переезда и что `api.kepgeo.de` живёт в `API_SITE_ALIAS_1` до фазы 3. compose: добавить `SITE_ALIAS_3: ${SITE_ALIAS_3:-}`, `API_SITE_ALIAS_1: ${API_SITE_ALIAS_1:-}`, умолчание `API_SITE_ADDRESS` → `geo-api.kepwise.de`. `.env.example`: `SITE_ALIAS_3=`, пример в комментарии `geo.kepwise.de`, `#API_SITE_ADDRESS=geo-api.kepwise.de`, `#API_SITE_ALIAS_1=`, `MAIL_FROM=noreply@kepwise.de`, комментарий про Resend — домен `kepwise.de`.

- [ ] **Step 4: PASS.** `uv run pytest tests/test_deploy_config.py -v` — все, включая сторожа умолчаний и пробелов.

- [ ] **Step 5: Commit** `git add Caddyfile .env.example tests/test_deploy_config.py && git add -p compose.yaml` (только свои строки) → `chore(domain): Caddy — geo-api.kepwise.de по умолчанию, псевдонимы на переезд`.

### Task 5: Скрипты, фикстуры тестов, комментарии в коде

**Files:**
- Modify: `scripts/make-env.sh:25`, `scripts/link-site.sh:3,18`, `scripts/ios/run.sh:62,64,97` (URL → `https://geo.kepwise.de`; логин `demo@kepgeo.de` оставить), `scripts/ios/README.md`, `scripts/ios/layout.swift` (только если там URL, логин не трогать)
- Modify: `src/telematic_api/companies.py:135` — комментарий над `ROOM_LOGIN_DOMAIN`: «исторический домен в строке логина; в сеть не ходит, менять нельзя — сломает соответствие заведённым комнатам»; `src/telematic_api/link_shares.py:7` — `geo.kepwise.de/s/<ключ>`
- Test: `tests/test_mail.py`, `tests/test_api_settings.py`, `tests/test_link_v1.py`, `tests/test_invite_route.py`, `tests/test_app_companies.py`, `tests/test_app_manage.py`, `tests/test_host_api.py`

- [ ] **Step 1: Фикстуры.** В каждом тесте заменить `kepgeo.de` → `geo.kepwise.de` и `noreply@kepgeo.de` → `noreply@kepwise.de` там, где домен — пример адреса. Оставить без изменений: `test_host_api.py:304` (`rooms.kepgeo.de` — проверяет формат логина комнаты) и любые проверки логина `demo@kepgeo.de`. Если тест сравнивает с константой из кода, менять константу, а не ожидание.

- [ ] **Step 2: Запустить всё.** `uv run pytest` — зелёный. (Чужие незакоммиченные правки `link_api` могут иметь свои тесты — если падают они, не чинить, записать в итог владельцу.)

- [ ] **Step 3: Скрипты и комментарии.** По списку файлов выше.

- [ ] **Step 4: Проверка.** `grep -rIn "kepgeo\.de" src scripts tests Caddyfile compose.yaml .env.example` — остаются только `rooms.kepgeo.de` (companies.py, test_host_api.py) и `demo@kepgeo.de` (ios).

- [ ] **Step 5: Commit** списком файлов → `chore(domain): скрипты и фикстуры — geo.kepwise.de, noreply@kepwise.de`.

### Task 6: Документация и инструкция владельцу

**Files:**
- Modify: `docs/vps-deploy.md` — новый раздел «Переезд с kepgeo.de на kepwise.de (ноябрь 2026)» перед разделом про площадку API (строка ~564); правка таблицы имён (строки 708–709) и примеров (`make-env.sh fleet.kepgeo.de` → `geo.kepwise.de`)
- Modify: `docs/fmc150-config.md:42,51,56,64` — `gps.kepwise.de`, `geo.kepwise.de`; абзац «трекеры, настроенные до ноября 2026, переводятся задачей FOTA — см. vps-deploy.md»
- Modify: `docs/v1-api.md`, `docs/h1-host-api.md`, `docs/pilot-checklist.md` — имя площадки `geo-api.kepwise.de`, одной строкой «до конца переезда отвечает и `api.kepgeo.de`»
- Modify: `docs/resheniya.md` — запись «08.11.2026: адреса переезжают на kepwise.de, название KEPgeo остаётся; дата истечения домена kepgeo.de — заполнить из INWX»
- Modify: `CHANGELOG.md` — секция `## Unreleased — адреса на kepwise.de`

- [ ] **Step 1: Раздел «Переезд» в `vps-deploy.md`.** Написан для человека, который делает это впервые: каждая команда целиком и что должно быть на выходе. Содержание — фазы 1–3 спека дословно по шагам, с такими конкретными блоками:
  - Фаза 1.1 INWX: три A-записи на `212.47.76.181`, у `gps` TTL 300; проверка `dig +short gps.kepwise.de geo.kepwise.de geo-api.kepwise.de` → три строки с адресом.
  - Фаза 1.2 VPS: `git pull` в каталоге установки; правка `.env` — полный список строк (`SITE_ADDRESS=geo.kepwise.de`, `SITE_ALIAS_1=kepgeo.de`, `SITE_ALIAS_2=www.kepgeo.de`, `SITE_ALIAS_3=fleet.kepgeo.de`, `API_SITE_ADDRESS=geo-api.kepwise.de`, `API_SITE_ALIAS_1=api.kepgeo.de`, `PUBLIC_URL=https://geo.kepwise.de`, `MAIL_FROM=noreply@kepwise.de`); пересоздание Caddy по уже описанному в файле правилу (правка Caddyfile не подхватывается `make prod`); проверка `curl -sI https://<имя>/ | head -1` на все 6 веб-имён и `curl -sI https://geo-api.kepwise.de/v1/ | head -1` → `401`.
  - Фаза 1.3 Resend: где смотреть статус домена, что делать, если не Verified; проверка — приглашение себе.
  - Фаза 1.3a Vercel: Settings → Environment Variables → `KEPGEO_HOST_BASE_URL`: есть — сменить/удалить; затем Redeploy.
  - Фаза 1.4–1.5: деплой KEPwise (`/ship` в сессии KEPwise), SQL из спека, проверка «проверить связь» и карточка KEPgeo фирмы в платформенном кабинете (`/h1`).
  - Фаза 1.6 сообщение коллегам — текст RU и RO в формате апдейтов (эмодзи-разделы, без HTML): новый адрес `geo.kepwise.de`, войти заново, ярлык на экране добавить заново, данные на месте.
  - Фаза 2: таблица трекеров (Пилот 1, KW BL 21, KW BL 54, пустые строки для склада), колонки «Domain сейчас», «задача FOTA создана», «отметился на новом». Как завести задачу в FOTA Web (Tasks → Create → Configuration с изменённым Domain, или `setparam` по GPRS через Traccar — исполнитель выбирает по `fmc150-config.md`). Проверка — точки в Telematic за последние 10 минут.
  - Фаза 3: блок Caddyfile с `redir https://geo.kepwise.de{uri} 301` для трёх старых веб-имён (готовый фрагмент); `api.kepgeo.de` — **без редиректа**, просто убрать `API_SITE_ALIAS_1` после п. 1.4–1.5; белый список KEPwise — отдельный релиз; перевыпуск живых ссылок `/s/`; выключение автопродления в INWX только при закрытом списке фазы 2, иначе продлить на год; удаление домена из Resend.
  - Откат каждой фазы одной строкой.

- [ ] **Step 2: Остальные документы** по списку файлов.

- [ ] **Step 3: Проверка.** `grep -rIn "kepgeo\.de" docs CHANGELOG.md | grep -v "docs/superpowers"` — остаются только упоминания в разделе «Переезд», в `resheniya.md` (история и новая запись) и в CHANGELOG. `uv run pytest` зелёный.

- [ ] **Step 4: Commit** списком файлов → `docs(domain): переезд на kepwise.de — инструкция владельцу, новые имена в документации`.

## Итог владельцу (после задач 1–6)

Одной строкой на ветку, как велит AGENTS.md: KEPwise `chore/kepgeo-domain-kepwise` — готова к `/ship` **после** фазы 1.1–1.3a; Telematic `chore/domain-kepwise` — готова к пушу владельцем, затем `git pull` на VPS. Плюс напоминание про чужие незакоммиченные правки в Telematic.
