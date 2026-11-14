-- Запрос-проверка ПЕРЕД миграцией 288 (ассистент: прошлые больничные, замки запроса, удаление
-- журнала ai_feedback). Только чтение: ничего не пишет и не меняет. Запускать в SQL Editor.
--
-- ЗАЧЕМ. Миграция 288 ставит запросам ассистента рабочий предел 4 секунды (до сих пор
-- действовал общий предел роли, 8 секунд) и запрещает генераторы строк. Обе правки
-- задуманы как «ничего не теряем» — этот запрос проверяет это по журналу запросов
-- ассистента за 90 дней (дольше журнал не хранится).
--
-- ЧТО СМОТРЕТЬ В ОТВЕТЕ (одна строка):
--   queries_90d      — сколько запросов ассистент сделал за 90 дней;
--   ok_over_4s       — удачных запросов дольше 4 секунд. Ждём 0. Не ноль — предел в 288
--                      поднять ДО применения (ответ прислать в чат);
--   max_ok_ms        — самый долгий удачный запрос, миллисекунды;
--   with_generators  — запросов с generate_series / generate_subscripts / recursive.
--                      Ждём 0: ассистент ими не пользуется. Не ноль — прислать в чат;
--   feedback_rows    — строк в журнале ai_feedback, которые 288 удалит вместе с таблицей
--                      (решение владельца 13.11.2026; число — для сведения).
select
  (select count(*) from public.ai_query_log
    where created_at > now() - interval '90 days') as queries_90d,
  (select count(*) from public.ai_query_log
    where created_at > now() - interval '90 days' and error is null and duration_ms > 4000) as ok_over_4s,
  (select max(duration_ms) from public.ai_query_log
    where created_at > now() - interval '90 days' and error is null) as max_ok_ms,
  (select count(*) from public.ai_query_log
    where created_at > now() - interval '90 days'
      and sql ~* '(generate_series|generate_subscripts|\mrecursive\M)') as with_generators,
  (select count(*) from public.ai_feedback) as feedback_rows;
