-- 200. Инструктажи: две группы (Einarbeitung / Jährliche Unterweisung), тема 8,
-- состав поимённо, вариант бланка и один скан бумажного листа на ведомость.
--
-- Спек: docs/superpowers/specs/2026-09-28-briefings-redesign-design.md (§ 5,
-- решения прогулки § 13, ответы владельца 28.09 — § 15).
--
-- Что меняется и почему в схеме, а не в коде:
--
-- 1. Категория `fahrer_jahresunterweisung` — «Jährliche Unterweisung für
--    Paketzusteller und Kurierfahrer» (тема 8). Отдельная категория, а не
--    прежняя `fahrer_uvv` (ответ владельца 2): старые UVV-ведомости её не
--    засчитывают. Прежние 9 значений остаются все — подпись улика (154).
--    Тот же список — у реестра библиотеки `briefing_templates` (166): материал
--    без темы невозможен.
--
-- 2. `staff_briefings.participant_mode` — как собран состав: по должностям
--    (`roles`, всё, что было до сих пор) или поимённо (`people`). По самой
--    ведомости это не восстановить (довод 155): а от признака зависят
--    пересборка состава, счёт «должность без инструктажа», область своих тем в
--    напоминаниях и фраза охвата в Nachweis — «alle N Beschäftigten der
--    Tätigkeiten X» для людей, выбранных поимённо, была бы неправдой в
--    документе для проверяющего (находка F1).
--
-- 3. `staff_briefings.variant` — какой бланк Gesamtunterweisung проводили
--    (Fahrer / Werkstatt / Büro). Ответ владельца 6: сменил должность —
--    годовой инструктаж заново по новой должности, подпись под бланком другой
--    должности не засчитывается. Без колонки у ведомости со СВОИМ файлом
--    вариант потом не восстановить ничем (находка F10). Бэкфилл:
--      а) по редакции образца (`material_template_id`) — точно;
--      б) у Gesamtunterweisung без образца — по должностям ведомости, если все
--         они относятся к одному бланку (водитель/Vorarbeiter → driver,
--         механик/склад → workshop, офисные → office); смешанный или «другое» —
--         остаётся '' («неизвестно»), и код тогда судит по должности участника
--         на момент инструктажа (`staff_briefing_participants.job_role`).
--    Аннулированные пропускаются: страж 153 отказывает любой их правке, а в
--    охват они не идут. Закрытые страж 153/155 пропускает — колонок нет в его
--    кортеже; `updated_at` у них сдвинется триггером, в Nachweis он не печатается.
--
-- 4. Страж формы `zz_staff_briefings_shape_guard` (алфавитно после
--    `zz_staff_briefings_template_guard` из 166): `participant_mode` не меняется
--    никогда (иначе поимённую ведомость «переводят» в ролевую и пересобирают по
--    должности — ровно то, от чего защищает колонка); `variant` не меняется у
--    закрытой и аннулированной (в черновике — можно, вместе с материалом).
--    Читает только NEW/OLD — SECURITY DEFINER не нужен.
--
-- 5. Прямая загрузка скана бумажного листа в бакет `signatures` (ответ
--    владельца 7: один скан подписного листа на всю ведомость, без лимита 2 МБ
--    тела server action). Пока файл клал сервер, общей политики «член
--    организации пишет в свою папку» (044 → 060) хватало: до бакета доходил
--    только тот, кого пропустил гард. Теперь пишет браузер — и эта политика
--    пускала бы в папку `<org>/briefing/…` любого члена организации, например
--    водителя. Поэтому ОГРАНИЧИВАЮЩАЯ (restrictive) политика на INSERT поверх
--    общей, как в 190: для папки `<org>/briefing/<ведомость>/…` нужны право
--    правки `compliance` в этой организации И черновик этой ведомости в этой
--    организации (закрытую страж 153 всё равно не даст отметить, а файл-сирота
--    в бакете, из которого удалять нельзя, — лишний). Прочие папки бакета
--    (акты повреждений, передачи, топливные карты, ДТП) политика не трогает —
--    ветка `else true`. Подписи пальцем кладёт сервер той же сессией в ту же
--    папку того же черновика — политика их пропускает. Сервисный ключ RLS не
--    проходит.
--
-- 6. Бумажный лист закрывает подпись проводившего (решение владельца 28.09,
--    DT2): `held_at` (когда инструктаж прошёл — дата и время, для истории до
--    KEPwise прошлые), `instructor_signature_path`, `instructor_signed_at`, и
--    `closed_by`. Подписи «на бумаге» получают `held_at` в Nachweis; день
--    загрузки скана остаётся в `signed_at` строки — служебной пометкой.
--
-- 7. Неизменность подписей (требование владельца 28.09, спек § 16): после
--    подписи ни подписи, ни документ нельзя изменить незаметно, а каждая
--    разрешённая правка хранит кто/что/когда. Страж печати строки участника
--    (`zz_staff_briefing_participants_seal_guard`) держит всю подписанную
--    строку, сам ставит время подписи и автора/время отмены (`voided_at`,
--    `voided_by`); страж формы ставит `instructor_signed_at` и `closed_by`.
--    Время и автора ставит база, а не клиент (для authenticated/anon);
--    служебный ключ и postgres (сид, перенос) — доверенные.
--
-- 8. Хэш-журнал Nachweis `staff_briefing_report_hashes` (как 046 у актов):
--    отпечаток содержания при закрытии и SHA-256 каждого выданного PDF под id
--    выгрузки. Пишет только сервер (у клиента нет INSERT), журнал только растёт.
--    И ограничивающая политика: материал закрытой ведомости из бакета
--    documents не удаляет никто (удалить и положить другой файл под тем же
--    путём — незаметная подмена).
--
-- 9. `employees.job_role_since` (DT5): день смены должности — ставит триггер.
--    Первый год темы 8 у переведённого в водители считается от него. Дату,
--    переданную вместе с должностью явно (откат загрузки возвращает обе из
--    снимка), триггер не перетирает (стыки 28.09, п. 5).
--
-- 10. Удаление учётной записи (стыки 28.09, п. 4): страж 155 пересоздан с одной
--    веткой — каскад `on delete set null` обнуляет `created_by`/`annulled_by`
--    закрытой и аннулированной ведомости; прочее по-прежнему запрещено.
--    `account_delete_blockers(uuid)` — что ещё держит аккаунт (ключи restrict),
--    чтобы «Удалить аккаунт» говорило понятно, а не «удалить не удалось».
--
-- Проверка после применения (облако):
--   select
--    position('pg_trigger_depth() > 1' in (select prosrc from pg_proc where proname = 'staff_briefings_guard')) > 0 as briefing_author_cascade, -- true
--    position('job_role_since is distinct from old.job_role_since' in (select prosrc from pg_proc where proname = 'employees_job_role_since')) > 0 as role_since_explicit, -- true
--    has_function_privilege('service_role', 'public.account_delete_blockers(uuid)', 'EXECUTE') as blockers_service,      -- true
--    has_function_privilege('authenticated', 'public.account_delete_blockers(uuid)', 'EXECUTE') as blockers_auth,     -- false
--    to_regclass('public.staff_briefing_report_hashes') is not null as hashes_table,                                  -- true
--    (select count(*) from information_schema.columns where table_name = 'employees' and column_name = 'job_role_since') as role_since_col, -- 1
--    (select count(*) from pg_trigger where tgname in ('zz_staff_briefings_shape_guard',
--       'zz_staff_briefing_participants_seal_guard', 'zz_employees_job_role_since')) as guards;                       -- 3
--
-- Порядок BEFORE-триггеров (алфавит): staff_briefings_guard_trg (153/155) →
-- zz_staff_briefings_shape_guard (200) → zz_staff_briefings_template_guard
-- (166) → zzz_org_change_guard (194); у участников —
-- staff_briefing_hire_participant_guard_trg (155) →
-- staff_briefing_participants_guard_trg (153/165) →
-- zz_staff_briefing_participants_seal_guard (200) → zzz_org_change_guard.
--
-- RLS прежних таблиц, гранты и `module_access` не меняются: новые колонки
-- живут в тех же таблицах под теми же политиками (153); новая таблица журнала
-- — только чтение для compliance, запись служебным ключом.

