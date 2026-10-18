# Два ответственных на раздел — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** на раздел можно поставить двух равных ответственных: оба получают напоминания, письма и push, задача по машине назначается обоим и закрывается тем, кто первый.

**Architecture:** миграция 271 добавляет `org_responsibilities.slot` (1/2) и уникальности
вместо `unique (organization_id, category)`, и `vehicle_tasks.co_assigned_to`. Одна чистая
функция маршрута `resolveResponsibles` заменяет `resolveResponsible` во всех потребителях.
Экран настроек работает с двумя ячейками на раздел.

**Tech Stack:** Next.js (App Router), Supabase/Postgres, PostgREST, vitest.

**Spec:** `docs/superpowers/specs/2026-10-18-two-responsibles-design.md` (читать целиком; «П.N» —
«Решения после проверки исполнителем», «Р.N» — «Решения после прогулки»).

## Global Constraints

- Потолок — 2 ответственных на раздел; оба равны; второй необязателен.
- Права модулей не меняются; ответственный — только маршрут; без права или неактивный — выпадает из маршрута; никого не осталось — владелец (`is_owner`), как сейчас.
- Одному человеку — одно письмо/push за прогон рассылки.
- У фирм с одним ответственным поведение не меняется.
- Только вперёд: откат кода — после `delete from org_responsibilities where slot = 2` (Р.4).
- AGENTS.md: `ActionError`, `.delete()`/`.update()` с `.select("id")` там, где от результата зависит логика, `readAll` для растущих таблиц, `todayIn`; i18n — `npm run i18n:add` во все 6 локалей; app-guide.ts в том же коммите, что поведение.

## Review Focus

1. Фирма с одним ответственным после миграции — те же получатели писем, push и колокольчика (Task 2, тест «один ответственный — как было»).
2. Оба ответственных — один и тот же человек не может; человек, он же владелец, получает одно письмо (Task 2).
3. Ответственный отключён — выпадает из маршрута, второй получает; оба отключены — владелец (Task 2).
4. Двойное нажатие «выполнено» — подпись «выполнил» не перезаписывается (Task 4).
5. Двойной тап «назначить» во второй слот — одна строка, понятный отказ (Task 3).

---

### Task 1: Миграция 271 и типы

**Files:**
- Create: `supabase/migrations/20261019130000_271_two_responsibles.sql`
- Modify: `src/types/database.ts` (`OrgResponsibility.slot: 1 | 2`, `VehicleTask.co_assigned_to: string | null`)

**Interfaces:**
- Produces: `org_responsibilities.slot smallint not null default 1 check (slot in (1, 2))`; `unique (organization_id, category, slot)`; `unique (organization_id, category, member_id)`; старое `unique (organization_id, category)` снято. `vehicle_tasks.co_assigned_to uuid null references organization_members (id) on delete set null`.

- [ ] **Step 1:** миграция по скиллу `new-migration`: найти имя текущего ограничения уникальности (`pg_constraint` по таблице), снять его; добавить `slot` с умолчанием 1 (существующие строки — 1), два unique; `co_assigned_to` с FK `on delete set null`. RLS и права таблиц не трогать; триггеры `org_responsibilities_member_guard` (149) и `zzz_org_change_guard` (194) — проверить, что работают с новой колонкой без правок. Проверочный запрос в конце файла комментарием (для владельца): `select category, count(*) from org_responsibilities group by organization_id, category having count(*) > 1` — пусто сразу после миграции.
- [ ] **Step 2:** `npm run db:reset` (в worktree при exit 137 — `node_modules/@supabase/cli-darwin-arm64/bin/supabase-go db reset` + `npm run seed`) проходит; вручную в psql: вставка третьей строки раздела → отказ; тот же member дважды → отказ; удаление участника, стоящего в `co_assigned_to` выполненной задачи → задача остаётся, поле NULL. Агент `migration-guard` не вызывать самому — это делает контроллер.
- [ ] **Step 3:** типы в `database.ts`.
- [ ] **Step 4:** Commit `feat(responsibilities): миграция 271 — два ответственных на раздел`.

### Task 2: Маршрут — кому уходит

**Files:**
- Modify: `src/lib/responsibilities/resolve.ts`, `src/lib/reminders/query.ts` (`visibleReminders` ~466–506), `src/lib/reminders/personal.ts`, `src/lib/inspection/fx-reminders-server.ts` (~219–227 и журнал `reminder_push_sends`), `src/lib/marktzugang/reminders-server.ts` (~207–221)
- Test: `src/lib/responsibilities/resolve.test.ts`, тесты reminders/fx/marktzugang рядом

**Interfaces:**
- Produces: `resolveResponsibles(category: ResponsibilityCategory, rows: Pick<OrgResponsibility, "category" | "member_id" | "slot">[], members: RoutingMember[], canRoute: (m: RoutingMember) => boolean, ownerMemberIds: string[]): string[]` — member_id ответственных раздела, кто активен и `canRoute`, по `slot`; пусто → владельцы; без повторов. `responsibilityMap` → `Record<string, { slot1: string | null; slot2: string | null }>`.

