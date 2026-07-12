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

- **Пилот — в облаке:** Vercel (регион `fra1`) + Supabase Cloud (Frankfurt). Прод: https://kepwise.vercel.app.
- **Цикл отправки изменений** — есть команда **`/ship`** (`.claude/commands/ship.md`): `lint → test:run → build → commit → git push → автодеплой Vercel → проверка Ready`. Репозиторий GitHub `XaMeli0H/KEPwise` связан с Vercel-проектом: push в `main` = production-деплой, **`vercel --prod` вручную не вызывать** (дубль). Автор коммитов — `XaMeli0H <dizertot@gmail.com>` (глобальный git config; другая почта = Blocked-деплой на Hobby). Коммит/пуш только когда пользователь попросил (или вызвал `/ship`). Сообщения коммитов заканчивать строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Миграции в облако применяет пользователь сам** через SQL Editor в Supabase Dashboard: новую миграцию отдавать ему полным текстом в чат + запрос-проверку, ДО пуша зависимого кода. Файл миграции всё равно кладём в `supabase/migrations/` для локального `db:reset`.
- **i18n — паритет 6 языков обязателен.** Новый ключ добавлять во все 6 локалей сразу: **`npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`**, затем `npm run test:run` (тест паритета `messages.test.ts`). Локаль выводить через `resolveLocale`/`resolveRequestLocale`.
- **Качество — приоритет, не экономия.** Не урезаем проверки, влияющие на качество: для UI-изменений делаем **реальную визуальную проверку** (в т.ч. скриншот, если он подтверждает результат); читаем то, что действительно нужно для корректности. Режем только **лишнее**: повторное чтение уже имеющегося большого файла, дубль-скриншоты неизменного. Временные артефакты (png, `.playwright-mcp/`, одноразовые скрипты) всё равно убираем за собой.
