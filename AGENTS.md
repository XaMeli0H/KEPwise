<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# KEPwise — конвенции проекта

Подробный продуктовый план и порядок работ: `docs/ROADMAP.md`. Зафиксированные
решения по схеме (архив вместо удаления, `tours` как сущность, `vehicle_class`) — там же.

## Архитектура (неизменные правила)

- **Мультиарендность везде.** Каждая прикладная таблица имеет `organization_id uuid references organizations`.
  Никаких запросов без привязки к организации.
- **Безопасность в два слоя (defense-in-depth):**
  1. **RLS в БД** — на каждой таблице, через хелперы из `001_organizations_and_auth.sql`:
     `current_user_is_active_member(org_id)`, `current_user_is_org_admin(org_id)`,
     `current_user_has_module(org_id, '<module_key>')`.
  2. **Гард в server action** — `getSessionContext()` + `hasModuleAccess(session, '<module_key>')`
     с bypass для роли `admin` (см. `requireFleetAccess` в `src/lib/actions/fleet.ts`).
- **Доступ к модулям** хранится в `organization_members.module_access jsonb`. Роли:
  `admin / operations / fleet / maintenance / claims / hr / foreman`.
- **История — append-only.** Для аудита (HGB 10 лет) пишем события в отдельные таблицы
  (образец: `vehicle_odometer_entries`, `vehicle_status_events`), не правим/удаляем.
- **`updated_at`** — через триггер `set_updated_at()`, не вручную.

## Новый модуль = вертикальный срез (в этом порядке)

1. **Миграция** `supabase/migrations/<timestamp>_<NNN>_<name>.sql`: таблицы (+`organization_id`),
   индексы по `organization_id`, `enable row level security`, политики через хелперы выше.
2. **Типы** — обновить `src/types/database.ts`.
3. **Server actions** `src/lib/actions/<module>.ts`: `"use server"`, гард `require<Module>Access()`,
   `createClient()` из `@/lib/supabase/server`, insert с `organization_id`, `revalidatePath`.
4. **Чистая логика** `src/lib/<module>/*.ts` — без I/O, с колокейт-тестами `*.test.ts` (Vitest).
5. **UI** `src/app/(app)/<module>/` + компоненты `src/components/<module>/`. Mobile-first.
6. **Seed** — расширить `scripts/seed-pilot.ts` пилотными данными.
7. **i18n (паритет 6 языков)** — строки в `src/lib/i18n/messages.ts` для ВСЕХ 6 локалей
   (`de, ru, ro, en, tr, pl`), не хардкодить. Каждый новый ключ добавляется во все 6 —
   `src/lib/i18n/messages.test.ts` проверяет паритет. Локаль выводить через
   `resolveLocale(session.profile?.locale)`, не ad-hoc тернарником. Голосовая локализация
   отдельно (AI-трек).

## Локальный цикл Supabase

```bash
# Docker Desktop должен быть запущен
npx supabase start          # поднять стек (Studio :54323, API :54321, DB :54322)
npm run db:reset            # пересоздать БД + применить все миграции
npm run seed                # пилотные данные (admin@kepwise.local / kepwise-demo)
npm test                    # Vitest (watch);  npm run test:run — один прогон
```

После новой миграции — всегда `npm run db:reset`, миграции не редактируем задним числом.

## Операции (деплой, облако, i18n, экономия)

