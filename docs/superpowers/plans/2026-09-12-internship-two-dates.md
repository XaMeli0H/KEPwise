# Стажировка: две даты вместо периодов — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Стажировка — две даты в карточке (`internship_started_on`, `employed_since` = контракт), метка «стажёр» в списке; стаж и отпуск только от контракта; дни отпуска — будни; онбординг в две колонки; секция «Hinweise § 2a» убрана.

**Architecture:** Периоды (`employment_periods`) перестают читаться и писаться — таблица остаётся историей. Чистая логика в `src/lib/personnel/internship.ts` и `src/lib/scheduling/vacation.ts`; страницы карточки и списка берут статус из двух полей. Группа пункта онбординга — колонка `onboarding_items.item_group`.

**Tech Stack:** Next 16 RSC + server actions, Supabase (миграция 119), Vitest, i18n через `npm run i18n:add`.

**Spec:** `docs/superpowers/specs/2026-09-12-internship-two-dates-design.md`.

## Global Constraints

- Миграция только новая: `20260912200000_119_internship_two_dates.sql`. Старые не трогать.
- Все новые строки UI — во все 6 локалей через `i18n:add`; удалённые ключи убирать из всех локалей (`keys-exist`/паритет).
- Даты: сервер `todayIn(timezone)`, клиент `localToday()`.
- Поля импорта держать в согласии: шаблон, выгрузка, обе ветки записи.
- Не удалять данные: `employment_periods`, `employee_ausweis_notices` остаются.
- Коммит — в общий пакет 0.35.0, отдельными коммитами по подпроектам, без пуша.

---

### Task 1: Чистая логика — статус стажёра, стаж, будни

**Files:**
- Create: `src/lib/personnel/internship.ts`, `src/lib/personnel/internship.test.ts`
- Modify: `src/lib/scheduling/vacation.ts` (`leaveDays` → будни для отпуска), `src/lib/scheduling/vacation.test.ts`

**Interfaces:**
- `isIntern(e: { internship_started_on: string | null; employed_since: string | null }, today: string): boolean`
- `tenure(employedSince: string | null, today: string): { years: number; months: number } | null`
- `ageYears(birthDate: string | null, today: string): number | null`
- `vacationBase(e): string | null | undefined` — `employed_since ?? (internship_started_on ? null : undefined)`
- `workdaysInclusive(fromIso, toIso): number` (пн–пт); `vacationDays = workdaysInclusive`; `leaveDays` остаётся календарным (больничные).
- `vacationDaysUsed` считает `workdaysInclusive`.

- [ ] Тесты: стажёр без контракта; стажёр с контрактом в будущем; контракт сегодня — не стажёр; без практики — не стажёр. Стаж 2024-02-01 → 2026-09-12 = 2 г. 7 мес.; возраст 1990-09-13 на 2026-09-12 = 35. Будни: пн–пт = 5, сб–вс = 0, 2026-09-07..2026-09-20 = 10.
- [ ] Реализация; `npx vitest run src/lib/personnel/internship.test.ts src/lib/scheduling/vacation.test.ts`.

### Task 2: Миграция 119

**Files:** Create `supabase/migrations/20260912200000_119_internship_two_dates.sql`.

```sql
begin;
alter table public.employees add column if not exists internship_started_on date;
comment on column public.employees.internship_started_on is 'Начало практики (стажировки). Стаж и отпуск считаются от employed_since — начала рабочего контракта.';
comment on column public.employees.employed_since is 'Начало рабочего контракта. Пусто у стажёра без контракта.';
-- перенос из периодов (история остаётся)
update public.employees e set internship_started_on = p.first_internship
  from (select employee_id, min(starts_on) first_internship from public.employment_periods where kind = 'internship' group by employee_id) p
  where p.employee_id = e.id and e.internship_started_on is null;
update public.employees e set employed_since = p.first_contract
  from (select employee_id, min(starts_on) first_contract from public.employment_periods where kind = 'contract' group by employee_id) p
  where p.employee_id = e.id;
update public.employees e set employed_since = null
  where exists (select 1 from public.employment_periods p where p.employee_id = e.id and p.kind = 'internship')
    and not exists (select 1 from public.employment_periods p where p.employee_id = e.id and p.kind = 'contract');
-- группа пункта онбординга
alter table public.onboarding_items add column if not exists item_group text not null default 'operative'
  check (item_group in ('operative', 'operational'));
update public.onboarding_items set item_group = 'operational' where key in ('contract', 'id', 'training') and is_default;
-- seed_default_onboarding_items: пересоздать с item_group (тело — из текущего определения + колонка)
commit;
```
- [ ] Прочитать `seed_default_onboarding_items` и вписать `item_group` в его insert.
- [ ] `migration-guard`; `db:reset` → kong → seed → seed:heavy; `qa:grants`.

