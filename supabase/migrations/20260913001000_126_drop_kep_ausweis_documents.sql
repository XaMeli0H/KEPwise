-- 126. KEP-Ausweis как документ убран (решение пользователя 12.09: «удаляем все
-- аусвайсы, они тут вообще не нужны»). Пропуск заказчика больше не ведём:
-- строки employee_documents типа ausweis удаляются, тип из форм, напоминаний,
-- Marktzugang и импорта уходит (код). Значение enum остаётся — снять его из
-- типа Postgres не умеет; чтобы строки не появились снова из старой вкладки,
-- старого файла импорта или инструмента ассистента, ставим check-ограничение
-- (оно же — проверяемый объект для qa:cloud: чистый delete сверить нечем).
--
-- Пункт чек-листа «KEP-Ausweis» в онбординге это не трогает: там галочка
-- «выдан», а не документ со сроком.

begin;
set local lock_timeout = '5s';

-- Файл в бакете живёт от строки: удалим строку с file_path — скан останется в
-- Storage навсегда и переживёт GDPR-удаление сотрудника. Локально таких строк
-- нет; в облаке проверяем, а не предполагаем. Сработало — сначала снять файлы
-- через приложение (карточка сотрудника → документ → удалить), потом повторить.
do $$
begin
  if exists (
    select 1 from public.employee_documents
     where doc_type = 'ausweis' and coalesce(file_path, '') <> ''
  ) then
    raise exception 'ausweis rows with files exist: remove the files first';
  end if;
end $$;

-- След в журнале: приложение при удалении документа пишет audit_log, миграция
-- делает то же от имени системы (actor_id null), иначе на вопрос «куда делся
-- пропуск с номером X» ответа нет.
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select organization_id, 'employee_document', id, 'deleted', null,
       jsonb_build_object(
         'employee_id', employee_id, 'doc_type', 'ausweis',
         'number', number, 'expires_on', expires_on, 'reason', 'migration_126'
       )
  from public.employee_documents
 where doc_type = 'ausweis';

delete from public.employee_documents where doc_type = 'ausweis';

alter table public.employee_documents drop constraint if exists employee_documents_no_ausweis;
alter table public.employee_documents
  add constraint employee_documents_no_ausweis check (doc_type <> 'ausweis');

commit;
