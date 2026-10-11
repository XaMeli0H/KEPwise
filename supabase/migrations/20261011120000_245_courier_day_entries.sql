-- 245. Tourenplanung: день курьера FLEX — одно назначение на курьера в день (11.10).
--
-- Зачем: у фирмы есть курьеры FLEX без своего тура — их каждый день раскидывают
-- руками: помочь на туре второй машиной, остаться в своём депо, уехать в другое
-- депо или город, взять свободный день. Сегодня это живёт в мессенджере, а в
-- конце месяца заказчику нужен лист «кто где был». Доска туров (135) знает
-- только «кто ведёт тур»; куда делся курьер без тура — нигде не записано
-- (спек docs/superpowers/specs/2026-10-11-flex-courier-day-plan-design.md, § 5).
--
-- Решение:
--   • одна append-only таблица по дням, устроена как tour_plan_entries (135):
--     отмена — removed_at, delete нет; правка = отмена старой строки + новая;
--   • одна живая строка на курьера в день (уникальный индекс): назначение одно,
--     заметка — колонка той же строки; вид «note» — заметка без назначения
--     (курьер ведёт тур или в отпуске, а сказать о дне что-то надо);
--   • отпуск и больничный сюда НЕ копируются: Urlaub и unbezahlt — настоящие
--     строки leaves, здесь только Frei. Лист читает отсутствие из карточек,
--     как доска, и не расходится с «Отпусками»;
--   • label — снимок подписи (номер тура, имя локации, вписанное название):
--     живое значение читается, пока читается, снимок — запасной (тур в архиве
--     другой локации, локация скрыта RLS). Поэтому tour_id и place_org_id —
--     on delete set null, а не cascade: день остаётся в листе и без ссылки;
--   • замена атомарна: set_courier_days снимает живые строки дней и ставит
--     новые в одной транзакции. Security invoker — права держит RLS таблицы;
--   • при переводе сотрудника в другую локацию записи едут с ним, как отпуска
--     и учёт рабочего времени (§ 5.3): move_employee_to_location — версия 232
--     целиком плюс вставки, все помечены «245» (перечень — у функции). Едет
--     история; будущие назначения при переводе отменяются — новая локация
--     планирует человека заново;
--   • «учёт ведётся с …» локации не должен сдвигаться из-за переезда: строки
--     переведённого курьера приезжают со всей его историей, и первый день его
--     старой локации стал бы началом учёта новой — весь её прошлый месяц
--     загорелся бы «не заполнено». Поэтому у строки есть origin_org_id — локация,
--     В КОТОРОЙ запись сделана. Ставит его триггер вставки (всегда, и сервисному
--     ключу), дальше он не меняется: переезд его не трогает, триггер «только
--     отмена» держит его наравне с остальными колонками, а удаление локации
--     обнуляет (FK on delete set null, как у place_org_id). Начало учёта
--     локации — самая ранняя ЖИВАЯ строка, у которой origin_org_id равен ей
--     самой; приехавшие с человеком строки в счёт не идут, снятые тоже (запись,
--     по ошибке поставленная на прошлый месяц и убранная, иначе навсегда
--     зажигала бы тот месяц «не заполнено»). Индекс под это не нужен: строк
--     одной локации мало, и organization_id уже проиндексирован;
--   • право проверяется ДО чтения чужих таблиц: триггер вставки — security
--     definer и читает employees / tours / organizations мимо RLS, поэтому
--     первым делом спрашивает право «изменять», а все дальнейшие отказы звучат
--     одинаково — по тексту ошибки нельзя узнать, в какой фирме сотрудник или
--     тур и одна ли компания у двух локаций;
--   • аккаунт платформы (провайдер) план курьеров ЧИТАЕТ, но никогда не пишет:
--     ни вставка, ни отмена, ни замена. План ведёт сама фирма, а заметки дня
--     от провайдера скрыты на каждом экране и в каждом файле (в заметке может
--     оказаться здоровье, а больничные ему закрыты) — любая его запись
--     затёрла бы или сняла заметку, которой он не видит. Гард в действиях это
--     уже держит; здесь то же в базе, иначе PostgREST и set_courier_days
--     остались бы открыты: в сессии поддержки current_user_can_edit_module для
--     него истинна. Форма отказа — как у больничных (116): not
--     is_platform_admin() перед условием политики. Переезд сотрудника
--     (move_employee_to_location) под запрет не попадает: строки он меняет от
--     имени владельца функции. Обычно это действие админа компании, но
--     company_admin_or_raise пускает и провайдера с открытой сессией
--     поддержки — тогда отмену будущих назначений (см. функцию) делает он, и
--     в removed_by стоит его uid. Строки при этом не теряются: они остаются в
--     таблице снятыми, а счёт уходит в журнал обеих локаций.
-- Модуль доступа: 'scheduling'.
--
-- Проверка после применения (облако):
--   select
--    to_regclass('public.courier_day_entries') is not null as tbl,                                     -- true
--    (select relrowsecurity from pg_class
--      where oid = 'public.courier_day_entries'::regclass) as rls_on,                                   -- true
--    to_regclass('public.courier_day_entries_live_uidx') is not null as live_uidx,                      -- true
--    (select count(*) from pg_policies where tablename = 'courier_day_entries') as policies,            -- 3
--    has_table_privilege('authenticated', 'public.courier_day_entries', 'UPDATE') as upd_open,          -- true
--    has_table_privilege('authenticated', 'public.courier_day_entries', 'DELETE') as del_open,          -- false
--    has_table_privilege('anon', 'public.courier_day_entries', 'SELECT') as anon_read,                  -- false
--    exists (select 1 from information_schema.columns
--      where table_schema = 'public' and table_name = 'courier_day_entries'
--        and column_name = 'origin_org_id') as origin_col,                                              -- true
--    (select count(*) from pg_trigger where tgrelid = 'public.courier_day_entries'::regclass
--       and tgname in ('courier_day_entries_only_remove', 'courier_day_entries_before_insert',
--                      'zzz_org_change_guard')) as triggers,                                            -- 3
--    has_function_privilege('authenticated',
--      'public.set_courier_days(uuid,uuid,date[],text,uuid,uuid,text,text)', 'EXECUTE') as rpc_auth,    -- true
--    has_function_privilege('anon',
--      'public.set_courier_days(uuid,uuid,date[],text,uuid,uuid,text,text)', 'EXECUTE') as rpc_anon,    -- false
--    pg_get_functiondef('public.move_employee_to_location(uuid,uuid)'::regprocedure)
--      like '%courier_help_removed%' as move_ext;                                                       -- true
begin;
set local lock_timeout = '5s';

