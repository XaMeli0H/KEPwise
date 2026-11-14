-- Запрос ПЕРЕД выпуском чистки снимков импорта (docs/OPEN.md, вопрос 77). Только чтение:
-- ничего не пишет и не меняет. Запускать в SQL Editor, ответ прислать в чат.
--
-- ЗАЧЕМ. После выпуска ночной крон удалит содержимое снимков старше 31 дня. В ПЕРВУЮ ночь
-- это разом всё, что накопилось с 10.09.2026, — одним запросом. Число нужно, чтобы знать,
-- уложится ли он в предел времени; если снимков много, чистку до выпуска переведу на пачки.
--
-- ЧТО СМОТРЕТЬ В ОТВЕТЕ (одна строка):
--   first_night    — сколько снимков удалит первая ночь. До 50 000 — выпускаем как есть;
--   with_content   — сколько всего снимков с содержимым («как было»);
--   marks          — сколько отметок «строку создал импорт»; они остаются навсегда;
--   table_size     — размер таблицы со всеми индексами, для сведения.
select
  count(*) filter (where before is not null and created_at < now() - interval '31 days') as first_night,
  count(*) filter (where before is not null) as with_content,
  count(*) filter (where before is null) as marks,
  pg_size_pretty(pg_total_relation_size('public.import_row_snapshots')) as table_size
from public.import_row_snapshots;
