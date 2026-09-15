# Аудит топлива — фаза 1 «Фундамент» — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Выписка Hoyer загружается файлом, каждая заправка становится событием с водителем, машиной и договорной нетто-ценой на момент заправки; экран «Заправки» отвечает «сколько и почём за период» и показывает расхождение со счётом Hoyer.

**Architecture:** Детерминированный адаптер провайдера (`hoyer`) → предпросмотр → вставка в `fuel_transactions` с натуральным ключом (дубли пропускаются) → чистый резолвер (карта → держатель по журналу передач → машина по истории закреплений → цена по таблице периодов) записывает привязку в строку. Всё считается в TypeScript (`src/lib/fuel-audit/`), данных мало, крона нет. Файл выписки — в бакет `imports`, запись `fuel_statements` даёт откат на 30 дней.

**Tech Stack:** Next.js 16.2 (App Router, server actions), React 19.2, Supabase (Postgres RLS + Storage), `exceljs` 4.4 (уже в зависимостях), Vitest.

**Spec:** `docs/superpowers/specs/2026-09-15-fuel-audit-design.md` — читать целиком перед любой задачей; этот план покрывает § 4.1, § 5.1, § 5.2, § 6, экраны 1, 5 и 7 из § 7, § 9 и строку «фаза 1» § 10.

## Global Constraints

- Прочитать `AGENTS.md` целиком. Из него обязательно: `organization_id` везде; RLS + гард в action; `ActionError("код")` вместо `throw new Error`; `readAll` из `src/lib/supabase/paged.ts` для растущих таблиц (заправки — растущая); `.select("id")` у записей, где важен результат; `todayIn(tz)` на сервере; `homePath(session)` как запасной редирект; `select("*")` в payload страниц запрещён.
- Next.js в проекте новее обучения: перед страницей или route handler читать `node_modules/next/dist/docs/`.
- i18n: каждый ключ во все 6 локалей сразу — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, тон «ты», термины по `docs/i18n-glossary.md` (Tankkarte, Säulenpreis, Kilometerstand, Tankstelle). В плане даны `de` и `ru`; `ro/en/tr/pl` переводит исполнитель в том же смысле. Сторож `keys-exist.test.ts` ловит ключи без словаря.
- Миграции — только новым файлом по скиллу `new-migration`. Следующий номер — **151** (150 уже занята досье, обе ветки стоят в одном стеке). В облако применяет владелец до пуша зависимого кода.
- Права: чтение — `hasModuleAccess(session, "fuel")` (страницы) / `current_user_has_module` (RLS); запись — `canEditModule(session, "fuel")` (actions) / `current_user_can_edit_module` (RLS). Без обходов.
- Аудит по всем продуктам одинаково, каждый продукт отдельно (спек, решение 1 — исправлено владельцем): итоги показывают разбивку по продуктам, литры разных продуктов в одно число не складываются; электро — в кВт·ч (единицы — `src/lib/cards/units.ts`).
- Коммиты — conventional, последняя строка `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Не пушить.
- После каждой задачи: `npx vitest run <свои тесты>` и `npx tsc --noEmit`. Перед задачей 13 — `npm run test:run`, `npm run lint`, `npm run build`.
- Реальный файл выписки лежит вне репозитория (`~/Desktop` или scratchpad сессии); в репозиторий его не класть. Тестовые данные — синтетические.

## Карта файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260916110000_151_fuel_transactions.sql` | таблицы `fuel_statements`, `fuel_transactions`, `fuel_stations`, `fuel_prices`, `fuel_invoices`; `fuel_cards.label`, частичные уникальные индексы карт; страж update; функция удаления выписки; бэкфилл `issued` |
| `src/types/database.ts` | типы новых таблиц, `FuelCard.label` |
| `src/lib/fuel-audit/normalize.ts` (+`.test.ts`) | продукт, `localToUtcIso`, `txKey` |
| `src/lib/fuel-audit/providers/hoyer.ts` (+`.test.ts`) | `parseHoyerXlsx(buffer) → ParsedStatement` |
| `src/lib/fuel-audit/providers/index.ts` | реестр адаптеров по `provider` |
| `src/lib/fuel-audit/period.ts` (+`.test.ts`) | пресеты периода, предыдущий, год назад |
| `src/lib/fuel-audit/prices.ts` (+`.test.ts`) | `findPrice`, `overlaps` |
| `src/lib/fuel-audit/resolve.ts` (+`.test.ts`) | `resolveTransaction` |
| `src/lib/fuel-audit/totals.ts` (+`.test.ts`) | итоги за период, сверка со счётом |
| `src/lib/fuel-audit/query.ts` | серверные выборки через `readAll` |
| `src/lib/fuel-audit/recompute-server.ts` | `recomputeTransactions(orgId)` — общий для actions |
| `src/lib/actions/fuel-statements.ts` | предпросмотр, импорт, удаление выписки, пересчёт |
| `src/lib/actions/fuel-transactions.ts` | ручная привязка, аннулирование, короткое имя станции |
| `src/lib/actions/fuel-prices.ts` | цены и итоги счёта |
| `src/lib/actions/cards.ts` | метка карты; `issued` при заведении с держателем |
| `src/app/(app)/fuel/transactions/page.tsx` | экран «Заправки» |
| `src/app/(app)/fuel/transactions/import/page.tsx` | загрузка выписки |
| `src/app/(app)/fuel/transactions/statements/page.tsx` | список выписок, откат |
| `src/app/(app)/fuel/prices/page.tsx` | цены и итоги счёта |
| `src/components/fuel-audit/*.tsx` | клиентские формы и списки |
| `src/app/(app)/cards/page.tsx` | ссылки хаба |
| `src/lib/assistant/app-guide.ts` | справочник ассистента |

---

### Task 1: Миграция 151 и типы

**Files:**
- Create: `supabase/migrations/20260916110000_151_fuel_transactions.sql`
- Modify: `src/types/database.ts` (рядом с `FuelCard`)

**Interfaces:**
- Produces: таблицы и типы `FuelStatement`, `FuelTransaction`, `FuelStation`, `FuelPrice`, `FuelInvoice`, `FuelTransactionResolution`, `FuelProduct`; `FuelCard.label: string`.

- [ ] **Step 1: Проверить номер и отметку времени**

Run: `ls supabase/migrations | tail -2`
Expected: последний файл `20260916100000_150_assignment_history.sql`; новый — `20260916110000_151_…` (позже по времени).

- [ ] **Step 2: Написать миграцию**

```sql
-- 151. Топливо: заправки как события, выписки, станции, договорные цены, итоги счёта (фаза 1 аудита топлива, 15.09).
--
-- Зачем: учёт топлива был помесячным (fuel_entries), заправок как событий не было,
-- и ни одно правило аудита («две заправки за 6 часов», «больше бака») посчитать нельзя.
-- Выписка Hoyer — единственный источник событий; в ней нет ни пробега, ни машины,
-- ни договорной цены (только Betrag gem. Säulenpreis, брутто по колонке). Поэтому:
--   fuel_transactions — копия строки выписки + производная привязка (карта → держатель по
--     журналу передач → машина по истории закреплений) + нетто по таблице цен;
--   fuel_prices — договорная цена по периодам счёта (1–15, 16–конец), базовая или для
--     конкретной станции; fuel_invoices — итог счёта Hoyer за период для сверки.
-- Решения из спека (docs/superpowers/specs/2026-09-15-fuel-audit-design.md § 3):
--   10 — ручная привязка к машине (vehicle_override_id), страж 150 не трогаем;
--   13 — номер карты и метка уникальны среди неархивных карт;
--   14 — заведение карты с держателем пишет issued; здесь бэкфилл для существующих;
--   15 — заправку аннулируют построчно, не правят; удаление — только выписки целиком
--        и только 30 дней (функция ниже);
--   21 — уникальный ключ заправки по локальной дате из файла, не по timestamptz.
begin;
set local lock_timeout = '5s';

-- ── Карты: метка «KURIER N» и уникальность среди неархивных ─────────────────
alter table public.fuel_cards add column if not exists label text not null default '';
create unique index if not exists fuel_cards_number_active_uq
  on public.fuel_cards (organization_id, provider, card_number)
  where status <> 'archived';
create unique index if not exists fuel_cards_label_active_uq
  on public.fuel_cards (organization_id, label)
  where status <> 'archived' and label <> '';

-- Бэкфилл журнала: карта с держателем и пустым журналом получает issued датой заведения.
-- recorded_by not null — берём активного владельца компании, как в 150.
insert into public.fuel_card_handovers (organization_id, card_id, action, employee_id, occurred_on, note, recorded_by)
select c.organization_id, c.id, 'issued', c.current_holder_id, c.created_at::date,
       'Миграция 151: держатель при заведении, передача не записывалась', o.user_id
  from public.fuel_cards c
  join lateral (
    select m.user_id from public.organization_members m
     where m.organization_id in (select public.company_org_ids((
             select coalesce(org.parent_id, org.id) from public.organizations org where org.id = c.organization_id)))
       and m.is_active and (m.is_owner or m.module_access ->> 'admin' = 'edit')
     order by m.is_owner desc, m.created_at limit 1
  ) o on true
 where c.current_holder_id is not null
   and not exists (select 1 from public.fuel_card_handovers h where h.card_id = c.id);

-- ── Станции ──────────────────────────────────────────────────────────────────
create table public.fuel_stations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  name_raw text not null,          -- как в выписке: «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau»
  short_name text not null default '',
  address text not null default '',
  postal_code text not null default '',
  city text not null default '',
  is_partner boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, name_raw)
);
create index fuel_stations_org_idx on public.fuel_stations (organization_id, provider);
create trigger set_updated_at before update on public.fuel_stations
  for each row execute function public.set_updated_at();
alter table public.fuel_stations enable row level security;
create policy "fuel_stations select" on public.fuel_stations for select to authenticated
  using (public.current_user_has_module(organization_id, 'fuel'));
create policy "fuel_stations insert" on public.fuel_stations for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));
create policy "fuel_stations update" on public.fuel_stations for update to authenticated
  using (public.current_user_can_edit_module(organization_id, 'fuel'))
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));

-- ── Выписки ──────────────────────────────────────────────────────────────────
create table public.fuel_statements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  file_name text not null,
  file_sha256 text not null,
  archive_path text,               -- бакет imports: fuel-statements/<org>/<id>.xlsx; null после чистки 90 дней
  period_from date not null,
  period_to date not null,
  rows_total integer not null,
  rows_new integer not null,
  rows_known integer not null,
  uploaded_by uuid not null references auth.users (id) on delete restrict,
  uploaded_at timestamptz not null default now(),
  unique (organization_id, file_sha256)
);
create index fuel_statements_org_idx on public.fuel_statements (organization_id, uploaded_at desc);
alter table public.fuel_statements enable row level security;
create policy "fuel_statements select" on public.fuel_statements for select to authenticated
  using (public.current_user_has_module(organization_id, 'fuel'));
create policy "fuel_statements insert" on public.fuel_statements for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));
-- Update — только archive_path (страж ниже); delete — только функцией ниже.
create policy "fuel_statements update" on public.fuel_statements for update to authenticated
  using (public.current_user_can_edit_module(organization_id, 'fuel'))
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));
create or replace function public.fuel_statements_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if row(new.id, new.organization_id, new.provider, new.file_name, new.file_sha256, new.period_from, new.period_to,
         new.rows_total, new.rows_new, new.rows_known, new.uploaded_by, new.uploaded_at)
     is distinct from
     row(old.id, old.organization_id, old.provider, old.file_name, old.file_sha256, old.period_from, old.period_to,
         old.rows_total, old.rows_new, old.rows_known, old.uploaded_by, old.uploaded_at) then
    raise exception 'fuel_statements: only archive_path is mutable' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_statements_guard_update() from public, anon, authenticated;
create trigger fuel_statements_guard_update before update on public.fuel_statements
  for each row execute function public.fuel_statements_guard_update();

-- ── Цены ─────────────────────────────────────────────────────────────────────
create table public.fuel_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  product text not null default 'diesel' check (product in ('diesel', 'petrol', 'electric', 'adblue', 'other')),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  station_id uuid references public.fuel_stations (id) on delete cascade,  -- null = базовая
  net_price numeric(8, 4) not null check (net_price > 0),
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Пересечение периодов для одной пары (продукт, станция|база) запрещено. Триггером, а не
-- exclude using gist: не тянем расширение btree_gist в облако ради одной проверки.
create or replace function public.fuel_prices_no_overlap()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (
    select 1 from public.fuel_prices p
     where p.organization_id = new.organization_id and p.provider = new.provider and p.product = new.product
       and p.station_id is not distinct from new.station_id and p.id <> new.id
       and p.valid_from <= new.valid_to and new.valid_from <= p.valid_to
  ) then
    raise exception 'fuel_prices_overlap' using errcode = '23P01';
  end if;
  return new;
end $$;
revoke all on function public.fuel_prices_no_overlap() from public, anon, authenticated;
create trigger fuel_prices_no_overlap before insert or update on public.fuel_prices
  for each row execute function public.fuel_prices_no_overlap();
create index fuel_prices_org_idx on public.fuel_prices (organization_id, provider, valid_from);
create trigger set_updated_at before update on public.fuel_prices
  for each row execute function public.set_updated_at();
alter table public.fuel_prices enable row level security;
create policy "fuel_prices select" on public.fuel_prices for select to authenticated
  using (public.current_user_has_module(organization_id, 'fuel'));
create policy "fuel_prices write" on public.fuel_prices for all to authenticated
  using (public.current_user_can_edit_module(organization_id, 'fuel'))
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));

-- ── Заправки ─────────────────────────────────────────────────────────────────
create table public.fuel_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  statement_id uuid not null references public.fuel_statements (id) on delete restrict,
  provider text not null,
  card_number_raw text not null,
  card_label_raw text not null default '',
  occurred_local text not null,    -- «2026-08-20T17:16» как в файле, в поясе организации
  occurred_at timestamptz not null,
  liters numeric(8, 2) not null check (liters > 0),
  product text not null check (product in ('diesel', 'petrol', 'electric', 'adblue', 'other')),
  product_raw text not null default '',
  pump_amount_gross numeric(10, 2) not null,
  station_id uuid not null references public.fuel_stations (id) on delete restrict,
  tx_key text generated always as (provider || ':' || card_number_raw || ':' || occurred_local || ':' || liters::text) stored,
  -- Привязка на момент заправки (производная, пересчитывается).
  card_id uuid references public.fuel_cards (id) on delete set null,
  employee_id uuid references public.employees (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  resolution text not null default 'no_card'
    check (resolution in ('resolved', 'no_card', 'no_holder', 'no_vehicle', 'override')),
  resolved_at timestamptz,
  -- Ручная привязка (решение 10).
  vehicle_override_id uuid references public.vehicles (id) on delete set null,
  override_note text not null default '',
  override_by uuid references auth.users (id) on delete set null,
  override_at timestamptz,
  -- Цена (производная).
  price_id uuid references public.fuel_prices (id) on delete set null,
  net_price numeric(8, 4),
  net_amount numeric(10, 2),
  -- Аннулирование (решение 15): строка вне сумм и правил, снять нельзя.
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text not null default '',
  created_at timestamptz not null default now(),
  unique (organization_id, tx_key)
);
create index fuel_transactions_org_time_idx on public.fuel_transactions (organization_id, occurred_at desc);
create index fuel_transactions_org_vehicle_idx on public.fuel_transactions (organization_id, vehicle_id, occurred_at);
create index fuel_transactions_org_card_idx on public.fuel_transactions (organization_id, card_id, occurred_at);
create index fuel_transactions_statement_idx on public.fuel_transactions (statement_id);
alter table public.fuel_transactions enable row level security;
create policy "fuel_transactions select" on public.fuel_transactions for select to authenticated
  using (public.current_user_has_module(organization_id, 'fuel'));
create policy "fuel_transactions insert" on public.fuel_transactions for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));
create policy "fuel_transactions update" on public.fuel_transactions for update to authenticated
  using (public.current_user_can_edit_module(organization_id, 'fuel'))
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));
revoke delete on public.fuel_transactions from authenticated, anon;

-- Страж update: строка — копия документа провайдера. Сессия пользователя меняет только
-- привязку, цену, ручную привязку и аннулирование; аннулирование не снимается.
create or replace function public.fuel_transactions_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.statement_id is distinct from old.statement_id or new.provider is distinct from old.provider
     or new.card_number_raw is distinct from old.card_number_raw or new.card_label_raw is distinct from old.card_label_raw
     or new.occurred_local is distinct from old.occurred_local or new.occurred_at is distinct from old.occurred_at
     or new.liters is distinct from old.liters or new.product is distinct from old.product
     or new.product_raw is distinct from old.product_raw or new.pump_amount_gross is distinct from old.pump_amount_gross
     or new.station_id is distinct from old.station_id or new.created_at is distinct from old.created_at then
    raise exception 'fuel_transactions: statement fields are immutable' using errcode = '42501';
  end if;
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'fuel_transactions: void cannot be undone' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_transactions_guard_update() from public, anon, authenticated;
create trigger fuel_transactions_guard_update before update on public.fuel_transactions
  for each row execute function public.fuel_transactions_guard_update();

-- ── Итоги счёта ───────────────────────────────────────────────────────────────
create table public.fuel_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  period_from date not null,
  period_to date not null check (period_to >= period_from),
  invoice_no text not null default '',
  net_total numeric(10, 2) not null,
  gross_total numeric(10, 2),
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, period_from, period_to)
);
create index fuel_invoices_org_idx on public.fuel_invoices (organization_id, period_from desc);
create trigger set_updated_at before update on public.fuel_invoices
  for each row execute function public.set_updated_at();
alter table public.fuel_invoices enable row level security;
create policy "fuel_invoices select" on public.fuel_invoices for select to authenticated
  using (public.current_user_has_module(organization_id, 'fuel'));
create policy "fuel_invoices write" on public.fuel_invoices for all to authenticated
  using (public.current_user_can_edit_module(organization_id, 'fuel'))
  with check (public.current_user_can_edit_module(organization_id, 'fuel'));

-- ── Удаление выписки: 30 дней, только её новые строки ────────────────────────
-- Проверка «нет находок проверено/объяснено» добавится в фазе 3 через create or replace.
create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer;
begin
  select organization_id, uploaded_at into v_org, v_uploaded from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

commit;
```