### Task 3: Типы, форма создания, карточка, список

**Files:**
- Modify: `src/types/database.ts` (Employee: `internship_started_on`), `src/components/personnel/add-employee-form.tsx` (два поля дат, чекбокс убрать), `src/lib/actions/employees.ts` (createEmployee: писать `internship_started_on`, не писать периоды; setEmployeeDetails: поле), `src/app/(app)/employees/[id]/page.tsx` (убрать периоды/EmploymentHistory, vacationOpts из полей, facts: возраст и стаж, форма: поле практики), `src/app/(app)/employees/page.tsx` (метка из полей), `src/lib/marktzugang/headcount.ts` — без изменений (null = «давно»).
- Delete: `src/components/personnel/employment-history.tsx` + test, `src/lib/actions/employment.ts`, `src/lib/personnel/employment-periods.ts` + test; в `explain-error.ts` убрать ветку `employment_periods_dates` (+ тест).
- i18n: `internshipStartedOn`, `contractStartedOn` (подпись `employedSince` меняется на «Начало рабочего контракта»), `ageShort` («{n} J.»), `tenureShort` («{y} J. {m} M.»), удалить `employmentStartInternship`, `remInternshipEnding`, `remInternshipEnded` и ключи истории занятости (найти по `employment`/`period` в messages.ts, сверить с keys-exist).

### Task 4: Напоминания без стажировки

- Modify `src/lib/reminders/query.ts` секция 15: убрать `employment_periods` и два вида напоминаний; `startedAt = e.internship_started_on ?? e.employed_since`; `staff` select дополнить `internship_started_on`.

### Task 5: Будни в отпуске

- `absence-history.ts`: `days` для отпуска — `vacationDays`, больничный — `leaveDays`; `daysInYear` по виду.
- `leave-split-hint.tsx`: `vacationDays`.
- Тесты `absence-history.test.ts`, `vacation.test.ts`.

### Task 6: Онбординг в две колонки

- `onboarding-query.ts`/`onboarding-items.ts`: `group: "operative" | "operational"`.
- `src/lib/actions/onboarding.ts`: сохранение группы.
- `onboarding-items-form.tsx`: переключатель группы у пункта.
- `onboarding-checklist.tsx`: `grid grid-cols-2 gap-3`, заголовки `obGroupOperative`/`obGroupOperational`, прогресс общий.
- i18n: `obGroupOperative` («Operativ»/«Оперативный»), `obGroupOperational` («Organisatorisch»/«Операционный»).

### Task 7: Убрать § 2a

- Удалить `AusweisNoticeSection` из карточки, компонент, маршрут `ausweis-notice/route.ts`, `renderAusweisNoticeHtml`, блок в `/marktzugang` и `getAusweisNoticeCoverage`, action `recordAusweisNotice`; ключи `maNoticesSection`, `maNoticesCount` и ключи секции — убрать из 6 локалей.

### Task 8: Импорт и выгрузка

- `template-schema.ts`: колонка `internship_started_on` (labelKey `internshipStartedOn`, date) после `employed_since`; `extract`/`clearing`/`insert-values`/`export-rows`/`import.ts` (ветка обновления) — поле; `ai.ts` схема; тесты шаблона.

### Task 9: Сид

- `seed-pilot.ts`: у двух сотрудников `internship_started_on` (один без контракта — стажёр, один с контрактом); `IMP01` без дат.

### Task 10: Проверка

- `npx tsc --noEmit`, `npm run test:run`, `npm run lint`, `npm run build`, `qa:routes` на :3100, скриншоты: список с меткой, карточка с возрастом/стажем, чек-лист в две колонки на 430px.