create table if not exists public.courier_day_entries (
  id uuid primary key default gen_random_uuid(),
  -- Локация, где курьер числится (при переезде едет с ним — см. конец файла).
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Локация, в которой запись сделана: ставит триггер вставки, переезд не меняет.
  -- По ней считается начало учёта локации (см. шапку).
  origin_org_id uuid references public.organizations (id) on delete set null,
  plan_date date not null,
  employee_id uuid not null references public.employees (id) on delete cascade,
  kind text not null
    constraint courier_day_entries_kind_check
    check (kind in ('tour_help', 'own_depot', 'other_place', 'frei', 'note')),
  -- Только у tour_help. Обязательность держит триггер вставки, а не check:
  -- удаление тура обнуляет ссылку, и строка должна это пережить.
  tour_id uuid references public.tours (id) on delete set null,
  -- Локация фирмы: у own_depot — своя на момент записи, у other_place — выбранная
  -- из списка (null — место вписано руками, оно в label).
  place_org_id uuid references public.organizations (id) on delete set null,
  -- Снимок подписи: номер тура, имя локации или вписанное название.
  label text not null default '',
  note text not null default '',
  -- Автор — из сессии, не из запроса: строка — история «кто поставил».
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  removed_by uuid references auth.users (id) on delete set null,
  removed_at timestamptz,
  constraint courier_day_entries_note_len check (char_length(note) <= 500),
  constraint courier_day_entries_label_len check (char_length(label) <= 60),
  -- btrim: подпись или заметка из одних пробелов — та же пустота.
  constraint courier_day_entries_place_label check (
    kind not in ('tour_help', 'own_depot', 'other_place') or btrim(label) <> ''
  ),
  constraint courier_day_entries_note_kind check (kind <> 'note' or btrim(note) <> '')
);

comment on table public.courier_day_entries is
  'Tourenplanung: день курьера FLEX — помогает на туре, своё депо, другое место, Frei или только заметка. Одна живая строка на курьера в день. Append-only, отмена через removed_at.';
