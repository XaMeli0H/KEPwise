# Состояние облачной базы

Обновляется только скриптом `npm run qa:cloud` по ответу базы, не руками.
Сверка идёт по объектам (таблицы, колонки, функции, политики, права), а не по
`supabase_migrations.schema_migrations`: туда пишет только CLI, а миграции в
облако применяются через SQL Editor.

- **Применено по:** `20261114160000_290_workshop_replace_only_by_functions.sql`
- **Сверено:** 2026-11-14 — объектом подтверждено 261 из 280, последняя подтверждённая `20261114160000_290_workshop_replace_only_by_functions.sql`.
- **Без проверяемого объекта** (заменена или откачена позже, сид, чистые `update`) — по слову человека:
  - `20250607160400_006_seed_pilot.sql`
  - `20260619160000_020_ui_style_black.sql`
  - `20260619170000_021_ui_style_default_black.sql`
  - `20260627140000_031_repair_is_service.sql`
  - `20260705210000_054_ai_feedback.sql`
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
  - `20261003130000_218_ai_briefings_latest.sql`
  - `20261015090000_260_job_role_supervisor.sql`
  - `20261108120100_285_ai_absences_parental.sql`
- **Как сверить:** `npm run qa:cloud` (запрос ложится в буфер) → SQL Editor → Run →
  Export → Copy as Markdown → `pbpaste | npm run qa:cloud`. Скрипт перепишет этот файл сам
  (кроме раздела «После выкладки кода» — его ведёт человек).

## После выкладки кода

Догоны, которые владелец выполняет в SQL Editor ПОСЛЕ того, как деплой с кодом
стал Ready (старый код больше не пишет). Выполнил и проверка сошлась — строку
вычеркнуть (`~~…~~ — выполнено ДД.ММ`).

- **AdBlue вне аудита (v0.120.0):** `supabase/post-deploy/2026-11-12-adblue-out-of-audit.sql` целиком, один раз, после того как деплой v0.120.0 стал Ready; повтор безопасен. Меняет только отметку «Больше не срабатывает» у замечаний, вызванных одним AdBlue; решения не трогает. В ответе — одна таблица: строки `marked` (что помечено), `left` (смешанные замечания AdBlue + другое топливо — оставлены как есть, для сведения), `info` и `check`. Ожидается: каждая строка `check` = 0. Не ноль — ничего не чинить руками, показать ответ в чат.

~~- **214/215 (отпуск по годам, анкета):** `supabase/post-deploy/2026-10-01-214-215-catchup.sql`
  целиком, один раз, сразу после деплоя кода 214/215; повтор безопасен. Ожидается
  `UPDATE n` / `INSERT 0 n` и одна строка проверки, все нули:
  `address_not_split 0 | address_differs 0 | adjustments_missing 0 | adjustments_differ 0 | adjustments_without_year 0`.
  Не ноль в `address_differs`, `adjustments_differ` или `adjustments_without_year` —
  списки запросами из конца файла, решение вручную в карточке (пояснения там же).
~~ — выполнено 01.10, проверка 0|0|0|0|0
