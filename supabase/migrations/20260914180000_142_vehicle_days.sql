-- 142. Ежедневный замер парка компании: основание для счёта (14.09).
--
-- Зачем: тариф линейный — «база + цена за машину», потолка по машинам нет
-- (решение владельца 14.09, лимит из кабинета убран). Тогда число машин в
-- подписке должно опираться не на слово клиента, а на факт, иначе перед счётом
-- можно увести тридцать машин в архив и вернуть их после.
--
-- Решение: не «снимок в случайное время» (на Vercel Hobby два крон-слота и оба
-- заняты, а cron случайное время и не умеет), а ОДИН замер в сутки плюс мера
-- месяца = МАКСИМУМ по дням. Момент замера тогда неважен: чтобы занизить счёт,
-- машины пришлось бы держать в архиве весь месяц — то есть не пользоваться ими
-- вообще (архивная машина выпадает из туров, топлива, осмотров).
--
-- Что в строке:
--   live_count            — живых (не архивных) машин компании на момент замера;
--   recent_archived_count — машин, ушедших в архив за сутки до замера: в парке
--                   в этот день они были. Страховка от «архив в 02:50, возврат
--                   в 03:10» под фиксированный час прогона. Машины, заведённые
--                   внутри того же окна, сюда не попадают — иначе ошибочный
--                   дубль или откат импорта дорожал бы клиенту на целый месяц;
--   counted       — сумма этих двух, то, что идёт в зачёт (связана check'ом:
--                   арифметическая ошибка крона должна падать, а не тихо
--                   становиться суммой в счёте).
--
-- День — КАЛЕНДАРНАЯ ДАТА ЗАМЕРА В ПОЯСЕ КОМПАНИИ (`organizations.timezone`).
-- Окна «24 часа назад» у строки нет намеренно: иначе строка 1 сентября
-- описывала бы август и сентябрьский счёт наследовал бы августовский парк.
--
-- Ключ — (organization_id, day), без суррогатного id: на таблицу никто не
-- ссылается, а совпадение ключа с арбитром upsert'а не даёт повторному прогону
-- дня упасть на duplicate key, если автор крона забудет `onConflict`.
--
-- Строка пишется на ГОЛОВНУЮ организацию и считает всё дерево: локации своей
-- подписки не имеют (127/128), счёт один на фирму. Это инвариант не комментария,
-- а триггера: строка на депо дала бы фирме с тремя локациями четыре строки в
-- день на один парк и вчетверо завышенный счёт.
--
-- Правка: только текущий день (прогон мог оборваться на полпути и записать
-- заниженное число). Закрытые дни не переписываются даже сервисной ролью —
-- триггер, а не RLS, потому что весь доступ к таблице идёт мимо RLS. Урок 092:
-- молчаливая правка суммы не оставляет следа и не доказуема.
--
-- Счёт по этим числам НЕ выставляется автоматически: в кабинете это подсказка,
-- которую владелец переносит в подписку кнопкой. Один мусорный день не должен
-- сам по себе стоить клиенту месяца.
--
-- Чтение: админ своей компании (клиент видит, за что платит) и платформа через
-- сервисный ключ. Запись — только сервисной ролью: политик записи нет И права
-- отозваны (одной политики `for all` в будущем хватило бы, чтобы основание
-- счёта стало редактируемым клиентом — правило 114/092/135).
begin;
set local lock_timeout = '5s';

create table public.organization_vehicle_days (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  day date not null,
  live_count integer not null check (live_count >= 0),
  recent_archived_count integer not null default 0 check (recent_archived_count >= 0),
  counted integer not null check (counted = live_count + recent_archived_count),
  measured_at timestamptz not null default now(),
  primary key (organization_id, day)
);

alter table public.organization_vehicle_days enable row level security;

-- Клиент видит основание своего счёта: админ компании читает свои дни.
create policy "admins read vehicle days" on public.organization_vehicle_days
  for select to authenticated
  using (public.current_user_is_org_admin(organization_id));

-- Запись — только service role. Политик записи нет, и права тоже отзываем:
-- политика — не право, и держаться на одном отсутствии политики нельзя (114).
revoke insert, update, delete on public.organization_vehicle_days from authenticated, anon;

-- Инвариант строки: только головная организация, только текущий день, и время
-- замера ставит база. Триггер, а не RLS: крон и SQL Editor ходят сервисной
-- ролью, которая RLS обходит.
create or replace function public.vehicle_days_guard()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if tg_op = 'DELETE' then
    -- Каскад от `organizations` — это тоже DELETE по этой таблице, и запрет
    -- закрытых дней запирал бы удаление компании насмерть: кнопка в кабинете
    -- молча переставала бы работать через двое суток после первого замера, а
    -- вместе с ней и удаление по требованию клиента (ст. 17 DSGVO). Родителя
    -- уже нет — пропускаем; прямое удаление закрытого дня по-прежнему падает.
    if old.day < current_date - 1
       and exists (select 1 from public.organizations where id = old.organization_id) then
      raise exception 'organization_vehicle_days: closed day % is not deletable', old.day;
    end if;
    return old;
  end if;

  if not exists (
    select 1 from public.organizations
    where id = new.organization_id and parent_id is null
  ) then
    raise exception 'organization_vehicle_days: % is not a head company', new.organization_id;
  end if;

  if tg_op = 'UPDATE' and old.day < current_date - 1 then
    raise exception 'organization_vehicle_days: closed day % is not editable', old.day;
  end if;

  -- «Когда намерено» ставит база: иначе повторный прогон поднимет counted, а
  -- время оставит от первой, оборвавшейся попытки.
  new.measured_at := now();
  return new;
end;
$fn$;

create trigger organization_vehicle_days_guard
before insert or update or delete on public.organization_vehicle_days
for each row execute function public.vehicle_days_guard();

commit;