- [ ] **Step 1: Тесты (FAIL)** в `resolve.test.ts`: один ответственный с правом → `[A]`; двое с правом → `[A, B]` (порядок по slot); B без права → `[A]`; оба без права → владельцы; A отключён (`is_active=false`) → `[B]`; A — он же владелец → `[A]` без дубля; строк нет → владельцы.
- [ ] **Step 2:** реализовать; убрать `resolveResponsible` (одиночный) из кода — все вызовы на новую функцию; никаких `.maybeSingle()` по разделу.
- [ ] **Step 3: Тест колокольчика:** зритель B (второй ответственный с правом) видит строку раздела; зритель-владелец не видит, если оба ответственных с правом; одна строка на зрителя.
- [ ] **Step 4: Push осмотров:** адресаты — все из `resolveResponsibles(...,"fleet")`, одним вызовом отправки; `reminder_push_sends` пишет `sent`, если доставлено хотя бы одному (Р.5). Тест: двое адресатов, доставлено одному → `sent`, следующий прогон не шлёт повторно.
- [ ] **Step 5: Письма Marktzugang:** база адресатов — `resolveResponsibles(...,"marktzugang")`; «как ответственный» (`asResponsible`) — у каждого из них; одно письмо на `user_id` (как сейчас `perUser`). Тест: двое ответственных, один из них — владелец → ровно два письма, владелец не получает второго.
- [ ] **Step 6:** `npm run test:run`, `npx tsc --noEmit` — зелёные. Commit `feat(responsibilities): маршрут обоим ответственным`.

### Task 3: Экран «Ответственные» и действия

**Files:**
- Modify: `src/lib/actions/responsibilities.ts`, `src/app/(app)/settings/responsibilities/page.tsx` (+ её клиентский компонент), `src/lib/team/load-team.ts` (если показывает ответственного по разделам), `src/lib/i18n/messages.ts` (через `npm run i18n:add`)
- Test: тест действий / формы рядом

**Interfaces:**
- Consumes: `responsibilityMap` (Task 2).
- Produces: `setResponsibility(input: { category: ResponsibilityCategory; slot: 1 | 2; memberId: string })`, `clearResponsibility(input: { category: ResponsibilityCategory; slot: 1 | 2 })`.

- [ ] **Step 1: Тесты (FAIL):** set во второй слот при пустом первом → ставится в slot 1 (второй без первого не бывает; снятие первого при заполненном втором — второй переезжает в slot 1); тот же человек в оба слота → `ActionError("respSameMemberTwice")`; конфликт уникальности слота (двойной тап) → `ActionError("respSlotTaken")`, одна строка; clear слота удаляет ровно его (`.delete().select("id")`, пусто → `ActionError("notFound")`).
- [ ] **Step 2:** реализовать: upsert по `(organization_id, category, slot)`; гард прежний (`canEditModule(session, "responsibilities")`, `assertCanWrite`), проверка, что участник из этой организации — как сейчас.
- [ ] **Step 3: UI:** на раздел две ячейки («Ответственный», «Второй ответственный»), вторая — после заполненной первой; отключённый показывается с пометкой «отключён» и «снять» (Р.2); подсказка «нет права на раздел» (`respNoModuleWarn`) — для каждого из двоих. Новые ключи — `npm run i18n:add` во все 6 локалей.
- [ ] **Step 4:** визуальная проверка экрана на 390 px и десктопе (скилл `local-stack`): пусто / один / двое / один отключён; скриншоты во временную папку, удалить.
- [ ] **Step 5:** `npm run test:run`, `npx tsc --noEmit`. Commit `feat(responsibilities): второй ответственный в настройках`.

### Task 4: Задача по машине и ассистент

**Files:**
- Modify: `src/lib/actions/vehicle-tasks.ts`, `src/lib/vehicle-tasks/query.ts`, карточка задачи в `src/components/fleet/*` (найти по `assigneeName`), `src/lib/assistant/execute.ts` (`list_vehicle_tasks` ~685, `propose_create_vehicle_task` ~1575), `src/lib/assistant/app-guide.ts`
- Test: `vehicle-tasks` действия и query, `execute` для задач

**Interfaces:**
- Consumes: `resolveResponsibles` (Task 2), колонка `co_assigned_to` (Task 1).
- Produces: `VehicleTaskRow.assigneeNames: string[]` (вместо `assigneeName`).

- [ ] **Step 1: Тесты (FAIL):** создание без выбора исполнителя при двух ответственных за автопарк с правом → `assigned_to = A, co_assigned_to = B`; B без права или отключён → только A; ни одного → оба NULL; исполнитель выбран → только он; `completeVehicleTask` второй раз → `ActionError("taskAlreadyDone")`, `done_by` не изменился; `reopenVehicleTask` открытой → `ActionError`.
- [ ] **Step 2:** реализовать: снимок исполнителей через `resolveResponsibles(...,"fleet")` без фолбэка на владельца (П.3: никого — без исполнителя); `complete` — `.update(...).eq("status","open").select("id")`, пусто → `taskAlreadyDone`; имена исполнителей — из всех участников организации, включая отключённых.
- [ ] **Step 3:** карточка задачи показывает оба имени; ассистент: `list_vehicle_tasks` отдаёт исполнителей, предложение создания называет, кому уйдёт; `app-guide.ts` — правило двух ответственных (колокольчик, письма/push, задача, отключённый в слоте, потолок 2).
- [ ] **Step 4:** `npm run test:run`, `npx tsc --noEmit`. Commit `feat(fleet): задача по машине обоим ответственным`.

### Task 5: Релиз

- [ ] **Step 1:** скилл `whats-new`: «на раздел можно поставить двух ответственных — оба получают напоминания и письма, задача по машине видна обоим, закрывает тот, кто сделал первым». В CHANGELOG — строка про откат (Р.4).
- [ ] **Step 2:** визуальная проверка под обычным сотрудником: колокольчик второго ответственного, карточка машины с задачей двух исполнителей, экран ответственных.
- [ ] **Step 3:** `integration-seams`, затем `/qa`; миграцию 271 — владельцу полным текстом до пуша; пуш — владелец.