comment on column public.courier_day_entries.origin_org_id is
  'Локация, в которой запись сделана (ставит триггер вставки, при переезде сотрудника не меняется). Начало учёта локации считается только по своим строкам.';
comment on column public.courier_day_entries.label is
  'Снимок подписи на момент записи: номер тура, имя локации или вписанное название. Запасной — когда живое значение не читается.';

create index if not exists courier_day_entries_org_date_idx
  on public.courier_day_entries (organization_id, plan_date);
-- По человеку: переезд, каскад при удалении сотрудника, выгрузка по ст. 15.
create index if not exists courier_day_entries_employee_idx
  on public.courier_day_entries (employee_id, plan_date);

-- Живые строки: один курьер — один день — одно назначение.
create unique index if not exists courier_day_entries_live_uidx
  on public.courier_day_entries (organization_id, plan_date, employee_id)
  where removed_at is null;

-- Update — только отмена, как у tour_plan_entries (135): removed_at ставится
-- один раз, removed_by и само время отмены — из сессии (прямой запрос не
-- отменит задним числом). Два исключения оттуда же:
--   • FK tour_id / place_org_id / origin_org_id / created_by / removed_by стоят
--     on delete set null: удаление тура, локации или аккаунта обнуляет колонку изнутри
--     FK-действия. Это не правка человеком — иначе аккаунт нельзя удалить
--     вовсе. Каскад узнаём по pg_trigger_depth() > 1 (FK-действие — само
--     триггер, наш срабатывает внутри него); прямой update той же колонки идёт
--     с глубины 1 и по-прежнему падает. Остальная строка при этом прежняя —
--     сверяем целиком (to_jsonb, образец 232), чтобы новая колонка не осталась
--     без присмотра;
--   • переезд между локациями меняет organization_id под флагом транзакции
--     kepwise.move (ставит только move_employee_to_location; из PostgREST
--     set_config недостижим). Под флагом меняется одна эта колонка.
create or replace function public.courier_day_entries_only_remove()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  c_refs constant text[] := array['tour_id', 'place_org_id', 'origin_org_id', 'created_by', 'removed_by'];
  c_removal constant text[] := array['removed_at', 'removed_by'];
begin
  if pg_trigger_depth() > 1
     and (new.tour_id is null or new.tour_id is not distinct from old.tour_id)
     and (new.place_org_id is null or new.place_org_id is not distinct from old.place_org_id)
     and (new.origin_org_id is null or new.origin_org_id is not distinct from old.origin_org_id)
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.removed_by is null or new.removed_by is not distinct from old.removed_by)
     and (to_jsonb(new) - c_refs) = (to_jsonb(old) - c_refs) then
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    if current_setting('kepwise.move', true) is distinct from 'on'
       or (to_jsonb(new) - 'organization_id') <> (to_jsonb(old) - 'organization_id') then
      raise exception 'courier_day_entries: organization_id is changed by move only' using errcode = '42501';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - c_removal) <> (to_jsonb(old) - c_removal) then
    raise exception 'courier_day_entries: only removal is allowed' using errcode = '42501';
  end if;
  if old.removed_at is not null then
    raise exception 'courier_day_entries: already removed' using errcode = '42501';
  end if;
  if new.removed_at is null then
    raise exception 'courier_day_entries: only removal is allowed' using errcode = '42501';
  end if;
  -- Кто и когда отменил — из сессии; сервисный ключ (сид, кроны) без сессии
  -- оставляет как передано.
  if auth.uid() is not null then
    new.removed_by := auth.uid();
    new.removed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.courier_day_entries_only_remove() from public, anon, authenticated;

drop trigger if exists courier_day_entries_only_remove on public.courier_day_entries;
create trigger courier_day_entries_only_remove
  before update on public.courier_day_entries
  for each row execute function public.courier_day_entries_only_remove();

