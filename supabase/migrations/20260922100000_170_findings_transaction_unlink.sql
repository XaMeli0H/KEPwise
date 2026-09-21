-- 170. Аудит топлива: внешний ключ должен иметь право погасить `transaction_id` у находки.
--
-- Зачем: 158 объявила `fuel_audit_findings.transaction_id` неизменяемым и при этом
-- повесила на него `on delete set null` — два правила про одну колонку, и они спорят.
-- Удаление заправки заставляет саму базу сделать ровно тот UPDATE, который страж
-- запрещает: FK гасит `transaction_id`, страж видит запретную правку и кидает 42501
-- `fuel_audit_finding_immutable`. Наружу это выходит как «нет прав на изменение» —
-- права у человека есть, отказывает база своему же действию.
-- Что ломалось:
--   * `delete_fuel_statement` (151, ужесточена в 158) — откат выписки. НА ПРОДЕ
--     с v0.41.0 (20.09): фирма, загрузившая выписку и давшая аудиту посчитать по её
--     строкам находки, откатить загрузку не может вовсе. Воспроизведено 22.09;
--   * `delete_fuel_invoice` (168) — откат счёта, тот же обрыв на тех же строках.
-- Каскад удаления фирмы (164) сегодня проходит — проверено 22.09: `organizations` сносит
-- и заправки, и находки, и порядок между двумя внешними ключами складывается удачно,
-- находка успевает уйти раньше. Держаться этого порядка нечем (он зависит от того, в
-- какой миграции какой ключ заведён), и флага `kepwise.org_delete` у этого стража нет;
-- условие ниже снимает зависимость заодно.
--
-- Решение: разрешить стражу РОВНО одно исключение — `transaction_id` из значения в NULL,
-- когда ВСЁ остальное в строке не изменилось И заправки, на которую находка ссылалась,
-- в таблице уже нет. Второе условие — не украшение: без него любой с `fuel: edit` одним
-- PATCH'ем отвязал бы живую находку от живой строки-улики, и разбор перерасхода остался
-- бы без документа. А подделать его нельзя: чтобы заправки не стало, её надо удалить, а
-- это и есть само действие внешнего ключа. Остальные правила стража — слово в слово из
-- 158: список неизменяемых колонок не сокращён, ветка service_role, запрет на правку
-- результата пересчёта и привязка подписи к auth.uid() сохранены.
--
-- Почему НЕ флаг транзакции (как `kepwise.invoice_rollback` в 168): флаг пришлось бы
-- ставить в каждой функции, которая когда-либо удалит заправку, — сегодня их две, и обе
-- мы бы вспомнили, а каскад от организации не функция вовсе. Условие «строки больше нет»
-- истинно во всех трёх случаях сразу и не требует помнить о нём при следующем удалении.
--
-- Почему находка НЕ удаляется вместе со своей заправкой: смысл таблицы — память «это уже
-- смотрели» (158, решение 36; удаления у находок нет вовсе, право отозвано). Находка
-- переживает перезагрузку исправленной выписки именно затем, чтобы статус и заметка не
-- потерялись; осиротевшей её пометит `resolved_gone` ближайший пересчёт — «мы это
-- смотрели, и это ушло». Стёртая находка вернулась бы следующим пересчётом как новая, и
-- человек разбирал бы её заново, считая, что видит впервые.
--
-- Модуль доступа: 'fuel'. Схема не меняется: ни колонок, ни политик, ни прав — только
-- тело функции-стража. Триггер пересоздаётся на то же место.
begin;
set local lock_timeout = '5s';

create or replace function public.fuel_audit_findings_guard_update()
returns trigger language plpgsql set search_path = public as $$
declare
  -- Действие внешнего ключа `fuel_audit_findings_transaction_id_fkey` (on delete set
  -- null): ссылка гаснет, потому что строки, на которую она указывала, больше нет.
  -- Проверяем по факту, а не по флагу сессии, — см. шапку 170.
  -- Проверка существования идёт под правами вызывающего (страж не security definer),
  -- то есть через RLS `fuel_transactions select`. Это не дыра: право обновить находку
  -- даёт политика `fuel_audit_findings update` (член + admin или fuel: edit), а она
  -- строго уже права читать заправки (член + admin или модуль fuel). Кто может дойти
  -- сюда, тот видит и строку; «не вижу» здесь не равно «нет строки».
  v_fk_unlink boolean;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  v_fk_unlink := old.transaction_id is not null
    and new.transaction_id is null
    and not exists (select 1 from public.fuel_transactions t where t.id = old.transaction_id);
  -- Ключ, организация, правило, объект и «когда увидели впервые» не меняются никогда:
  -- на dedupe_key держится upsert пересчёта, а на first_seen_at — возраст находки.
  -- Единственная поблажка — `transaction_id`, погашенный внешним ключом: в сравнение он
  -- тогда идёт старым значением, то есть остальная строка сверяется как обычно и любое
  -- второе отличие в том же UPDATE по-прежнему роняет правку.
  if row(new.id, new.organization_id, new.rule, new.dedupe_key, new.subject_kind,
         case when v_fk_unlink then old.transaction_id else new.transaction_id end,
         new.vehicle_id, new.card_id, new.period_from, new.period_to,
         new.first_seen_at)
     is distinct from
     row(old.id, old.organization_id, old.rule, old.dedupe_key, old.subject_kind,
         old.transaction_id, old.vehicle_id, old.card_id, old.period_from, old.period_to,
         old.first_seen_at) then
    raise exception 'fuel_audit_finding_immutable' using errcode = '42501';
  end if;
  -- Результат счёта — не мнение человека: его пишет только пересчёт служебным ключом.
  if row(new.details, new.severity, new.last_seen_at, new.resolved_gone)
     is distinct from
     row(old.details, old.severity, old.last_seen_at, old.resolved_gone) then
    raise exception 'fuel_audit_finding_recompute_only' using errcode = '42501';
  end if;
  -- Подпись под разбором — своя. По всему проекту автор действия прибит к auth.uid()
  -- прямо в политике (116); здесь запись означает ровно «я это смотрел», и чужая
  -- фамилия в карточке находки всплыла бы уже в споре, когда поздно.
  -- Проверять надо и сами поля подписи, а не только статус с заметкой: иначе подпись
  -- переписывается вторым ходом. Первым запросом человек закрывает находку своей
  -- подписью, вторым — меняет только `status_by` на коллегу и `status_at` задним
  -- числом, и разбор перерасхода числится за тем, кто его не делал.
  if (new.status is distinct from old.status or new.note is distinct from old.note
      or new.status_by is distinct from old.status_by
      or new.status_at is distinct from old.status_at)
     and new.status_by is distinct from (select auth.uid()) then
    raise exception 'fuel_audit_finding_status_author' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_audit_findings_guard_update() from public, anon, authenticated;
drop trigger if exists fuel_audit_findings_guard_update on public.fuel_audit_findings;
create trigger fuel_audit_findings_guard_update before update on public.fuel_audit_findings
  for each row execute function public.fuel_audit_findings_guard_update();

comment on function public.fuel_audit_findings_guard_update() is
  'Страж update находок аудита (158). С 170 пропускает одно исключение: transaction_id из значения в NULL, когда заправки уже нет и вся остальная строка не изменилась, — это действие внешнего ключа on delete set null.';

commit;
