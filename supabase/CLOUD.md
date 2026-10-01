# Состояние облачной базы

Обновляется только скриптом `npm run qa:cloud` по ответу базы, не руками.
Сверка идёт по объектам (таблицы, колонки, функции, политики, права), а не по
`supabase_migrations.schema_migrations`: туда пишет только CLI, а миграции в
облако применяются через SQL Editor.

- **Применено по:** `20261001120000_213_billing_by_fleet.sql`
- **Сверено:** 2026-10-01 — объектом подтверждено 197 из 208, последняя подтверждённая `20261001120000_213_billing_by_fleet.sql`.
- **Без проверяемого объекта** (заменена или откачена позже, сид, чистые `update`) — по слову человека:
  - `20260707120000_058_complaint_source_photo.sql`
  - `20260908150000_083_workshop_cards_write_gates.sql`
  - `20260908220000_087_vehicle_insurance_details.sql`
  - `20260911120000_115_vehicles_visible_to_fuel_and_maintenance.sql`
  - `20260913000000_125_onboarding_simple_template.sql`
  - `20260913230000_136_vehicle_make_normalize.sql`
  - `20260919120000_154_briefing_mandatory_topics.sql`
  - `20260921100000_167_job_roles_foreman_transport_manager.sql`
  - `20260922130000_172_onboarding_standard_list.sql`
  - `20260923140000_175_account_in_two_companies.sql`
  - `20260927040000_190_direct_upload_policies.sql`
- **Как сверить:** `npm run qa:cloud` (запрос ложится в буфер) → SQL Editor → Run →
  Export → Copy as Markdown → `pbpaste | npm run qa:cloud`. Скрипт перепишет этот файл сам.
