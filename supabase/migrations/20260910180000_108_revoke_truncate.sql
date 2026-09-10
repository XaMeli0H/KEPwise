-- 108. Отозвать TRUNCATE у пользовательских ролей на всех таблицах.
--
-- Найдено при проверке безопасности слоя запросов ассистента, но проблема
-- шире и старше: Supabase выдаёт `authenticated` полный набор прав на таблицы
-- схемы public, включая TRUNCATE. А **RLS на TRUNCATE не действует вообще**.
--
-- Значит любой вошедший пользователь любой организации мог одной командой
-- очистить таблицу целиком — по ВСЕМ организациям сразу. Причём именно те
-- таблицы, которые мы считаем неизменяемыми и на которых держится аудит:
--
--   • insurance_premiums          — история взносов (правки запрещены с 092)
--   • vehicle_odometer_entries    — журнал пробегов
--   • vehicle_status_events       — история статусов
--   • vehicle_handover_signatures — подписи актов передачи (HGB, 10 лет)
--   • vehicle_damage_signatures   — подписи осмотров
--   • workshop_movements          — движения склада
--   • ai_query_log                — журнал запросов ассистента
--
-- Мы честно отзывали update и delete, а TRUNCATE не отзывал никто: он не
-- приходит в голову, потому что «это же DDL». Отсюда и правило на будущее:
-- append-only без отзыва TRUNCATE — это не append-only.
--
-- Приложению TRUNCATE не нужен нигде: чистка данных идёт удалением строк или
-- архивированием. Служебные роли (postgres, service_role) права сохраняют —
-- под ними работают миграции и ночные задачи.

begin;

revoke truncate on all tables in schema public from authenticated, anon;

-- Новые таблицы получают права по умолчанию от роли, создавшей их (postgres в
-- миграциях). Без этой строки следующая же таблица снова окажется
-- очищаемой — и мы про это опять не вспомним.
alter default privileges for role postgres in schema public
  revoke truncate on tables from authenticated, anon;

commit;