-- Insert: автор и время — из сессии (default не спасает, если колонку
-- передали), строка рождается живой, а ссылки — из своей фирмы: FK проверяет
-- существование, не организацию, а action можно обойти прямым запросом.
-- Security definer — из-за place_org_id: «другое депо» выбирают из всех локаций
-- компании, включая те, где диспетчер не состоит (спек § 4.2), а политика
-- organizations такие строки от него прячет — под правами вызывающего проверка
-- «локация той же компании» отказывала бы законному выбору.
-- Цена definer — триггер читает employees / tours / organizations мимо RLS и
-- срабатывает РАНЬШЕ политики insert. Поэтому:
--   • первым делом — право «изменять» scheduling в организации строки: без него
--     до чтения чужих таблиц дело не доходит (сервисный ключ — сид, кроны —
--     сессии не имеет и проходит, как раньше). Аккаунт платформы получает тот
--     же отказ тем же текстом: план он не пишет (см. шапку). is_platform_admin
--     узнаёт вызывающего по JWT (verified_uid, 197), а не по current_user,
--     поэтому внутри definer-функции отвечает про человека, а не про владельца;
--   • все дальнейшие отказы — один текст и один код: даже человек с правом не
--     отличит «сотрудник не этой локации» от «тур чужой» и «локация другой
--     компании»;
--   • сотрудник читается с блокировкой for share (образец
--     worktime_assert_employee, 232): переезд держит его строку for update,
--     так что вставка либо успевает до переезда и уезжает вместе с остальными
--     строками, либо ждёт и получает отказ — строка не остаётся в локации, где
--     человека уже нет;
--   • повтор того, что на этом дне уже стояло, ссылки заново не сверяет. Правка
--     заметки — это «снять и поставить ту же строку с другим текстом», а у
--     курьера, переведённого из другой локации, прошлые дни законно несут
--     чужие ссылки: тур старого депо, «своё депо» = старая локация, «другое
--     место» = нынешняя. Сверка с ТЕКУЩЕЙ локацией такую строку не пропустила
--     бы (тур чужой) или молча переписала бы (место стало бы «своим депо») —
--     заметку прошлого дня нельзя было бы поправить, не потеряв или не исказив
--     сам день. Повтор — это те же вид, тур, место и подпись, что у снятой
--     строки того же курьера на тот же день в той же локации, причём снятой
--     либо в этой же транзакции (замена через set_courier_days), либо на
--     прошедшем дне (вернуть снятое по ошибке). Будущий день со старой ссылкой
--     так не воскресить: помощь на туре, уехавшем с водителем, переезд отменил
--     не затем, чтобы её вернули кнопкой. Граница эта временная — когда день
--     пройдёт, вернуть снятую строку снова можно, как любую историю; это
--     только свои данные и только то, что на дне уже стояло. Новых
--     возможностей повтор не даёт: право и сотрудник проверены выше, а
--     поставить можно лишь то, что было видно тому же человеку;
--   • origin_org_id — где день записан ВПЕРВЫЕ: на прошедшем дне новая строка
--     наследует его от самой ранней строки этого курьера на этот день (живой
--     или снятой, сколько бы времени ни прошло). Иначе правка заметки или вида
--     на сентябрьском дне переведённого курьера — одним сохранением или в два
--     шага, «убрать» и «поставить» — сделала бы строку «записанной в новой
--     локации», и начало учёта новой локации уехало бы в сентябрь: весь её
--     месяц загорелся бы «не заполнено». Сегодня и вперёд наследования нет:
--     день, который новая локация планирует сама, — её запись, даже если
--     переезд снял на нём старую;
--   • «прошедший день» в обоих правилах — по UTC. Для поясов от UTC и восточнее
--     (других в списке приложения нет) он наступает не раньше местного, так
--     что сегодняшний день локации прошедшим не считается.
create or replace function public.courier_day_entries_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_place_company uuid;
  v_origin uuid;
