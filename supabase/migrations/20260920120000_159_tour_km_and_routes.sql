-- 159. Норма километров тура, маршрут водителя домой и права роли «топливо» на туры
--      (фаза 4 аудита топлива, 20.09).
--
-- Зачем: правило перепробега (K) сравнивает факт по одометру с ожиданием «сколько эта
-- машина должна была проехать». Взять ожидание негде: у тура нет нормы километров, а у
-- водителя — способа добраться до района (через депо или сразу из дома), хотя разница
-- между ними и есть те километры, которые правило ищет. И читать туры человеку с одним
-- правом `fuel` база сегодня не даёт вовсе.
-- Решения из спека (docs/superpowers/specs/2026-09-15-fuel-audit-design.md § 3):
--   42 — роль «топливо» читает туры и план. Та же ошибка, что решение 25 закрыло для
--        одометра и закреплений (157): отказ RLS на select — это ПУСТАЯ ВЫБОРКА, а не
--        исключение. Без этого координатор с одним правом `fuel` увидит «норма тура не
--        задана» по всему парку при заполненных нормах, и блок «почему расхода ещё нет»
--        будет уверенно врать про чужую недоработку;
--   43 — перепробег — находка на МАШИНУ за половину счёта, раскладка по водительским
--        дням живёт в `details`. Отсюда состав колонок здесь: норма — у тура (круг
--        депо→район→депо), поправка — у водителя, а находка не привязана ни к тому, ни
--        к другому. Километры считаются по одометру машины, и находка на сотрудника
--        заставила бы делить их между Stammfahrer, заменой и FLEX по догадке;
--   49 — `route_type` и `extra_km` живут в карточке сотрудника и проходят полный круг
--        импорта. Пустая ячейка стирает значение, а `0` — законный ноль (см. ниже).
begin;
set local lock_timeout = '5s';

-- ── Решение 43: норма километров тура ────────────────────────────────────────
-- Километры круга депо→район→депо за один день работы по этому туру. Верхняя граница
-- 2000 — не «больше не бывает», а ловушка на опечатку: развозной тур длиннее пары сотен
-- километров не встречается, а вбитые метрами «120000» сделали бы ожидание недостижимым,
-- и правило K по этому туру замолчало бы навсегда — тихо, потому что «находок нет» и
-- «правило не может сработать» на экране выглядят одинаково.
-- Ноль здесь запрещён намеренно, в отличие от `extra_km` ниже: тур, по которому никуда
-- не едут, — это не норма 0, а отсутствие тура.
-- Истории у нормы нет сознательно (решение 45): пересчёт K ограничен текущей и
-- предыдущей половиной счёта, чтобы правка нормы не переписывала числа под уже закрытым
-- разбором.
alter table public.tours
  add column if not exists km_norm integer
    check (km_norm is null or (km_norm > 0 and km_norm <= 2000));

-- ── Решение 49: маршрут водителя и километры вне тура ────────────────────────
-- `via_depot` — утром в депо за машиной и вечером обратно; `direct_home` — машина ночует
-- у водителя, и он едет в район сразу из дома. Разница в километрах за день между этими
-- двумя способами и есть то, чего норма тура не знает.
-- `extra_km` — поправка к норме на этого водителя за день (дорога до района, заезд на
-- заправку, лишний круг по своему адресу).
-- НОЛЬ — ЗАКОННОЕ ЗНАЧЕНИЕ, и это не то же самое, что пусто (решение 49). `0` означает
-- «километров вне тура у этого водителя нет»: день посчитан, ожидание равно норме тура.
-- NULL означает «ещё не заполнили» — и тогда день в расчёт K не идёт вовсе (§ 5.7),
-- попадая в `skipped`. Поэтому `>= 0`, а не `> 0`: проверка `> 0` превратила бы честный
-- ноль в ошибку сохранения, человек оставил бы поле пустым, и правило молча перестало бы
-- считать его дни. Тем же различием живёт импорт: пустая ячейка СТИРАЕТ значение,
-- `0` записывает ноль.
-- Верхняя граница 500 — та же ловушка на опечатку, что и у нормы тура.
alter table public.employees
  add column if not exists route_type text
    check (route_type is null or route_type in ('via_depot', 'direct_home')),
  add column if not exists extra_km integer
    check (extra_km is null or (extra_km >= 0 and extra_km <= 500));

