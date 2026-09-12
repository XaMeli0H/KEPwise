-- 118. Снять восемь политик, застрявших в облаке с июня.
--
-- Проверка после 116 в облаке дала 169 политик вместо 161 и 10 старой формы
-- вместо 2. Лишние восемь — на vehicle_tasks и vehicle_documents, с именами
-- «fleet read/insert/update/delete vehicle tasks|documents». В репозитории
-- таких имён не было никогда: 026/027 создавали «fleet can read …», и 032
-- снимала именно их. В облако 026/027 попали черновиком с другими именами,
-- `drop policy if exists` в 032 их молча пропустил — и они стояли рядом с
-- новыми политиками два с половиной месяца.
--
-- Почему это не только скорость: застрявшие политики разрешают insert,
-- update и delete по `current_user_has_module(org, 'fleet')`, а с 032 это
-- уровень «просмотр». Роль «автопарк: только просмотр» на проде могла
-- заводить, править и удалять задачи и документы машин. Локально и в
-- миграциях этого никогда не было — расхождение только в облаке.
--
-- Локально миграция — пустая операция (таких политик нет), поэтому
-- `drop policy if exists`. Проверка в облаке после применения:
-- 161 политика, 2 старой формы (import_row_snapshots), 7 новых функций.
--
-- Урок для qa:cloud: сверка по объектам видит «применено», но не видит
-- «осталось лишнее». Список политик облака надо сравнивать с локальным
-- целиком, а не только искать ожидаемые имена.

begin;
set local lock_timeout = '5s';

drop policy if exists "fleet read vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet insert vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet update vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet delete vehicle tasks" on public.vehicle_tasks;

drop policy if exists "fleet read vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet insert vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet update vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet delete vehicle documents" on public.vehicle_documents;

commit;