begin;
set local lock_timeout = '5s';

-- Повторный прогон (файл идемпотентен): страж формы из прошлого прогона
-- отказал бы бэкфиллу (а) по закрытой ведомости. Снимаем его на время
-- бэкфилла — ниже он создаётся заново, в той же транзакции.
drop trigger if exists zz_staff_briefings_shape_guard on public.staff_briefings;

-- ── 1. Категория темы 8 ───────────────────────────────────────────────────────
alter table public.staff_briefings
  drop constraint if exists staff_briefings_category_check;
alter table public.staff_briefings
  add constraint staff_briefings_category_check check (category in (
    'gesamtunterweisung',
    'datenschutz',
    'gleichbehandlung',
    'ausweispflicht',
    'fahrer_jahresunterweisung',
    'arbeitsschutz',
    'fahrer_uvv',
    'ladungssicherung',
    'brandschutz',
    'gefahrstoffe'
  ));

alter table public.briefing_templates
  drop constraint if exists briefing_templates_category_check;
alter table public.briefing_templates
  add constraint briefing_templates_category_check check (category in (
    'gesamtunterweisung',
    'datenschutz',
    'gleichbehandlung',
    'ausweispflicht',
    'fahrer_jahresunterweisung',
    'arbeitsschutz',
    'fahrer_uvv',
    'ladungssicherung',
    'brandschutz',
    'gefahrstoffe'
  ));