-- ── Решение 42: роль «топливо» читает туры и план ────────────────────────────
-- Политику нельзя изменить по месту, поэтому drop + create полным текстом. Тексты сняты
-- из базы (pg_policy) и РАСШИРЕНЫ, а не написаны заново: у `tours` рядом с `fleet` стоит
-- `scheduling`, и потеря любого из них — тихая поломка целого экрана (карточка машины
-- показывает туры закреплённого водителя, доска Tourenplanung — весь план).
--
-- Было (pg_policy, до этой миграции):
--   "tours select": organization_id in (member_org_ids())
--                   and (organization_id in (module_org_ids('fleet'))
--                     or organization_id in (module_org_ids('scheduling')))
-- Политика записи "tours write" РАСШИРЯЕТСЯ на `hr` (решение 58), и это не про аудит.
-- Гард приложения `requireSchedulingAccess` (src/lib/actions/scheduling.ts) пускает к турам
-- `scheduling: edit` ИЛИ `hr: edit` — и экран управления турами кадровику открыт сегодня,
-- до всякого аудита. А политика знала только `fleet` и `scheduling`: кадровик нажимал
-- «сохранить», update возвращал ноль строк БЕЗ ошибки, и экран отвечал «сохранено».
-- Это существующая мина, а не новая: чиним здесь, пока файл не в облаке. Аудиту, как и
-- было, туры нужны только на чтение.
-- Текст снят из базы и расширен одной веткой; ветка админа отдельной строкой не нужна —
-- владелец и `admin: edit` уже внутри `edit_org_ids` (116).
drop policy if exists "tours write" on public.tours;
create policy "tours write" on public.tours for all to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('fleet'))
      or organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('fleet'))
      or organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))));

drop policy if exists "tours select" on public.tours;
create policy "tours select" on public.tours for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('scheduling'))
      or organization_id in (select public.module_org_ids('fuel'))
      -- `hr` — не про аудит, а про решение 50: экран «Операции → Туры» открыт кадровику,
      -- и запись ему разрешена выше. Без чтения получилась бы худшая из половин: список
      -- пуст при полном парке, «Завести тур» проходит без ошибки и тур не появляется
      -- никогда, «Сохранить нормы» отвечает «не найдено». Право писать без права видеть —
      -- это не ограничение, а поломка.
      or organization_id in (select public.module_org_ids('hr'))));

-- Было (pg_policy, до этой миграции), в старом стиле функций-предикатов:
--   "scheduling can read tour_plan_entries":
--     current_user_is_active_member(organization_id)
--     and (current_user_is_org_admin(organization_id)
--       or current_user_has_module(organization_id, 'scheduling'))
-- Переписано на set-returning хелперы (116): подзапрос считается один раз на запрос, а
-- не на каждую строку — а эту таблицу доска читает пачками по неделе и больше. Замена
-- равнозначна по правам, а не «почти»: `current_user_is_active_member` = `member_org_ids`
-- (обе пускают платформенного админа), `current_user_is_org_admin` = `admin_org_ids`
-- (обе требуют активной сессии поддержки), `current_user_has_module` = `module_org_ids`.
-- Ветка админа сохранена отдельным слагаемым, хотя `module_org_ids` и так пускает
-- `admin = edit`: у `admin_org_ids` своя ветка сессии поддержки, и молча потерять её
-- нельзя.
-- Имя политики оставлено прежним, хотя оно теперь не только про scheduling: по имени
-- ходит `drop policy if exists` — и здесь, и в облаке, где текст применяют руками.
-- Переименование оставило бы там две политики на select, а они складываются по ИЛИ:
-- старая, более широкая, продолжала бы работать, и сужение прав однажды прошло бы мимо.
-- Политики insert и update ("scheduling can insert/remove tour_plan_entries") не
-- трогаются: план правит диспетчер, аудит только читает.
drop policy if exists "scheduling can read tour_plan_entries" on public.tour_plan_entries;
create policy "scheduling can read tour_plan_entries" on public.tour_plan_entries for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('scheduling'))
      or organization_id in (select public.module_org_ids('fuel'))));

commit;
