-- 201. Топливо: карта узнаётся по всей компании, а не по локации загрузки выписки.
--
-- Зачем (решение владельца 28.09). Выписку и счёт Hoyer получает ФИРМА, топливо по депо не
-- делится; депо — отдельные организации с parent_id под компанией, и с 198 карта может
-- переехать в другое депо. Заправки при этом остаются там, куда загружена выписка. Но
-- резолвер (импорт, «Пересчитать») искал карту только в локации загрузки: после переноса
-- её заправки становились «карта не в учёте», а в новом депо у карты пустой блок
-- «Заправки» и лимит «0 из 200».
--
-- Решение — две узкие security definer функции. RLS таблиц не расширяем: человек депо
-- по-прежнему не читает таблицы соседнего депо напрямую.
--
-- 1. `fuel_resolve_context(p_org)` — вход резолвера: карты, НЕотменённые передачи и
--    закрепления машин держателей по ВСЕЙ компании локации p_org.
--    • Кто: право записи «Топливо» (или админ) в p_org — тот же круг, что вставляет и
--      перепривязывает заправки p_org (151), — либо service_role (фоновый пересчёт после
--      действий других модулей, `recomputeQuietly`).
--    • Что отдаёт: только то, без чего не посчитать привязку, — id, номер, провайдер,
--      статус карт; uuid держателей и даты передач; uuid машин и границы закреплений ТОЛЬКО
--      тех сотрудников, что стоят в журналах карт компании. Имён, адресов, PIN нет.
--      Номера всех карт фирмы тот, кто грузит выписку фирмы, и так видит в самой выписке.
--    • jsonb, а не набор строк: PostgREST режет набор на 1000 строк молча (AGENTS.md), а
--      неполный контекст тихо переписал бы привязки на «нет держателя».
--
-- 2. `fuel_card_refuels(p_org, …)` — заправки КАРТ ЛОКАЦИИ p_org из любой локации
--    компании (карточка карты и счётчик лимита, реестр карт).
--    • Кто: право чтения «Топливо» (или админ) в p_org — то есть в локации, где карта
--      СЕЙЧАС. Заправки принадлежат карте: кто видит карту, видит, что по ней заправлено,
--      где бы ни лежала выписка. Тот, у кого «Топлива» в p_org нет, получает отказ.
--    • Что отдаёт: только строки карт, которые сейчас в p_org (перенёс карту — ушли и её
--      строки), и из колонок — только то, что показывают карточка и реестр: момент, литры,
--      продукт, нетто, АЗС, машина. Остальные заправки выписки фирмы сюда не попадают.
--    • Номер и госномер машины и имя АЗС — снимком внутри функции: машина прежнего депо и
--      АЗС из справочника локации загрузки RLS зрителю не отдали бы, и в карточке стояло
--      бы «—». Это та же граница, что у журнала карты в 198 (`fuel_card_journal_employees`):
--      история карты едет с картой.
--    • jsonb по той же причине, что в п. 1 (реестр за месяц у фирмы на 60 карт — больше
--      1000 заправок).
--
-- 3–7 (ревью RC 0.46, блок A1). Раз заправки лежат там, куда загружена выписка фирмы, а
-- машины, водители и карты — в депо, всё, что экран головной локации ПОДПИСЫВАЕТ, живёт
-- за границей RLS. Пять узких чтений, каждое — одно jsonb, каждое — в пределах компании
-- локации вызова и с правом «Топливо» в ней:
--   3. `fuel_company_labels` — подписи (госномер/номер машины, имя водителя, номер карты)
--      ТОЛЬКО для uuid, на которые ссылаются заправки или находки самой локации вызова.
--   4. `fuel_card_handover_on_day` — «в этот день карта передана» для одной заправки.
--   5. `fuel_company_vehicles` — неархивные машины компании для ручной привязки (запись).
--   6. `fuel_company_statement_check` — эта выписка/счёт или их строки уже лежат в ДРУГОЙ
--      локации компании (запись): иначе повторная загрузка в депо задваивала заправки и лимит.
--   7. `fuel_company_overview` — где компания грузит выписки и когда обнуляли топливо:
--      пустой раздел депо объясняет, где заправки, а не выглядит поломкой.
--   8. `fuel_vehicle_refuels_elsewhere` — заправки МАШИН локации из выписок, загруженных в
--      другие локации компании: «Аналитика» и выгрузка «Расход по группам» депо считали
--      расход только по своим строкам, а выписка фирмы лежит в головной.
--
-- Модуль: 'fuel'. Таблиц и политик не добавляет, прав на таблицы не меняет.
begin;
set local lock_timeout = '5s';