-- ── 2–3. Колонки ──────────────────────────────────────────────────────────────
alter table public.staff_briefings
  add column if not exists participant_mode text not null default 'roles';
alter table public.staff_briefings
  drop constraint if exists staff_briefings_participant_mode_check;
alter table public.staff_briefings
  add constraint staff_briefings_participant_mode_check
  check (participant_mode in ('roles', 'people'));

alter table public.staff_briefings
  add column if not exists variant text not null default '';
alter table public.staff_briefings
  drop constraint if exists staff_briefings_variant_check;
alter table public.staff_briefings
  add constraint staff_briefings_variant_check
  check (variant in ('', 'driver', 'workshop', 'office'));

-- Бумажный лист (решение владельца 28.09, DT2): ведомость закрывает подпись
-- проводившего, и в этот момент он ставит дату и время, когда инструктаж
-- прошёл на самом деле (для истории до KEPwise — прошлые). Подписи «на
-- бумаге» получают этот момент в Nachweis; день загрузки скана остаётся в
-- строке участника (`signed_at`) служебной пометкой.
alter table public.staff_briefings add column if not exists held_at timestamptz;
alter table public.staff_briefings add column if not exists instructor_signature_path text;
alter table public.staff_briefings add column if not exists instructor_signed_at timestamptz;
-- Кто закрыл (требование владельца 28.09: у каждой разрешённой правки —
-- кто/что/когда). Время закрытия уже есть (`closed_at`, 153), автора не было.
alter table public.staff_briefings add column if not exists closed_by uuid;
-- Кто и когда отменил подпись. Причина была (`void_reason`), а автора и
-- времени — нет: их знал только журнал приложения, мимо которого прямой
-- запрос к PostgREST проходит.
alter table public.staff_briefing_participants add column if not exists voided_at timestamptz;
alter table public.staff_briefing_participants add column if not exists voided_by uuid;

comment on column public.staff_briefings.held_at is
  'Когда инструктаж прошёл на самом деле (200, DT2): ставит проводивший при закрытии ведомости с бумажным листом. Неизменен после закрытия.';
comment on column public.staff_briefings.instructor_signature_path is
  'Подпись проводившего при закрытии (200): signatures/<org>/briefing/<id>/instructor-*.png. Ставится только переходом draft → closed.';
comment on column public.staff_briefings.instructor_signed_at is
  'Когда проводивший подписал закрытие — ставит страж (now()), не клиент.';
comment on column public.staff_briefings.closed_by is
  'Кто закрыл ведомость — ставит страж (auth.uid()), не клиент.';
comment on column public.staff_briefing_participants.voided_at is
  'Когда отменена подпись — ставит страж (now()) при переходе в voided.';
comment on column public.staff_briefing_participants.voided_by is
  'Кто отменил подпись — ставит страж (auth.uid()) при переходе в voided.';

comment on column public.staff_briefings.participant_mode is
  'Как собран состав (200): roles — по должностям на дату, people — поимённо. Неизменен после создания (zz_staff_briefings_shape_guard).';
comment on column public.staff_briefings.variant is
  'Бланк Gesamtunterweisung (200): driver/workshop/office; пустая строка — тема без вариантов или вариант неизвестен (старые ведомости). Подпись засчитывается только должности этого бланка. У закрытой/аннулированной неизменен.';

-- Бэкфилл (а): по редакции образца.
update public.staff_briefings b
   set variant = t.variant
  from public.briefing_templates t
 where b.material_template_id = t.id
   and b.status <> 'annulled'
   and b.variant is distinct from t.variant;

