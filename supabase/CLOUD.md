# Состояние облачной базы

Обновляется только скриптом `npm run qa:cloud` по ответу базы, не руками.
Сверка идёт по объектам (таблицы, колонки, функции, политики, права), а не по
`supabase_migrations.schema_migrations`: туда пишет только CLI, а миграции в
облако применяются через SQL Editor.

- **Применено по:** `20260914160000_141_employees_select_for_inspection.sql`
- **Сверено:** 2026-09-14 — объектом подтверждено 133 из 138, последняя подтверждённая `20260914160000_141_employees_select_for_inspection.sql`.
- **Без проверяемого объекта** (заменена или откачена позже, сид, чистые `update`) — по слову человека:
  - `20260707120000_058_complaint_source_photo.sql`
  - `20260908150000_083_workshop_cards_write_gates.sql`
  - `20260908220000_087_vehicle_insurance_details.sql`
  - `20260911120000_115_vehicles_visible_to_fuel_and_maintenance.sql`
  - `20260913230000_136_vehicle_make_normalize.sql`
- **Как сверить:** `npm run qa:cloud` (запрос ложится в буфер) → SQL Editor → Run →
  Export → Copy as Markdown → `pbpaste | npm run qa:cloud`. Скрипт перепишет этот файл сам.
