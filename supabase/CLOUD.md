# Состояние облачной базы

Обновляется скриптом `npm run qa:cloud` по ответу базы. Строка «Сверено» без
даты запроса — это память разговора, а не факт (случай 065: два дня без учёта ИИ).

- **Применено по:** `20260911120000_115_vehicles_visible_to_fuel_and_maintenance.sql`
- **Сверено:** 2026-09-11 — по подтверждению в чате после применения 111–115;
  запросом через `qa:cloud` ещё не сверялось.
- **Как сверить:** выполнить в SQL Editor

```sql
select version, name from supabase_migrations.schema_migrations order by version;
```

и `pbpaste | npm run qa:cloud`. Скрипт перепишет этот файл сам.