-- Бэкфилл (б): Gesamtunterweisung без образца — по должностям ведомости, если
-- все они относятся к одному бланку. Соответствие — то же, что
-- `variantForJobRole` в src/lib/briefings/template-library.ts.
with mapped as (
  select b.id,
         array_agg(distinct case
           when r in ('driver', 'foreman') then 'driver'
           when r in ('mechanic', 'warehouse') then 'workshop'
           when r in ('dispatcher', 'fleet_manager', 'transport_manager', 'accountant', 'hr', 'office', 'management')
             then 'office'
           else ''
         end) as variants
    from public.staff_briefings b
    cross join lateral unnest(b.job_roles) as r
   where b.category = 'gesamtunterweisung'
     and b.status <> 'annulled'
     and b.variant = ''
     -- Только без образца: у ведомости с образцом вариант уже поставил (а),
     -- и судить её по должностям значило бы спорить с редакцией, по которой
     -- учили (у образца без варианта — `''` — он так и остаётся «неизвестным»).
     and b.material_template_id is null
   group by b.id
)
update public.staff_briefings b
   set variant = m.variants[1]
  from mapped m
 where b.id = m.id
   and array_length(m.variants, 1) = 1
   and m.variants[1] <> '';

-- ── 4. Стражи формы и печати ───────────────────────────────────────────────
-- Порядок BEFORE-триггеров на staff_briefings — алфавитный:
--   staff_briefings_guard_trg (153/155: статусы, шлагбаум закрытия, closed_at)
--   → zz_staff_briefings_shape_guard (этот) → zz_staff_briefings_template_guard
--   (166) → zzz_org_change_guard (194).
-- Страж 153 уже поставил closed_at и проверил, что закрыть можно; этот видит
-- проверенный NEW и отвечает за колонки 200.
--
-- Требование владельца 28.09 («Неизменность подписей», спек § 16): после
-- подписи ни подписи, ни документ нельзя изменить незаметно, а каждая ещё
-- разрешённая правка хранит кто/что/когда. Поэтому время и автора ставит
-- страж (now(), auth.uid()), а не клиент: подделанный клиент мог бы вписать
-- любое время подписи или закрытия.
create or replace function public.staff_briefings_shape_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    -- Поля закрытия рождаются только закрытием.
    if new.held_at is not null or new.instructor_signature_path is not null
       or new.instructor_signed_at is not null or new.closed_by is not null then
      raise exception 'briefing_held_invalid' using errcode = '23514';
    end if;
    return new;
  end if;

  -- Режим состава — никогда: иначе поимённую «переводят» в ролевую и
  -- пересобирают по должности. Свой код, а не «закрытую не правят»: у
  -- черновика та фраза была бы неправдой.
  if new.participant_mode is distinct from old.participant_mode then
    raise exception 'briefing_mode_immutable' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;
  -- Бланк меняется только в черновике, оставаясь черновиком (вместе с
  -- материалом). И закрытие, и аннулирование черновика фиксируют его.
  if new.variant is distinct from old.variant
     and not (old.status = 'draft' and new.status = 'draft') then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status = 'draft' and new.status = 'closed' then
    if new.held_at is not null and new.held_at > now() + interval '5 minutes' then
      raise exception 'briefing_held_invalid' using errcode = '23514';
    end if;
    if new.instructor_signature_path is not null
       and new.instructor_signature_path not like
           (old.organization_id::text || '/briefing/' || old.id::text || '/instructor-%') then
      raise exception 'briefing_held_invalid' using errcode = '23514';
    end if;
    if new.instructor_signature_path is null then
      new.instructor_signed_at := null;
    elsif current_user in ('authenticated', 'anon') or new.instructor_signed_at is null then
      new.instructor_signed_at := now();
    end if;
    if current_user in ('authenticated', 'anon') then
      new.closed_by := auth.uid();
    end if;
    return new;
  end if;

  if (new.held_at, new.instructor_signature_path, new.instructor_signed_at, new.closed_by)
     is distinct from
     (old.held_at, old.instructor_signature_path, old.instructor_signed_at, old.closed_by) then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.staff_briefings_shape_guard() from public, anon, authenticated;

drop trigger if exists zz_staff_briefings_shape_guard on public.staff_briefings;
create trigger zz_staff_briefings_shape_guard
  before insert or update on public.staff_briefings
  for each row execute function public.staff_briefings_shape_guard();

