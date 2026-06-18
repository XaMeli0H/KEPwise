# T6 — Жалобы GLS (M5) — Design

> Транш T6. Викторин ведёт жалобу от регистрации до закрытия, видит просрочки.
> Модуль доступа: `claims`. Маршрут `/complaints`.

## Решения
- **В объёме:** запись жалобы (посылка, водитель, дата, тип, описание, стоимость), **раздельные
  статусы GLS / внутренний**, флаг **просрочки (>3 дней без обновления)**, список, CSV-отчёт.
- **Отложено:** фото (первая storage-загрузка — отдельный кусок, позже); распознавание паттернов
  («тур 7 = 60% жалоб») — AI-трек; авто-уведомление через 3 дня e-mail’ом — T8 (здесь только
  визуальный флаг просрочки).
- 12-мес хранение = просто не удаляем (отдельной авто-чистки нет).

## Данные (миграция `<ts>_017_complaints.sql`)
Enums: `complaint_type` (`damage|loss|delay|other`), `complaint_gls_status`
(`open|submitted|accepted|rejected`), `complaint_internal_status` (`open|in_progress|resolved`).

Таблица **`complaints`**:
- `id`, `organization_id`
- `parcel_number text not null default ''`
- `driver_id uuid references employees on delete set null` (водитель)
- `occurred_on date not null`
- `type complaint_type not null default 'other'`
- `description text not null`
- `gls_status complaint_gls_status not null default 'open'`
- `internal_status complaint_internal_status not null default 'open'`
- `value numeric(10,2) not null default 0` (стоимость/ущерб)
- `comment text not null default ''`
- `recorded_by`, `recorded_at`, `updated_at` (триггер)

Индекс `(organization_id, occurred_on desc)`. RLS — модуль `claims` (паттерн fleet:
`is_active_member AND (is_org_admin OR has_module(org,'claims'))`), insert `recorded_by=auth.uid()`.

## Чистая логика `src/lib/complaints/calc.ts` (+тесты)
- `isResolved(internal: string, gls: string): boolean` — `internal==='resolved'`.
- `isOverdue(updatedAt: string, now: string, resolved: boolean, days=3): boolean` — не закрыта и
  с последнего обновления прошло > N дней.

## Server actions `src/lib/actions/complaints.ts`
`requireClaimsAccess()` (`claims` + admin). `addComplaint`/`updateComplaint`/`deleteComplaint`
(в т.ч. смена обоих статусов). `revalidatePath("/complaints","layout")`.

## Чтение `src/lib/complaints/query.ts`
- `getComplaints(orgId)` — список (newest first) + имя водителя + флаг просрочки.
- `getComplaint(orgId,id)` — жалоба + водитель.
- `getComplaintDrivers(orgId)` — водители (employees, is_driver) для select.

## UI `src/app/(app)/complaints/` + `src/components/complaints/`
- **Список**: жалобы (посылка/водитель/дата · тип · статусы GLS+внутр · стоимость), бейдж
  «⚠ просрочено» для открытых >3 дней; «Добавить жалобу», «Экспорт CSV».
- **Новая** (`new` + форма): водитель(select), посылка, дата, тип, описание, стоимость, статусы.
- **Карточка** (`[id]`): данные + смена статусов GLS/внутренний (форма) + удалить.
- Навигация «Жалобы» (по доступу `claims`/admin) — попадёт в «Ещё».
- i18n 6 локалей. CSV `/api/complaints/export`.

## DoD
Викторин регистрирует жалобу, ведёт два статуса, видит просрочки (>3 дней); список + CSV.