begin
  if auth.uid() is not null
     and (public.is_platform_admin()
          or not public.current_user_can_edit_module(new.organization_id, 'scheduling')) then
    raise exception 'courier_day_entries: no right' using errcode = '42501';
  end if;

  if auth.uid() is not null then
    new.created_by := auth.uid();
    -- Историю задним числом вставкой не подделать: время — сейчас, а «кто и
    -- когда снял» пишет только update.
    new.created_at := now();
    new.removed_at := null;
    new.removed_by := null;
  end if;
  -- Где запись сделана — всегда локация строки, и у сервисного ключа тоже:
  -- по этой колонке считается начало учёта, из запроса её не берём.
  new.origin_org_id := new.organization_id;

  perform 1 from public.employees e
   where e.id = new.employee_id and e.organization_id = new.organization_id
   for share;
  if not found then
    raise exception 'courier_day_entries: bad reference' using errcode = '42501';
  end if;

  -- Прошедший день числится там, где записан впервые (см. выше).
  if new.plan_date < (now() at time zone 'UTC')::date then
    select o.origin_org_id into v_origin
      from public.courier_day_entries o
     where o.organization_id = new.organization_id
       and o.employee_id = new.employee_id
       and o.plan_date = new.plan_date
     order by o.created_at, o.id
     limit 1;
    if found then
      new.origin_org_id := v_origin;
    end if;
  end if;

  -- Повтор снятой строки этого дня (см. выше): ссылки уже были приняты — либо
  -- этим же триггером, либо приехали с человеком при переводе.
  if new.kind in ('tour_help', 'own_depot', 'other_place') and exists (
    select 1 from public.courier_day_entries o
     where o.organization_id = new.organization_id
       and o.employee_id = new.employee_id
       and o.plan_date = new.plan_date
       and o.removed_at is not null
       and (o.removed_at = now() or new.plan_date < (now() at time zone 'UTC')::date)
       and o.kind = new.kind
       and o.tour_id is not distinct from new.tour_id
       and o.place_org_id is not distinct from new.place_org_id
       and o.label = new.label
  ) then
    return new;
  end if;

  -- Тур — только у «помогает на туре», и только своей локации.
  if new.kind = 'tour_help' then
    if new.tour_id is null or not exists (
      select 1 from public.tours t where t.id = new.tour_id and t.organization_id = new.organization_id
    ) then
      raise exception 'courier_day_entries: bad reference' using errcode = '42501';
    end if;
  else
    new.tour_id := null;
  end if;

  -- Место: своё депо — своя локация на момент записи; другое место — локация
  -- той же компании, но не своя (или null: название вписано в label).
  if new.kind = 'own_depot' then
    new.place_org_id := new.organization_id;
  elsif new.kind = 'other_place' then
    if new.place_org_id is not null then
      if new.place_org_id = new.organization_id then
        raise exception 'courier_day_entries: bad reference' using errcode = '42501';
      end if;
      select coalesce(o.parent_id, o.id) into v_company
        from public.organizations o where o.id = new.organization_id;
      select coalesce(o.parent_id, o.id) into v_place_company
        from public.organizations o where o.id = new.place_org_id;
      if v_place_company is null or v_place_company is distinct from v_company then
        raise exception 'courier_day_entries: bad reference' using errcode = '42501';
      end if;
    end if;
  else
    new.place_org_id := null;
  end if;

  -- У Frei и «только заметка» подписи нет.
  if new.kind in ('frei', 'note') then
    new.label := '';
  end if;
  return new;
end;
$$;
revoke all on function public.courier_day_entries_before_insert() from public, anon, authenticated;

drop trigger if exists courier_day_entries_before_insert on public.courier_day_entries;
create trigger courier_day_entries_before_insert
  before insert on public.courier_day_entries
  for each row execute function public.courier_day_entries_before_insert();

-- Страж 194: новая таблица с organization_id — под общий триггер. Переезд
-- (security definer, владелец postgres) ему не мешает.
drop trigger if exists zzz_org_change_guard on public.courier_day_entries;
create trigger zzz_org_change_guard before update on public.courier_day_entries
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.courier_day_entries enable row level security;

-- Чтение — участник с модулем scheduling или админ. Те же права, что у политики
-- 135, но на set-returning хелперах (116, как 159 переписал tour_plan_entries):
-- подзапрос считается один раз на запрос, а лист читает таблицу месяцем.
drop policy if exists "scheduling can read courier_day_entries" on public.courier_day_entries;
create policy "scheduling can read courier_day_entries"
  on public.courier_day_entries for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('scheduling')))
  );

-- Запись — право «изменять» scheduling, и не аккаунт платформы (см. шапку):
-- та же форма, что у политик больничных в 116.
drop policy if exists "scheduling can insert courier_day_entries" on public.courier_day_entries;
create policy "scheduling can insert courier_day_entries"
  on public.courier_day_entries for insert to authenticated
  with check (
    (not (select public.is_platform_admin()))
    and public.current_user_can_edit_module(organization_id, 'scheduling')
  );

drop policy if exists "scheduling can remove courier_day_entries" on public.courier_day_entries;
create policy "scheduling can remove courier_day_entries"
  on public.courier_day_entries for update to authenticated
  using (
    (not (select public.is_platform_admin()))
    and public.current_user_can_edit_module(organization_id, 'scheduling')
  )
  with check (
    (not (select public.is_platform_admin()))
    and public.current_user_can_edit_module(organization_id, 'scheduling')
  );

