-- supabase/migrations/20260908190000_084_vehicle_catalog.sql
-- Общий справочник марок и моделей для выпадающих списков шаблона импорта.
--
-- ВНИМАНИЕ: это ЕДИНСТВЕННАЯ прикладная таблица без organization_id, и это
-- осознанное исключение из правила мультиарендности. Обоснование:
--   * здесь лежат ТОЛЬКО названия марок и моделей техники — публичные факты
--     («Ford», «Sprinter»), а не данные клиента;
--   * смысл таблицы именно в том, что название, внесённое одной компанией,
--     помогает следующей — иначе каждая начинала бы со списка с нуля.
-- Всё, что является данными компании (водители, госномера, туры), сюда НЕ
-- попадает и остаётся под RLS своей организации.
--
-- Доступ к самой таблице закрыт наглухо: RLS включён, политик нет — через
-- PostgREST её не прочитать никакой пользовательской ролью (паттерн
-- 050_platform_secrets). Читают и пишут только функции ниже, и они отдают лишь
-- пару (kind, value): `first_seen_org` наружу не уходит, чтобы по справочнику
-- нельзя было узнать, какая организация что завела.

begin;

create table if not exists public.vehicle_catalog (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('make', 'model')),
  -- Каноническое написание: первое встреченное побеждает, дальше все варианты
  -- подтягиваются к нему («byd» после «BYD» станет «BYD»).
  value text not null check (length(btrim(value)) between 2 and 40),
  -- Ключ сравнения написаний: без регистра, пробелов и знаков препинания.
  value_key text not null,
  -- Только для разбора жалоб «откуда это взялось»; наружу не отдаётся.
  first_seen_org uuid references public.organizations (id) on delete set null,
  -- Мусор прячем этим полем, а не удалением: строка могла уже разойтись по
  -- спискам. Пишется вручную через SQL Editor — экрана модерации нет намеренно,
  -- пополнение справочника решено делать полностью автоматическим.
  hidden_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists vehicle_catalog_kind_key_idx
  on public.vehicle_catalog (kind, value_key);

alter table public.vehicle_catalog enable row level security;

-- Список для подсказок: только видимые строки, только название.
create or replace function public.vehicle_catalog_list()
returns table (kind text, value text)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select c.kind, c.value
    from public.vehicle_catalog c
   where c.hidden_at is null
   order by c.value;
$$;

-- Пополнение справочника. Идемпотентно: повторное название не создаёт строку,
-- а иное написание уже известного названия игнорируется — канон один.
create or replace function public.vehicle_catalog_add(
  p_kind text,
  p_value text,
  p_org uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Невидимые символы (управляющие, NBSP, zero-width, переворот направления
  -- текста) режем ДО проверок: иначе «Ford» с неразрывным пробелом станет
  -- отдельной строкой справочника, а с U+202E — ещё и перевернёт список у всех.
  -- Записаны кодами, а не самими символами: этот текст копируют руками, и
  -- невидимый символ в исходнике потерялся бы молча.
  v_value text := btrim(regexp_replace(p_value, E'[\\x01-\\x1F\\x7F\\u00A0\\u200B-\\u200F\\u202A-\\u202E\\uFEFF]', '', 'g'));
  v_key text := lower(regexp_replace(v_value, '[^[:alnum:]]', '', 'g'));
begin
  if p_kind not in ('make', 'model') then
    return;
  end if;
  -- Отсев очевидного мусора: слишком коротко или длинно, нет ни одной буквы.
  if length(v_value) < 2 or length(v_value) > 40 or v_value !~ '[[:alpha:]]' then
    return;
  end if;
  -- Смесь латиницы и кириллицы в одном названии — признак подмены похожих букв
  -- («Fоrd» с кириллической «о»). Такое написание создало бы в общем списке
  -- визуально неотличимый дубль, поэтому не принимаем вовсе. Чисто кириллическое
  -- название при этом допустимо: это просто другое написание.
  if v_value ~ '[A-Za-z]' and v_value ~ '[А-Яа-яЁё]' then
    return;
  end if;
  -- Писать может только участник организации, от имени которой идёт запись:
  -- функция security definer, поэтому проверяем членство явно.
  if p_org is null or not public.current_user_is_active_member(p_org) then
    return;
  end if;

  insert into public.vehicle_catalog (kind, value, value_key, first_seen_org)
  values (p_kind, v_value, v_key, p_org)
  on conflict (kind, value_key) do nothing;
end;
$$;

-- ВАЖНО: нужны ОБА отзыва, и это проверено ролью, а не чтением ACL.
-- `revoke ... from public` не снимает грант, который Supabase раздал роли anon
-- напрямую через default privileges; а `revoke ... from anon` не снимает грант
-- PUBLIC, который PostgreSQL выдаёт каждой новой функции сам, — и anon его
-- наследует. Пропустишь любой из двух — справочник читается публичным
-- anon-ключом вообще без входа.
revoke all on function public.vehicle_catalog_list() from public;
revoke all on function public.vehicle_catalog_list() from anon;
revoke all on function public.vehicle_catalog_add(text, text, uuid) from public;
revoke all on function public.vehicle_catalog_add(text, text, uuid) from anon;
grant execute on function public.vehicle_catalog_list() to authenticated;
grant execute on function public.vehicle_catalog_add(text, text, uuid) to authenticated;

commit;