-- Печать строки участника. Страж 153/165 держит путь, время и имя подписи у
-- signed/paper, пока статус тот же, но пропускал:
--   • переход signed → voided с одновременной подменой signed_at/пути;
--   • правку языка подтверждения, должности и цикла у подписанной строки;
--   • любую правку отменённой строки, кроме статуса (причину, например);
--   • время подписи от клиента (подделанный клиент ставил любое).
-- Этот страж закрывает всё это и сам ставит время подписи и автора/время
-- отмены. Порядок: staff_briefing_hire_participant_guard_trg →
-- staff_briefing_participants_guard_trg → этот → zzz_org_change_guard.
create or replace function public.staff_briefing_participants_seal_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.signature_path is not null or new.signed_at is not null
       or new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;

  if old.status in ('signed', 'paper', 'voided') then
    if (new.job_role, new.cycle_months, new.signer_name, new.signature_path, new.signed_at,
        new.confirm_locale, new.absent_reason)
       is distinct from
       (old.job_role, old.cycle_months, old.signer_name, old.signature_path, old.signed_at,
        old.confirm_locale, old.absent_reason) then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    if old.status in ('signed', 'paper') and new.status = 'voided' then
      if coalesce(btrim(new.void_reason), '') = '' then
        raise exception 'briefing_signature_immutable' using errcode = '42501';
      end if;
      if current_user in ('authenticated', 'anon') or new.voided_at is null then
        new.voided_at := now();
      end if;
      if current_user in ('authenticated', 'anon') then
        new.voided_by := auth.uid();
      end if;
      return new;
    end if;
    if (new.void_reason, new.voided_at, new.voided_by)
       is distinct from (old.void_reason, old.voided_at, old.voided_by) then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- pending / absent.
  if (new.void_reason, new.voided_at, new.voided_by)
     is distinct from (old.void_reason, old.voided_at, old.voided_by)
     or new.status = 'voided' then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if new.status in ('signed', 'paper') then
    -- Файл подписи — только в папке этой ведомости своей организации.
    if new.signature_path is null
       or new.signature_path not like
          (new.organization_id::text || '/briefing/' || new.briefing_id::text || '/%') then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    -- Время подписи — часы базы для клиента (authenticated/anon). Служебный
    -- ключ и postgres (сид, перенос истории) — доверенные: их время остаётся,
    -- пустое заполняется. Та же граница доверия, что у 194.
    if current_user in ('authenticated', 'anon') or new.signed_at is null then
      new.signed_at := now();
    end if;
    return new;
  end if;
  if new.signature_path is not null or new.signed_at is not null then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.staff_briefing_participants_seal_guard() from public, anon, authenticated;

drop trigger if exists zz_staff_briefing_participants_seal_guard on public.staff_briefing_participants;
create trigger zz_staff_briefing_participants_seal_guard
  before insert or update on public.staff_briefing_participants
  for each row execute function public.staff_briefing_participants_seal_guard();

-- ── 4а. Хэш-журнал Nachweis (как 046 у актов повреждений) ────────────────────
-- «Отпечаток» ведомости — SHA-256 канонического содержания закрытой ведомости
-- (поля записи, строки участников, SHA-256 каждого файла подписи и листа) —
-- пишется при закрытии (`sealed`). Выгрузка пересчитывает его по текущим
-- данным, печатает на документе и сверяет с записанным: расхождение печатается
-- плашкой. Каждый выданный PDF получает id выгрузки и свой SHA-256 (`export`):
-- копию, изменённую после выдачи, опознаёт несовпадение хэша по этому id.
-- Пишет только сервер служебным ключом после гарда — пользователь не может
-- подложить «правильный» отпечаток. Журнал только растёт.
create table if not exists public.staff_briefing_report_hashes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  briefing_id uuid not null references public.staff_briefings (id) on delete cascade,
  kind text not null check (kind in ('sealed', 'export')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- id выгрузки, напечатанный на PDF (у `sealed` — null).
  export_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists staff_briefing_report_hashes_briefing_idx
  on public.staff_briefing_report_hashes (organization_id, briefing_id, created_at);

comment on table public.staff_briefing_report_hashes is
  'Хэш-журнал ведомостей инструктажа (200): sealed — отпечаток содержания при закрытии, export — SHA-256 каждого выданного Nachweis. Только растёт; пишет сервер служебным ключом.';

alter table public.staff_briefing_report_hashes enable row level security;

drop policy if exists "briefing report hashes select" on public.staff_briefing_report_hashes;
create policy "briefing report hashes select" on public.staff_briefing_report_hashes
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('compliance')));

revoke insert, update, delete, truncate on public.staff_briefing_report_hashes from anon, authenticated;
grant select on public.staff_briefing_report_hashes to authenticated;

create or replace function public.staff_briefing_report_hashes_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Удаление фирмы целиком (164) — единственный путь убрать строки.
  if tg_op = 'DELETE' and current_setting('kepwise.org_delete', true) = 'on' then
    return old;
  end if;
  -- Переезд организации (definer-функции под postgres, 194) меняет только её.
  if tg_op = 'UPDATE'
     and (new.id, new.briefing_id, new.kind, new.sha256, new.export_id, new.created_by, new.created_at)
         is not distinct from
         (old.id, old.briefing_id, old.kind, old.sha256, old.export_id, old.created_by, old.created_at) then
    return new;
  end if;
  raise exception 'briefing_closed_immutable' using errcode = '42501';