- [ ] **Step 3: Прогнать агент `migration-guard` на файл**

Run: Agent `migration-guard` с путём к миграции.
Expected: замечаний по мультиарендности, RLS и append-only нет; если есть — поправить в этом же файле (он ещё не применён).

- [ ] **Step 4: Применить локально**

Run: `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`
Expected: миграция проходит; сид заводит карты; `docker exec supabase_db_kepwise psql -U postgres -tAc "select count(*) from fuel_card_handovers where note like 'Миграция 151%'"` ≥ 1 (у карт сида есть держатели без журнала).

- [ ] **Step 5: Типы**

В `src/types/database.ts` рядом с `FuelCard` добавить (по образцу существующих Row-типов файла):

```ts
export type FuelProduct = "diesel" | "petrol" | "electric" | "adblue" | "other";
export type FuelTransactionResolution = "resolved" | "no_card" | "no_holder" | "no_vehicle" | "override";

export type FuelStation = {
  id: string; organization_id: string; provider: string; name_raw: string; short_name: string;
  address: string; postal_code: string; city: string; is_partner: boolean; created_at: string; updated_at: string;
};
export type FuelStatement = {
  id: string; organization_id: string; provider: string; file_name: string; file_sha256: string;
  archive_path: string | null; period_from: string; period_to: string;
  rows_total: number; rows_new: number; rows_known: number; uploaded_by: string; uploaded_at: string;
};
export type FuelTransaction = {
  id: string; organization_id: string; statement_id: string; provider: string;
  card_number_raw: string; card_label_raw: string; occurred_local: string; occurred_at: string;
  liters: number; product: FuelProduct; product_raw: string; pump_amount_gross: number; station_id: string; tx_key: string;
  card_id: string | null; employee_id: string | null; vehicle_id: string | null;
  resolution: FuelTransactionResolution; resolved_at: string | null;
  vehicle_override_id: string | null; override_note: string; override_by: string | null; override_at: string | null;
  price_id: string | null; net_price: number | null; net_amount: number | null;
  voided_at: string | null; voided_by: string | null; void_reason: string; created_at: string;
};
export type FuelPrice = {
  id: string; organization_id: string; provider: string; product: FuelProduct; valid_from: string; valid_to: string;
  station_id: string | null; net_price: number; note: string; created_by: string | null; created_at: string; updated_at: string;
};
export type FuelInvoice = {
  id: string; organization_id: string; provider: string; period_from: string; period_to: string; invoice_no: string;
  net_total: number; gross_total: number | null; note: string; created_by: string | null; created_at: string; updated_at: string;
};
```
и в `FuelCard` — `label: string`.

- [ ] **Step 6: Проверить типы и коммит**

Run: `npx tsc --noEmit`
Expected: без ошибок.
```bash
git add supabase/migrations/20260916110000_151_fuel_transactions.sql src/types/database.ts
git commit -m "feat(fuel,db): 151 — заправки как события, выписки, станции, договорные цены, итоги счёта"
```

---

### Task 2: Нормализация: продукт, локальное время, ключ заправки

**Files:**
- Create: `src/lib/fuel-audit/normalize.ts`, `src/lib/fuel-audit/normalize.test.ts`

**Interfaces:**
- Produces: `normalizeProduct(raw: string): FuelProduct`; `parseLocalDateTime(raw: string): string | null` («31.08.2026 17:16» → «2026-08-31T17:16»); `localToUtcIso(local: string, tz: string): string` (ISO UTC); `txKey(provider, cardNumber, occurredLocal, liters): string` (та же формула, что generated-колонка: `liters` печатается как в Postgres `numeric(8,2)::text`, т.е. с двумя знаками, `46.34`, `75.00`).

- [ ] **Step 1: Тест**

```ts
// src/lib/fuel-audit/normalize.test.ts
import { describe, expect, it } from "vitest";
import { localToUtcIso, normalizeProduct, parseLocalDateTime, txKey } from "./normalize";

describe("normalizeProduct", () => {
  it("maps Hoyer names", () => {
    expect(normalizeProduct("Diesel")).toBe("diesel");
    expect(normalizeProduct("Super E10")).toBe("petrol");
    expect(normalizeProduct("AdBlue")).toBe("adblue");
    expect(normalizeProduct("Strom AC")).toBe("electric");
    expect(normalizeProduct("Scheibenreiniger")).toBe("other");
  });
});

describe("parseLocalDateTime", () => {
  it("parses dd.mm.yyyy HH:MM", () => {
    expect(parseLocalDateTime("31.08.2026 17:16")).toBe("2026-08-31T17:16");
    expect(parseLocalDateTime("3.8.2026 4:10")).toBe("2026-08-03T04:10");
  });
  it("rejects garbage", () => {
    expect(parseLocalDateTime("2026-08-31")).toBeNull();
    expect(parseLocalDateTime("31.13.2026 10:00")).toBeNull();
  });
});

describe("localToUtcIso", () => {
  it("Berlin summer is UTC+2", () => {
    expect(localToUtcIso("2026-08-31T17:16", "Europe/Berlin")).toBe("2026-08-31T15:16:00.000Z");
  });
  it("Berlin winter is UTC+1", () => {
    expect(localToUtcIso("2026-01-15T06:00", "Europe/Berlin")).toBe("2026-01-15T05:00:00.000Z");
  });
});

describe("txKey", () => {
  it("prints liters with two decimals like numeric(8,2)::text", () => {
    expect(txKey("hoyer", "482682", "2026-08-31T17:16", 46.34)).toBe("hoyer:482682:2026-08-31T17:16:46.34");
    expect(txKey("hoyer", "482682", "2026-08-31T17:16", 75)).toBe("hoyer:482682:2026-08-31T17:16:75.00");
  });
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/normalize.test.ts`
Expected: FAIL, модуль не найден.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel-audit/normalize.ts — нормализация строки выписки: продукт, время, ключ.
//
// Ключ заправки строится по ЛОКАЛЬНОЙ строке даты из файла, а не по timestamptz:
// смена пояса организации не должна задваивать повторный импорт (спек, решение 21).
// Формула ключа должна совпадать с generated-колонкой tx_key в миграции 151 —
// поэтому литры печатаются как numeric(8,2)::text, с двумя знаками.
import { tzOffsetMinutes } from "@/lib/i18n/datetime";
import type { FuelProduct } from "@/types/database";

export function normalizeProduct(raw: string): FuelProduct {
  const s = raw.trim().toLowerCase();
  if (s.includes("diesel")) return "diesel";
  if (s.includes("adblue")) return "adblue";
  if (s.includes("strom") || s.includes("laden") || s.includes("kwh")) return "electric";
  if (s.includes("super") || s.includes("benzin") || s.includes("e10") || s.includes("e5")) return "petrol";
  return "other";
}

/** «31.08.2026 17:16» → «2026-08-31T17:16»; иначе null. */
export function parseLocalDateTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  const day = +d, month = +mo, hour = +h, minute = +mi;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

/** Локальная минута в поясе → ISO UTC. Двухпроходный расчёт смещения (переход часов). */
export function localToUtcIso(local: string, tz: string): string {
  const [date, time] = local.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let offset = tzOffsetMinutes(tz, new Date(guess));
  offset = tzOffsetMinutes(tz, new Date(guess - offset * 60000));
  return new Date(guess - offset * 60000).toISOString();
}

export function txKey(provider: string, cardNumber: string, occurredLocal: string, liters: number): string {
  return `${provider}:${cardNumber}:${occurredLocal}:${liters.toFixed(2)}`;
}
```

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/normalize.test.ts`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fuel-audit/normalize.ts src/lib/fuel-audit/normalize.test.ts
git commit -m "feat(fuel-audit): нормализация строки выписки — продукт, локальное время, ключ"
```

---

### Task 3: Адаптер Hoyer

**Files:**
- Create: `src/lib/fuel-audit/providers/hoyer.ts`, `src/lib/fuel-audit/providers/hoyer.test.ts`, `src/lib/fuel-audit/providers/index.ts`

**Interfaces:**
- Consumes: `normalizeProduct`, `parseLocalDateTime` (Task 2).
- Produces:
```ts
export type ParsedRow = {
  row: number;                 // номер строки в файле (с 2)
  cardNumber: string; cardLabel: string;
  occurredLocal: string;       // «2026-08-31T17:16»
  liters: number; product: FuelProduct; productRaw: string;
  pumpAmountGross: number;
  stationRaw: string;          // «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau»
};
export type ParsedStatement = { provider: "hoyer"; customerNo: string; rows: ParsedRow[]; errors: { row: number; message: string }[] };
export async function parseHoyerXlsx(buffer: ArrayBuffer | Buffer): Promise<ParsedStatement>;
export class StatementFormatError extends Error { constructor(public readonly expected: string[], public readonly got: string[]) }
// providers/index.ts
export const STATEMENT_PROVIDERS = ["hoyer"] as const;
export type StatementProvider = (typeof STATEMENT_PROVIDERS)[number];
export function parseStatement(provider: StatementProvider, buffer: ArrayBuffer | Buffer): Promise<ParsedStatement>;
export function splitStation(raw: string): { name: string; address: string; postalCode: string; city: string; isPartner: boolean };
```

- [ ] **Step 1: Тест с синтетическим xlsx**

```ts
// src/lib/fuel-audit/providers/hoyer.test.ts
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { HOYER_HEADERS, parseHoyerXlsx, splitStation, StatementFormatError } from "./hoyer";

async function xlsx(rows: unknown[][], header: string[] = [...HOYER_HEADERS]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Worksheet");
  ws.addRow(header);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const ROW = [925131, 482682, "31.08.2026 17:16", 46.34, "Diesel", 100.97, "KURIER 2", "Hoyer Automatenstation - Lindenstr. 9, 15537 Grünheide (Mark)"];

describe("parseHoyerXlsx", () => {
  it("reads rows", async () => {
    const res = await parseHoyerXlsx(await xlsx([ROW]));
    expect(res.customerNo).toBe("925131");
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      row: 2, cardNumber: "482682", cardLabel: "KURIER 2", occurredLocal: "2026-08-31T17:16",
      liters: 46.34, product: "diesel", productRaw: "Diesel", pumpAmountGross: 100.97,
    });
  });
  it("reports bad rows without dropping good ones", async () => {
    const bad = [...ROW]; bad[2] = "31.08.2026";
    const res = await parseHoyerXlsx(await xlsx([ROW, bad]));
    expect(res.rows).toHaveLength(1);
    expect(res.errors).toEqual([{ row: 3, message: "bad_date" }]);
  });
  it("rejects unknown header", async () => {
    await expect(parseHoyerXlsx(await xlsx([ROW], ["Kundennr.", "Karte", "Datum"]))).rejects.toBeInstanceOf(StatementFormatError);
  });
  it("accepts decimal comma", async () => {
    const r = [...ROW]; r[3] = "46,34"; r[5] = "100,97";
    const res = await parseHoyerXlsx(await xlsx([r]));
    expect(res.rows[0].liters).toBe(46.34);
    expect(res.rows[0].pumpAmountGross).toBe(100.97);
  });
});