-- delete-политики нет намеренно: история. Право тоже отзываем (образец
-- 106/107, запись как в 217): иначе будущая политика for all откроет
-- физическое удаление. Обезличивание сотрудника (ст. 17) стирает строки
-- служебным ключом — ему право остаётся.
revoke all on public.courier_day_entries from anon, authenticated;
grant select, insert, update on public.courier_day_entries to authenticated;

-- Замена назначения на дни одной транзакцией: снять живые строки курьера на
-- эти дни и, если задан вид, поставить новые. p_kind is null — только снять.
-- Возвращает число вставленных строк. Security invoker: и отмену, и вставку
-- проверяют политики таблицы, триггеры ставят автора и сверяют ссылки.
-- Право спрашиваем явно и до всего остального: без него снятие (p_kind is
-- null) возвращало бы 0 — политика update молча даёт ноль строк, и «не дали»
-- было бы не отличить от «снимать нечего». Аккаунт платформы — тот же отказ:
-- план он не пишет (см. шапку). Сервисный ключ сессии не имеет и проходит.
-- Блокировка на курьера — чтобы два диспетчера, сохранившие один день разом,
-- не получили 23505 от уникального индекса: второй ждёт первого и заменяет его
-- строку («Сохранить заменяет прежнее назначение», спек § 4.1). Тот же ключ
-- берёт move_employee_to_location: замена и переезд идут по очереди. Прямую
-- вставку мимо функции по-прежнему держит индекс.
create or replace function public.set_courier_days(
  p_org uuid,
  p_employee uuid,
  p_dates date[],
  p_kind text,
  p_tour uuid,
  p_place_org uuid,
  p_label text,
  p_note text
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_inserted integer := 0;
begin
  -- Дни — одномерный список от 1 до 7 дат: календарная неделя, не больше
  -- (спек § 4.1). У null и пустого массива array_ndims — null.
  if p_org is null or p_employee is null
     or (array_ndims(p_dates) = 1 and cardinality(p_dates) between 1 and 7) is not true then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  -- Отдельным шагом: array_position не работает с многомерным массивом.
  if array_position(p_dates, null) is not null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  if auth.uid() is not null
     and (public.is_platform_admin()
          or not public.current_user_can_edit_module(p_org, 'scheduling')) then
    raise exception 'no_right' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('courier_day:' || p_employee::text, 0));

  update public.courier_day_entries
     set removed_at = now(), removed_by = auth.uid()
   where organization_id = p_org and employee_id = p_employee
     and plan_date = any (p_dates) and removed_at is null;

  if p_kind is not null then
    with ins as (
      insert into public.courier_day_entries
        (organization_id, plan_date, employee_id, kind, tour_id, place_org_id, label, note)
      select p_org, d.plan_date, p_employee, p_kind, p_tour, p_place_org,
             coalesce(p_label, ''), coalesce(p_note, '')
        from (select distinct unnest(p_dates) as plan_date) d
      returning 1
    ) select count(*) into v_inserted from ins;
  end if;

  return v_inserted;
end;
$$;

comment on function public.set_courier_days(uuid, uuid, date[], text, uuid, uuid, text, text) is
  'День курьера FLEX (245): снять живые назначения курьера на дни и поставить новые одной транзакцией; p_kind is null — только снять. Возвращает число вставленных строк.';

revoke all on function public.set_courier_days(uuid, uuid, date[], text, uuid, uuid, text, text) from public, anon;
grant execute on function public.set_courier_days(uuid, uuid, date[], text, uuid, uuid, text, text) to authenticated;