end;
$$;

revoke all on function public.staff_briefing_report_hashes_append_only() from public, anon, authenticated;

drop trigger if exists staff_briefing_report_hashes_append_only on public.staff_briefing_report_hashes;
create trigger staff_briefing_report_hashes_append_only
  before update or delete on public.staff_briefing_report_hashes
  for each row execute function public.staff_briefing_report_hashes_append_only();

drop trigger if exists zzz_org_change_guard on public.staff_briefing_report_hashes;
create trigger zzz_org_change_guard before update on public.staff_briefing_report_hashes
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ── 4б. Материал закрытой ведомости из бакета не удалить ─────────────────────
-- Администратор фирмы вправе удалять файлы бакета documents (008). Материал
-- закрытой ведомости — то, «по чему учили», и его имя печатается в Nachweis:
-- удалить и положить под тем же путём другой файл значило бы подменить
-- доказательство незаметно. Ограничивающая политика поверх общей: файл, на
-- который ссылается незакрытая-не-черновик ведомость, не удаляет никто.
drop policy if exists "briefing materials of closed briefings are kept" on storage.objects;
create policy "briefing materials of closed briefings are kept" on storage.objects
  as restrictive
  for delete to authenticated
  using (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'briefings'
    or not exists (
      select 1
        from public.staff_briefings b
       where b.material_path = objects.name
         and b.status <> 'draft'
    )
  );
-- ── 5. Прямая загрузка листа подписей в signatures/<org>/briefing/<id>/… ────
drop policy if exists "signatures briefing uploads need compliance edit" on storage.objects;
create policy "signatures briefing uploads need compliance edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'signatures'
    or case
      when (storage.foldername(name))[2] = 'briefing' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('compliance'))
        and exists (
          select 1
            from public.staff_briefings b
           where b.id = public.try_cast_uuid((storage.foldername(name))[3])
             and b.organization_id = public.try_cast_uuid((storage.foldername(name))[1])
             and b.status = 'draft'
        )
      else true
    end
  );

-- ── 6. С какого дня человек в нынешней должности (DT5) ──────────────────────
-- Тема 8 у нового водителя — в течение первого года (ответ владельца 3), и у
-- переведённого в водители первый год считается от смены должности. Истории
-- должностей у сотрудника не было — ни таблицы, ни события в журнале; дата
-- обновления строки меняется от любой правки. Поэтому колонка, которую ставит
-- триггер при настоящей смене `job_role`: день смены в поясе организации.
-- У тех, кто сменил должность до этой миграции, её нет — правила тогда
-- считают от начала работы (и отсрочка до 31.12.2026 покрывает всех).
alter table public.employees add column if not exists job_role_since date;
comment on column public.employees.job_role_since is
  'День, с которого сотрудник в нынешней должности (200): ставит триггер при смене job_role. null — смены после 28.09.2026 не было, считать от начала работы.';

create or replace function public.employees_job_role_since()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Дату, переданную вместе с должностью явно, не перетираем: откат загрузки
  -- (import-archive) возвращает из снимка и должность, и день, с которого она
  -- стоит, — триггер ставил сегодня, и первый год темы 8 у человека, которого
  -- импорт ошибочно перевёл и откат вернул, начинался заново (стыки 28.09, п. 5).
  -- Обычная правка должности даты не шлёт (NEW = OLD) — тогда ставим сегодня.
  if new.job_role_since is distinct from old.job_role_since then
    return new;
  end if;
  new.job_role_since := (now() at time zone coalesce(
    (select o.timezone from public.organizations o where o.id = new.organization_id),
    'Europe/Berlin'))::date;
  return new;
end;
$$;

revoke all on function public.employees_job_role_since() from public, anon, authenticated;

drop trigger if exists zz_employees_job_role_since on public.employees;
create trigger zz_employees_job_role_since
  before update on public.employees
  for each row when (old.job_role is distinct from new.job_role)
  execute function public.employees_job_role_since();