describe("splitStation", () => {
  it("splits Hoyer own station", () => {
    expect(splitStation("Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren")).toEqual({
      name: "Hoyer Automatenstation", address: "Am Golfplatz", postalCode: "14979", city: "Großbeeren", isPartner: false,
    });
  });
  it("marks partner stations", () => {
    expect(splitStation("ESSO Tankstelle (AP) - Lichtenrader Damm 274, 12305 Berlin").isPartner).toBe(true);
  });
  it("keeps unsplittable text as name", () => {
    expect(splitStation("Irgendwas")).toEqual({ name: "Irgendwas", address: "", postalCode: "", city: "", isPartner: false });
  });
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel-audit/providers/hoyer.ts — выписка Hoyer (Umsatzliste .xlsx), 8 колонок.
// Формат фиксированный, поэтому парсер детерминированный: неизвестный заголовок —
// отказ с перечнем ожидаемых колонок, ИИ-мастер импорта не задействован.
import ExcelJS from "exceljs";
import { normalizeProduct, parseLocalDateTime } from "../normalize";
import type { FuelProduct } from "@/types/database";

export const HOYER_HEADERS = [
  "Kundennr.", "Kartennr.", "Datum", "Menge", "Warenbezeichnung", "Betrag (gem. Säulenpreis)", "Kennzeichen", "Station",
] as const;

export type ParsedRow = {
  row: number; cardNumber: string; cardLabel: string; occurredLocal: string;
  liters: number; product: FuelProduct; productRaw: string; pumpAmountGross: number; stationRaw: string;
};
export type ParsedStatement = {
  provider: "hoyer"; customerNo: string; rows: ParsedRow[]; errors: { row: number; message: string }[];
};

export class StatementFormatError extends Error {
  constructor(public readonly expected: string[], public readonly got: string[]) {
    super("statement_format");
    this.name = "StatementFormatError";
  }
}

function cell(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("result" in v && v.result != null) return String(v.result);
    if ("text" in v) return String(v.text);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if (v instanceof Date) return v.toISOString();
  }
  return String(v).trim();
}

function num(s: string): number | null {
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export async function parseHoyerXlsx(buffer: ArrayBuffer | Buffer): Promise<ParsedStatement> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as Buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new StatementFormatError([...HOYER_HEADERS], []);
  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(cell);
  if (HOYER_HEADERS.some((h, i) => header[i] !== h)) throw new StatementFormatError([...HOYER_HEADERS], header);

  const rows: ParsedRow[] = [];
  const errors: { row: number; message: string }[] = [];
  let customerNo = "";
  ws.eachRow((r, i) => {
    if (i === 1) return;
    const v = (r.values as ExcelJS.CellValue[]).slice(1).map(cell);
    if (v.every((x) => x === "")) return;
    customerNo ||= v[0];
    const occurredLocal = parseLocalDateTime(v[2]);
    const liters = num(v[3]);
    const gross = num(v[5]);
    if (!occurredLocal) return void errors.push({ row: i, message: "bad_date" });
    if (liters == null || liters <= 0) return void errors.push({ row: i, message: "bad_liters" });
    if (gross == null) return void errors.push({ row: i, message: "bad_amount" });
    if (!v[1]) return void errors.push({ row: i, message: "bad_card" });
    rows.push({
      row: i, cardNumber: v[1], cardLabel: v[6], occurredLocal, liters: Math.round(liters * 100) / 100,
      product: normalizeProduct(v[4]), productRaw: v[4], pumpAmountGross: Math.round(gross * 100) / 100, stationRaw: v[7],
    });
  });
  return { provider: "hoyer", customerNo, rows, errors };
}

/** «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau» → части. (AP) — партнёрская станция. */
export function splitStation(raw: string) {
  const isPartner = /\(AP\)/i.test(raw);
  const m = raw.match(/^(.*?)\s+-\s+(.*?),\s*(\d{5})\s+(.+)$/);
  if (!m) return { name: raw.trim(), address: "", postalCode: "", city: "", isPartner };
  return { name: m[1].trim(), address: m[2].trim(), postalCode: m[3], city: m[4].trim(), isPartner };
}
```

```ts
// src/lib/fuel-audit/providers/index.ts — реестр адаптеров выписок по провайдеру.
import { parseHoyerXlsx, type ParsedStatement } from "./hoyer";
export { splitStation, StatementFormatError, type ParsedRow, type ParsedStatement } from "./hoyer";

export const STATEMENT_PROVIDERS = ["hoyer"] as const;
export type StatementProvider = (typeof STATEMENT_PROVIDERS)[number];

export function parseStatement(provider: StatementProvider, buffer: ArrayBuffer | Buffer): Promise<ParsedStatement> {
  switch (provider) {
    case "hoyer":
      return parseHoyerXlsx(buffer);
  }
}
```

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer.test.ts`
Expected: PASS (4 + 3 теста).

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fuel-audit/providers
git commit -m "feat(fuel-audit): адаптер выписки Hoyer и реестр провайдеров"
```

---

### Task 4: Периоды и подбор цены

**Files:**
- Create: `src/lib/fuel-audit/period.ts`, `period.test.ts`, `src/lib/fuel-audit/prices.ts`, `prices.test.ts`

**Interfaces:**
- Produces:
```ts
export type PeriodPreset = "invoice_1_15" | "invoice_16_end" | "month" | "quarter" | "year" | "custom";
export type Period = { from: string; to: string; preset: PeriodPreset };   // даты ISO включительно
export function resolvePeriod(preset: PeriodPreset, anchor: string, custom?: { from: string; to: string }): Period;
export function previousPeriod(p: Period): Period;
export function sameLastYear(p: Period): Period;
export function invoicePeriodFor(date: string): { from: string; to: string };   // 1–15 или 16–конец
export function periodFromSearch(params: { preset?: string; anchor?: string; from?: string; to?: string }, today: string): Period;
// prices.ts
export type PriceRow = Pick<FuelPrice, "id" | "product" | "valid_from" | "valid_to" | "station_id" | "net_price">;
export function findPrice(prices: PriceRow[], product: FuelProduct, stationId: string, date: string): PriceRow | null;
```

- [ ] **Step 1: Тесты**

```ts
// src/lib/fuel-audit/period.test.ts
import { describe, expect, it } from "vitest";
import { invoicePeriodFor, previousPeriod, resolvePeriod, sameLastYear, periodFromSearch } from "./period";

describe("invoicePeriodFor", () => {
  it("splits at the 15th", () => {
    expect(invoicePeriodFor("2026-08-03")).toEqual({ from: "2026-08-01", to: "2026-08-15" });
    expect(invoicePeriodFor("2026-08-16")).toEqual({ from: "2026-08-16", to: "2026-08-31" });
    expect(invoicePeriodFor("2026-02-20")).toEqual({ from: "2026-02-16", to: "2026-02-28" });
  });
});

describe("resolvePeriod / previous / last year", () => {
  it("invoice presets", () => {
    expect(resolvePeriod("invoice_16_end", "2026-08-20")).toEqual({ from: "2026-08-16", to: "2026-08-31", preset: "invoice_16_end" });
    expect(previousPeriod(resolvePeriod("invoice_1_15", "2026-08-20"))).toEqual({ from: "2026-07-16", to: "2026-07-31", preset: "invoice_16_end" });
    expect(previousPeriod(resolvePeriod("invoice_16_end", "2026-08-20"))).toEqual({ from: "2026-08-01", to: "2026-08-15", preset: "invoice_1_15" });
  });
  it("month/quarter/year", () => {
    expect(resolvePeriod("month", "2026-08-20")).toMatchObject({ from: "2026-08-01", to: "2026-08-31" });
    expect(resolvePeriod("quarter", "2026-08-20")).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(resolvePeriod("year", "2026-08-20")).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    expect(previousPeriod(resolvePeriod("month", "2026-01-10"))).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
  });
  it("custom keeps length", () => {
    expect(previousPeriod(resolvePeriod("custom", "x", { from: "2026-08-10", to: "2026-08-19" }))).toMatchObject({ from: "2026-07-31", to: "2026-08-09" });
  });
  it("same period last year", () => {
    expect(sameLastYear(resolvePeriod("invoice_16_end", "2026-08-20"))).toMatchObject({ from: "2025-08-16", to: "2025-08-31" });
    expect(sameLastYear(resolvePeriod("month", "2024-02-10"))).toMatchObject({ from: "2023-02-01", to: "2023-02-28" });
  });
  it("periodFromSearch defaults to current invoice period", () => {
    expect(periodFromSearch({}, "2026-09-15")).toMatchObject({ from: "2026-09-01", to: "2026-09-15", preset: "invoice_1_15" });
    expect(periodFromSearch({ preset: "custom", from: "2026-08-01", to: "2026-08-31" }, "2026-09-15")).toMatchObject({ from: "2026-08-01", to: "2026-08-31" });
    expect(periodFromSearch({ preset: "nonsense" }, "2026-09-16")).toMatchObject({ preset: "invoice_16_end" });
  });
});
```

```ts
// src/lib/fuel-audit/prices.test.ts
import { describe, expect, it } from "vitest";
import { findPrice } from "./prices";

const base1 = { id: "b1", product: "diesel", valid_from: "2026-08-01", valid_to: "2026-08-15", station_id: null, net_price: 1.72 } as const;
const base2 = { id: "b2", product: "diesel", valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: null, net_price: 1.7719 } as const;
const gb1 = { id: "g1", product: "diesel", valid_from: "2026-08-01", valid_to: "2026-08-15", station_id: "gb", net_price: 1.715 } as const;

describe("findPrice", () => {
  const prices = [base1, base2, gb1];
  it("prefers station price", () => expect(findPrice(prices, "diesel", "gb", "2026-08-10")?.id).toBe("g1"));
  it("falls back to base", () => expect(findPrice(prices, "diesel", "other", "2026-08-10")?.id).toBe("b1"));
  it("station without override in second half uses base", () => expect(findPrice(prices, "diesel", "gb", "2026-08-20")?.id).toBe("b2"));
  it("returns null when nothing covers the date", () => expect(findPrice(prices, "diesel", "gb", "2026-09-01")).toBeNull());
  it("respects product", () => expect(findPrice(prices, "adblue", "gb", "2026-08-10")).toBeNull());
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/period.test.ts src/lib/fuel-audit/prices.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel-audit/period.ts — периоды аудита: счёт Hoyer 1–15 / 16–конец, месяц, квартал, год, свой.
// Даты — ISO-строки включительно, без Date-объектов на границах (полночь по Берлину — не UTC).
import type { FuelPrice } from "@/types/database";

export type PeriodPreset = "invoice_1_15" | "invoice_16_end" | "month" | "quarter" | "year" | "custom";
export type Period = { from: string; to: string; preset: PeriodPreset };
const PRESETS: PeriodPreset[] = ["invoice_1_15", "invoice_16_end", "month", "quarter", "year", "custom"];

const pad = (n: number) => String(n).padStart(2, "0");
function ymd(y: number, m: number, d: number): string { return `${y}-${pad(m)}-${pad(d)}`; }
function parts(iso: string): [number, number, number] { const [y, m, d] = iso.split("-").map(Number); return [y, m, d]; }
export function daysInMonth(y: number, m: number): number { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addDays(iso: string, n: number): string {
  const [y, m, d] = parts(iso); const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = parts(a); const [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

export function invoicePeriodFor(date: string): { from: string; to: string } {
  const [y, m, d] = parts(date);
  return d <= 15 ? { from: ymd(y, m, 1), to: ymd(y, m, 15) } : { from: ymd(y, m, 16), to: ymd(y, m, daysInMonth(y, m)) };
}

export function resolvePeriod(preset: PeriodPreset, anchor: string, custom?: { from: string; to: string }): Period {
  const [y, m] = parts(anchor);
  switch (preset) {
    case "invoice_1_15": return { from: ymd(y, m, 1), to: ymd(y, m, 15), preset };
    case "invoice_16_end": return { from: ymd(y, m, 16), to: ymd(y, m, daysInMonth(y, m)), preset };
    case "month": return { from: ymd(y, m, 1), to: ymd(y, m, daysInMonth(y, m)), preset };
    case "quarter": { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: ymd(y, q, 1), to: ymd(y, q + 2, daysInMonth(y, q + 2)), preset }; }
    case "year": return { from: ymd(y, 1, 1), to: ymd(y, 12, 31), preset };
    case "custom": {
      const from = custom?.from ?? anchor; const to = custom?.to ?? anchor;
      return from <= to ? { from, to, preset } : { from: to, to: from, preset };
    }
  }
}

export function previousPeriod(p: Period): Period {
  const [y, m] = parts(p.from);
  switch (p.preset) {
    case "invoice_1_15": { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: ymd(py, pm, 16), to: ymd(py, pm, daysInMonth(py, pm)), preset: "invoice_16_end" }; }
    case "invoice_16_end": return { from: ymd(y, m, 1), to: ymd(y, m, 15), preset: "invoice_1_15" };
    case "month": return resolvePeriod("month", addDays(p.from, -1));
    case "quarter": return resolvePeriod("quarter", addDays(p.from, -1));
    case "year": return resolvePeriod("year", addDays(p.from, -1));
    case "custom": { const len = daysBetween(p.from, p.to) + 1; return { from: addDays(p.from, -len), to: addDays(p.from, -1), preset: "custom" }; }
  }
}

export function sameLastYear(p: Period): Period {
  const [y, m, d] = parts(p.from);
  const from = ymd(y - 1, m, Math.min(d, daysInMonth(y - 1, m)));
  if (p.preset === "custom") { const len = daysBetween(p.from, p.to); return { from, to: addDays(from, len), preset: "custom" }; }
  return resolvePeriod(p.preset, from);
}

export function periodFromSearch(params: { preset?: string; anchor?: string; from?: string; to?: string }, today: string): Period {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const anchor = params.anchor && iso.test(params.anchor) ? params.anchor : today;
  const preset = PRESETS.includes(params.preset as PeriodPreset) ? (params.preset as PeriodPreset) : (parts(anchor)[2] <= 15 ? "invoice_1_15" : "invoice_16_end");
  if (preset === "custom" && params.from && params.to && iso.test(params.from) && iso.test(params.to)) {
    return resolvePeriod("custom", anchor, { from: params.from, to: params.to });
  }
  return resolvePeriod(preset === "custom" ? "month" : preset, anchor);
}
```

```ts
// src/lib/fuel-audit/prices.ts — договорная цена на дату: строка станции, иначе базовая, иначе null.
// Нет цены — нетто не выдумываем (спек § 4.1): заправка получает price_id = null.
import type { FuelPrice, FuelProduct } from "@/types/database";

export type PriceRow = Pick<FuelPrice, "id" | "product" | "valid_from" | "valid_to" | "station_id" | "net_price">;

export function findPrice(prices: PriceRow[], product: FuelProduct, stationId: string, date: string): PriceRow | null {
  const covers = (p: PriceRow) => p.product === product && p.valid_from <= date && date <= p.valid_to;
  return prices.find((p) => p.station_id === stationId && covers(p)) ?? prices.find((p) => p.station_id === null && covers(p)) ?? null;
}
```

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/period.test.ts src/lib/fuel-audit/prices.test.ts`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fuel-audit/period.ts src/lib/fuel-audit/period.test.ts src/lib/fuel-audit/prices.ts src/lib/fuel-audit/prices.test.ts
git commit -m "feat(fuel-audit): периоды счёта и подбор договорной цены"
```

---

### Task 5: Резолвер привязки

**Files:**
- Create: `src/lib/fuel-audit/resolve.ts`, `src/lib/fuel-audit/resolve.test.ts`

**Interfaces:**
- Consumes: `findPrice`, `PriceRow` (Task 4).
- Produces:
```ts
export type ResolveCard = { id: string; card_number: string; status: FuelCardStatus; created_at: string };
export type ResolveHandover = { card_id: string; action: "issued" | "returned"; employee_id: string | null; occurred_on: string; created_at: string };
export type ResolveAssignment = { employee_id: string; vehicle_id: string; assigned_at: string; released_at: string | null; start_known: boolean };
export type ResolveContext = { cards: ResolveCard[]; handovers: ResolveHandover[]; assignments: ResolveAssignment[]; prices: PriceRow[]; tz: string };
export type ResolveInput = Pick<FuelTransaction, "card_number_raw" | "occurred_at" | "occurred_local" | "product" | "station_id" | "liters" | "vehicle_override_id">;
export type Resolved = { card_id: string | null; employee_id: string | null; vehicle_id: string | null; resolution: FuelTransactionResolution; price_id: string | null; net_price: number | null; net_amount: number | null };
export function resolveTransaction(tx: ResolveInput, ctx: ResolveContext): Resolved;
```

- [ ] **Step 1: Тест**

```ts
// src/lib/fuel-audit/resolve.test.ts
import { describe, expect, it } from "vitest";
import { resolveTransaction, type ResolveContext } from "./resolve";

const ctx: ResolveContext = {
  tz: "Europe/Berlin",
  cards: [
    { id: "c1", card_number: "482682", status: "active", created_at: "2026-01-01T00:00:00Z" },
    { id: "c0", card_number: "482682", status: "archived", created_at: "2025-01-01T00:00:00Z" },
  ],
  handovers: [
    { card_id: "c1", action: "issued", employee_id: "popa", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" },
    { card_id: "c1", action: "issued", employee_id: "ionescu", occurred_on: "2026-08-12", created_at: "2026-08-12T14:00:00Z" },
  ],
  assignments: [
    { employee_id: "ionescu", vehicle_id: "v2002", assigned_at: "2026-08-01T06:00:00Z", released_at: null, start_known: true },
    { employee_id: "popa", vehicle_id: "v2001", assigned_at: "2026-09-01T00:00:00Z", released_at: null, start_known: false },
  ],
  prices: [
    { id: "b2", product: "diesel", valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: null, net_price: 1.7719 },
  ],
};
const tx = { card_number_raw: "482682", occurred_at: "2026-08-20T15:16:00Z", occurred_local: "2026-08-20T17:16", product: "diesel" as const, station_id: "s1", liters: 63.1, vehicle_override_id: null };

describe("resolveTransaction", () => {
  it("resolves holder at moment, vehicle, price", () => {
    expect(resolveTransaction(tx, ctx)).toEqual({
      card_id: "c1", employee_id: "ionescu", vehicle_id: "v2002", resolution: "resolved",
      price_id: "b2", net_price: 1.7719, net_amount: 111.81,
    });
  });
  it("handover on day D applies from 00:00 D", () => {
    const r = resolveTransaction({ ...tx, occurred_at: "2026-08-12T04:10:00Z", occurred_local: "2026-08-12T06:10" }, ctx);
    expect(r.employee_id).toBe("ionescu");
  });
  it("before first journal row: holder of a first 'returned' row", () => {
    const c = { ...ctx, handovers: [{ card_id: "c1", action: "returned" as const, employee_id: "popa", occurred_on: "2026-08-12", created_at: "2026-08-12T14:00:00Z" }] };
    expect(resolveTransaction({ ...tx, occurred_at: "2026-08-05T10:00:00Z", occurred_local: "2026-08-05T12:00" }, c).employee_id).toBe("popa");
  });
  it("unknown card", () => expect(resolveTransaction({ ...tx, card_number_raw: "1" }, ctx).resolution).toBe("no_card"));
  it("no holder", () => expect(resolveTransaction({ ...tx, occurred_at: "2025-12-01T10:00:00Z", occurred_local: "2025-12-01T11:00" }, { ...ctx, handovers: [] }).resolution).toBe("no_holder"));
  it("no vehicle", () => {
    const r = resolveTransaction({ ...tx, occurred_at: "2026-07-20T15:16:00Z", occurred_local: "2026-07-20T17:16" }, ctx);
    expect(r).toMatchObject({ employee_id: "popa", vehicle_id: null, resolution: "no_vehicle", price_id: null, net_amount: null });
  });
  it("start_known=false assignment counts from the beginning of time", () => {
    const c = { ...ctx, handovers: [{ card_id: "c1", action: "issued" as const, employee_id: "popa", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" }] };
    expect(resolveTransaction({ ...tx, occurred_at: "2026-03-01T10:00:00Z", occurred_local: "2026-03-01T11:00" }, c).vehicle_id).toBe("v2001");
  });
  it("override wins", () => {
    const r = resolveTransaction({ ...tx, vehicle_override_id: "vX" }, ctx);
    expect(r).toMatchObject({ vehicle_id: "vX", resolution: "override", employee_id: "ionescu" });
  });
  it("prefers active card over archived duplicate", () => expect(resolveTransaction(tx, ctx).card_id).toBe("c1"));
  it("net amount rounds to cents", () => {
    expect(resolveTransaction({ ...tx, liters: 46.34 }, ctx).net_amount).toBe(82.11);
  });
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/resolve.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel-audit/resolve.ts — привязка заправки на момент: карта → держатель → машина → цена.
// Чистая функция; данные подаёт query.ts. Правила — спек § 5.1 и решения 10, 13, 14, 17.
import { findPrice, type PriceRow } from "./prices";
import type { FuelCardStatus, FuelTransaction, FuelTransactionResolution } from "@/types/database";

export type ResolveCard = { id: string; card_number: string; status: FuelCardStatus; created_at: string };
export type ResolveHandover = { card_id: string; action: "issued" | "returned"; employee_id: string | null; occurred_on: string; created_at: string };
export type ResolveAssignment = { employee_id: string; vehicle_id: string; assigned_at: string; released_at: string | null; start_known: boolean };
export type ResolveContext = { cards: ResolveCard[]; handovers: ResolveHandover[]; assignments: ResolveAssignment[]; prices: PriceRow[]; tz: string };
export type ResolveInput = Pick<FuelTransaction, "card_number_raw" | "occurred_at" | "occurred_local" | "product" | "station_id" | "liters" | "vehicle_override_id">;
export type Resolved = {
  card_id: string | null; employee_id: string | null; vehicle_id: string | null; resolution: FuelTransactionResolution;
  price_id: string | null; net_price: number | null; net_amount: number | null;
};

function pickCard(cards: ResolveCard[], number: string): ResolveCard | null {
  const same = cards.filter((c) => c.card_number === number);
  return same.find((c) => c.status !== "archived") ?? same.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** Держатель на дату: последняя запись журнала с occurred_on <= дата (действует с 00:00). */
function holderAt(handovers: ResolveHandover[], cardId: string, localDate: string): string | null {
  const rows = handovers.filter((h) => h.card_id === cardId).sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.created_at.localeCompare(b.created_at));
  if (rows.length === 0) return null;
  const before = rows.filter((h) => h.occurred_on <= localDate);
  if (before.length === 0) return rows[0].action === "returned" ? rows[0].employee_id : null;
  const last = before[before.length - 1];
  return last.action === "issued" ? last.employee_id : null;
}

function vehicleAt(assignments: ResolveAssignment[], employeeId: string, at: string): string | null {
  const hit = assignments.filter((a) => a.employee_id === employeeId && (a.start_known === false || a.assigned_at <= at) && (a.released_at === null || at < a.released_at));
  hit.sort((a, b) => b.assigned_at.localeCompare(a.assigned_at));
  return hit[0]?.vehicle_id ?? null;
}

export function resolveTransaction(tx: ResolveInput, ctx: ResolveContext): Resolved {
  const none: Resolved = { card_id: null, employee_id: null, vehicle_id: null, resolution: "no_card", price_id: null, net_price: null, net_amount: null };
  const localDate = tx.occurred_local.slice(0, 10);
  const price = findPrice(ctx.prices, tx.product, tx.station_id, localDate);
  const priced = price
    ? { price_id: price.id, net_price: price.net_price, net_amount: Math.round(tx.liters * price.net_price * 100) / 100 }
    : { price_id: null, net_price: null, net_amount: null };
  const card = pickCard(ctx.cards, tx.card_number_raw);
  if (!card) return { ...none, ...priced };
  const employee = holderAt(ctx.handovers, card.id, localDate);
  if (tx.vehicle_override_id) return { card_id: card.id, employee_id: employee, vehicle_id: tx.vehicle_override_id, resolution: "override", ...priced };
  if (!employee) return { ...none, card_id: card.id, resolution: "no_holder", ...priced };
  const vehicle = vehicleAt(ctx.assignments, employee, tx.occurred_at);
  if (!vehicle) return { ...none, card_id: card.id, employee_id: employee, resolution: "no_vehicle", ...priced };
  return { card_id: card.id, employee_id: employee, vehicle_id: vehicle, resolution: "resolved", ...priced };
}
```

Примечание к тесту «no vehicle»: цена там `null`, потому что дата 20.07 не покрыта таблицей — так и задумано; тест это фиксирует.

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/resolve.test.ts`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fuel-audit/resolve.ts src/lib/fuel-audit/resolve.test.ts
git commit -m "feat(fuel-audit): резолвер привязки заправки на момент"
```

---

### Task 6: Итоги за период и сверка со счётом

**Files:**
- Create: `src/lib/fuel-audit/totals.ts`, `src/lib/fuel-audit/totals.test.ts`, `src/lib/fuel-audit/labels.ts`
- i18n: `fuelProductDiesel` Diesel/Дизель, `fuelProductPetrol` Benzin/Бензин, `fuelProductElectric` Strom/Электро, `fuelProductAdblue` AdBlue/AdBlue, `fuelProductOther` Sonstiges/Прочее (+ единицы, если в словаре нет) — через `npm run i18n:add`

**Interfaces:**
- Produces:
```ts
export type TotalsInput = Pick<FuelTransaction, "liters" | "product" | "pump_amount_gross" | "net_amount" | "price_id" | "resolution" | "station_id" | "voided_at">;
export type Totals = {
  count: number; netAmount: number; grossPump: number;
  stations: number; unpriced: number; unresolved: number; voided: number;
  byProduct: { product: FuelProduct; liters: number; netAmount: number; count: number }[];
};
export function summarize(rows: TotalsInput[]): Totals;
export type Reconciliation = { netDiff: number | null; grossDiff: number | null; unpricedCount: number };
export function reconcile(totals: Totals, invoice: Pick<FuelInvoice, "net_total" | "gross_total"> | null): Reconciliation;
// labels (Task 6, файл src/lib/fuel-audit/labels.ts): ключи подписи и единицы продукта
export function productLabelKey(p: FuelProduct): string;   // "fuelProductDiesel" | "fuelProductPetrol" | "fuelProductElectric" | "fuelProductAdblue" | "fuelProductOther"
export function productUnitKey(p: FuelProduct): string;    // электро — ключ «кВт·ч», остальные — «л»; взять существующие ключи единиц из src/lib/cards/units.ts, если есть, иначе завести fuelUnitLiter / fuelUnitKwh
```

- [ ] **Step 1: Тест**

```ts
// src/lib/fuel-audit/totals.test.ts
import { describe, expect, it } from "vitest";
import { reconcile, summarize } from "./totals";

const row = (o: Partial<Parameters<typeof summarize>[0][number]> = {}) => ({
  liters: 50, product: "diesel" as const, pump_amount_gross: 110, net_amount: 86, price_id: "p", resolution: "resolved" as const, station_id: "s1", voided_at: null, ...o,
});

describe("summarize", () => {
  it("splits by product, skips voided", () => {
    const t = summarize([row(), row({ product: "adblue", liters: 10, net_amount: 8, station_id: "s2" }), row({ voided_at: "2026-09-01T00:00:00Z" })]);
    expect(t).toMatchObject({ count: 2, netAmount: 94, grossPump: 220, stations: 2, voided: 1 });
    expect(t.byProduct).toEqual([
      { product: "diesel", liters: 50, netAmount: 86, count: 1 },
      { product: "adblue", liters: 10, netAmount: 8, count: 1 },
    ]);
  });
  it("counts unpriced and unresolved", () => {
    const t = summarize([row({ price_id: null, net_amount: null }), row({ resolution: "no_holder" })]);
    expect(t).toMatchObject({ unpriced: 1, unresolved: 1, netAmount: 86 });
  });
  it("rounds money to cents", () => {
    expect(summarize([row({ net_amount: 0.1 }), row({ net_amount: 0.2 })]).netAmount).toBe(0.3);
  });
});

describe("reconcile", () => {
  it("diffs against invoice", () => {
    const t = summarize([row({ net_amount: 100 }), row({ net_amount: 50.5 })]);
    expect(reconcile(t, { net_total: 150, gross_total: 230 })).toEqual({ netDiff: 0.5, grossDiff: -10, unpricedCount: 0 });
  });
  it("null without invoice", () => {
    expect(reconcile(summarize([row()]), null)).toEqual({ netDiff: null, grossDiff: null, unpricedCount: 0 });
  });
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/totals.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel-audit/totals.ts — итоги за период и сверка со счётом. Аннулированные строки — вне сумм.
import type { FuelInvoice, FuelProduct, FuelTransaction } from "@/types/database";

export type TotalsInput = Pick<FuelTransaction, "liters" | "product" | "pump_amount_gross" | "net_amount" | "price_id" | "resolution" | "station_id" | "voided_at">;
export type Totals = {
  count: number; netAmount: number; grossPump: number;
  stations: number; unpriced: number; unresolved: number; voided: number;
  byProduct: { product: FuelProduct; liters: number; netAmount: number; count: number }[];
};
const cents = (n: number) => Math.round(n * 100) / 100;

export function summarize(rows: TotalsInput[]): Totals {
  const live = rows.filter((r) => !r.voided_at);
  const byProduct = new Map<FuelProduct, { product: FuelProduct; liters: number; netAmount: number; count: number }>();
  const stations = new Set<string>();
  let net = 0, gross = 0, unpriced = 0, unresolved = 0;
  for (const r of live) {
    const p = byProduct.get(r.product) ?? { product: r.product, liters: 0, netAmount: 0, count: 0 };
    p.liters += r.liters; p.netAmount += r.net_amount ?? 0; p.count += 1; byProduct.set(r.product, p);
    net += r.net_amount ?? 0; gross += r.pump_amount_gross; stations.add(r.station_id);
    if (r.price_id === null) unpriced += 1;
    if (r.resolution !== "resolved" && r.resolution !== "override") unresolved += 1;
  }
  return {
    count: live.length, netAmount: cents(net), grossPump: cents(gross),
    stations: stations.size, unpriced, unresolved, voided: rows.length - live.length,
    byProduct: [...byProduct.values()].map((p) => ({ ...p, liters: cents(p.liters), netAmount: cents(p.netAmount) })),
  };
}

export type Reconciliation = { netDiff: number | null; grossDiff: number | null; unpricedCount: number };

/** «по нашим строкам − по счёту»: положительное — у нас больше, чем в счёте. */
export function reconcile(totals: Totals, invoice: Pick<FuelInvoice, "net_total" | "gross_total"> | null): Reconciliation {
  if (!invoice) return { netDiff: null, grossDiff: null, unpricedCount: totals.unpriced };
  return {
    netDiff: cents(totals.netAmount - invoice.net_total),
    grossDiff: invoice.gross_total == null ? null : cents(totals.grossPump - invoice.gross_total),
    unpricedCount: totals.unpriced,
  };
}
```

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/totals.test.ts`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fuel-audit/totals.ts src/lib/fuel-audit/totals.test.ts
git commit -m "feat(fuel-audit): итоги за период и сверка со счётом"
```

---

### Task 7: Серверные выборки и общий пересчёт

**Files:**
- Create: `src/lib/fuel-audit/query.ts`, `src/lib/fuel-audit/recompute-server.ts`

**Interfaces:**
- Consumes: `readAll`, `resolveTransaction`, `ResolveContext`.
- Produces:
```ts
// query.ts
export type TransactionListRow = Pick<FuelTransaction, "id" | "occurred_at" | "occurred_local" | "liters" | "product" | "pump_amount_gross" | "net_amount" | "net_price" | "price_id" | "resolution" | "card_label_raw" | "card_number_raw" | "station_id" | "vehicle_id" | "employee_id" | "voided_at" | "void_reason" | "vehicle_override_id" | "override_note">
  & { station: { short_name: string; name_raw: string } | null; vehicle: { fleet_number: string; plate_number: string } | null; employee: { full_name: string } | null };
export async function getTransactions(orgId: string, period: Period): Promise<TransactionListRow[]>;
export async function getTransactionCard(orgId: string, id: string): Promise<{ tx: TransactionListRow; neighbours: TransactionListRow[]; handoverOnDay: boolean } | null>;
export async function getStatements(orgId: string): Promise<FuelStatement[]>;
export async function getStations(orgId: string): Promise<FuelStation[]>;
export async function getPrices(orgId: string): Promise<(FuelPrice & { station: { short_name: string; name_raw: string } | null })[]>;
export async function getInvoice(orgId: string, provider: string, from: string, to: string): Promise<FuelInvoice | null>;
export async function loadResolveContext(orgId: string, tz: string): Promise<ResolveContext>;
// recompute-server.ts
export async function recomputeTransactions(orgId: string, tz: string, opts?: { ids?: string[] }): Promise<{ updated: number }>;
```

- [ ] **Step 1: Реализация query.ts**

```ts
// src/lib/fuel-audit/query.ts — серверные выборки для аудита топлива. Растущие таблицы — только readAll.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { Period } from "./period";
import type { ResolveContext } from "./resolve";
import type { FuelInvoice, FuelPrice, FuelStation, FuelStatement, FuelTransaction } from "@/types/database";

const TX_COLUMNS =
  "id, occurred_at, occurred_local, liters, product, pump_amount_gross, net_amount, net_price, price_id, resolution, card_label_raw, card_number_raw, station_id, vehicle_id, employee_id, voided_at, void_reason, vehicle_override_id, override_note, " +
  "station:fuel_stations(short_name, name_raw), vehicle:vehicles(fleet_number, plate_number), employee:employees(full_name)";

export type TransactionListRow = Pick<FuelTransaction, "id" | "occurred_at" | "occurred_local" | "liters" | "product" | "pump_amount_gross" | "net_amount" | "net_price" | "price_id" | "resolution" | "card_label_raw" | "card_number_raw" | "station_id" | "vehicle_id" | "employee_id" | "voided_at" | "void_reason" | "vehicle_override_id" | "override_note">
  & { station: { short_name: string; name_raw: string } | null; vehicle: { fleet_number: string; plate_number: string } | null; employee: { full_name: string } | null };

export async function getTransactions(orgId: string, period: Period): Promise<TransactionListRow[]> {
  const supabase = await createClient();
  const { data } = await readAll<TransactionListRow>((from, to) =>
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId)
      .gte("occurred_local", `${period.from}T00:00`).lte("occurred_local", `${period.to}T23:59`)
      .order("occurred_at", { ascending: false }).order("id").range(from, to),
  );
  return data;
}

export async function getTransactionCard(orgId: string, id: string) {
  const supabase = await createClient();
  const { data: tx } = await supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId).eq("id", id).maybeSingle<TransactionListRow>();
  if (!tx) return null;
  const [{ data: before }, { data: after }, { data: handover }] = await Promise.all([
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId).eq("card_number_raw", tx.card_number_raw).lt("occurred_at", tx.occurred_at).order("occurred_at", { ascending: false }).limit(3),
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", orgId).eq("card_number_raw", tx.card_number_raw).gt("occurred_at", tx.occurred_at).order("occurred_at").limit(3),
    tx.card_id
      ? supabase.from("fuel_card_handovers").select("id").eq("organization_id", orgId).eq("card_id", tx.card_id).eq("occurred_on", tx.occurred_local.slice(0, 10)).limit(1)
      : Promise.resolve({ data: [] as { id: string }[] }),
  ]);
  const neighbours = [...((before ?? []) as TransactionListRow[]).reverse(), ...((after ?? []) as TransactionListRow[])];
  return { tx, neighbours, handoverOnDay: (handover?.length ?? 0) > 0 };
}

export async function getStatements(orgId: string): Promise<FuelStatement[]> {
  const supabase = await createClient();
  const { data } = await readAll<FuelStatement>((from, to) =>
    supabase.from("fuel_statements").select("*").eq("organization_id", orgId).order("uploaded_at", { ascending: false }).range(from, to));
  return data;
}

export async function getStations(orgId: string): Promise<FuelStation[]> {
  const supabase = await createClient();
  const { data } = await readAll<FuelStation>((from, to) =>
    supabase.from("fuel_stations").select("*").eq("organization_id", orgId).order("name_raw").range(from, to));
  return data;
}

export async function getPrices(orgId: string) {
  const supabase = await createClient();
  const { data } = await readAll<FuelPrice & { station: { short_name: string; name_raw: string } | null }>((from, to) =>
    supabase.from("fuel_prices").select("*, station:fuel_stations(short_name, name_raw)").eq("organization_id", orgId)
      .order("valid_from", { ascending: false }).order("station_id", { nullsFirst: true }).range(from, to));
  return data;
}

export async function getInvoice(orgId: string, provider: string, from: string, to: string): Promise<FuelInvoice | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("fuel_invoices").select("*").eq("organization_id", orgId).eq("provider", provider).eq("period_from", from).eq("period_to", to).maybeSingle<FuelInvoice>();
  return data ?? null;
}

export async function loadResolveContext(orgId: string, tz: string): Promise<ResolveContext> {
  const supabase = await createClient();
  const [cards, handovers, assignments, prices] = await Promise.all([
    readAll<ResolveContext["cards"][number]>((from, to) => supabase.from("fuel_cards").select("id, card_number, status, created_at").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["handovers"][number]>((from, to) => supabase.from("fuel_card_handovers").select("card_id, action, employee_id, occurred_on, created_at").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["assignments"][number]>((from, to) => supabase.from("vehicle_assignments").select("employee_id, vehicle_id, assigned_at, released_at, start_known").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<ResolveContext["prices"][number]>((from, to) => supabase.from("fuel_prices").select("id, product, valid_from, valid_to, station_id, net_price").eq("organization_id", orgId).order("id").range(from, to)),
  ]);
  return { cards: cards.data, handovers: handovers.data, assignments: assignments.data, prices: prices.data, tz };
}
```

Проверить в `src/lib/qa/unbounded-select.test.ts`, что новые выборки с `.limit(3)` и `.maybeSingle()` сторожа не задевают (у сторожа есть исключения для ограниченных выборок; если тест падает — добавить путь файла в его список ограниченных запросов по образцу соседей, не убирая проверку).

- [ ] **Step 2: Реализация recompute-server.ts**

```ts
// src/lib/fuel-audit/recompute-server.ts — пересчёт привязки и цены. Общий для импорта, цен,
// передач карт и закреплений. Идемпотентен: пишет только изменившиеся строки.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { loadResolveContext } from "./query";
import { resolveTransaction, type ResolveInput, type Resolved } from "./resolve";

type Row = ResolveInput & { id: string } & Resolved;

export async function recomputeTransactions(orgId: string, tz: string, opts: { ids?: string[] } = {}): Promise<{ updated: number }> {
  const supabase = await createClient();
  const ctx = await loadResolveContext(orgId, tz);
  const { data: rows } = await readAll<Row>((from, to) => {
    let q = supabase.from("fuel_transactions")
      .select("id, card_number_raw, occurred_at, occurred_local, product, station_id, liters, vehicle_override_id, card_id, employee_id, vehicle_id, resolution, price_id, net_price, net_amount")
      .eq("organization_id", orgId).is("voided_at", null).order("id").range(from, to);
    if (opts.ids) q = q.in("id", opts.ids);
    return q;
  });
  let updated = 0;
  const now = new Date().toISOString();
  for (const row of rows) {
    const r = resolveTransaction(row, ctx);
    const same = (["card_id", "employee_id", "vehicle_id", "resolution", "price_id", "net_price", "net_amount"] as const).every((k) => row[k] === r[k]);
    if (same) continue;
    const { data } = await supabase.from("fuel_transactions").update({ ...r, resolved_at: now }).eq("id", row.id).eq("organization_id", orgId).select("id");
    if (data?.length) updated += 1;
  }
  return { updated };
}
```

- [ ] **Step 3: Типы**

Run: `npx tsc --noEmit`
Expected: без ошибок (при расхождении типов select-join поправить `TransactionListRow`, не отключая проверки).

- [ ] **Step 4: Коммит**

```bash
git add src/lib/fuel-audit/query.ts src/lib/fuel-audit/recompute-server.ts
git commit -m "feat(fuel-audit): серверные выборки и пересчёт привязки"
```

---

### Task 8: Действия: предпросмотр, импорт, откат выписки

**Files:**
- Create: `src/lib/actions/fuel-statements.ts`
- Create: `src/lib/fuel-audit/import-plan.ts`, `src/lib/fuel-audit/import-plan.test.ts`

**Interfaces:**
- Consumes: `parseStatement`, `splitStation`, `txKey`, `localToUtcIso`, `recomputeTransactions`.
- Produces:
```ts
// import-plan.ts (чистая)
export type ImportPlan = {
  periodFrom: string; periodTo: string; rowsTotal: number; newRows: ParsedRow[]; knownKeys: string[];
  unknownCards: { cardNumber: string; label: string; count: number }[];
  cardsWithoutHolder: { cardNumber: string; label: string; count: number }[];
  newStations: string[]; byProduct: { product: FuelProduct; count: number }[]; errors: { row: number; message: string }[];
};
export function planImport(parsed: ParsedStatement, existingKeys: Set<string>, cards: { card_number: string; status: FuelCardStatus; current_holder_id: string | null }[], stationNames: Set<string>): ImportPlan;
// fuel-statements.ts (server actions)
export async function previewStatement(form: FormData): Promise<{ ok: true; plan: Omit<ImportPlan, "newRows"> & { fileSha256: string } } | { ok: false; error: string; expected?: string[]; got?: string[] }>;
export async function importStatement(form: FormData, stationShortNames: Record<string, string>): Promise<{ ok: true; statementId: string; rowsNew: number; rowsKnown: number } | { ok: false; error: string }>;
export async function deleteStatement(id: string): Promise<{ ok: boolean; deleted?: number; error?: string }>;
export async function recomputeAll(): Promise<{ ok: boolean; updated?: number; error?: string }>;
```
`form` содержит `file` (File) и `provider` ("hoyer").

- [ ] **Step 1: Тест плана импорта**

```ts
// src/lib/fuel-audit/import-plan.test.ts
import { describe, expect, it } from "vitest";
import { planImport } from "./import-plan";
import type { ParsedStatement } from "./providers";

const row = (o: Partial<ParsedStatement["rows"][number]> = {}) => ({
  row: 2, cardNumber: "482682", cardLabel: "KURIER 2", occurredLocal: "2026-08-20T17:16", liters: 63.1, product: "diesel" as const, productRaw: "Diesel",
  pumpAmountGross: 108.9, stationRaw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau", ...o,
});
const parsed = (rows: ParsedStatement["rows"]): ParsedStatement => ({ provider: "hoyer", customerNo: "925131", rows, errors: [] });

describe("planImport", () => {
  it("separates new and known rows by tx key", () => {
    const p = planImport(parsed([row(), row({ occurredLocal: "2026-08-21T09:00", liters: 40 })]), new Set(["hoyer:482682:2026-08-20T17:16:63.10"]),
      [{ card_number: "482682", status: "active", current_holder_id: "e1" }], new Set());
    expect(p.newRows).toHaveLength(1);
    expect(p.knownKeys).toEqual(["hoyer:482682:2026-08-20T17:16:63.10"]);
    expect(p.periodFrom).toBe("2026-08-20");
    expect(p.periodTo).toBe("2026-08-21");
    expect(p.newStations).toEqual(["Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau"]);
  });
  it("lists unknown cards and cards without holder", () => {
    const p = planImport(parsed([row({ cardNumber: "1", cardLabel: "KURIER 9" }), row({ cardNumber: "2", cardLabel: "KURIER 8" }), row({ cardNumber: "2", occurredLocal: "2026-08-22T10:00" })]),
      new Set(), [{ card_number: "2", status: "active", current_holder_id: null }], new Set());
    expect(p.unknownCards).toEqual([{ cardNumber: "1", label: "KURIER 9", count: 1 }]);
    expect(p.cardsWithoutHolder).toEqual([{ cardNumber: "2", label: "KURIER 8", count: 2 }]);
  });
  it("counts rows per product", () => {
    expect(planImport(parsed([row(), row({ product: "adblue", occurredLocal: "2026-08-20T17:20" })]), new Set(), [], new Set()).byProduct).toEqual([{ product: "diesel", count: 1 }, { product: "adblue", count: 1 }]);
  });
  it("archived card counts as unknown", () => {
    expect(planImport(parsed([row()]), new Set(), [{ card_number: "482682", status: "archived", current_holder_id: null }], new Set()).unknownCards).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/import-plan.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализация плана**

```ts
// src/lib/fuel-audit/import-plan.ts — что даст загрузка выписки: новые/знакомые строки, незнакомые карты, новые станции.
import { txKey } from "./normalize";
import type { ParsedRow, ParsedStatement } from "./providers";
import type { FuelCardStatus, FuelProduct } from "@/types/database";

export type ImportPlan = {
  periodFrom: string; periodTo: string; rowsTotal: number; newRows: ParsedRow[]; knownKeys: string[];
  unknownCards: { cardNumber: string; label: string; count: number }[];
  cardsWithoutHolder: { cardNumber: string; label: string; count: number }[];
  newStations: string[]; byProduct: { product: FuelProduct; count: number }[]; errors: { row: number; message: string }[];
};

export function planImport(
  parsed: ParsedStatement, existingKeys: Set<string>,
  cards: { card_number: string; status: FuelCardStatus; current_holder_id: string | null }[], stationNames: Set<string>,
): ImportPlan {
  const active = new Map(cards.filter((c) => c.status !== "archived").map((c) => [c.card_number, c]));
  const newRows: ParsedRow[] = []; const knownKeys: string[] = [];
  const unknown = new Map<string, { cardNumber: string; label: string; count: number }>();
  const noHolder = new Map<string, { cardNumber: string; label: string; count: number }>();
  const stations = new Set<string>();
  const products = new Map<FuelProduct, number>(); let from = ""; let to = "";
  for (const r of parsed.rows) {
    const key = txKey(parsed.provider, r.cardNumber, r.occurredLocal, r.liters);
    if (existingKeys.has(key)) knownKeys.push(key); else newRows.push(r);
    const day = r.occurredLocal.slice(0, 10);
    if (!from || day < from) from = day; if (!to || day > to) to = day;
    products.set(r.product, (products.get(r.product) ?? 0) + 1);
    if (!stationNames.has(r.stationRaw)) stations.add(r.stationRaw);
    const card = active.get(r.cardNumber);
    const bump = (m: typeof unknown) => { const e = m.get(r.cardNumber) ?? { cardNumber: r.cardNumber, label: r.cardLabel, count: 0 }; e.count += 1; m.set(r.cardNumber, e); };
    if (!card) bump(unknown); else if (!card.current_holder_id) bump(noHolder);
  }
  return {
    periodFrom: from, periodTo: to, rowsTotal: parsed.rows.length, newRows, knownKeys,
    unknownCards: [...unknown.values()], cardsWithoutHolder: [...noHolder.values()],
    newStations: [...stations], byProduct: [...products].map(([product, count]) => ({ product, count })), errors: parsed.errors,
  };
}
```

- [ ] **Step 4: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/import-plan.test.ts`
Expected: PASS.

- [ ] **Step 5: Действия**

```ts
// src/lib/actions/fuel-statements.ts — выписка провайдера: предпросмотр, загрузка, откат, пересчёт.
// Гард: модуль 'fuel', запись. Файл — в бакет imports (fuel-statements/<org>/<id>.<ext>).
"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { parseStatement, splitStation, StatementFormatError, STATEMENT_PROVIDERS, type StatementProvider } from "@/lib/fuel-audit/providers";
import { planImport, type ImportPlan } from "@/lib/fuel-audit/import-plan";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import type { FuelCardStatus } from "@/types/database";

const MAX_BYTES = 10 * 1024 * 1024;

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

function providerOf(form: FormData): StatementProvider {
  const p = String(form.get("provider") ?? "hoyer");
  if (!STATEMENT_PROVIDERS.includes(p as StatementProvider)) throw new ActionError("fuelStatementProviderUnknown");
  return p as StatementProvider;
}

async function readFile(form: FormData): Promise<{ name: string; buffer: Buffer; sha: string }> {
  const file = form.get("file");
  if (!(file instanceof File)) throw new ActionError("fuelStatementNoFile");
  if (file.size > MAX_BYTES) throw new ActionError("fuelStatementTooBig");
  const buffer = Buffer.from(await file.arrayBuffer());
  return { name: file.name, buffer, sha: createHash("sha256").update(buffer).digest("hex") };
}

async function buildPlan(orgId: string, provider: StatementProvider, buffer: Buffer): Promise<ImportPlan> {
  const supabase = await createClient();
  const parsed = await parseStatement(provider, buffer);
  const [keys, cards, stations] = await Promise.all([
    readAll<{ tx_key: string }>((from, to) => supabase.from("fuel_transactions").select("tx_key").eq("organization_id", orgId).eq("provider", provider).order("id").range(from, to)),
    readAll<{ card_number: string; status: FuelCardStatus; current_holder_id: string | null }>((from, to) => supabase.from("fuel_cards").select("card_number, status, current_holder_id").eq("organization_id", orgId).order("id").range(from, to)),
    readAll<{ name_raw: string }>((from, to) => supabase.from("fuel_stations").select("name_raw").eq("organization_id", orgId).eq("provider", provider).order("id").range(from, to)),
  ]);
  return planImport(parsed, new Set(keys.data.map((k) => k.tx_key)), cards.data, new Set(stations.data.map((s) => s.name_raw)));
}

export async function previewStatement(form: FormData) {
  const session = await requireFuelEdit();
  const provider = providerOf(form);
  const { buffer, sha } = await readFile(form);
  try {
    const supabase = await createClient();
    const { data: dup } = await supabase.from("fuel_statements").select("id").eq("organization_id", session.organization.id).eq("file_sha256", sha).maybeSingle();
    if (dup) return { ok: false as const, error: "fuelStatementAlreadyLoaded" };
    const { newRows, ...plan } = await buildPlan(session.organization.id, provider, buffer);
    return { ok: true as const, plan: { ...plan, fileSha256: sha } };
  } catch (e) {
    if (e instanceof StatementFormatError) return { ok: false as const, error: "fuelStatementFormat", expected: e.expected, got: e.got };
    throw e;
  }
}

export async function importStatement(form: FormData, stationShortNames: Record<string, string>) {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  const provider = providerOf(form);
  const { name, buffer, sha } = await readFile(form);
  const supabase = await createClient();
  let plan: ImportPlan;
  try { plan = await buildPlan(orgId, provider, buffer); } catch (e) {
    if (e instanceof StatementFormatError) return { ok: false as const, error: "fuelStatementFormat" };
    throw e;
  }
  if (plan.rowsTotal === 0) return { ok: false as const, error: "fuelStatementEmpty" };

  // Станции: новые заводим (короткое имя из формы, если дали).
  const stationIds = new Map<string, string>();
  const { data: existing } = await readAll<{ id: string; name_raw: string }>((from, to) => supabase.from("fuel_stations").select("id, name_raw").eq("organization_id", orgId).eq("provider", provider).order("id").range(from, to));
  for (const s of existing) stationIds.set(s.name_raw, s.id);
  for (const raw of plan.newStations) {
    const parts = splitStation(raw);
    const { data, error } = await supabase.from("fuel_stations").insert({
      organization_id: orgId, provider, name_raw: raw, short_name: (stationShortNames[raw] ?? "").trim().slice(0, 40),
      address: parts.address, postal_code: parts.postalCode, city: parts.city, is_partner: parts.isPartner,
    }).select("id").single();
    if (error) return { ok: false as const, error: error.message };
    stationIds.set(raw, data.id);
  }

  const { data: st, error: stErr } = await supabase.from("fuel_statements").insert({
    organization_id: orgId, provider, file_name: name.slice(0, 120), file_sha256: sha,
    period_from: plan.periodFrom, period_to: plan.periodTo,
    rows_total: plan.rowsTotal, rows_new: plan.newRows.length, rows_known: plan.knownKeys.length, uploaded_by: session.user.id,
  }).select("id").single();
  if (stErr) {
    await trackAction(session, "importFuelStatement", errorResult(stErr.code));
    return { ok: false as const, error: stErr.code === "23505" ? "fuelStatementAlreadyLoaded" : stErr.message };
  }

  // Разнородных колонок нет — одна пакетная вставка безопасна (все ключи заданы у каждой строки).
  const tz = session.organization.timezone;
  const rows = plan.newRows.map((r) => ({
    organization_id: orgId, statement_id: st.id, provider, card_number_raw: r.cardNumber, card_label_raw: r.cardLabel,
    occurred_local: r.occurredLocal, occurred_at: localToUtcIso(r.occurredLocal, tz), liters: r.liters, product: r.product, product_raw: r.productRaw,
    pump_amount_gross: r.pumpAmountGross, station_id: stationIds.get(r.stationRaw)!,
  }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("fuel_transactions").insert(rows.slice(i, i + 200));
    if (error) {
      await supabase.rpc("delete_fuel_statement", { p_statement: st.id });
      await trackAction(session, "importFuelStatement", errorResult(error.code));
      return { ok: false as const, error: error.message };
    }
  }

  // Файл в архив; провал архива не откатывает импорт — путь остаётся пустым, список выписок это покажет.
  const ext = name.toLowerCase().endsWith(".xlsx") ? "xlsx" : "bin";
  const path = `fuel-statements/${orgId}/${st.id}.${ext}`;
  const { error: upErr } = await supabase.storage.from("imports").upload(path, buffer, { contentType: "application/octet-stream", upsert: false });
  if (!upErr) await supabase.from("fuel_statements").update({ archive_path: path }).eq("id", st.id).eq("organization_id", orgId);

  await recomputeTransactions(orgId, tz);
  await trackAction(session, "importFuelStatement", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true as const, statementId: st.id as string, rowsNew: plan.newRows.length, rowsKnown: plan.knownKeys.length };
}

export async function deleteStatement(id: string) {
  const session = await requireFuelEdit();
  const supabase = await createClient();
  const { data: st } = await supabase.from("fuel_statements").select("id, archive_path").eq("id", id).eq("organization_id", session.organization.id).maybeSingle();
  if (!st) return { ok: false, error: "notFound" };
  const { data, error } = await supabase.rpc("delete_fuel_statement", { p_statement: id });
  if (error) return { ok: false, error: error.message.includes("statement_too_old") ? "fuelStatementTooOld" : error.message };
  if (st.archive_path) await supabase.storage.from("imports").remove([st.archive_path]);
  await trackAction(session, "deleteFuelStatement", "ok");
  revalidatePath("/fuel", "layout");
  return { ok: true, deleted: data as number };
}

export async function recomputeAll() {
  const session = await requireFuelEdit();
  const { updated } = await recomputeTransactions(session.organization.id, session.organization.timezone);
  revalidatePath("/fuel", "layout");
  return { ok: true, updated };
}
```

- [ ] **Step 6: Типы, коммит**

Run: `npx tsc --noEmit`
```bash
git add src/lib/fuel-audit/import-plan.ts src/lib/fuel-audit/import-plan.test.ts src/lib/actions/fuel-statements.ts
git commit -m "feat(fuel-audit): предпросмотр и загрузка выписки, откат, пересчёт"
```

---

### Task 9: Действия: цены, итоги счёта, станции, ручная привязка, аннулирование, метка карты

**Files:**
- Create: `src/lib/actions/fuel-prices.ts`, `src/lib/actions/fuel-transactions.ts`
- Modify: `src/lib/actions/cards.ts` (`CardInput.label`, `issued` при заведении с держателем; `replace_fuel_card` переносит метку — проверить функцию 124 и при необходимости добавить `update fuel_cards set label` в action замены после rpc)

**Interfaces:**
- Produces:
```ts
// fuel-prices.ts
export type PriceInput = { provider: string; product: FuelProduct; validFrom: string; validTo: string; stationId: string | null; netPrice: number; note?: string };
export async function savePrice(id: string | null, input: PriceInput): Promise<{ ok: boolean; error?: string }>;
export async function deletePrice(id: string): Promise<{ ok: boolean; error?: string }>;
export async function saveInvoice(input: { provider: string; periodFrom: string; periodTo: string; invoiceNo?: string; netTotal: number; grossTotal?: number | null; note?: string }): Promise<{ ok: boolean; error?: string }>;
// fuel-transactions.ts
export async function setStationShortName(id: string, shortName: string): Promise<{ ok: boolean; error?: string }>;
export async function overrideVehicle(txId: string, vehicleId: string | null, note: string): Promise<{ ok: boolean; error?: string }>;
export async function voidTransaction(txId: string, reason: string): Promise<{ ok: boolean; error?: string }>;
```

- [ ] **Step 1: fuel-prices.ts**

```ts
// src/lib/actions/fuel-prices.ts — договорные цены по периодам счёта и итоги счёта провайдера.
// После сохранения цены — пересчёт нетто заправок (recomputeTransactions).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { assertOwned } from "./ownership";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";
import type { FuelProduct } from "@/types/database";

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export type PriceInput = { provider: string; product: FuelProduct; validFrom: string; validTo: string; stationId: string | null; netPrice: number; note?: string };

export async function savePrice(id: string | null, input: PriceInput) {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (!ISO.test(input.validFrom) || !ISO.test(input.validTo) || input.validFrom > input.validTo) return { ok: false, error: "fuelPriceBadPeriod" };
  if (!(input.netPrice > 0) || input.netPrice > 20) return { ok: false, error: "fuelPriceBadValue" };
  const supabase = await createClient();
  await assertOwned(supabase, "fuel_stations", input.stationId, orgId);
  const row = {
    organization_id: orgId, provider: input.provider.trim().toLowerCase() || "hoyer", product: input.product,
    valid_from: input.validFrom, valid_to: input.validTo, station_id: input.stationId, net_price: Math.round(input.netPrice * 10000) / 10000,
    note: input.note?.trim() ?? "", created_by: session.user.id,
  };
  const q = id
    ? supabase.from("fuel_prices").update(row).eq("id", id).eq("organization_id", orgId).select("id")
    : supabase.from("fuel_prices").insert(row).select("id");
  const { data, error } = await q;
  if (error) return { ok: false, error: error.code === "23P01" ? "fuelPriceOverlap" : error.message };
  if (!data?.length) return { ok: false, error: "notFound" };
  await recomputeTransactions(orgId, session.organization.timezone);
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export async function deletePrice(id: string) {
  const session = await requireFuelEdit();
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_prices").delete().eq("id", id).eq("organization_id", session.organization.id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "notFound" };
  await recomputeTransactions(session.organization.id, session.organization.timezone);
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export async function saveInvoice(input: { provider: string; periodFrom: string; periodTo: string; invoiceNo?: string; netTotal: number; grossTotal?: number | null; note?: string }) {
  const session = await requireFuelEdit();
  if (!ISO.test(input.periodFrom) || !ISO.test(input.periodTo) || input.periodFrom > input.periodTo) return { ok: false, error: "fuelPriceBadPeriod" };
  if (!Number.isFinite(input.netTotal) || input.netTotal < 0) return { ok: false, error: "fuelInvoiceBadValue" };
  const supabase = await createClient();
  const { error } = await supabase.from("fuel_invoices").upsert({
    organization_id: session.organization.id, provider: input.provider.trim().toLowerCase() || "hoyer",
    period_from: input.periodFrom, period_to: input.periodTo, invoice_no: input.invoiceNo?.trim() ?? "",
    net_total: Math.round(input.netTotal * 100) / 100, gross_total: input.grossTotal == null ? null : Math.round(input.grossTotal * 100) / 100,
    note: input.note?.trim() ?? "", created_by: session.user.id,
  }, { onConflict: "organization_id,provider,period_from,period_to" });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
```

- [ ] **Step 2: fuel-transactions.ts**

```ts
// src/lib/actions/fuel-transactions.ts — точечные правки заправки: ручная привязка к машине,
// аннулирование, короткое имя станции. Строка выписки неизменяема (страж 151); здесь только
// производные поля. Ручная привязка и аннулирование — в audit_log.
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertOwned } from "./ownership";
import { recomputeTransactions } from "@/lib/fuel-audit/recompute-server";

async function requireFuelEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) throw new ActionError("Forbidden");
  return session;
}

export async function setStationShortName(id: string, shortName: string) {
  const session = await requireFuelEdit();
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_stations").update({ short_name: shortName.trim().slice(0, 40) })
    .eq("id", id).eq("organization_id", session.organization.id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "notFound" };
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export async function overrideVehicle(txId: string, vehicleId: string | null, note: string) {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (vehicleId && !note.trim()) return { ok: false, error: "fuelOverrideNoteRequired" };
  const supabase = await createClient();
  await assertOwned(supabase, "vehicles", vehicleId, orgId);
  const { data: before } = await supabase.from("fuel_transactions").select("id, vehicle_id, vehicle_override_id").eq("id", txId).eq("organization_id", orgId).maybeSingle();
  if (!before) return { ok: false, error: "notFound" };
  const { data, error } = await supabase.from("fuel_transactions").update({
    vehicle_override_id: vehicleId, override_note: vehicleId ? note.trim().slice(0, 300) : "",
    override_by: vehicleId ? session.user.id : null, override_at: vehicleId ? new Date().toISOString() : null,
  }).eq("id", txId).eq("organization_id", orgId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "notFound" };
  await recordAuditEvent({ organizationId: orgId, actorId: session.user.id, entityType: "fuel_transaction", entityId: txId, action: vehicleId ? "vehicle_overridden" : "vehicle_override_cleared", payload: { from: before.vehicle_override_id ?? before.vehicle_id, to: vehicleId, note } });
  await recomputeTransactions(orgId, session.organization.timezone, { ids: [txId] });
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

export async function voidTransaction(txId: string, reason: string) {
  const session = await requireFuelEdit();
  const orgId = session.organization.id;
  if (!reason.trim()) return { ok: false, error: "fuelVoidReasonRequired" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_transactions").update({ voided_at: new Date().toISOString(), voided_by: session.user.id, void_reason: reason.trim().slice(0, 300) })
    .eq("id", txId).eq("organization_id", orgId).is("voided_at", null).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "fuelAlreadyVoided" };
  await recordAuditEvent({ organizationId: orgId, actorId: session.user.id, entityType: "fuel_transaction", entityId: txId, action: "voided", payload: { reason } });
  revalidatePath("/fuel", "layout");
  return { ok: true };
}
```

Сигнатуру `recordAuditEvent`/`AuditEventInput` сверить с `src/lib/audit/event.ts` и подстроить имена полей (`organizationId`/`organization_id` и т.п.) под реальный тип — не менять сам `event.ts`.

- [ ] **Step 3: cards.ts — метка и issued при заведении**

В `CardInput` добавить `label?: string; holderId?: string | null`. В `addCard`: писать `label: (input.label ?? "").trim().slice(0, 40)`, `current_holder_id: input.holderId ?? null`; если `holderId` задан — после вставки карты вставить в `fuel_card_handovers` `{ organization_id, card_id, action: "issued", employee_id: holderId, occurred_on: todayIn(session.organization.timezone), note: "", recorded_by: session.user.id }` (`assertOwned(supabase, "employees", holderId, orgId)` до вставки). В `updateCard` — `label`. Ошибка `23505` на индексе `fuel_cards_label_active_uq` → `{ ok: false, error: "cardLabelTaken" }`, на `fuel_cards_number_active_uq` → `"cardNumberTaken"` (различать по `error.message.includes("label")`).
После `replaceCard` (существующий action замены через `replace_fuel_card`): `update fuel_cards set label = <label старой> where id = new` и `label = ''` у старой — в одной последовательности после rpc.

- [ ] **Step 4: Типы, коммит**

Run: `npx tsc --noEmit`
```bash
git add src/lib/actions/fuel-prices.ts src/lib/actions/fuel-transactions.ts src/lib/actions/cards.ts
git commit -m "feat(fuel-audit): цены, итоги счёта, ручная привязка, аннулирование, метка карты"
```

---

### Task 10: Экран загрузки выписки

**Files:**
- Create: `src/app/(app)/fuel/transactions/import/page.tsx`, `src/components/fuel-audit/statement-import.tsx`
- i18n: ключи ниже

**Interfaces:**
- Consumes: `previewStatement`, `importStatement`.

- [ ] **Step 1: Ключи i18n** (каждый — `npm run i18n:add -- …`; `ro/en/tr/pl` перевести самому)

| key | de | ru |
|---|---|---|
| fuelStatementsTitle | Abrechnungen | Выписки |
| fuelStatementUpload | Abrechnung hochladen | Загрузить выписку |
| fuelStatementUploadHint | Excel-Export aus dem Hoyer-Portal (Umsatzliste). Bekannte Zeilen werden übersprungen. | Excel из портала Hoyer (Umsatzliste). Знакомые строки пропускаются. |
| fuelStatementPreview | Prüfen | Проверить |
| fuelStatementImport | Laden | Загрузить |
| fuelStatementRowsNew | Neue Zeilen | Новых строк |
| fuelStatementRowsKnown | Schon geladen | Уже загружено |
| fuelStatementPeriod | Zeitraum in der Datei | Период в файле |
| fuelStatementUnknownCards | Unbekannte Karten | Незнакомые карты |
| fuelStatementCardsNoHolder | Karten ohne Inhaber | Карты без держателя |
| fuelStatementNewStations | Neue Tankstellen | Новые станции |
| fuelStatementByProduct | Nach Produkt | По продуктам |
| fuelStatementErrors | Zeilen mit Fehler | Строк с ошибкой |
| fuelStatementCreateCard | Karte anlegen | Завести карту |
| fuelStatementShortName | Kurzname | Короткое имя |
| fuelStatementDone | Geladen: {new} neu, {known} bekannt | Загружено: {new} новых, {known} знакомых |
| fuelStatementFormat | Falsches Format. Erwartet: {expected} | Неверный формат. Ожидались колонки: {expected} |
| fuelStatementAlreadyLoaded | Diese Datei wurde schon geladen | Этот файл уже загружен |
| fuelStatementEmpty | Keine Zeilen in der Datei | В файле нет строк |
| fuelStatementTooBig | Datei größer als 10 MB | Файл больше 10 МБ |
| fuelStatementNoFile | Datei wählen | Выбери файл |
| fuelStatementTooOld | Älter als 30 Tage — Abrechnung bleibt, Zeilen einzeln stornieren | Старше 30 дней — выписка остаётся, строки аннулируй по одной |
| fuelStatementProviderUnknown | Anbieter unbekannt | Провайдер неизвестен |
| fuelStatementDelete | Abrechnung löschen | Удалить выписку |
| fuelStatementDeleteHint | Entfernt nur die Zeilen, die diese Datei neu gebracht hat. 30 Tage. | Удалит только строки, которые принесла эта выписка. 30 дней. |

- [ ] **Step 2: Компонент**

```tsx
// src/components/fuel-audit/statement-import.tsx — загрузка выписки в два шага: проверить → загрузить.
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { previewStatement, importStatement } from "@/lib/actions/fuel-statements";
import { Button } from "@/components/ui/button";
import { productLabelKey } from "@/lib/fuel-audit/labels";

type Plan = Extract<Awaited<ReturnType<typeof previewStatement>>, { ok: true }>["plan"];

export function StatementImport({ createCardHref }: { createCardHref: (cardNumber: string, label: string) => string }) {
  const t = useT();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [shortNames, setShortNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ new: number; known: number } | null>(null);
  const [pending, start] = useTransition();

  const form = () => { const f = new FormData(); if (file) f.set("file", file); f.set("provider", "hoyer"); return f; };

  function preview() {
    setError(null); setPlan(null);
    start(async () => {
      try {
        const r = await previewStatement(form());
        if (!r.ok) return setError(r.error === "fuelStatementFormat" ? t("fuelStatementFormat", { expected: (r.expected ?? []).join(", ") }) : t(r.error));
        setPlan(r.plan);
      } catch (e) { setError(t(errorCode(e))); }
    });
  }
  function load() {
    start(async () => {
      try {
        const r = await importStatement(form(), shortNames);
        if (!r.ok) return setError(t(r.error));
        setDone({ new: r.rowsNew, known: r.rowsKnown }); setPlan(null); router.refresh();
      } catch (e) { setError(t(errorCode(e))); }
    });
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("fuelStatementUploadHint")}</p>
      <input id="fuel-statement-file" type="file" accept=".xlsx" className="block text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPlan(null); setDone(null); }} />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {done && <p className="rounded-xl bg-success/10 p-3 text-sm">{t("fuelStatementDone", { new: String(done.new), known: String(done.known) })}</p>}
      {!plan && <Button onClick={preview} disabled={!file || pending}>{t("fuelStatementPreview")}</Button>}
      {plan && (
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted-foreground">{t("fuelStatementPeriod")}</dt><dd className="tabular-nums">{plan.periodFrom} – {plan.periodTo}</dd>
            <dt className="text-muted-foreground">{t("fuelStatementRowsNew")}</dt><dd className="tabular-nums font-semibold">{plan.rowsTotal - plan.knownKeys.length}</dd>
            <dt className="text-muted-foreground">{t("fuelStatementRowsKnown")}</dt><dd className="tabular-nums">{plan.knownKeys.length}</dd>
            <dt className="text-muted-foreground">{t("fuelStatementByProduct")}</dt><dd className="tabular-nums">{plan.byProduct.map((b) => `${t(productLabelKey(b.product))} ${b.count}`).join(" · ")}</dd>
            <dt className="text-muted-foreground">{t("fuelStatementErrors")}</dt><dd className="tabular-nums">{plan.errors.length}</dd>
          </dl>
          {plan.unknownCards.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">{t("fuelStatementUnknownCards")} · {plan.unknownCards.length}</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {plan.unknownCards.map((c) => (
                  <li key={c.cardNumber} className="flex items-center justify-between gap-2">
                    <span className="tabular-nums">{c.cardNumber} · {c.label} · {c.count}</span>
                    <a className="text-accent underline" href={createCardHref(c.cardNumber, c.label)} target="_blank" rel="noreferrer">{t("fuelStatementCreateCard")}</a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {plan.cardsWithoutHolder.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">{t("fuelStatementCardsNoHolder")} · {plan.cardsWithoutHolder.length}</h3>
              <ul className="mt-1 text-sm">{plan.cardsWithoutHolder.map((c) => <li key={c.cardNumber} className="tabular-nums">{c.cardNumber} · {c.label} · {c.count}</li>)}</ul>
            </section>
          )}
          {plan.newStations.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">{t("fuelStatementNewStations")} · {plan.newStations.length}</h3>
              <ul className="mt-1 space-y-2 text-sm">
                {plan.newStations.map((s) => (
                  <li key={s} className="grid gap-1">
                    <span className="text-muted-foreground">{s}</span>
                    <input id={`short-${s}`} className="rounded-lg border px-2 py-1 text-sm" placeholder={t("fuelStatementShortName")} value={shortNames[s] ?? ""} onChange={(e) => setShortNames({ ...shortNames, [s]: e.target.value })} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="flex gap-2">
            <Button onClick={load} disabled={pending || plan.rowsTotal - plan.knownKeys.length === 0}>{t("fuelStatementImport")}</Button>
            <Button variant="secondary" onClick={() => setPlan(null)} disabled={pending}>{t("cancel")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
```
Имена хуков/компонентов (`useT`, `Button`, `variant`) сверить с соседями в `src/components/personnel/employee-dismissal.tsx` и подстроить; ключ `cancel` уже есть в словаре (проверить `grep -n "cancel:" src/lib/i18n/messages.ts`). Интерполяция `{new}` — через существующий `interpolate` (см. `src/lib/i18n/interpolate.ts`, как используют соседи).

- [ ] **Step 3: Страница**

```tsx
// src/app/(app)/fuel/transactions/import/page.tsx
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, canEditModule, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { StatementImport } from "@/components/fuel-audit/statement-import";

export default async function FuelStatementImportPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  if (!canEditModule(session, "fuel")) redirect("/fuel/transactions");
  const locale = resolveLocale(session.profile?.locale);
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">{t(locale, "fuelStatementUpload")}</h1>
      <StatementImport createCardHref={(n, l) => `/cards/registry?new=1&number=${encodeURIComponent(n)}&label=${encodeURIComponent(l)}`} />
    </div>
  );
}
```
Форма карты в `/cards/registry` должна читать `?new=1&number=&label=` и предзаполнять поля — добавить в существующую клиентскую форму карты (найти её в `src/components/cards/`), это три строки `useSearchParams`.

- [ ] **Step 4: Проверка глазами**

`npm run build && PORT=3100 npm run start` → войти `eval@kepwise.local / kepwise-demo` → `/fuel/transactions/import` → загрузить синтетический xlsx (сделать `node`-скриптом из теста Task 3 с 5 строками, 2 карты сида + 1 незнакомая) → предпросмотр показывает числа, «Завести карту» ведёт в форму с номером, короткое имя станции сохраняется → «Загрузить» → сообщение. Повторная загрузка того же файла → «уже загружен». Проверить в 390 px. Скриншоты и временный файл убрать.

- [ ] **Step 5: Коммит**

```bash
git add src/app/\(app\)/fuel/transactions/import/page.tsx src/components/fuel-audit/statement-import.tsx src/lib/i18n/messages.ts src/components/cards
git commit -m "feat(fuel-audit): экран загрузки выписки с предпросмотром"
```

---

### Task 11: Экран «Заправки» с периодом, итогами, карточкой и сверкой

**Files:**
- Create: `src/app/(app)/fuel/transactions/page.tsx`, `src/app/(app)/fuel/transactions/[id]/page.tsx`, `src/components/fuel-audit/period-picker.tsx`, `src/components/fuel-audit/transaction-list.tsx`, `src/components/fuel-audit/transaction-actions.tsx`, `src/components/fuel-audit/invoice-form.tsx`

**Interfaces:**
- Consumes: `periodFromSearch`, `getTransactions`, `getTransactionCard`, `getInvoice`, `summarize`, `reconcile`, `overrideVehicle`, `voidTransaction`, `saveInvoice`, `recomputeAll`.

- [ ] **Step 1: Ключи i18n**

| key | de | ru |
|---|---|---|
| fuelTransactionsTitle | Tankungen | Заправки |
| fuelPeriodInvoice1 | Rechnung 1.–15. | Счёт 1–15 |
| fuelPeriodInvoice2 | Rechnung 16.–Ende | Счёт 16–конец |
| fuelPeriodMonth | Monat | Месяц |
| fuelPeriodQuarter | Quartal | Квартал |
| fuelPeriodYear | Jahr | Год |
| fuelPeriodCustom | Zeitraum | Свой период |
| fuelTotalByProduct | Menge nach Produkt | Объём по продуктам |
| fuelTotalNet | Netto laut Vertrag | Нетто по договору |
| fuelTotalGrossPump | Brutto laut Säule | Брутто по колонке |
| fuelTotalCount | Tankungen | Заправок |
| fuelTotalStations | Tankstellen | Станций |
| fuelUnpriced | Ohne Preis | Без цены |
| fuelUnresolved | Ohne Zuordnung | Без привязки |
| fuelFilterAll | Alle | Все |
| fuelFilterUnresolved | Ohne Zuordnung | Без привязки |
| fuelFilterProduct | Produkt | Продукт |
| fuelFilterVoided | Storniert | Аннулированные |
| fuelNoPrice | kein Preis | нет цены |
| fuelResolutionNoCard | Karte unbekannt | карта неизвестна |
| fuelResolutionNoHolder | Inhaber unbekannt | держатель неизвестен |
| fuelResolutionNoVehicle | Fahrzeug unbekannt | машина неизвестна |
| fuelResolutionOverride | manuell zugeordnet | привязано вручную |
| fuelEmptyTransactions | Noch keine Tankungen. Lade die erste Abrechnung. | Заправок пока нет. Загрузи первую выписку. |
| fuelRecompute | Neu zuordnen | Пересчитать |
| fuelRecomputeDone | Aktualisiert: {n} | Обновлено: {n} |
| fuelTxCardTitle | Tankung | Заправка |
| fuelTxNeighbours | Nachbarn derselben Karte | Соседние заправки той же карты |
| fuelTxHandoverOnDay | An diesem Tag wurde die Karte übergeben | В этот день карта передана |
| fuelTxOverride | Fahrzeug zuordnen | Привязать к машине |
| fuelTxOverrideClear | Zuordnung aufheben | Снять ручную привязку |
| fuelTxVoid | Stornieren | Аннулировать |
| fuelTxVoidHint | Die Zeile bleibt sichtbar, zählt aber nicht mehr. Rückgängig geht nicht. | Строка останется видна, но перестанет считаться. Отменить нельзя. |
| fuelOverrideNoteRequired | Begründung eingeben | Укажи причину |
| fuelVoidReasonRequired | Grund eingeben | Укажи причину |
| fuelAlreadyVoided | Schon storniert | Уже аннулирована |
| fuelReconcileTitle | Abgleich mit der Rechnung | Сверка со счётом |
| fuelInvoiceNet | Rechnung netto | Счёт нетто |
| fuelInvoiceGross | Rechnung brutto | Счёт брутто |
| fuelInvoiceNo | Rechnungsnummer | Номер счёта |
| fuelReconcileDiff | Unsere Zeilen − Rechnung | Наши строки − счёт |
| fuelReconcileNoInvoice | Rechnungssumme eintragen — dann siehst du die Differenz. | Внеси сумму счёта — увидишь расхождение. |
| fuelInvoiceBadValue | Betrag prüfen | Проверь сумму |

- [ ] **Step 2: Страница списка**

```tsx
// src/app/(app)/fuel/transactions/page.tsx — «Заправки»: период, итоги, сверка, список.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, canEditModule, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn, formatNumber } from "@/lib/i18n/datetime";
import { periodFromSearch } from "@/lib/fuel-audit/period";
import { getTransactions, getInvoice } from "@/lib/fuel-audit/query";
import { reconcile, summarize } from "@/lib/fuel-audit/totals";
import { PeriodPicker } from "@/components/fuel-audit/period-picker";
import { TransactionList } from "@/components/fuel-audit/transaction-list";
import { InvoiceForm } from "@/components/fuel-audit/invoice-form";
import { RecomputeButton } from "@/components/fuel-audit/transaction-actions";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import type { FuelProduct } from "@/types/database";

export default async function FuelTransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const params = await searchParams;
  const period = periodFromSearch(params, todayIn(session.organization.timezone));
  const filter = params.filter ?? "all";
  const canEdit = canEditModule(session, "fuel");
  const isInvoicePreset = period.preset === "invoice_1_15" || period.preset === "invoice_16_end";
  const [rows, invoice] = await Promise.all([
    getTransactions(session.organization.id, period),
    isInvoicePreset ? getInvoice(session.organization.id, "hoyer", period.from, period.to) : Promise.resolve(null),
  ]);
  const totals = summarize(rows);
  const rec = reconcile(totals, invoice);
  const filtered = rows.filter((r) =>
    filter === "unresolved" ? r.resolution !== "resolved" && r.resolution !== "override" && !r.voided_at
    : filter.startsWith("product:") ? r.product === filter.slice(8) && !r.voided_at
    : filter === "voided" ? !!r.voided_at
    : !r.voided_at);

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "fuelTransactionsTitle")}</h1>
        <div className="flex gap-2">
          {canEdit && <RecomputeButton />}
          {canEdit && <Link href="/fuel/transactions/import" className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground">{t(locale, "fuelStatementUpload")}</Link>}
        </div>
      </div>
      <PeriodPicker period={period} />
      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ["fuelTotalCount", String(totals.count)],
          ["fuelTotalNet", `${formatNumber(totals.netAmount, locale, 2)} €`],
          ["fuelTotalStations", String(totals.stations)],
          ["fuelTotalGrossPump", `${formatNumber(totals.grossPump, locale, 2)} €`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl bg-card p-3 shadow-sm"><p className="text-xs text-muted-foreground">{t(locale, k)}</p><p className="text-lg font-semibold tabular-nums">{v}</p></div>
        ))}
      </section>
      {totals.byProduct.length > 0 && (
        <section className="flex flex-wrap gap-2" aria-label={t(locale, "fuelTotalByProduct")}>
          {totals.byProduct.map((b) => (
            <span key={b.product} className="rounded-xl bg-card px-3 py-2 text-sm shadow-sm tabular-nums">
              {t(locale, productLabelKey(b.product))}: <b>{formatNumber(b.liters, locale, 1)} {t(locale, productUnitKey(b.product))}</b> · {formatNumber(b.netAmount, locale, 2)} €
            </span>
          ))}
        </section>
      )}
      {(totals.unpriced > 0 || totals.unresolved > 0) && (
        <p className="text-sm text-muted-foreground">
          {totals.unpriced > 0 && <span className="mr-3">{t(locale, "fuelUnpriced")}: {totals.unpriced}</span>}
          {totals.unresolved > 0 && <span className="mr-3">{t(locale, "fuelUnresolved")}: {totals.unresolved}</span>}
        </p>
      )}
      {isInvoicePreset && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold">{t(locale, "fuelReconcileTitle")} · {period.from} – {period.to}</h2>
          {rec.netDiff === null
            ? <p className="mt-1 text-sm text-muted-foreground">{t(locale, "fuelReconcileNoInvoice")}</p>
            : <p className={`mt-1 text-lg font-semibold tabular-nums ${Math.abs(rec.netDiff) >= 1 ? "text-danger" : "text-success"}`}>{rec.netDiff > 0 ? "+" : ""}{formatNumber(rec.netDiff, locale, 2)} €</p>}
          {canEdit && <InvoiceForm provider="hoyer" periodFrom={period.from} periodTo={period.to} invoice={invoice} />}
        </section>
      )}
      <nav className="flex flex-wrap gap-2 text-sm">
        {(["all", "unresolved", ...totals.byProduct.map((b) => `product:${b.product}`), "voided"]).map((f) => (
          <Link key={f} href={`?preset=${period.preset}&anchor=${period.from}&from=${period.from}&to=${period.to}&filter=${f}`}
            className={`rounded-full px-3 py-1 ${filter === f ? "bg-accent text-accent-foreground" : "bg-card"}`}>
            {f.startsWith("product:") ? t(locale, productLabelKey(f.slice(8) as FuelProduct)) : t(locale, f === "all" ? "fuelFilterAll" : f === "unresolved" ? "fuelFilterUnresolved" : "fuelFilterVoided")}
          </Link>
        ))}
      </nav>
      {rows.length === 0
        ? <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">{t(locale, "fuelEmptyTransactions")}</p>
        : <TransactionList rows={filtered} locale={locale} tz={session.organization.timezone} />}
    </div>
  );
}
```

`PeriodPicker` — клиентский компонент: чипы пресетов + `<input type="date">` якоря (для счёта/месяца/квартала/года) или пара дат для «свой»; меняет URL через `router.replace`. `TransactionList` — серверный список: строка = дата/время (`formatDateTime(r.occurred_at, tz, locale)`), литры, нетто или чип «нет цены», метка карты, водитель, машина (`fleet_number`), станция (`short_name || name_raw`), чип резолюции для непривязанных; аннулированные — `opacity-60 line-through`; вся строка — `Link` на `/fuel/transactions/[id]`. `InvoiceForm` — поля нетто, брутто, номер счёта → `saveInvoice`. `RecomputeButton` → `recomputeAll` и тост `fuelRecomputeDone`.

- [ ] **Step 3: Карточка заправки**

`src/app/(app)/fuel/transactions/[id]/page.tsx`: гард как у списка; `getTransactionCard` → `notFound()` если null; блоки: шапка (дата, литры, продукт, станция полная, брутто по колонке, нетто и цена с периодом или «нет цены»), привязка (карта + метка, водитель, машина, резолюция; чип `fuelTxHandoverOnDay`), соседи (`neighbours` — тот же `TransactionList`), действия (`canEdit` и не аннулирована): `TransactionActions` (клиент) с формами «Привязать к машине» (select машин организации — передать список `{id, fleet_number, plate_number}` из страницы, поле заметки, обязательна) и «Аннулировать» (поле причины, подтверждение). Аннулированная — плашка с причиной, кто, когда.

- [ ] **Step 4: Проверка глазами**

Прод-сборка, `eval@` (fuel: edit) и `petru@` (fuel: view): список за «счёт 16–конец» текущего месяца пуст с подсказкой; после импорта из Task 10 — строки, итоги, «без привязки» у незнакомой карты; сверка без счёта — подсказка; ввести сумму — расхождение красным/зелёным; карточка: соседи, «Привязать к машине» без заметки — ошибка текстом, с заметкой — резолюция «привязано вручную», «Аннулировать» — строка серая, итоги уменьшились; у `petru@` кнопок нет. 390 px и 1280 px. Убрать скриншоты.

- [ ] **Step 5: Коммит**

```bash
git add src/app/\(app\)/fuel/transactions src/components/fuel-audit src/lib/i18n/messages.ts
git commit -m "feat(fuel-audit): экран «Заправки» — период, итоги, сверка со счётом, карточка заправки"
```

---

### Task 12: Экраны «Цены» и «Выписки»

**Files:**
- Create: `src/app/(app)/fuel/prices/page.tsx`, `src/components/fuel-audit/price-form.tsx`, `src/app/(app)/fuel/transactions/statements/page.tsx`, `src/components/fuel-audit/statement-list.tsx`

- [ ] **Step 1: Ключи i18n**

| key | de | ru |
|---|---|---|
| fuelPricesTitle | Vertragspreise | Договорные цены |
| fuelPricesHint | Netto pro Liter laut Rechnung. Basis gilt für alle Tankstellen, Ausnahme nur für eine. | Нетто за литр по счёту. Базовая — для всех станций, исключение — для одной. |
| fuelPriceBase | Basis (alle Tankstellen) | Базовая (все станции) |
| fuelPriceStation | Tankstelle | Станция |
| fuelPriceNet | Netto €/l | Нетто €/л |
| fuelPriceFrom | Gültig ab | С |
| fuelPriceTo | Gültig bis | По |
| fuelPriceAdd | Preis hinzufügen | Добавить цену |
| fuelPriceOverlap | Überschneidet sich mit einem anderen Zeitraum | Пересекается с другим периодом |
| fuelPriceBadPeriod | Zeitraum prüfen | Проверь период |
| fuelPriceBadValue | Preis prüfen | Проверь цену |
| fuelPriceThisHalf | Diese Rechnungsperiode | Этот период счёта |
| fuelPriceNextHalf | Nächste Rechnungsperiode | Следующий период счёта |
| fuelEmptyPrices | Noch keine Preise. Ohne Preis bleibt das Netto leer. | Цен пока нет. Без цены нетто останется пустым. |
| fuelStationsTitle | Tankstellen | Станции |
| fuelStatementsEmpty | Noch keine Abrechnung geladen | Выписок пока нет |
| fuelStatementArchiveMissing | Datei nicht mehr im Archiv | Файла в архиве уже нет |

- [ ] **Step 2: Экран цен**

Страница: гард модуля; `getPrices`, `getStations`; таблица (на телефоне — карточки) по периодам: строка «Базовая» и исключения, столбцы с/по, станция (short_name или name_raw), нетто, кнопки «изменить»/«удалить» (edit). Форма `PriceForm` (клиент): продукт (дизель по умолчанию, select из 5), станция (select: «все» + станции), с/по с кнопками-подсказками `fuelPriceThisHalf`/`fuelPriceNextHalf` (считать `invoicePeriodFor(today)` и следующий период через `previousPeriod`-подобную логику: `addDays(to,1)` → `invoicePeriodFor`), нетто (`step=0.0001`), заметка → `savePrice`. Ошибки — текстом. Внизу блок «Станции»: список с полем короткого имени → `setStationShortName` (inline, сохранение по blur). Пусто — `fuelEmptyPrices`.

- [ ] **Step 3: Экран выписок**

`/fuel/transactions/statements`: `getStatements`; строка: файл, период, всего/новых/знакомых, кто и когда, «удалить» (edit, если `uploaded_at` моложе 30 дней; иначе подпись `fuelStatementTooOld`), у строки без `archive_path` — `fuelStatementArchiveMissing`. `StatementList` (клиент) вызывает `deleteStatement` с подтверждением и показывает число удалённых строк.

- [ ] **Step 4: Проверка глазами**

Прод-сборка: добавить базовую 1–15 и исключение для станции; вторую базовую с пересечением — ошибка «пересекается»; после сохранения цены на экране «Заправки» нетто появилось у строк периода; удалить выписку → строки исчезли, итоги пустые. 390 px.

- [ ] **Step 5: Коммит**

```bash
git add src/app/\(app\)/fuel/prices src/app/\(app\)/fuel/transactions/statements src/components/fuel-audit src/lib/i18n/messages.ts
git commit -m "feat(fuel-audit): экраны «Цены» и «Выписки»"
```

---

### Task 13: Хаб, справочник ассистента, карта QA, сторожа, полный прогон

**Files:**
- Modify: `src/app/(app)/cards/page.tsx` (ссылки хаба «Топливо»: Карты · Заправки · Цены · Учёт по машинам — порядок из спека § 7; Аудит/Аналитика/Обход появятся в своих фазах)
- Modify: `src/lib/assistant/app-guide.ts` (раздел «Топливо»: выписка Hoyer, заправки, привязка, цены, сверка, аннулирование, что не аудитируется — бензин/электро/AdBlue)
- Regenerate: `qa/map.json` (`npm run qa:map`)
- Modify (если сторож требует): `src/lib/qa/unbounded-select.test.ts` список исключений

- [ ] **Step 1: Хаб**

В `src/app/(app)/cards/page.tsx` добавить `HubLink` на `/fuel/transactions` (`fuelTransactionsTitle`, иконка `fuel`) сразу после реестра карт и `HubLink` на `/fuel/prices` (`fuelPricesTitle`, иконка `list`); существующая ссылка на `/fuel` (учёт по машинам) — последней. Ключ подписи для хаба уже есть (`fuel`), новых не нужно.

- [ ] **Step 2: Справочник ассистента**

В `src/lib/assistant/app-guide.ts` в разделе топлива описать: откуда берутся заправки (выписка Hoyer файлом, знакомые строки пропускаются), как заправка находит водителя и машину (карта → держатель по журналу передач на дату, передача действует с 00:00 дня → машина по истории закреплений), почему нетто может быть пустым (нет цены на дату — завести в «Цены»), что такое сверка со счётом, что аннулирование не отменяется, что бензин/электро/AdBlue видны в списке, но правил по ним нет и аудит ручной. Запустить `npx vitest run src/lib/assistant/app-guide.test.ts` — новые маршруты должны быть описаны.

- [ ] **Step 3: Карта QA и сторожа**

```bash
npm run qa:map && npm run qa:grants && npm run qa:rls && npm run qa:routes
```
Expected: новые таблицы с RLS, новые actions с гардом `getSessionContext`, маршруты `/fuel/transactions`, `/fuel/transactions/[id]`, `/fuel/transactions/import`, `/fuel/transactions/statements`, `/fuel/prices` в карте с модулем `fuel`.

- [ ] **Step 4: Полный прогон**

```bash
npm run test:run && npm run lint && npm run build
```
Expected: всё зелёное. Сторож `whats-new.test.ts` на этом этапе не трогаем: заметка «Что нового» пишется перед `/ship` (скилл `whats-new`), не в этом плане.

- [ ] **Step 5: Агенты-ревьюеры**

Запустить `security-guard` (на `src/lib/actions/fuel-*.ts`, `cards.ts`) и `integration-seams` (стыки: импорт ↔ пересчёт ↔ цены ↔ карточка; `cards.ts` issued ↔ резолвер; хаб). Находки уровня «баг» — исправить в этом плане, остальное — в заметки спека.

- [ ] **Step 6: Коммит**

```bash
git add src/app/\(app\)/cards/page.tsx src/lib/assistant/app-guide.ts qa/map.json src/lib/qa
git commit -m "feat(fuel-audit): хаб «Топливо», справочник ассистента, карта QA"
```

---

### Task 14: Отчёт «Заправки за период» в разделе «Отчёты»

Владелец попросил отчёт по топливу (спек § 4.5, фаза 6 — ранний минимальный вариант). Выгрузка Excel за период: лист заправок и лист итогов по продуктам. Доступ и журнал — как у существующей `/api/fuel/export` через `beginReportExport` (право `fuel` или «Отчёты»).

**Files:**
- Modify: `src/lib/fuel-audit/query.ts` — вынести `getTransactionsWith(db: ReportDb, orgId: string, period: Period)`; `getTransactions(orgId, period)` вызывает её с `await createClient()`
- Create: `src/lib/fuel-audit/export-rows.ts`, `src/lib/fuel-audit/export-rows.test.ts`
- Create: `src/app/api/fuel/transactions/export/route.ts`
- Modify: `src/lib/reports/registry.ts` — строка `fuel_transactions_export`
- Modify: `src/app/(app)/fuel/transactions/page.tsx` — пункт «Выгрузить в Excel» в `SectionMenu` с текущим периодом

**Interfaces:**
- Consumes: `periodFromSearch`, `summarize`, `productLabelKey`, `productUnitKey`, `TransactionListRow`, `beginReportExport` (`src/lib/reports/export-db-server.ts`: `beginReportExport(session, { module, report, details }) → { ok: true, orgId, db, reader } | { ok: false, response }`), `buildWorkbook({ sheets: SheetSpec[] })`, `xlsxResponse(buffer, fileName)`, `companyFileName(orgName, slug)`.
- Produces:
```ts
export type ExportLabels = { t: (key: string) => string; formatDateTime: (iso: string) => string };
export function transactionSheet(rows: TransactionListRow[], l: ExportLabels): { headers: string[]; rows: (string | number | null)[][] };
export function productTotalsSheet(totals: Totals, l: ExportLabels): { headers: string[]; rows: (string | number | null)[][] };
```

- [ ] **Step 1: Ключи i18n**

| key | de | ru |
|---|---|---|
| rptFuelTransactionsExport | Tankungen im Zeitraum | Заправки за период |
| rptFuelTransactionsExportDesc | Jede Tankung mit Karte, Fahrer, Fahrzeug, Tankstelle und Vertragspreis; Summen nach Produkt | Каждая заправка с картой, водителем, машиной, станцией и договорной ценой; итоги по продуктам |
| fuelExportSheetTransactions | Tankungen | Заправки |
| fuelExportSheetTotals | Summen | Итоги |
| fuelExportColQuantity | Menge | Количество |
| fuelExportColUnit | Einheit | Единица |
| fuelExportColNetPrice | Netto je Einheit | Нетто за единицу |
| fuelExportColStatus | Status | Статус |
| fuelExportVoided | storniert | аннулирована |
| exportExcelPeriod | Zeitraum nach Excel | Период в Excel |

Заголовки, для которых ключи уже есть (`fuelTxCardTitle`, `fuelTotalNet`, `fuelTotalGrossPump`, `fuelPriceStation`, `fleetNumber`, `plateNumber`), брать существующие; проверить `grep -n "<key>:" src/lib/i18n/messages.ts`.

- [ ] **Step 2: Тест чистых листов**

```ts
// src/lib/fuel-audit/export-rows.test.ts
import { describe, expect, it } from "vitest";
import { productTotalsSheet, transactionSheet } from "./export-rows";
import { summarize } from "./totals";
import type { TransactionListRow } from "./query";

const l = { t: (k: string) => k, formatDateTime: (iso: string) => `DT(${iso})` };
const row = (o: Partial<TransactionListRow> = {}): TransactionListRow => ({
  id: "t1", occurred_at: "2026-08-20T15:16:00Z", occurred_local: "2026-08-20T17:16", liters: 63.1, product: "diesel",
  pump_amount_gross: 140.55, net_amount: 111.81, net_price: 1.7719, price_id: "p", resolution: "resolved",
  card_label_raw: "KURIER 2", card_number_raw: "482682", station_id: "s1", vehicle_id: "v", employee_id: "e",
  voided_at: null, void_reason: "", vehicle_override_id: null, override_note: "",
  station: { short_name: "Wildau", name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau" },
  vehicle: { fleet_number: "2002", plate_number: "B-DT 2002" }, employee: { full_name: "Mihai Ionescu" }, ...o,
});

describe("transactionSheet", () => {
  it("one row per transaction with unit and status", () => {
    const s = transactionSheet([row(), row({ id: "t2", product: "electric", liters: 40, voided_at: "2026-09-01T00:00:00Z" })], l);
    expect(s.headers).toHaveLength(s.rows[0].length);
    expect(s.rows[0]).toEqual(["DT(2026-08-20T15:16:00Z)", "482682", "KURIER 2", "Mihai Ionescu", "2002 · B-DT 2002", "Wildau", "fuelProductDiesel", 63.1, "fuelUnitLiter", 140.55, 1.7719, 111.81, ""]);
    expect(s.rows[1][8]).toBe("fuelUnitKwh");
    expect(s.rows[1][12]).toBe("fuelExportVoided");
  });
  it("unresolved and unpriced rows keep empty cells, not zeros", () => {
    const s = transactionSheet([row({ employee: null, vehicle: null, resolution: "no_holder", net_price: null, net_amount: null, price_id: null })], l);
    expect(s.rows[0][3]).toBe("");
    expect(s.rows[0][4]).toBe("");
    expect(s.rows[0][10]).toBeNull();
    expect(s.rows[0][11]).toBeNull();
    expect(s.rows[0][12]).toBe("fuelResolutionNoHolder");
  });
});

describe("productTotalsSheet", () => {
  it("one row per product, voided excluded", () => {
    const s = productTotalsSheet(summarize([row(), row({ id: "t2", product: "adblue", liters: 10, net_amount: 8, pump_amount_gross: 12 }), row({ id: "t3", voided_at: "x" })]), l);
    expect(s.rows).toEqual([
      ["fuelProductDiesel", 63.1, "fuelUnitLiter", 111.81, 1],
      ["fuelProductAdblue", 10, "fuelUnitLiter", 8, 1],
    ]);
  });
});
```
Ключи единиц (`fuelUnitLiter`/`fuelUnitKwh`) — те, что вернул `productUnitKey` в задаче 6; если там выбраны существующие ключи из `src/lib/cards/units.ts`, поправить ожидания теста под них.

- [ ] **Step 3: Запустить — падает**

Run: `npx vitest run src/lib/fuel-audit/export-rows.test.ts`
Expected: FAIL.

- [ ] **Step 4: Реализация листов**

```ts
// src/lib/fuel-audit/export-rows.ts — листы выгрузки «Заправки за период». Чистые, без БД.
// Пустая привязка и отсутствующая цена — пустая ячейка, не ноль: ноль в Excel читается как «бесплатно».
import { productLabelKey, productUnitKey } from "./labels";
import type { TransactionListRow } from "./query";
import type { Totals } from "./totals";

export type ExportLabels = { t: (key: string) => string; formatDateTime: (iso: string) => string };
type Sheet = { headers: string[]; rows: (string | number | null)[][] };

const RESOLUTION_KEY: Record<string, string> = {
  no_card: "fuelResolutionNoCard", no_holder: "fuelResolutionNoHolder", no_vehicle: "fuelResolutionNoVehicle", override: "fuelResolutionOverride",
};

export function transactionSheet(rows: TransactionListRow[], l: ExportLabels): Sheet {
  return {
    headers: [
      l.t("fuelTxCardTitle"), l.t("cardNumber"), l.t("cardLabel"), l.t("driver"), l.t("vehicle"), l.t("fuelPriceStation"),
      l.t("fuelProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"), l.t("fuelTotalGrossPump"),
      l.t("fuelExportColNetPrice"), l.t("fuelTotalNet"), l.t("fuelExportColStatus"),
    ],
    rows: rows.map((r) => [
      l.formatDateTime(r.occurred_at), r.card_number_raw, r.card_label_raw, r.employee?.full_name ?? "",
      r.vehicle ? `${r.vehicle.fleet_number} · ${r.vehicle.plate_number}` : "", r.station?.short_name || r.station?.name_raw || "",
      l.t(productLabelKey(r.product)), r.liters, l.t(productUnitKey(r.product)), r.pump_amount_gross,
      r.net_price, r.net_amount,
      r.voided_at ? l.t("fuelExportVoided") : RESOLUTION_KEY[r.resolution] ? l.t(RESOLUTION_KEY[r.resolution]) : "",
    ]),
  };
}

export function productTotalsSheet(totals: Totals, l: ExportLabels): Sheet {
  return {
    headers: [l.t("fuelProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"), l.t("fuelTotalNet"), l.t("fuelTotalCount")],
    rows: totals.byProduct.map((b) => [l.t(productLabelKey(b.product)), b.liters, l.t(productUnitKey(b.product)), b.netAmount, b.count]),
  };
}
```
Ключи заголовков `cardNumber`, `cardLabel`, `driver`, `vehicle`, `fuelProduct` — сверить со словарём; отсутствующие завести через `i18n:add` (карта — «Kartennummer/Номер карты», метка — «Kartenname/Метка карты», водитель — «Fahrer/Водитель», машина — «Fahrzeug/Машина», продукт — «Produkt/Продукт»), существующие не дублировать.

- [ ] **Step 5: Запустить — проходит**

Run: `npx vitest run src/lib/fuel-audit/export-rows.test.ts`
Expected: PASS.

- [ ] **Step 6: Роут и реестр**

```ts
// src/app/api/fuel/transactions/export/route.ts — «Заправки за период» в Excel.
// Доступ — право fuel или «Отчёты»; читатель и журнал выгрузки выбирает beginReportExport. Нет журнала — нет файла.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { buildWorkbook, xlsxResponse } from "@/lib/export/workbook";
import { companyFileName } from "@/lib/export/file-name";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { periodFromSearch } from "@/lib/fuel-audit/period";
import { getTransactionsWith } from "@/lib/fuel-audit/query";
import { summarize } from "@/lib/fuel-audit/totals";
import { productTotalsSheet, transactionSheet } from "@/lib/fuel-audit/export-rows";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const url = new URL(request.url);
  const tz = session.organization.timezone;
  const period = periodFromSearch(Object.fromEntries(url.searchParams), todayIn(tz));
  const start = await beginReportExport(session, { module: "fuel", report: "fuel_transactions_export", details: { format: "xlsx", from: period.from, to: period.to } });
  if (!start.ok) return start.response;
  const locale = resolveLocale(session.profile?.locale);
  const rows = await getTransactionsWith(start.db, start.orgId, period);
  const labels = { t: (k: string) => t(locale, k), formatDateTime: (iso: string) => formatDateTime(iso, tz, locale) };
  const buffer = await buildWorkbook({ sheets: [
    { sheetName: t(locale, "fuelExportSheetTransactions"), ...transactionSheet(rows, labels) },
    { sheetName: t(locale, "fuelExportSheetTotals"), ...productTotalsSheet(summarize(rows), labels) },
  ] });
  return xlsxResponse(buffer, companyFileName(session.organization.name, `fuel-transactions-${period.from}_${period.to}`));
}
```
В `REPORTS` после `fuel_export`: `{ id: "fuel_transactions_export", group: "exports", titleKey: "rptFuelTransactionsExport", descKey: "rptFuelTransactionsExportDesc", href: "/api/fuel/transactions/export", module: "fuel", format: "xlsx" }` (без параметров — текущий период счёта). На странице «Заправки» — `SectionMenu` с пунктом `exportExcelPeriod` → `/api/fuel/transactions/export?preset=…&anchor=…&from=…&to=…` текущего периода. Сверить сигнатуру `xlsxResponse` и `companyFileName` с файлами и подстроить вызов. Если есть тест реестра (`src/lib/reports/registry.test.ts`) — обновить ожидания.

- [ ] **Step 7: Проверка**

`npx vitest run src/lib/fuel-audit src/lib/reports` и `npx tsc --noEmit`. На прод-сборке под `eval@`: хаб «Отчёты» показывает строку, файл скачивается (`curl` с cookie сессии или клик в браузере), в файле два листа; под `petru@` (fuel: view) выгрузка тоже доступна (право чтения модуля), под сотрудником без `fuel` и без «Отчётов» строки нет.

- [ ] **Step 8: Коммит**

```bash
git add src/lib/fuel-audit/export-rows.ts src/lib/fuel-audit/export-rows.test.ts src/lib/fuel-audit/query.ts src/app/api/fuel/transactions/export/route.ts src/lib/reports/registry.ts src/app/\(app\)/fuel/transactions/page.tsx src/lib/i18n/messages.ts
git commit -m "feat(fuel-audit,reports): отчёт «Заправки за период» в Excel"
```

---

## Что остаётся владельцу до пуша

1. Удалить демо-карты в проде: `delete from fuel_cards where card_number like '7008 4412 %';`
2. Проверить дубли перед 151: `select organization_id, provider, card_number, count(*) from fuel_cards where status <> 'archived' group by 1,2,3 having count(*) > 1;` — должно быть пусто.
3. Применить 151 в SQL Editor → `npm run qa:cloud` → `pbpaste | npm run qa:cloud`.
4. Заметка «Что нового» (скилл `whats-new`) → `/ship`.
5. После выпуска: завести 37 реальных карт с номерами Hoyer и держателями (или через шаблон импорта карт — поле `label` добавить в шаблон и выгрузку по правилу «поля импорта держать в согласии»; это отдельная задача, если владелец выберет импорт).

## Самопроверка плана

- Спек § 4.1: все пять таблиц + `label` + индексы + `issued`-бэкфилл — Task 1; политика update `fuel_statements` со стражем `archive_path` — Task 1. § 5.1 — Task 5. § 5.2 — Task 4. § 6 — Tasks 3, 8, 10, 12. Экраны 1, 5, 7 — Tasks 11, 12, 9/10 (метка). § 9 — Task 1 (страж, revoke delete, функция удаления) и гарды в Tasks 8–9. Решения 10, 11 (ключ по `tx_key` подготовлен generated-колонкой; сама таблица находок — фаза 3), 13, 14, 15, 17, 21, 22 — покрыты.
- Не покрыто намеренно: `fuel_audit_findings`, правила, обход одометра, `liters_source` — фазы 2–3.
- Имена: `recomputeTransactions(orgId, tz, { ids })` одинаково в Tasks 7, 8, 9; `txKey` формат с двумя знаками одинаков в Task 2 и в generated-колонке Task 1; `ParsedRow`/`ParsedStatement` экспортируются из `providers/index.ts` и используются в Task 8.
