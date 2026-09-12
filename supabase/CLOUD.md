# Состояние облачной базы

Обновляется только скриптом `npm run qa:cloud` по ответу базы, не руками.
Сверка идёт по объектам (таблицы, колонки, функции, политики, права), а не по
`supabase_migrations.schema_migrations`: туда пишет только CLI, а миграции в
облако применяются через SQL Editor.

- **Применено по:** `20260911120000_115_vehicles_visible_to_fuel_and_maintenance.sql`
- **Сверено:** 2026-09-12 — объектом подтверждено 110 из 112, последняя подтверждённая `20260911120000_115_vehicles_visible_to_fuel_and_maintenance.sql`.
- **Без проверяемого объекта** (заменена или откачена позже, сид, чистые `update`) — по слову человека:
  - `20260707120000_058_complaint_source_photo.sql`
  - `20260908220000_087_vehicle_insurance_details.sql`
- **Как сверить:** `npm run qa:cloud` (запрос ложится в буфер) → SQL Editor → Run →
  Export → Copy as Markdown → `pbpaste | npm run qa:cloud`. Скрипт перепишет этот файл сам.