-- ── 7. Удаление учётной записи не упирается в журналы (стыки 28.09, п. 4) ──
-- Страж 153/155 держал кортеж закрытой ведомости вместе с `created_by`, а
-- аннулированную не пускал вовсе — и `on delete set null` на `created_by` /
-- `annulled_by` откатывал удаление аккаунта любого, кто хоть раз создал
-- ведомость, которую потом закрыли (deleteMember → «удалить не удалось»).
-- Функция — дословно 155 плюс одна ветка в начале UPDATE (см. комментарий в ней).
-- Отпечаток ведомости (4а) авторов не содержит (seal.ts, v2): обнуление
-- `created_by` каскадом не рисует в Nachweis плашку «изменено».
create or replace function public.staff_briefings_guard()
returns trigger language plpgsql
security definer set search_path = public
as $$
declare
  pending_count integer;
begin
  if tg_op = 'DELETE' then
    -- Удаление ФИРМЫ целиком (delete_organization_cascade, 164) страж не
    -- держит: он защищает закрытую ведомость от человека, а не организацию от
    -- её собственного удаления. organization_id — on delete cascade, и без
    -- этой строки фирму с первым же закрытым инструктажем удалить было бы
    -- нельзя (и кнопка «удалить компанию» молча переставала бы работать).
    -- Флаг ставит только security definer функция: из PostgREST set_config
    -- недостижим.
    if current_setting('kepwise.org_delete', true) = 'on' then
      return old;
    end if;
    if old.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    -- Привязка к человеку — тоже привязка к сущности, и сверять организацию
    -- обязательно: FK на `employees` глобальный, а политика записи смотрит
    -- только на `organization_id` самой ведомости. Без этой проверки к своей
    -- ведомости можно прикрепить чужого сотрудника: прочитать его не выйдет
    -- (RLS), но ведомость станет незакрываемой навсегда (страж участников
    -- потребует своего, а эта колонка уже иммутабельна), и чужая строка
    -- заблокирует стирание того человека по ст. 17 DSGVO.
    -- Проверять только здесь достаточно: после вставки колонку менять нельзя.
    if new.hire_employee_id is not null
       and (select organization_id from public.employees where id = new.hire_employee_id)
           is distinct from new.organization_id then
      raise exception 'briefing_org_mismatch' using errcode = '23514';
    end if;
    return new;
  end if;

  -- tg_op = 'UPDATE' далее.
  -- Удаление учётной записи автора (200, стыки 28.09, п. 4). `created_by` и
  -- `annulled_by` живут на `on delete set null`, и каскад обнуляет их у закрытой
  -- и аннулированной ведомости — а кортежи ниже этого не пускали, и удаление
  -- аккаунта откатывалось целиком. Пропускаем ровно переход «uuid → пусто» у
  -- этих двух колонок, только из каскада (глубина триггеров > 1: прямым UPDATE
  -- автора не стереть) и только если всё остальное в строке прежнее.
  -- `updated_at` сравниваем тоже: страж идёт раньше set_updated_at (алфавит).
  if pg_trigger_depth() > 1
     and ((old.created_by is not null and new.created_by is null)
       or (old.annulled_by is not null and new.annulled_by is null))
     and (new.created_by is not distinct from old.created_by or new.created_by is null)
     and (new.annulled_by is not distinct from old.annulled_by or new.annulled_by is null)
     and (to_jsonb(new) - 'created_by' - 'annulled_by') = (to_jsonb(old) - 'created_by' - 'annulled_by') then
    return new;
  end if;

  if new.hire_employee_id is distinct from old.hire_employee_id then
    raise exception 'briefing_hire_target_immutable' using errcode = '42501';
  end if;

  if old.status = 'annulled' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status = 'closed' then
    if new.status = 'annulled' then
      -- Аннулирование меняет только статус и его собственные поля; остальное
      -- должно остаться таким же, каким было закрыто (иначе запись сначала
      -- переписывают, а потом замораживают переписанной).
      if (new.id, new.organization_id, new.category, new.title, new.content_summary,
          new.briefing_date, new.duration_minutes, new.instructor_name, new.instructor_role,
          new.job_roles, new.material_path, new.material_name, new.delivery_mode,
          new.comprehension_checked, new.comprehension_note, new.questions_logged,
          new.closed_at, new.created_by)
         is distinct from
         (old.id, old.organization_id, old.category, old.title, old.content_summary,
          old.briefing_date, old.duration_minutes, old.instructor_name, old.instructor_role,
          old.job_roles, old.material_path, old.material_name, old.delivery_mode,
          old.comprehension_checked, old.comprehension_note, old.questions_logged,
          old.closed_at, old.created_by) then
        raise exception 'briefing_closed_immutable' using errcode = '42501';
      end if;
      new.annulled_at := now();
      new.annulled_by := auth.uid();
      return new;
    end if;
    -- Материал ДОГРУЖАЮТ после закрытия — это разрешено, — но подменить уже
    -- приложенный нельзя: его имя печатается в Nachweis как то, по чему учили,
    -- и подмена задним числом меняет смысл документа.
    if (old.material_path is not null and new.material_path is distinct from old.material_path)
       or (old.material_name is not null and new.material_name is distinct from old.material_name) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    -- `closed_at` и `comprehension_note` тоже в кортеже: оба печатаются в
    -- Nachweis (время закрытия и пометка о проверке понимания), а значит
    -- переписать их после закрытия — переписать доказательство.
    if (new.id, new.organization_id, new.category, new.title, new.content_summary, new.briefing_date,
        new.duration_minutes, new.instructor_name, new.instructor_role, new.job_roles, new.delivery_mode,
        new.comprehension_checked, new.comprehension_note, new.questions_logged, new.status,
        new.closed_at, new.annul_reason, new.created_by)
       is distinct from
       (old.id, old.organization_id, old.category, old.title, old.content_summary, old.briefing_date,
        old.duration_minutes, old.instructor_name, old.instructor_role, old.job_roles, old.delivery_mode,
        old.comprehension_checked, old.comprehension_note, old.questions_logged, old.status,
        old.closed_at, old.annul_reason, old.created_by) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Аннулирование черновика: единственный обратный путь для черновика,
  -- который уже нельзя удалить (в нём есть подписи) — DELETE такого черновика
  -- сам наткнётся на 'briefing_signature_immutable' через каскад. Тот же
  -- страж, что и closed → annulled: меняются только status/annul_reason и
  -- собственные поля отметки, остальное обязано совпасть с тем, что было.
  if old.status = 'draft' and new.status = 'annulled' then
    if (new.id, new.organization_id, new.category, new.title, new.content_summary,
        new.briefing_date, new.duration_minutes, new.instructor_name, new.instructor_role,
        new.job_roles, new.material_path, new.material_name, new.delivery_mode,
        new.comprehension_checked, new.comprehension_note, new.questions_logged,
        new.created_by)
       is distinct from
       (old.id, old.organization_id, old.category, old.title, old.content_summary,
        old.briefing_date, old.duration_minutes, old.instructor_name, old.instructor_role,
        old.job_roles, old.material_path, old.material_name, old.delivery_mode,
        old.comprehension_checked, old.comprehension_note, old.questions_logged,
        old.created_by) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    new.annulled_at := now();
    new.annulled_by := auth.uid();
    return new;
  end if;

  -- Страж 3: шлагбаум закрытия.
  if old.status = 'draft' and new.status = 'closed' then
    if new.delivery_mode is null then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    if new.category = 'gefahrstoffe' and new.delivery_mode <> 'praesenz' then
      raise exception 'briefing_oral_required' using errcode = '23514';
    end if;
    if new.delivery_mode <> 'praesenz'
       and not (new.comprehension_checked and new.questions_logged) then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    select count(*) into pending_count
      from public.staff_briefing_participants
     where briefing_id = new.id and status = 'pending';
    if pending_count > 0 then
      raise exception 'briefing_participants_pending' using errcode = '23514';
    end if;
    if not exists (select 1 from public.staff_briefing_participants
                    where briefing_id = new.id and status <> 'voided') then
      raise exception 'briefing_no_participants' using errcode = '23514';
    end if;
    new.closed_at := now();
  end if;

  return new;
end;
$$;

-- Что ещё держит учётную запись от удаления: внешние ключи на auth.users с
-- `restrict` / `no action` (журналы, где автор — часть доказательства: пробег,
-- передачи карт, ремонты, жалобы, склад). Удаление в Auth упёрлось бы в них и
-- откатилось; deleteMember спрашивает ДО удаления и говорит человеку понятно:
-- вход в фирму снят, учётная запись остаётся ради записей. Список — из каталога,
-- а не вручную: новая таблица с таким ключом попадёт сюда сама.
create or replace function public.account_delete_blockers(p_user uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_hit boolean;
  v_out text[] := '{}';
begin
  for r in
    select distinct c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f'
       and c.confrelid = 'auth.users'::regclass
       and c.connamespace = 'public'::regnamespace
       and c.confdeltype in ('r', 'a')
     order by 1, 2
  loop
    execute format('select exists (select 1 from %s where %I = $1)', r.tbl, r.col) into v_hit using p_user;
    if v_hit then
      v_out := v_out || (r.tbl || '.' || r.col);
    end if;
  end loop;
  return v_out;
end;
$$;

revoke all on function public.account_delete_blockers(uuid) from public, anon, authenticated;
grant execute on function public.account_delete_blockers(uuid) to service_role;

commit;