-- Индекс под выборку «заправки этих карт» без организации впереди: строки карты лежат в
-- другой локации, и старый (organization_id, card_id, occurred_at) тут не помогает.
create index if not exists fuel_transactions_card_time_idx
  on public.fuel_transactions (card_id, occurred_at desc) where card_id is not null;

-- ── 1. Контекст резолвера по компании ────────────────────────────────────────
create or replace function public.fuel_resolve_context(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  with orgs as (
    select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  cards as (
    select c.id, c.organization_id, c.provider, c.card_number, c.status, c.created_at, c.current_holder_id
      from public.fuel_cards c where c.organization_id in (select id from orgs)
  ),
  hs as (
    select h.card_id, h.action, h.employee_id, h.occurred_on, h.created_at
      from public.fuel_card_handovers h
     where h.card_id in (select id from cards) and h.voided_at is null
       -- Только передачи, записанные в самой компании: card_id — простой внешний ключ,
       -- и строка чужой фирмы с uuid нашей карты не должна переназначать наши заправки.
       and h.organization_id in (select id from orgs)
  ),
  asg as (
    select a.employee_id, a.vehicle_id, a.assigned_at, a.released_at, a.start_known
      from public.vehicle_assignments a
     where a.organization_id in (select id from orgs)
       and a.employee_id in (select employee_id from hs where employee_id is not null)
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(to_jsonb(cards)) from cards), '[]'::jsonb),
    'handovers', coalesce((select jsonb_agg(to_jsonb(hs)) from hs), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(to_jsonb(asg)) from asg), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_resolve_context(uuid) from public, anon;
grant execute on function public.fuel_resolve_context(uuid) to authenticated, service_role;

-- ── 2. Заправки карт локации из любой локации компании ───────────────────────
-- p_card — одна карта (карточка) или null (все карты локации, реестр);
-- p_from / p_to — полуоткрытый интервал по occurred_local («YYYY-MM-DDTHH:MM»), null — без границы;
-- p_live_only — без аннулированных (суммы и лимит, решение 15);
-- p_limit — последние N по моменту (карточка), null — все; p_ascending — ранние сверху.
create or replace function public.fuel_card_refuels(
  p_org uuid,
  p_card uuid default null,
  p_from text default null,
  p_to text default null,
  p_live_only boolean default false,
  p_limit integer default null,
  p_ascending boolean default false
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null
     or not (p_org in (select public.member_org_ids())
             and (p_org in (select public.admin_org_ids()) or p_org in (select public.module_org_ids('fuel')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_limit is not null and (p_limit < 1 or p_limit > 1000) then
    raise exception 'bad_limit' using errcode = '22023';
  end if;
  -- Без предела строк — только окно не длиннее квартала (ревью 28.09, З5): иначе один вызов
  -- без аргументов отдавал все заправки всех карт локации за всю историю одним jsonb.
  -- Экраны зовут либо «последние N» (карточка, первый месяц реестра), либо месяц.
  if p_limit is null and (
       p_from is null or p_to is null
       or p_from !~ '^\d{4}-\d{2}-\d{2}' or p_to !~ '^\d{4}-\d{2}-\d{2}'
       or left(p_to, 10)::date - left(p_from, 10)::date > 93
     ) then
    raise exception 'bad_window' using errcode = '22023';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;

  with rows as (
    select t.id, t.card_id, t.occurred_at, t.occurred_local, t.liters, t.product, t.net_amount,
           t.price_id, t.voided_at, t.doc_statement_id, t.doc_net_amount, t.vehicle_id,
           -- Лежит ли строка в самой локации p_org: карточка заправки открывается только
           -- там, где лежит выписка, — в другой локации ссылка вела бы на «не найдено».
           (t.organization_id = p_org) as here,
           case when s.id is null then null
                else jsonb_build_object('short_name', s.short_name, 'name_raw', s.name_raw) end as station,
           case when v.id is null then null
                else jsonb_build_object('fleet_number', v.fleet_number, 'plate_number', v.plate_number) end as vehicle
      from public.fuel_transactions t
      -- АЗС и машина — только из компании: uuid в строке заправки задаёт пользователь,
      -- и чужой uuid не должен открывать номер чужой машины через эту функцию.
      left join public.fuel_stations s on s.id = t.station_id
        and s.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
      left join public.vehicles v on v.id = t.vehicle_id
        and v.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
     where t.card_id in (
             select c.id from public.fuel_cards c
              where c.organization_id = p_org and (p_card is null or c.id = p_card)
           )
       and t.organization_id in (
             select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company
           )
       and (p_from is null or t.occurred_local >= p_from)
       and (p_to is null or t.occurred_local < p_to)
       and (not p_live_only or t.voided_at is null)
     order by
       case when p_ascending then t.occurred_at end asc,
       case when not p_ascending then t.occurred_at end desc,
       t.id
     limit p_limit
  )
  -- Порядок — в самой агрегации: порядок строк CTE агрегат не обязан сохранять.
  select coalesce(jsonb_agg(to_jsonb(r) order by
           case when p_ascending then r.occurred_at end asc,
           case when not p_ascending then r.occurred_at end desc,
           r.id), '[]'::jsonb)
    into v_out from rows r;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_card_refuels(uuid, uuid, text, text, boolean, integer, boolean) from public, anon;
grant execute on function public.fuel_card_refuels(uuid, uuid, text, text, boolean, integer, boolean) to authenticated;

-- ── Общее для 3–7: компания локации и право в ней ─────────────────────────────
-- Подписи и сверки ниже нужны тем, кто смотрит «Топливо» в p_org; фоновые проходы
-- (выгрузка по праву «Отчёты», пересчёт) идут сервисным ключом.
create index if not exists fuel_transactions_org_employee_idx
  on public.fuel_transactions (organization_id, employee_id) where employee_id is not null;

-- ── 3. Подписи объектов заправок и находок локации ───────────────────────────
-- p_vehicles / p_employees / p_cards — uuid, которые экран хочет подписать (до 2000 каждого).
-- Отдаём подпись только тому uuid, на который ССЫЛАЕТСЯ заправка или находка самой p_org и
-- который живёт в компании: чужой uuid, подставленный руками, остаётся без подписи.
create or replace function public.fuel_company_labels(
  p_org uuid,
  p_vehicles uuid[] default '{}',
  p_employees uuid[] default '{}',
  p_cards uuid[] default '{}'
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_vehicles uuid[] := coalesce(p_vehicles, '{}');
  v_employees uuid[] := coalesce(p_employees, '{}');
  v_cards uuid[] := coalesce(p_cards, '{}');
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_org in (select public.member_org_ids())
              and (p_org in (select public.admin_org_ids()) or p_org in (select public.module_org_ids('fuel')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if cardinality(v_vehicles) > 2000 or cardinality(v_employees) > 2000 or cardinality(v_cards) > 2000 then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  with orgs as (
    select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  veh as (
    select v.id, v.fleet_number, v.plate_number
      from public.vehicles v
     where v.id = any(v_vehicles) and v.organization_id in (select id from orgs)
       and (exists (select 1 from public.fuel_transactions t
                     where t.organization_id = p_org and (t.vehicle_id = v.id or t.vehicle_override_id = v.id))
            or exists (select 1 from public.fuel_audit_findings f
                        where f.organization_id = p_org and f.vehicle_id = v.id))
  ),
  emp as (
    -- Причину архива не отдаём: выгрузке нужно знать только «удалён по ст. 17 DSGVO»
    -- (обезличивание, решение 47), остальные причины — кадровые данные.
    select e.id, e.full_name,
           case when e.archive_reason = 'DSGVO Art. 17' then e.archive_reason end as archive_reason
      from public.employees e
     where e.id = any(v_employees) and e.organization_id in (select id from orgs)
       and exists (select 1 from public.fuel_transactions t
                    where t.organization_id = p_org and t.employee_id = e.id)
  ),
  crd as (
    select c.id, c.card_number, c.label
      from public.fuel_cards c
     where c.id = any(v_cards) and c.organization_id in (select id from orgs)
       and (exists (select 1 from public.fuel_transactions t
                     where t.organization_id = p_org and t.card_id = c.id)
            or exists (select 1 from public.fuel_audit_findings f
                        where f.organization_id = p_org and f.card_id = c.id))
  )
  select jsonb_build_object(
    'vehicles', coalesce((select jsonb_agg(to_jsonb(veh)) from veh), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(to_jsonb(emp)) from emp), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(to_jsonb(crd)) from crd), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_company_labels(uuid, uuid[], uuid[], uuid[]) from public, anon;
grant execute on function public.fuel_company_labels(uuid, uuid[], uuid[], uuid[]) to authenticated, service_role;

-- ── 4. «В этот день карта передана» для заправки локации ─────────────────────
-- Журнал карты едет с картой (198): после переноса её передачи лежат в депо. Ответ — да/нет,
-- по одной заправке p_tx самой p_org и только по журналу компании.
create or replace function public.fuel_card_handover_on_day(p_org uuid, p_tx uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_card uuid;
  v_day date;
begin
  if p_org is null
     or not (p_org in (select public.member_org_ids())
             and (p_org in (select public.admin_org_ids()) or p_org in (select public.module_org_ids('fuel')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  select t.card_id, left(t.occurred_local, 10)::date into v_card, v_day
    from public.fuel_transactions t where t.id = p_tx and t.organization_id = p_org;
  if v_card is null then return false; end if;
  return exists (
    select 1 from public.fuel_card_handovers h
     where h.card_id = v_card and h.occurred_on = v_day and h.voided_at is null
       and h.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
  );
end;
$fn$;
revoke all on function public.fuel_card_handover_on_day(uuid, uuid) from public, anon;
grant execute on function public.fuel_card_handover_on_day(uuid, uuid) to authenticated;

-- ── 5. Машины компании для ручной привязки заправки ──────────────────────────
-- Выписку фирмы разбирают в одной локации, а машина может стоять в депо: список ручной
-- привязки — весь неархивный парк компании. Право — запись «Топливо» в p_org (тот, кто
-- привязывает). Отдаём номер, госномер и имя локации — чтобы две машины «№ 12» разных депо
-- различались в списке.
create or replace function public.fuel_company_vehicles(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
begin
  if p_org is null
     or not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', v.id, 'fleet_number', v.fleet_number, 'plate_number', v.plate_number,
             'organization_id', v.organization_id, 'location', o.name)
           order by v.fleet_number, v.id)
      from public.vehicles v
      join public.organizations o on o.id = v.organization_id
     where (o.id = v_company or o.parent_id = v_company) and not v.is_archived
  ), '[]'::jsonb);
end;
$fn$;
revoke all on function public.fuel_company_vehicles(uuid) from public, anon;
grant execute on function public.fuel_company_vehicles(uuid) to authenticated;

-- ── 6. Эта выписка / этот счёт / эти строки уже в другой локации компании? ────
-- Уникальность выписки (151: file_sha256), номера счёта (168) и строки (tx_key) держится
-- на organization_id — повторная загрузка той же выписки в депо её не замечала, и заправки
-- с лимитом карт задваивались. Отвечаем только про ДРУГИЕ локации (своя ловится как раньше)
-- и только числом строк и именем локации: сами строки чужой локации не отдаём.
create or replace function public.fuel_company_statement_check(
  p_org uuid,
  p_sha text,
  p_invoice_no text default '',
  p_keys text[] default '{}'
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_sha text;
  v_no text;
  v_rows integer;
  v_rows_at text;
begin
  if p_org is null
     or not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_keys, '{}')) > 20000 then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  select o.name into v_sha
    from public.fuel_statements s join public.organizations o on o.id = s.organization_id
   where s.file_sha256 = p_sha and s.organization_id <> p_org
     and (o.id = v_company or o.parent_id = v_company)
   order by s.uploaded_at limit 1;
  if coalesce(p_invoice_no, '') <> '' then
    select o.name into v_no
      from public.fuel_statements s join public.organizations o on o.id = s.organization_id
     where s.invoice_no = p_invoice_no and s.organization_id <> p_org
       and (o.id = v_company or o.parent_id = v_company)
     order by s.uploaded_at limit 1;
  end if;
  select count(*)::integer, min(o.name) into v_rows, v_rows_at
    from public.fuel_transactions t join public.organizations o on o.id = t.organization_id
   where t.tx_key = any(coalesce(p_keys, '{}')) and t.organization_id <> p_org
     and (o.id = v_company or o.parent_id = v_company);
  return jsonb_build_object(
    'file_location', v_sha,
    'invoice_location', v_no,
    'rows_elsewhere', coalesce(v_rows, 0),
    'rows_location', v_rows_at
  );
end;
$fn$;
revoke all on function public.fuel_company_statement_check(uuid, text, text, text[]) from public, anon;
grant execute on function public.fuel_company_statement_check(uuid, text, text, text[]) to authenticated;

-- ── 7. Где компания грузит выписки и когда обнуляли топливо ──────────────────
-- Пустые «Заправки» депо — не поломка, если выписки фирмы лежат в головной; и не «ещё не
-- грузили», если поддержка обнулила топливо компании. Отдаём имена локаций, где есть
-- выписки (с последней загрузкой), и последнее обнуление в компании — момент и локацию.
-- Ни строк, ни сумм, ни авторов.
create or replace function public.fuel_company_overview(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null
     or not (p_org in (select public.member_org_ids())
             and (p_org in (select public.admin_org_ids()) or p_org in (select public.module_org_ids('fuel')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  with orgs as (
    select o.id, o.name from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  st as (
    select o.name as location, (o.id = p_org) as self, max(s.uploaded_at) as last_at
      from public.fuel_statements s join orgs o on o.id = s.organization_id
     group by o.id, o.name
  ),
  rs as (
    select a.created_at as at, o.name as location, (o.id = p_org) as self
      from public.audit_log a join orgs o on o.id = a.organization_id
     where a.entity_type = 'fuel' and a.action = 'fuel_reset'
     order by a.created_at desc limit 1
  )
  select jsonb_build_object(
    'statements', coalesce((select jsonb_agg(to_jsonb(st) order by st.last_at desc) from st), '[]'::jsonb),
    'reset', (select to_jsonb(rs) from rs)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_company_overview(uuid) from public, anon;
grant execute on function public.fuel_company_overview(uuid) to authenticated;

-- ── 8. Заправки машин локации из выписок других локаций компании ────────────
-- Расход машины = её одометр + её заправки. Одометр машины — в её локации, заправки — там,
-- куда фирма грузит выписку. Отдаём только строки машин, которые СЕЙЧАС в p_org, только из
-- ДРУГИХ локаций компании (свои вызывающий читает сам — без двойного счёта), только живые и
-- только четыре поля интервала расхода. Окно — не длиннее 550 суток (год + запас).
create or replace function public.fuel_vehicle_refuels_elsewhere(p_org uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_org in (select public.member_org_ids())
              and (p_org in (select public.admin_org_ids()) or p_org in (select public.module_org_ids('fuel')))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > interval '550 days' then
    raise exception 'bad_window' using errcode = '22023';
  end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'vehicle_id', t.vehicle_id, 'liters', t.liters, 'product', t.product, 'occurred_at', t.occurred_at)
           order by t.occurred_at, t.id)
      from public.fuel_transactions t
     where t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
       and t.organization_id <> p_org
       and t.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
       and t.voided_at is null
       and t.occurred_at >= p_from and t.occurred_at < p_to
  ), '[]'::jsonb);
end;
$fn$;
revoke all on function public.fuel_vehicle_refuels_elsewhere(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.fuel_vehicle_refuels_elsewhere(uuid, timestamptz, timestamptz) to authenticated, service_role;

commit;