-- Перевод сотрудника в другую локацию (спек § 5.3). Версия 232 целиком;
-- отличий от её тела ровно шесть — все вставки, каждая помечена «245»; ни одной
-- убранной строки 232, а изменена одна: последний прежний ключ ответа получил
-- запятую, потому что за ним теперь идут новые:
--   1. в начале — блокировка курьера тем же ключом, что у set_courier_days:
--      замена дней и переезд идут по очереди, а не вперемешку;
--   2. дни курьера едут с ним — сразу за учётом рабочего времени, под тем же
--      флагом kepwise.move (update таблицы — только отмена, смену
--      organization_id её триггер пропускает лишь под флагом). Условие
--      organization_id <> p_target в этом update — не трогать то, что уже на
--      месте. origin_org_id строк при этом НЕ меняется: начало учёта новой
--      локации приехавшие строки не сдвигают;
--   3. после переноса его туров — отмена чужой «помощи на туре» в старой
--      локации на сегодня и вперёд: тур уехал с ним, и живая строка другого
--      курьера указывала бы на тур чужой локации. Прошедшие дни остаются
--      историей — номер тура хранит снимок label. Так же функция отменяет его
--      замены на чужих турах в tour_plan_entries;
--   4. три переменные в declare: «сегодня» старой локации и два счётчика;
--   5. сразу за переездом строк — отмена ЕГО СОБСТВЕННЫХ назначений на сегодня
--      и вперёд (помощь на туре, своё депо, другое место): «своё депо» на
--      следующую неделю в новой локации читалось бы как помощь старому депо,
--      которой никто не назначал. Свободный день (frei) и заметка без
--      назначения остаются: они про человека, а не про место. Прошлое едет
--      нетронутым — это история, она и нужна в листе;
--   6. два новых ключа в ответе: courier_days_removed (п. 5) и
--      courier_help_removed (п. 3). Приложение кладёт ответ в audit_log обеих
--      локаций целиком — без счёта отмена чужих дней не оставила бы следа.
-- В листе новой локации видна вся его история: прежние «своё депо» читаются как
-- другое место (place_org_id строки не равен текущей локации), помощь на туре
-- старой локации — по снимку номера в label. Сигнатура и права функции
-- прежние; в ответе прежние ключи на месте, два добавлены.
CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_tour_taken text;
  -- 245: «сегодня» старой локации и счёт отменённых дней курьеров.
  v_today date;
  v_days_removed integer := 0;
  v_help_removed integer := 0;
begin
  -- 245: тот же ключ, что у set_courier_days, — замена дней ждёт переезда и наоборот.
  perform pg_advisory_xact_lock(hashtextextended('courier_day:' || p_employee::text, 0));
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  -- 215: отпуск по годам (214) и здоровье — после employees, same-org-триггеры
  -- сверяют с уже новой организацией сотрудника.
  update public.employee_vacation_years set organization_id = p_target where employee_id = p_employee;
  update public.employee_hr_health set organization_id = p_target where employee_id = p_employee;
  -- 232: учёт рабочего времени едет за сотрудником (закон считает по работодателю,
  -- депо — одна фирма). Журнал и ставки неизменяемы — переезд только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.worktime_days set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_months set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_settings set organization_id = p_target where employee_id = p_employee;
  update public.employee_pay_terms set organization_id = p_target where employee_id = p_employee;
  update public.worktime_events set organization_id = p_target where employee_id = p_employee;
  -- 245: дни курьера FLEX едут с ним, живые и отменённые, — как отпуска.
  update public.courier_day_entries set organization_id = p_target
   where employee_id = p_employee and organization_id <> p_target;
  perform set_config('kepwise.move', 'off', true);
  -- 245: его будущие назначения не переезжают — новая локация планирует заново.
  -- День — по поясу старой локации; frei и заметка без назначения остаются.
  -- Пояс с опечаткой (колонка без check) не должен ронять весь переезд.
  begin
    v_today := (now() at time zone coalesce(
          (select o.timezone from public.organizations o where o.id = v_source), 'Europe/Berlin'))::date;
  exception when others then
    v_today := (now() at time zone 'Europe/Berlin')::date;
  end;
  with own as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null
       and kind in ('tour_help', 'own_depot', 'other_place')
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_days_removed from own;
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  -- 245: чужая «помощь на туре» в старой локации на его турах — тур уехал с ним.
  -- Отменяем сегодня и вперёд (день — по поясу старой локации), прошлое остаётся.
  with helpers as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where kind = 'tour_help' and removed_at is null
       and employee_id <> p_employee and organization_id = v_source
       and tour_id in (select id from public.tours where assigned_employee_id = p_employee)
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_help_removed from helpers;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints,
    -- 245: сколько будущих дней курьеров отменил переезд — его собственных и
    -- чужой помощи на его турах.
    'courier_days_removed', v_days_removed,
    'courier_help_removed', v_help_removed
  );
end;
$function$;

commit;
