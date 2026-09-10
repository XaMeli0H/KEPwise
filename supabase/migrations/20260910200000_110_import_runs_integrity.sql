-- 110. Отметки об импорте перестают быть пользовательскими данными.
--
-- Что было не так. Политика `import_runs update` из 106 разрешала участнику с
-- правом на лист менять ЛЮБУЮ колонку, а у роли authenticated есть табличный
-- UPDATE и живой ключ в браузере. То есть вся защита отката держалась на
-- колонках, которые сам пользователь и мог переписать одним PATCH:
--
--   • rolled_back_at → null  — и загрузку откатывают ВТОРОЙ раз, укладывая
--     снимки «до импорта» поверх уже восстановленных данных: пропадает всё,
--     что сделали после первого отката;
--   • created_at → сегодня   — и откатывается полугодовая загрузка в обход
--     тридцатидневного срока;
--   • expires_at → вчера     — и ночная чистка под служебной ролью удаляет
--     исходник, который человеку удалять нельзя: он улика в споре с клиентом;
--   • счётчики и uploaded_by — и журнал загрузок перестаёт быть доказательством.
--
-- Лечение структурное: прямой UPDATE отзываем совсем, а два законных изменения
-- (дописать итог разбора и отметить откат) выносим в security definer-функции,
-- которые проверяют право и не дают переписать то, что переписывать нельзя.

begin;

drop policy if exists "import_runs update" on public.import_runs;
revoke update on public.import_runs from authenticated;

/*
 * Итог разбора. Меняет только счётчики и `finished_at`, и только у своей
 * загрузки: чужую строку нельзя ни дополнить, ни повесить на себя.
 *
 * `finished_at is null` в условии делает вызов однократным — повторный проход
 * по тому же runId не перепишет числа задним числом.
 */
create or replace function public.finish_import_run(
  p_run uuid,
  p_created integer,
  p_updated integer,
  p_skipped integer,
  p_errors integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_done boolean;
begin
  update public.import_runs r
  set created_count = greatest(coalesce(p_created, 0), 0),
      updated_count = greatest(coalesce(p_updated, 0), 0),
      skipped_count = greatest(coalesce(p_skipped, 0), 0),
      error_count = greatest(coalesce(p_errors, 0), 0),
      finished_at = now()
  where r.id = p_run
    and r.uploaded_by = auth.uid()
    and r.finished_at is null
    and public.current_user_is_active_member(r.organization_id)
    and public.can_use_import_sheet(r.organization_id, r.sheet)
  returning true into v_done;

  return coalesce(v_done, false);
end;
$$;

/*
 * Заявка на откат. Ставит отметку ДО восстановления строк, а не после, и
 * только если её ещё нет и срок не вышел.
 *
 * Порядок именно такой из-за цены ошибки. Прерванный посередине откат оставляет
 * данные наполовину возвращёнными — это чинится руками по снимкам, они на
 * месте. Двойной откат затирает всё, что человек сделал после первого, и
 * чинить это нечем. Поэтому право на откат забирается заранее, одним запросом:
 * второй вызов, две вкладки и двойное нажатие получают false.
 */
create or replace function public.claim_import_rollback(p_run uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_done boolean;
begin
  update public.import_runs r
  set rolled_back_at = now(),
      rolled_back_by = auth.uid()
  where r.id = p_run
    and r.rolled_back_at is null
    -- Тот же тридцатидневный срок, что и в интерфейсе. Держать его только в
    -- приложении нельзя: действие вызывается напрямую.
    and r.created_at > now() - interval '30 days'
    and public.current_user_is_active_member(r.organization_id)
    and public.can_use_import_sheet(r.organization_id, r.sheet)
  returning true into v_done;

  return coalesce(v_done, false);
end;
$$;

revoke all on function public.finish_import_run(uuid, integer, integer, integer, integer) from public;
revoke all on function public.claim_import_rollback(uuid) from public;
grant execute on function public.finish_import_run(uuid, integer, integer, integer, integer) to authenticated;
grant execute on function public.claim_import_rollback(uuid) to authenticated;

/*
 * Путь файла тоже больше не правится: строка загрузки заводится сразу с
 * готовым путём (файл кладётся в бакет ДО записи в базу). Проверка формы пути
 * закрывает подстановку чужого файла в собственную строку загрузки — иначе
 * человек с правом на автопарк завёл бы загрузку 'vehicles' с путём к кадровому
 * исходнику и получил на него подписанную ссылку.
 */
alter table public.import_runs
  drop constraint if exists import_runs_file_path_shape;
alter table public.import_runs
  add constraint import_runs_file_path_shape
  check (
    file_path = ''
    or file_path like organization_id::text || '/' || sheet || '/' || id::text || '/%'
  );

comment on function public.finish_import_run(uuid, integer, integer, integer, integer) is
  'Итог разбора в строку загрузки. Только своя загрузка и только один раз: прямой UPDATE у authenticated отозван (см. 110).';
comment on function public.claim_import_rollback(uuid) is
  'Заявка на откат: ставит отметку ДО восстановления строк. Двойной откат страшнее прерванного — он затирает работу, сделанную после первого.';

commit;