- **Пилот — в облаке:** Vercel (регион `fra1`) + Supabase Cloud (Frankfurt). Прод: **https://kepwise.de** (домен на INWX с 2026-07-18; старый `kepwise.vercel.app` отдаёт 308 на apex, `www` тоже). Канонические URL, robots, sitemap, OG и JSON-LD берут адрес из env `NEXT_PUBLIC_SITE_URL` через `src/lib/site.ts` — хардкодить домен нигде не надо.
- **Цикл отправки изменений** — есть команда **`/ship`** (`.claude/commands/ship.md`): `lint → test:run → build → commit → git push → автодеплой Vercel → проверка Ready`. Репозиторий GitHub `XaMeli0H/KEPwise` связан с Vercel-проектом: push в `main` = production-деплой, **`vercel --prod` вручную не вызывать** (дубль). Автор коммитов — `XaMeli0H <dizertot@gmail.com>` (глобальный git config; другая почта = Blocked-деплой на Hobby). Коммит/пуш только когда пользователь попросил (или вызвал `/ship`). Сообщения коммитов заканчивать строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Миграции в облако применяет пользователь сам** через SQL Editor в Supabase Dashboard: новую миграцию отдавать ему полным текстом в чат + запрос-проверку, ДО пуша зависимого кода. Файл миграции всё равно кладём в `supabase/migrations/` для локального `db:reset`.
- **Релиз без заметки «Что нового» не выпускаем.** Меняется что-то для пользователя — запись в `CHANGELOG.md` и следом заметка: `whatsNew1…N` во всех 6 локалях плюс `WHATS_NEW_VERSION` в `src/lib/whats-new.ts` под версию из журнала. Сверяет их `src/lib/whats-new.test.ts`, поэтому забыть нельзя — `npm run test:run` упадёт. Текст простой и только про то, что человек увидит в работе; истории у заметки нет, следующий релиз переписывает список.
- **Термины — по глоссарию, а не по словарю переводчика.** Немецкий рынок — якорь: осмотр перед выездом называется `Abfahrtkontrolle`, а не «Rundgang», иначе водитель процесс не узнает. Список терминов и правило «когда немецкое слово не переводят» — `docs/i18n-glossary.md`; сторож — `src/lib/i18n/glossary.test.ts`, он объясняет причину прямо в тексте падения.
- **i18n — паритет 6 языков обязателен.** Новый ключ добавлять во все 6 локалей сразу: **`npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`**, затем `npm run test:run` (тест паритета `messages.test.ts`). Локаль выводить через `resolveLocale`/`resolveRequestLocale`.
- **Качество — приоритет, не экономия.** Не урезаем проверки, влияющие на качество: для UI-изменений делаем **реальную визуальную проверку** (в т.ч. скриншот, если он подтверждает результат); читаем то, что действительно нужно для корректности. Режем только **лишнее**: повторное чтение уже имеющегося большого файла, дубль-скриншоты неизменного. Временные артефакты (png, `.playwright-mcp/`, одноразовые скрипты) всё равно убираем за собой.

## Грабли: тихие отказы

Ни одна из этих ошибок не даёт исключения или строки в логе — код «работает», а результата нет. Все уже случались на этом проекте.

- **Платформенный UPDATE чужой организации — только через `createAdminClient()`** после `requirePlatform()`. RLS разрешает UPDATE `organizations` лишь админам самой организации, поэтому через обычный клиент правка молча теряется: ноль строк, без ошибки. Образцы — `setOrgCarrier`, `setOrgLimit`.
- **После «миграция применена в облаке» — проверять запросом**, а не верить на слово. Миграция 065 два дня считалась применённой, пока учёт расхода ИИ молча стоял (роуты лишь писали `console.error`); данные за 13–15.07 потеряны безвозвратно.
- **После `npm run db:reset` сид падает с `AuthRetryableFetchError` / 502 — перезапусти Kong**: `docker restart supabase_kong_kepwise`. Контейнеры auth/storage/realtime пересоздаются, а шлюз держит их старые адреса; сами контейнеры при этом «healthy», и причина по логам не видна. Проверка: `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:54321/auth/v1/health` должен вернуть 200.
- **`scripts/seed-pilot.ts` сам читает `.env.local` и перезаписывает уже экспортированные переменные.** Поэтому `SUPABASE_SERVICE_ROLE_KEY=… npm run seed` для облака не сработает — засеется то, что в файле. Чтобы засеять другую базу, временно подмени `.env.local` и верни обратно. Симптом, если забыть: сид рапортует «User ready», но в целевой базе пользователей нет, а вход даёт `invalid_credentials`.
- **PostgREST в пакетной вставке подставляет NULL, а не умолчание схемы.** Для ОДНОГО объекта пропущенная колонка просто не попадает в INSERT и берёт `default` из миграции — на этом стоит `src/lib/import/insert-values.ts` («не пишем того, чего не было в файле»). Но `insert([a, b])` строит один INSERT по объединению ключей и подставляет NULL там, где ключа в строке нет. Симптом: `null value in column "tax_id" violates not-null` при вставке разнородных строк — или, если колонка nullable, молча записанный NULL вместо осмысленного умолчания. Разнородные строки вставлять раздельно (образец — офисный штат в `scripts/seed-pilot.ts`).
- **`t(locale, key)` принимает любую строку**: неизвестный ключ возвращается как есть, и пользователь видит `importNoRights` вместо текста. Типы это не ловят — ловит `src/lib/i18n/keys-exist.test.ts`, сверяющий все литеральные ключи кода со словарём.
- **У `module_access.ai` инвертированная семантика**: `"none"` запрещает, а отсутствие ключа разрешает. Проверять через `hasAiAccess`, не сравнением напрямую.

## Гарды, которые легко забыть

- **Биллинг-гейт — это три разные функции** в `src/lib/auth/session.ts`, не одна. `canWrite(session)` отвечает, может ли организация писать вообще (полный доступ только при `accessLevel === "full"`; `read_only` и `blocked` запись закрывают). `canEditModule(session, module)` — права на модуль **и** `canWrite` вместе. `assertCanWrite(session)` кидает `SubscriptionReadOnlyError` и нужен админским действиям, которые не проходят через `canEditModule`: team, organization, responsibilities.
- **Редирект по пользовательскому значению — только через `safeNextPath`** из `@/lib/auth/safe-next`. Проверка «начинается со слэша» недостаточна: `/\evil.com` и `//evil.com` её проходят. Эталон применения — `src/lib/actions/auth.ts`.
- **2FA стоит точечно, а не глобально.** Проверка `aal2` живёт в локальной `requireAdmin` внутри `src/lib/actions/team.ts` и закрывает раздел «Команда и права». Глобальный гейт делали и намеренно откатили — не предлагать снова. У `responsibilities.ts` своя `requireAdmin` без aal2, и это осознанно.

## Проверка на устройствах

- **На телефоне тестировать только прод-сборкой** (`npm run build && npm run start`). За публичным туннелем `next dev` ломает HMR-вебсокет и блокирует кросс-origin dev-ресурсы, из-за чего **server actions вообще не вызываются**. Выглядит как «кнопка не работает», хотя на localhost всё в порядке.
- **Порт 3000 бывает занят висящим next-server** с прошлых сессий. Сверяй порт из вывода `npm run dev` с адресом в браузере: однажды полчаса ушло на отладку «фикс не работает», пока правки собирались на :3001, а браузер смотрел старый код на :3000.
- **iOS-зум закрыт правилом в `globals.css`**: `font-size: max(16px, 1em)` для `input`, `select`, `textarea` под `@supports (-webkit-touch-callout: none)` — Safari авто-зумит на контролах меньше 16px. Новые инпуты можно оставлять `text-sm`, правило глобальное. **`maximum-scale` возвращать нельзя** — его убрали ради WCAG 1.4.4, pinch-зум страницы должен работать.

## Продуктовые решения, которые не пересматриваем

- **Водитель — якорь, машина следует за ним.** Туры создаются и назначаются только в «Сотрудниках»; из формы автопарка поля тура убраны, карточка показывает туры закреплённого водителя. FLEX — свойство водителя (`employees.is_flex`), не тура и не машины. У одного сотрудника может быть несколько туров.
- **Лендинг обещает конкретную модель подписки**: договор берётся сразу, первые 30 дней отмена бесплатна, после второго месяца действует годовой контракт, цена пилотных клиентов зафиксирована на 12 месяцев, сегмент — от 5 машин. Поэтому формулировки «ohne Karte», «Monatlich kündbar» и «kostenlos starten» возвращать нельзя: они станут враньём.
- **Юридические страницы на проде в статусе черновика — осознанный выбор.** Пока идёт внутренний тест без продаж, легализация отложена до первых клиентов. Не поднимать это как срочную проблему.
