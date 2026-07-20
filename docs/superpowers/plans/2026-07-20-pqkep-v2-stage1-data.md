# PQ-KEP v2 · Этап 1 «Данные и профиль» — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Заложить все данные PQ-KEP v2 (миграция целиком), PQ-профиль фирмы, категории занятости анкеты, среднегодовую численность по годам, обороты и Nachunternehmer, страницы `/pqkep/profile` и `/pqkep/data`, фикс выдачи прав на модуль `compliance`.

**Architecture:** Вертикальный срез по конвенции AGENTS.md: одна миграция (вся схема v2, чтобы облако применяло один раз) → типы → чистая логика с тестами (Vitest, колокейт) → server actions с гардом `compliance` → серверные страницы с формами `action={serverAction}` → seed → i18n во все 6 локалей. Спека: `docs/superpowers/specs/2026-07-20-pqkep-v2-design.md`.

**Tech Stack:** Next.js App Router (RSC + server actions), Supabase Postgres/RLS, Vitest, i18n `src/lib/i18n/messages.ts` (плоские словари, `npm run i18n:add`).

**Конвенции исполнителю:**
- После правки миграции: `npm run db:reset` (Docker Desktop должен работать).
- Коммиты локальные, БЕЗ push (деплой только через `/ship` по команде пользователя).
  Каждое сообщение коммита заканчивать строкой:
  `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`
- Тесты: `npm run test:run` (один прогон), точечно: `npx vitest run <файл>`.

---

### Task 1: Миграция 070 — вся схема PQ-KEP v2

**Files:**
- Create: `supabase/migrations/20260720120000_070_pqkep_v2.sql`

- [ ] **Step 1: Записать миграцию целиком**

```sql
-- supabase/migrations/20260720120000_070_pqkep_v2.sql
-- PQ-KEP v2: категории анкеты Eigenerklärungen v15.1, PQ-профиль фирмы,
-- переопределения численности по годам, обороты, Nachunternehmer,
-- реестр справок (Nachweise), журнал уведомлений § 2a SchwarzArbG.
-- Файлы справок living в существующем бакете 'documents' под "<org_id>/pq/...".

-- 1) Категории занятости анкеты PQ-KEP (строки таблицы «beschäftigte Personen»).
alter type public.employment_type add value if not exists 'temporary';          -- vorübergehend Beschäftigte
alter type public.employment_type add value if not exists 'lent_out';           -- verliehene Beschäftigte
alter type public.employment_type add value if not exists 'borrowed';           -- überlassene / entliehene Beschäftigte
alter type public.employment_type add value if not exists 'managing_director';  -- Geschäftsführer ausführend tätig

-- 2) Разрез gesamt/KEP и дата увольнения (для jahresdurchschnittlich beschäftigte).
alter table public.employees
  add column is_kep boolean not null default true,
  add column employed_until date;

-- 3) PQ-профиль фирмы (1:1 с организацией) — Stammdaten анкеты + статус PQ.
create table public.pq_company_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations (id) on delete cascade,
  legal_form text not null default '',
  hr_registered boolean not null default false,
  hr_number text not null default '',
  hr_court text not null default '',
  street text not null default '',
  postal_code text not null default '',
  city text not null default '',
  homepage text not null default '',
  branches jsonb not null default '[]'::jsonb,   -- [{street, postal_code, city}]
  clients text[] not null default '{}',          -- Auftraggeber (GLS, DPD, …)
  contact_name text not null default '',
  contact_function text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',
  pq_status text not null default 'none' check (pq_status in ('none', 'in_progress', 'listed')),
  pq_number text not null default '',
  pq_listed_since date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_company_profiles_org_idx on public.pq_company_profiles (organization_id);
create trigger pq_company_profiles_set_updated_at
  before update on public.pq_company_profiles
  for each row execute function public.set_updated_at();

-- 4) Ручные переопределения среднегодовой численности (годы до внедрения KEPwise).
create table public.pq_headcount_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  category public.employment_type not null,
  total_count int check (total_count >= 0),   -- null = не переопределять gesamt
  kep_count int check (kep_count >= 0),       -- null = не переопределять KEP
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, year, category)
);

create index pq_headcount_overrides_org_idx on public.pq_headcount_overrides (organization_id);
create trigger pq_headcount_overrides_set_updated_at
  before update on public.pq_headcount_overrides
  for each row execute function public.set_updated_at();

-- 5) Обороты по годам (форма 3.1.2_112): netto, в центах.
create table public.pq_revenues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  total_cents bigint check (total_cents >= 0),
  kep_cents bigint check (kep_cents >= 0),
  through_date date,   -- для текущего года: «vom 01.01. bis <дата>»
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, year)
);

create index pq_revenues_org_idx on public.pq_revenues (organization_id);
create trigger pq_revenues_set_updated_at
  before update on public.pq_revenues
  for each row execute function public.set_updated_at();

-- 6) Nachunternehmer (суб-субподрядчики) + их обороты. Архив вместо удаления.
create table public.pq_subcontractors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  address text not null default '',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_subcontractors_org_idx on public.pq_subcontractors (organization_id);
create trigger pq_subcontractors_set_updated_at
  before update on public.pq_subcontractors
  for each row execute function public.set_updated_at();

create table public.pq_subcontractor_revenues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subcontractor_id uuid not null references public.pq_subcontractors (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  amount_cents bigint check (amount_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subcontractor_id, year)
);

create index pq_subcontractor_revenues_org_idx on public.pq_subcontractor_revenues (organization_id);
create trigger pq_subcontractor_revenues_set_updated_at
  before update on public.pq_subcontractor_revenues
  for each row execute function public.set_updated_at();

-- 7) Реестр справок фирмы (Nachweise, Grundlagen 4.1). Статус НЕ хранится —
-- вычисляется из issued_on/valid_until и цикла типа (src/lib/pqkep/nachweise.ts).
-- Новая запись типа замещает старую по свежести issued_on; старые остаются (история).
create type public.pq_document_type as enum (
  'handelsregister',      -- Handelsregisterauszug · ежегодно
  'gewerbeanmeldung',     -- Gewerbeanmeldung · при изменении
  'bnetza',               -- Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG) · при изменении
  'ihk',                  -- IHK-Mitgliedsbescheinigung · ежегодно
  'finanzamt',            -- Bescheinigung in Steuersachen · ежегодно
  'krankenkasse',         -- Unbedenklichkeitsbescheinigung Krankenkasse · каждые 3 месяца
  'bg_verkehr',           -- Qualifizierte UB der BG Verkehr · до конца действия
  'gzr',                  -- Auszug Gewerbezentralregister · ежегодно
  'eigenerklaerungen',    -- подписанные Eigenerklärungen · ежегодно
  'gueterkraft_lizenz'    -- Güterkraftverkehrslizenz · до конца действия; нужна при N2/N3
);

create table public.pq_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  doc_type public.pq_document_type not null,
  label text not null default '',      -- напр. имя Krankenkasse (касс может быть несколько)
  issued_on date not null,
  valid_until date,                    -- для типов «до конца действия»
  file_path text,                      -- ключ в бакете 'documents': "<org_id>/pq/<uuid>-<файл>"
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_documents_org_idx on public.pq_documents (organization_id);
create index pq_documents_org_type_idx on public.pq_documents (organization_id, doc_type);
create trigger pq_documents_set_updated_at
  before update on public.pq_documents
  for each row execute function public.set_updated_at();

-- 8) Журнал письменных уведомлений § 2a SchwarzArbG (append-only, доказуемость).
create table public.employee_ausweis_notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  notified_on date not null,
  notified_by uuid references auth.users (id) on delete set null,
  file_path text,                      -- снапшот уведомления в бакете 'documents'
  created_at timestamptz not null default now()
);

create index employee_ausweis_notices_org_idx on public.employee_ausweis_notices (organization_id);
create index employee_ausweis_notices_employee_idx on public.employee_ausweis_notices (employee_id);

-- 9) RLS: модуль 'compliance' (+ admin bypass через current_user_is_org_admin).
alter table public.pq_company_profiles enable row level security;
alter table public.pq_headcount_overrides enable row level security;
alter table public.pq_revenues enable row level security;
alter table public.pq_subcontractors enable row level security;
alter table public.pq_subcontractor_revenues enable row level security;
alter table public.pq_documents enable row level security;
alter table public.employee_ausweis_notices enable row level security;

-- Единый шаблон для PQ-таблиц: читать/менять — admin или модуль compliance.
create policy "compliance can read pq profiles"
  on public.pq_company_profiles for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq profiles"
  on public.pq_company_profiles for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq headcount overrides"
  on public.pq_headcount_overrides for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq headcount overrides"
  on public.pq_headcount_overrides for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq revenues"
  on public.pq_revenues for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq revenues"
  on public.pq_revenues for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq subcontractors"
  on public.pq_subcontractors for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq subcontractors"
  on public.pq_subcontractors for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq subcontractor revenues"
  on public.pq_subcontractor_revenues for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq subcontractor revenues"
  on public.pq_subcontractor_revenues for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq documents"
  on public.pq_documents for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq documents"
  on public.pq_documents for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

-- Уведомления § 2a: читают/пишут admin | compliance | hr (генерация из карточки
-- сотрудника — HR-флоу). Append-only: политик UPDATE/DELETE нет намеренно.
create policy "compliance and hr can read ausweis notices"
  on public.employee_ausweis_notices for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );

create policy "compliance and hr can insert ausweis notices"
  on public.employee_ausweis_notices for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );
```

- [ ] **Step 2: Применить локально**

Run: `npm run db:reset`
Expected: все миграции применяются без ошибок, включая `20260720120000_070_pqkep_v2.sql`.

- [ ] **Step 3: Проверить схему**

Run: `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -c "\d public.pq_company_profiles" -c "select unnest(enum_range(null::public.employment_type));"`
Expected: таблица существует; enum содержит 8 значений (4 старых + temporary, lent_out, borrowed, managing_director).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260720120000_070_pqkep_v2.sql
git commit -m "feat(pqkep): миграция 070 — схема PQ-KEP v2 (профиль, категории анкеты, обороты, Nachweise, § 2a)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Типы TypeScript

**Files:**
- Modify: `src/types/database.ts:13` (EmploymentType), `:332-360` (Employee), конец файла (новые интерфейсы)
- Modify: `src/lib/pqkep/query.ts:26-31` (EMPTY_TYPES)
- Modify: `src/app/(app)/pqkep/page.tsx:9-14` (TYPE_KEY)
- Modify: `src/app/(app)/employees/[id]/page.tsx` (EMPLOYMENT_KEY + `<Select>` employment_type)

- [ ] **Step 1: Расширить EmploymentType и Employee в `src/types/database.ts`**

Заменить строку 13:
```ts
export type EmploymentType =
  | "full_time"
  | "part_time"
  | "mini_job"
  | "temporary" // vorübergehend Beschäftigte (PQ-KEP)
  | "lent_out" // verliehene Beschäftigte (PQ-KEP)
  | "borrowed" // überlassene / entliehene Beschäftigte (PQ-KEP)
  | "managing_director" // Geschäftsführer ausführend tätig (PQ-KEP)
  | "unknown";
```

В интерфейс `Employee` после строки `employed_since: string | null;` добавить:
```ts
  /** Уволен с (дата); null = работает. Питает среднегодовые PQ-KEP-счётчики. */
  employed_until: string | null;
  /** Разрез анкеты PQ-KEP «gesamt / im Bereich KEP». */
  is_kep: boolean;
```

В конец файла добавить PQ-типы:
```ts
// ===== PQ-KEP v2 (анкета Eigenerklärungen v15.1 + Grundlagen 4.1) =====

export type PqDocumentType =
  | "handelsregister"
  | "gewerbeanmeldung"
  | "bnetza"
  | "ihk"
  | "finanzamt"
  | "krankenkasse"
  | "bg_verkehr"
  | "gzr"
  | "eigenerklaerungen"
  | "gueterkraft_lizenz";

export const PQ_DOCUMENT_TYPES: PqDocumentType[] = [
  "handelsregister",
  "gewerbeanmeldung",
  "bnetza",
  "ihk",
  "finanzamt",
  "krankenkasse",
  "bg_verkehr",
  "gzr",
  "eigenerklaerungen",
  "gueterkraft_lizenz",
];

export type PqStatus = "none" | "in_progress" | "listed";

export interface PqCompanyProfile {
  id: string;
  organization_id: string;
  legal_form: string;
  hr_registered: boolean;
  hr_number: string;
  hr_court: string;
  street: string;
  postal_code: string;
  city: string;
  homepage: string;
  branches: { street: string; postal_code: string; city: string }[];
  clients: string[];
  contact_name: string;
  contact_function: string;
  contact_phone: string;
  contact_email: string;
  pq_status: PqStatus;
  pq_number: string;
  pq_listed_since: string | null;
  created_at: string;
  updated_at: string;
}

export interface PqHeadcountOverride {
  id: string;
  organization_id: string;
  year: number;
  category: EmploymentType;
  total_count: number | null;
  kep_count: number | null;
  created_at: string;
  updated_at: string;
}

export interface PqRevenue {
  id: string;
  organization_id: string;
  year: number;
  total_cents: number | null;
  kep_cents: number | null;
  through_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface PqSubcontractor {
  id: string;
  organization_id: string;
  name: string;
  address: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PqSubcontractorRevenue {
  id: string;
  organization_id: string;
  subcontractor_id: string;
  year: number;
  amount_cents: number | null;
  created_at: string;
  updated_at: string;
}

export interface PqDocument {
  id: string;
  organization_id: string;
  doc_type: PqDocumentType;
  label: string;
  issued_on: string;
  valid_until: string | null;
  file_path: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmployeeAusweisNotice {
  id: string;
  organization_id: string;
  employee_id: string;
  notified_on: string;
  notified_by: string | null;
  file_path: string | null;
  created_at: string;
}
```

- [ ] **Step 2: Починить exhaustive-Record'ы по EmploymentType**

`src/lib/pqkep/query.ts` — EMPTY_TYPES (строки 26-31) заменить на:
```ts
const EMPTY_TYPES: Record<EmploymentType, number> = {
  full_time: 0,
  part_time: 0,
  mini_job: 0,
  temporary: 0,
  lent_out: 0,
  borrowed: 0,
  managing_director: 0,
  unknown: 0,
};
```

`src/app/(app)/pqkep/page.tsx` — TYPE_KEY (строки 9-14) заменить на:
```ts
const TYPE_KEY: Record<EmploymentType, string> = {
  full_time: "pqFullTime",
  part_time: "pqPartTime",
  mini_job: "pqMiniJob",
  temporary: "pqTemporary",
  lent_out: "pqLentOut",
  borrowed: "pqBorrowed",
  managing_director: "pqManagingDir",
  unknown: "pqUnknown",
};
```
Там же ниже сетку `grid-cols-4` в блоке `details` оставить как есть (8 плиток лягут в 2 ряда).

`src/app/(app)/employees/[id]/page.tsx` — найти `EMPLOYMENT_KEY` (`grep -n "EMPLOYMENT_KEY" src/app/\(app\)/employees/\[id\]/page.tsx`) и добавить 4 записи:
```ts
  temporary: "temporaryType",
  lent_out: "lentOutType",
  borrowed: "borrowedType",
  managing_director: "managingDirectorType",
```
В `<Select id="employment_type">` (строки ~320-325) добавить перед `unknown`:
```tsx
              <option value="temporary">{t(locale, "temporaryType")}</option>
              <option value="lent_out">{t(locale, "lentOutType")}</option>
              <option value="borrowed">{t(locale, "borrowedType")}</option>
              <option value="managing_director">{t(locale, "managingDirectorType")}</option>
```

- [ ] **Step 3: Проверить типы**

Run: `npx tsc --noEmit`
Expected: 0 ошибок (если tsc укажет ещё какой-то `Record<EmploymentType, …>` — дополнить его теми же 4 ключами).

- [ ] **Step 4: Commit**

```bash
git add src/types/database.ts src/lib/pqkep/query.ts "src/app/(app)/pqkep/page.tsx" "src/app/(app)/employees/[id]/page.tsx"
git commit -m "feat(pqkep): типы PQ-KEP v2 + категории занятости анкеты

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: i18n — все новые ключи (6 локалей)

**Files:**
- Modify: `src/lib/i18n/messages.ts` (только через `npm run i18n:add`)

- [ ] **Step 1: Ключи категорий занятости (карточка сотрудника)**

```bash
npm run i18n:add -- temporaryType "Vorübergehend beschäftigt" "Временно занятый" "Angajat temporar" "Temporarily employed" "Geçici çalışan" "Zatrudniony tymczasowo"
npm run i18n:add -- lentOutType "Verliehen (an Dritte)" "Verliehen (передан в аренду)" "Verliehen (împrumutat terților)" "Verliehen (lent out)" "Verliehen (ödünç verilen)" "Verliehen (wypożyczony innym)"
npm run i18n:add -- borrowedType "Überlassen / entliehen" "Überlassen (заёмный)" "Überlassen (împrumutat)" "Überlassen (borrowed)" "Überlassen (ödünç alınan)" "Überlassen (wypożyczony)"
npm run i18n:add -- managingDirectorType "Geschäftsführer ausführend tätig" "Директор, работающий сам (GF)" "Director care lucrează efectiv (GF)" "Managing director, hands-on (GF)" "Bizzat çalışan müdür (GF)" "Dyrektor pracujący osobiście (GF)"
```

- [ ] **Step 2: Короткие ярлыки для PQ-плиток/матрицы**

```bash
npm run i18n:add -- pqTemporary "Vorübergehend" "Временные" "Temporari" "Temporary" "Geçici" "Tymczasowi"
npm run i18n:add -- pqLentOut "Verliehen" "Verliehen" "Verliehen" "Verliehen" "Verliehen" "Verliehen"
npm run i18n:add -- pqBorrowed "Überlassen/entliehen" "Überlassen" "Überlassen" "Überlassen" "Überlassen" "Überlassen"
npm run i18n:add -- pqManagingDir "GF ausführend" "GF (директор)" "GF (director)" "GF (director)" "GF (müdür)" "GF (dyrektor)"
```

- [ ] **Step 3: Ключи PQ-профиля**

```bash
npm run i18n:add -- pqProfileTitle "Unternehmensdaten (PQ)" "Данные фирмы (PQ)" "Datele firmei (PQ)" "Company data (PQ)" "Firma bilgileri (PQ)" "Dane firmy (PQ)"
npm run i18n:add -- pqLegalForm "Rechtsform" "Правовая форма" "Formă juridică" "Legal form" "Şirket türü" "Forma prawna"
npm run i18n:add -- pqHrRegistered "Im Handelsregister eingetragen" "Запись в Handelsregister" "Înscris în Handelsregister" "Registered in Handelsregister" "Handelsregister kaydı var" "Wpis w Handelsregister"
npm run i18n:add -- pqHrNumber "HR-Nummer" "Номер HR (HRB)" "Număr HR (HRB)" "HR number (HRB)" "HR numarası (HRB)" "Numer HR (HRB)"
npm run i18n:add -- pqHrCourt "Amtsgericht" "Amtsgericht (суд)" "Amtsgericht (instanță)" "Amtsgericht (court)" "Amtsgericht (mahkeme)" "Amtsgericht (sąd)"
npm run i18n:add -- pqStreet "Straße / Nr." "Улица / № дома" "Stradă / Nr." "Street / No." "Cadde / No" "Ulica / nr"
npm run i18n:add -- pqPostalCode "PLZ" "Индекс (PLZ)" "Cod poștal (PLZ)" "Postal code (PLZ)" "Posta kodu (PLZ)" "Kod pocztowy (PLZ)"
npm run i18n:add -- pqCity "Ort" "Город" "Localitate" "City" "Şehir" "Miasto"
npm run i18n:add -- pqHomepage "Homepage" "Сайт" "Site web" "Homepage" "Web sitesi" "Strona WWW"
npm run i18n:add -- pqClients "Auftraggeber" "Заказчики (Auftraggeber)" "Beneficiari (Auftraggeber)" "Clients (Auftraggeber)" "İş verenler (Auftraggeber)" "Zleceniodawcy (Auftraggeber)"
npm run i18n:add -- pqClientsHint "Kommagetrennt, z. B.: GLS Germany, DPD Deutschland" "Через запятую, напр.: GLS Germany, DPD Deutschland" "Separate prin virgulă, ex.: GLS Germany, DPD Deutschland" "Comma-separated, e.g.: GLS Germany, DPD Deutschland" "Virgülle ayırın, örn.: GLS Germany, DPD Deutschland" "Po przecinku, np.: GLS Germany, DPD Deutschland"
npm run i18n:add -- pqContactName "Ansprechpartner: Name, Vorname" "Контакт: фамилия, имя" "Contact: nume, prenume" "Contact: last, first name" "İlgili kişi: soyad, ad" "Kontakt: nazwisko, imię"
npm run i18n:add -- pqContactFunction "Funktion" "Должность" "Funcție" "Function" "Görev" "Funkcja"
npm run i18n:add -- pqStatusLabel "PQ-Status" "Статус PQ" "Status PQ" "PQ status" "PQ durumu" "Status PQ"
npm run i18n:add -- pqStatusNone "Noch nicht beantragt" "Не подавались" "Nedepus încă" "Not applied yet" "Henüz başvurulmadı" "Jeszcze nie złożono"
npm run i18n:add -- pqStatusInProgress "Antrag läuft" "Заявка в процессе" "Cerere în curs" "Application in progress" "Başvuru sürüyor" "Wniosek w toku"
npm run i18n:add -- pqStatusListed "Präqualifiziert (gelistet)" "Преквалифицированы (в реестре)" "Precalificat (listat)" "Prequalified (listed)" "Ön yeterlik alındı (listede)" "Prekwalifikowani (na liście)"
npm run i18n:add -- pqNumberLabel "PQ-Nummer" "Номер PQ" "Număr PQ" "PQ number" "PQ numarası" "Numer PQ"
npm run i18n:add -- pqListedSince "Gelistet seit" "В реестре с" "Listat din" "Listed since" "Listeye giriş" "Na liście od"
npm run i18n:add -- pqBranches "Niederlassungen" "Филиалы" "Sucursale" "Branches" "Şubeler" "Oddziały"
npm run i18n:add -- pqBranchesHint "Eine pro Zeile: Straße; PLZ; Ort" "По одному на строку: улица; индекс; город" "Câte una pe rând: stradă; cod; oraș" "One per line: street; postal code; city" "Her satıra bir: cadde; posta kodu; şehir" "Po jednym w wierszu: ulica; kod; miasto"
```

- [ ] **Step 4: Ключи страницы данных по годам**

```bash
npm run i18n:add -- pqDataTitle "PQ-Daten nach Jahren" "Данные PQ по годам" "Date PQ pe ani" "PQ data by year" "Yıllara göre PQ verileri" "Dane PQ wg lat"
npm run i18n:add -- pqHeadcountTitle "Jahresdurchschnittlich Beschäftigte" "Среднегодовая численность" "Personal mediu anual" "Annual average headcount" "Yıllık ortalama personel" "Średnioroczne zatrudnienie"
npm run i18n:add -- pqGesamtCol "gesamt" "всего" "total" "total" "toplam" "łącznie"
npm run i18n:add -- pqKepCol "KEP" "KEP" "KEP" "KEP" "KEP" "KEP"
npm run i18n:add -- pqOverrideHint "Leer = automatisch aus KEPwise. Zahl eintragen, um zu überschreiben (z. B. Jahre vor KEPwise)." "Пусто = автоматически из KEPwise. Введите число, чтобы переопределить (напр., годы до KEPwise)." "Gol = automat din KEPwise. Introduceți un număr pentru a suprascrie (ex. anii dinainte de KEPwise)." "Empty = automatic from KEPwise. Enter a number to override (e.g. years before KEPwise)." "Boş = KEPwise'dan otomatik. Geçersiz kılmak için sayı girin (örn. KEPwise öncesi yıllar)." "Puste = automatycznie z KEPwise. Wpisz liczbę, aby nadpisać (np. lata przed KEPwise)."
npm run i18n:add -- pqComputedValue "automatisch" "автоматически" "automat" "automatic" "otomatik" "automatycznie"
npm run i18n:add -- pqRevenueTitle "Umsätze (netto)" "Обороты (netto)" "Cifră de afaceri (net)" "Revenue (net)" "Ciro (net)" "Obroty (netto)"
npm run i18n:add -- pqRevenueTotal "Gesamtumsatz, €" "Общий оборот, €" "Cifră totală, €" "Total revenue, €" "Toplam ciro, €" "Obrót całkowity, €"
npm run i18n:add -- pqRevenueKep "davon KEP-Dienste, €" "из них KEP-услуги, €" "din care servicii KEP, €" "of which KEP services, €" "bunun KEP hizmetleri, €" "w tym usługi KEP, €"
npm run i18n:add -- pqSubcontractorsTitle "Nachunternehmer" "Субподрядчики (Nachunternehmer)" "Subcontractanți (Nachunternehmer)" "Subcontractors (Nachunternehmer)" "Alt yükleniciler (Nachunternehmer)" "Podwykonawcy (Nachunternehmer)"
npm run i18n:add -- pqSubName "Name" "Название" "Nume" "Name" "Ad" "Nazwa"
npm run i18n:add -- pqSubAddress "Anschrift" "Адрес" "Adresă" "Address" "Adres" "Adres"
npm run i18n:add -- pqSubRevenueYear "Umsatz {year}, €" "Оборот {year}, €" "Cifră {year}, €" "Revenue {year}, €" "Ciro {year}, €" "Obrót {year}, €"
npm run i18n:add -- pqAddSubcontractor "Nachunternehmer hinzufügen" "Добавить субподрядчика" "Adaugă subcontractant" "Add subcontractor" "Alt yüklenici ekle" "Dodaj podwykonawcę"
npm run i18n:add -- pqNoSubcontractors "Keine Nachunternehmer" "Субподрядчиков нет" "Fără subcontractanți" "No subcontractors" "Alt yüklenici yok" "Brak podwykonawców"
npm run i18n:add -- pqUnknownWarning "{count} Beschäftigte ohne Kategorie — bitte im Personalprofil zuordnen" "{count} сотрудников без категории — укажите в карточке сотрудника" "{count} angajați fără categorie — setați în profilul angajatului" "{count} employees without a category — set it on the employee card" "{count} çalışanın kategorisi yok — çalışan kartında belirtin" "{count} pracowników bez kategorii — ustaw w karcie pracownika"
npm run i18n:add -- employedUntil "Austrittsdatum" "Дата увольнения" "Data plecării" "Leaving date" "Ayrılış tarihi" "Data odejścia"
npm run i18n:add -- pqIsKep "Im Bereich KEP tätig" "Занят в сфере KEP" "Activ în domeniul KEP" "Works in KEP" "KEP alanında çalışıyor" "Pracuje w KEP"
npm run i18n:add -- pqProfileLink "Unternehmensdaten" "Данные фирмы" "Datele firmei" "Company data" "Firma bilgileri" "Dane firmy"
npm run i18n:add -- pqDataLink "Daten nach Jahren" "Данные по годам" "Date pe ani" "Data by year" "Yıllık veriler" "Dane wg lat"
```

- [ ] **Step 5: Паритет**

Run: `npx vitest run src/lib/i18n/messages.test.ts`
Expected: PASS (все 6 локалей содержат новые ключи).

- [ ] **Step 6: Commit**

```bash
git add src/lib/i18n/messages.ts
git commit -m "feat(pqkep): i18n-ключи PQ-KEP v2 во все 6 локалей

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Фикс прав — `compliance` в пикере модулей

**Files:**
- Modify: `src/lib/team/module-access.ts:7`

- [ ] **Step 1: Добавить модуль в MODULES**

```ts
export const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel", "compliance"] as const;
```
(Ярлык не нужен: i18n-ключ `compliance` уже существует и используется в app-shell.)

- [ ] **Step 2: Проверить визуально**

Run: `npm run dev`, открыть `/settings/team`, выбрать сотрудника → пикер модулей.
Expected: появился пункт «PQ-KEP» с уровнями view/edit; сохранение выдаёт доступ, пользователь без admin видит `/pqkep`.

- [ ] **Step 3: Commit**

```bash
git add src/lib/team/module-access.ts
git commit -m "fix(team): модуль compliance (PQ-KEP) можно выдавать в «Команда и права»

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Чистая логика — среднегодовая численность (TDD)

**Files:**
- Create: `src/lib/pqkep/headcount.ts`
- Test: `src/lib/pqkep/headcount.test.ts`

- [ ] **Step 1: Написать падающие тесты**

```ts
// src/lib/pqkep/headcount.test.ts
import { describe, expect, it } from "vitest";
import { annualAverageHeadcount, applyHeadcountOverrides, emptyYearHeadcounts } from "./headcount";
import type { HeadcountEmployee } from "./headcount";

const base: HeadcountEmployee = {
  employment_type: "full_time",
  is_kep: true,
  employed_since: null,
  employed_until: null,
  archived_at: null,
};

describe("annualAverageHeadcount", () => {
  it("считает сотрудника, работавшего весь прошлый год, как 1/1", () => {
    const r = annualAverageHeadcount([base], 2025, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("нанятый в октябре прошлого года даёт 3/12 → 0", () => {
    const r = annualAverageHeadcount(
      [{ ...base, employed_since: "2025-10-01" }],
      2025,
      "2026-07-20",
    );
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });

  it("уволенный 30 июня даёт 6/12 → 1 (округление к ближайшему)", () => {
    const r = annualAverageHeadcount(
      [{ ...base, employed_until: "2025-06-30" }],
      2025,
      "2026-07-20",
    );
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("is_kep=false попадает в gesamt, но не в KEP", () => {
    const r = annualAverageHeadcount([{ ...base, is_kep: false }], 2025, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 0 });
  });

  it("текущий год усредняет только прошедшие месяцы", () => {
    // today: 2026-07-20 → 7 месяцев в знаменателе; работает все 7 → 1.
    const r = annualAverageHeadcount([base], 2026, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("архив без employed_until работает как дата увольнения (fallback)", () => {
    const r = annualAverageHeadcount(
      [{ ...base, archived_at: "2025-03-31T10:00:00Z" }],
      2025,
      "2026-07-20",
    );
    // 3 месяца из 12 → 0.25 → 0
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });

  it("категории считаются раздельно, включая новые из анкеты", () => {
    const r = annualAverageHeadcount(
      [
        base,
        { ...base, employment_type: "mini_job" },
        { ...base, employment_type: "managing_director" },
        { ...base, employment_type: "unknown" },
      ],
      2025,
      "2026-07-20",
    );
    expect(r.full_time.total).toBe(1);
    expect(r.mini_job.total).toBe(1);
    expect(r.managing_director.total).toBe(1);
    expect(r.unknown.total).toBe(1);
    expect(r.part_time.total).toBe(0);
  });

  it("будущий год даёт нули", () => {
    const r = annualAverageHeadcount([base], 2027, "2026-07-20");
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });
});

describe("applyHeadcountOverrides", () => {
  it("непустые значения переопределяют, null оставляет расчёт", () => {
    const computed = emptyYearHeadcounts();
    computed.full_time = { total: 5, kep: 5 };
    const out = applyHeadcountOverrides(computed, [
      { category: "full_time", total_count: 12, kep_count: null },
      { category: "mini_job", total_count: 2, kep_count: 2 },
    ]);
    expect(out.full_time).toEqual({ total: 12, kep: 5 });
    expect(out.mini_job).toEqual({ total: 2, kep: 2 });
  });
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `npx vitest run src/lib/pqkep/headcount.test.ts`
Expected: FAIL — «Cannot find module './headcount'».

- [ ] **Step 3: Реализация**

```ts
// src/lib/pqkep/headcount.ts — чистая логика среднегодовой численности. No I/O.
// Анкета PQ-KEP: «Anzahl der jahresdurchschnittlich beschäftigten Personen»,
// разрез gesamt / im Bereich KEP, категории = employment_type.
import type { EmploymentType } from "@/types/database";

export type HeadcountEmployee = {
  employment_type: EmploymentType;
  is_kep: boolean;
  employed_since: string | null; // YYYY-MM-DD; null = «давно», считается с начала времён
  employed_until: string | null; // YYYY-MM-DD; null = работает
  archived_at: string | null; // fallback-дата ухода для записей без employed_until
};

export type YearHeadcounts = Record<EmploymentType, { total: number; kep: number }>;

const CATEGORIES: EmploymentType[] = [
  "full_time",
  "part_time",
  "mini_job",
  "temporary",
  "lent_out",
  "borrowed",
  "managing_director",
  "unknown",
];

export function emptyYearHeadcounts(): YearHeadcounts {
  return Object.fromEntries(
    CATEGORIES.map((c) => [c, { total: 0, kep: 0 }]),
  ) as YearHeadcounts;
}

function lastDayOfMonth(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0)); // month 1-12 → день 0 следующего = последний
  return d.toISOString().slice(0, 10);
}

/** Среднее по месяцам года; для текущего года — только прошедшие месяцы (по today). */
export function annualAverageHeadcount(
  employees: HeadcountEmployee[],
  year: number,
  today: string,
): YearHeadcounts {
  const todayYear = Number(today.slice(0, 4));
  const monthsInScope =
    year < todayYear ? 12 : year === todayYear ? Number(today.slice(5, 7)) : 0;
  const result = emptyYearHeadcounts();
  if (monthsInScope === 0) return result;

  const sums = emptyYearHeadcounts(); // используем total/kep как аккумуляторы сумм
  for (let m = 1; m <= monthsInScope; m++) {
    const monthStart = `${year}-${String(m).padStart(2, "0")}-01`;
    const monthEnd = lastDayOfMonth(year, m);
    for (const e of employees) {
      const start = e.employed_since ?? "0000-01-01";
      const end = e.employed_until ?? (e.archived_at ? e.archived_at.slice(0, 10) : null);
      const active = start <= monthEnd && (end === null || end >= monthStart);
      if (!active) continue;
      sums[e.employment_type].total++;
      if (e.is_kep) sums[e.employment_type].kep++;
    }
  }
  for (const c of CATEGORIES) {
    result[c] = {
      total: Math.round(sums[c].total / monthsInScope),
      kep: Math.round(sums[c].kep / monthsInScope),
    };
  }
  return result;
}

export type HeadcountOverrideInput = {
  category: EmploymentType;
  total_count: number | null;
  kep_count: number | null;
};

/** Ручные переопределения (годы до KEPwise): непустое значение замещает расчёт. */
export function applyHeadcountOverrides(
  computed: YearHeadcounts,
  overrides: HeadcountOverrideInput[],
): YearHeadcounts {
  const out = { ...computed };
  for (const o of overrides) {
    out[o.category] = {
      total: o.total_count ?? computed[o.category].total,
      kep: o.kep_count ?? computed[o.category].kep,
    };
  }
  return out;
}
```

- [ ] **Step 4: Тесты зелёные**

Run: `npx vitest run src/lib/pqkep/headcount.test.ts`
Expected: PASS (9 тестов).

- [ ] **Step 5: Commit**

```bash
git add src/lib/pqkep/headcount.ts src/lib/pqkep/headcount.test.ts
git commit -m "feat(pqkep): среднегодовая численность по категориям анкеты (чистая логика + тесты)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Расширение actions сотрудников (дата увольнения, is_kep)

**Files:**
- Modify: `src/lib/actions/employees.ts:84-138` (setEmployeeDetails)
- Modify: `src/lib/actions/personnel.ts:249-302` (archiveEmployee / restoreEmployee)

- [ ] **Step 1: setEmployeeDetails — новые поля**

В input-тип добавить:
```ts
  employed_until?: string | null;
  /** Разрез PQ-KEP «gesamt / KEP» — по умолчанию сотрудник в KEP. */
  is_kep?: boolean;
```
В сборку patch (рядом с `employed_since`) добавить:
```ts
  if (input.employed_until !== undefined) patch.employed_until = input.employed_until || null;
  if (input.is_kep !== undefined) patch.is_kep = input.is_kep;
```

- [ ] **Step 2: archiveEmployee — фиксировать дату увольнения**

Расширить input и update (увольнение по умолчанию = день архивации; уже
заполненный вручную employed_until не затираем):
```ts
export async function archiveEmployee(input: {
  id: string;
  reason?: string;
  /** Дата увольнения; по умолчанию — сегодняшняя дата архивации. */
  employed_until?: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: current } = await supabase
    .from("employees")
    .select("employed_until")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .single();

  const { error } = await supabase
    .from("employees")
    .update({
      archived_at: new Date().toISOString(),
      archived_by: session.userId,
      archive_reason: input.reason ?? null,
      employed_until:
        input.employed_until ??
        current?.employed_until ??
        new Date().toISOString().slice(0, 10),
    })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  // …recordAuditEvent и revalidatePath — без изменений…
```

- [ ] **Step 3: restoreEmployee — очистить дату увольнения**

В update добавить поле:
```ts
    .update({ archived_at: null, archived_by: null, archive_reason: null, employed_until: null })
```

- [ ] **Step 4: Форма карточки сотрудника**

`src/app/(app)/employees/[id]/page.tsx`:
- в `updateDetails` (строки ~99-117) добавить:
```ts
      employed_until: String(formData.get("employed_until") ?? "").trim() || null,
      is_kep: formData.get("is_kep") === "on",
```
- в форме рядом с полем `employed_since` добавить:
```tsx
          <div>
            <Label htmlFor="employed_until">{t(locale, "employedUntil")}</Label>
            <Input id="employed_until" name="employed_until" type="date" defaultValue={e.employed_until ?? ""} />
          </div>
```
- рядом с чекбоксом `is_flex` добавить:
```tsx
          <Checkbox name="is_kep" label={t(locale, "pqIsKep")} defaultChecked={e.is_kep} />
```

- [ ] **Step 5: Проверка типов и тестов**

Run: `npx tsc --noEmit && npm run test:run`
Expected: 0 ошибок, тесты зелёные.

- [ ] **Step 6: Commit**

```bash
git add src/lib/actions/employees.ts src/lib/actions/personnel.ts "src/app/(app)/employees/[id]/page.tsx"
git commit -m "feat(hr): дата увольнения и разрез KEP у сотрудника (питают PQ-KEP)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Server actions PQ (профиль, overrides, обороты, Nachunternehmer)

**Files:**
- Create: `src/lib/actions/pqkep.ts`

- [ ] **Step 1: Написать файл целиком**

```ts
// src/lib/actions/pqkep.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import type { EmploymentType, PqStatus } from "@/types/database";

async function requireComplianceAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  if (!canEditModule(session, "compliance")) throw new Error("Forbidden");
  return session;
}

export async function savePqProfile(input: {
  legal_form: string;
  hr_registered: boolean;
  hr_number: string;
  hr_court: string;
  street: string;
  postal_code: string;
  city: string;
  homepage: string;
  branches: { street: string; postal_code: string; city: string }[];
  clients: string[];
  contact_name: string;
  contact_function: string;
  contact_phone: string;
  contact_email: string;
  pq_status: PqStatus;
  pq_number: string;
  pq_listed_since: string | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("pq_company_profiles")
    .upsert({ organization_id: orgId, ...input }, { onConflict: "organization_id" });
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_company_profile",
    entityId: orgId,
    action: "saved",
    payload: { pq_status: input.pq_status },
  });
  revalidatePath("/pqkep");
  revalidatePath("/pqkep/profile");
}

// Переопределения численности: пустые оба значения = удалить строку (вернуться к расчёту).
export async function saveHeadcountOverrides(input: {
  year: number;
  rows: { category: EmploymentType; total_count: number | null; kep_count: number | null }[];
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const toDelete = input.rows.filter((r) => r.total_count === null && r.kep_count === null);
  const toUpsert = input.rows.filter((r) => r.total_count !== null || r.kep_count !== null);

  if (toDelete.length) {
    const { error } = await supabase
      .from("pq_headcount_overrides")
      .delete()
      .eq("organization_id", orgId)
      .eq("year", input.year)
      .in("category", toDelete.map((r) => r.category));
    if (error) throw new Error(error.message);
  }
  if (toUpsert.length) {
    const { error } = await supabase.from("pq_headcount_overrides").upsert(
      toUpsert.map((r) => ({
        organization_id: orgId,
        year: input.year,
        category: r.category,
        total_count: r.total_count,
        kep_count: r.kep_count,
      })),
      { onConflict: "organization_id,year,category" },
    );
    if (error) throw new Error(error.message);
  }
  revalidatePath("/pqkep/data");
  revalidatePath("/pqkep");
}

export async function savePqRevenue(input: {
  year: number;
  total_cents: number | null;
  kep_cents: number | null;
  through_date: string | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase.from("pq_revenues").upsert(
    { organization_id: orgId, ...input },
    { onConflict: "organization_id,year" },
  );
  if (error) throw new Error(error.message);
  revalidatePath("/pqkep/data");
  revalidatePath("/pqkep");
}

export async function addPqSubcontractor(input: { name: string; address: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  if (!input.name.trim()) throw new Error("name_required");

  const { error } = await supabase.from("pq_subcontractors").insert({
    organization_id: orgId,
    name: input.name.trim(),
    address: input.address.trim(),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/pqkep/data");
}

export async function archivePqSubcontractor(input: { id: string }) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("pq_subcontractors")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  revalidatePath("/pqkep/data");
}

export async function savePqSubcontractorRevenue(input: {
  subcontractor_id: string;
  year: number;
  amount_cents: number | null;
}) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase.from("pq_subcontractor_revenues").upsert(
    { organization_id: orgId, ...input },
    { onConflict: "subcontractor_id,year" },
  );
  if (error) throw new Error(error.message);
  revalidatePath("/pqkep/data");
}
```

- [ ] **Step 2: Проверка типов**

Run: `npx tsc --noEmit`
Expected: 0 ошибок.

- [ ] **Step 3: Commit**

```bash
git add src/lib/actions/pqkep.ts
git commit -m "feat(pqkep): server actions профиля, overrides, оборотов и Nachunternehmer

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Query-слой — данные по годам

**Files:**
- Modify: `src/lib/pqkep/query.ts` (добавить в конец файла)

- [ ] **Step 1: Добавить getPqProfile и getPqYearData**

Импорты — добавить к существующим импортам В ВЕРХУ файла:
```ts
import { annualAverageHeadcount, applyHeadcountOverrides } from "./headcount";
import type { YearHeadcounts } from "./headcount";
import type {
  PqCompanyProfile,
  PqRevenue,
  PqSubcontractor,
  PqSubcontractorRevenue,
} from "@/types/database";
```

Функции — в конец файла:
```ts
// ——— PQ-KEP v2: профиль и данные по годам (анкета: N-2, N-1, aktuell N) ———

export async function getPqProfile(orgId: string): Promise<PqCompanyProfile | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("pq_company_profiles")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();
  return (data as PqCompanyProfile | null) ?? null;
}

export type PqYearData = {
  years: [number, number, number]; // [N-2, N-1, N]
  headcounts: Record<number, YearHeadcounts>; // после overrides
  computed: Record<number, YearHeadcounts>; // до overrides (для placeholder в UI)
  overrides: Record<number, { category: EmploymentType; total_count: number | null; kep_count: number | null }[]>;
  revenues: Record<number, PqRevenue | null>;
  subcontractors: (PqSubcontractor & { revenues: Record<number, number | null> })[];
  unknownCount: number; // активные сотрудники без категории — задача владельцу
};

export async function getPqYearData(orgId: string): Promise<PqYearData> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));
  const years: [number, number, number] = [currentYear - 2, currentYear - 1, currentYear];

  const [{ data: employees }, { data: overrides }, { data: revenues }, { data: subs }, { data: subRevenues }] =
    await Promise.all([
      // ВАЖНО: без фильтра archived_at — история нужна для прошлых лет.
      supabase
        .from("employees")
        .select("employment_type, is_kep, employed_since, employed_until, archived_at")
        .eq("organization_id", orgId),
      supabase.from("pq_headcount_overrides").select("*").eq("organization_id", orgId).in("year", years),
      supabase.from("pq_revenues").select("*").eq("organization_id", orgId).in("year", years),
      supabase
        .from("pq_subcontractors")
        .select("*")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .order("name"),
      supabase.from("pq_subcontractor_revenues").select("*").eq("organization_id", orgId).in("year", years),
    ]);

  const headcounts: PqYearData["headcounts"] = {};
  const computed: PqYearData["computed"] = {};
  const overridesByYear: PqYearData["overrides"] = {};
  for (const y of years) {
    const yearOverrides = (overrides ?? []).filter((o) => o.year === y);
    const base = annualAverageHeadcount(
      (employees ?? []) as Parameters<typeof annualAverageHeadcount>[0],
      y,
      today,
    );
    computed[y] = base;
    overridesByYear[y] = yearOverrides.map((o) => ({
      category: o.category as EmploymentType,
      total_count: o.total_count,
      kep_count: o.kep_count,
    }));
    headcounts[y] = applyHeadcountOverrides(base, overridesByYear[y]);
  }

  const revenuesByYear: PqYearData["revenues"] = {};
  for (const y of years) {
    revenuesByYear[y] = ((revenues ?? []).find((r) => r.year === y) as PqRevenue | undefined) ?? null;
  }

  const subcontractors = ((subs ?? []) as PqSubcontractor[]).map((s) => {
    const byYear: Record<number, number | null> = {};
    for (const y of years) {
      const row = (subRevenues ?? []).find(
        (r) => r.subcontractor_id === s.id && r.year === y,
      ) as PqSubcontractorRevenue | undefined;
      byYear[y] = row?.amount_cents ?? null;
    }
    return { ...s, revenues: byYear };
  });

  const unknownCount = (employees ?? []).filter(
    (e) => e.archived_at === null && e.employment_type === "unknown",
  ).length;

  return { years, headcounts, computed, overrides: overridesByYear, revenues: revenuesByYear, subcontractors, unknownCount };
}
```

- [ ] **Step 2: Проверка типов**

Run: `npx tsc --noEmit`
Expected: 0 ошибок.

- [ ] **Step 3: Commit**

```bash
git add src/lib/pqkep/query.ts
git commit -m "feat(pqkep): query-слой профиля и данных по годам (headcount+overrides+обороты)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Страница `/pqkep/profile`

**Files:**
- Create: `src/app/(app)/pqkep/profile/page.tsx`

- [ ] **Step 1: Написать страницу**

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getPqProfile } from "@/lib/pqkep/query";
import { savePqProfile } from "@/lib/actions/pqkep";
import type { PqStatus } from "@/types/database";

export default async function PqProfilePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const profile = await getPqProfile(session.organization.id);

  async function save(formData: FormData) {
    "use server";
    const branches = String(formData.get("branches") ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [street = "", postal_code = "", city = ""] = line.split(";").map((p) => p.trim());
        return { street, postal_code, city };
      });
    await savePqProfile({
      legal_form: String(formData.get("legal_form") ?? "").trim(),
      hr_registered: formData.get("hr_registered") === "on",
      hr_number: String(formData.get("hr_number") ?? "").trim(),
      hr_court: String(formData.get("hr_court") ?? "").trim(),
      street: String(formData.get("street") ?? "").trim(),
      postal_code: String(formData.get("postal_code") ?? "").trim(),
      city: String(formData.get("city") ?? "").trim(),
      homepage: String(formData.get("homepage") ?? "").trim(),
      branches,
      clients: String(formData.get("clients") ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
      contact_name: String(formData.get("contact_name") ?? "").trim(),
      contact_function: String(formData.get("contact_function") ?? "").trim(),
      contact_phone: String(formData.get("contact_phone") ?? "").trim(),
      contact_email: String(formData.get("contact_email") ?? "").trim(),
      pq_status: String(formData.get("pq_status") ?? "none") as PqStatus,
      pq_number: String(formData.get("pq_number") ?? "").trim(),
      pq_listed_since: String(formData.get("pq_listed_since") ?? "").trim() || null,
    });
    redirect("/pqkep");
  }

  const branchesText = (profile?.branches ?? [])
    .map((b) => [b.street, b.postal_code, b.city].join("; "))
    .join("\n");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "pqProfileTitle")}</h1>
        <Link href="/pqkep" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>
      <form action={save} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div>
          <Label htmlFor="legal_form">{t(locale, "pqLegalForm")}</Label>
          <Input id="legal_form" name="legal_form" defaultValue={profile?.legal_form ?? ""} placeholder="GmbH" />
        </div>
        <Checkbox name="hr_registered" label={t(locale, "pqHrRegistered")} defaultChecked={profile?.hr_registered ?? false} />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="hr_number">{t(locale, "pqHrNumber")}</Label>
            <Input id="hr_number" name="hr_number" defaultValue={profile?.hr_number ?? ""} placeholder="HRB 12345" />
          </div>
          <div>
            <Label htmlFor="hr_court">{t(locale, "pqHrCourt")}</Label>
            <Input id="hr_court" name="hr_court" defaultValue={profile?.hr_court ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="street">{t(locale, "pqStreet")}</Label>
          <Input id="street" name="street" defaultValue={profile?.street ?? ""} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="postal_code">{t(locale, "pqPostalCode")}</Label>
            <Input id="postal_code" name="postal_code" defaultValue={profile?.postal_code ?? ""} />
          </div>
          <div>
            <Label htmlFor="city">{t(locale, "pqCity")}</Label>
            <Input id="city" name="city" defaultValue={profile?.city ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="homepage">{t(locale, "pqHomepage")}</Label>
          <Input id="homepage" name="homepage" defaultValue={profile?.homepage ?? ""} />
        </div>
        <div>
          <Label htmlFor="branches">{t(locale, "pqBranches")}</Label>
          <textarea
            id="branches"
            name="branches"
            rows={2}
            defaultValue={branchesText}
            placeholder={t(locale, "pqBranchesHint")}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
          />
        </div>
        <div>
          <Label htmlFor="clients">{t(locale, "pqClients")}</Label>
          <Input id="clients" name="clients" defaultValue={(profile?.clients ?? []).join(", ")} placeholder={t(locale, "pqClientsHint")} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="contact_name">{t(locale, "pqContactName")}</Label>
            <Input id="contact_name" name="contact_name" defaultValue={profile?.contact_name ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_function">{t(locale, "pqContactFunction")}</Label>
            <Input id="contact_function" name="contact_function" defaultValue={profile?.contact_function ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_phone">{t(locale, "phone")}</Label>
            <Input id="contact_phone" name="contact_phone" defaultValue={profile?.contact_phone ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_email">E-Mail</Label>
            <Input id="contact_email" name="contact_email" type="email" defaultValue={profile?.contact_email ?? ""} />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label htmlFor="pq_status">{t(locale, "pqStatusLabel")}</Label>
            <Select id="pq_status" name="pq_status" defaultValue={profile?.pq_status ?? "none"}>
              <option value="none">{t(locale, "pqStatusNone")}</option>
              <option value="in_progress">{t(locale, "pqStatusInProgress")}</option>
              <option value="listed">{t(locale, "pqStatusListed")}</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="pq_number">{t(locale, "pqNumberLabel")}</Label>
            <Input id="pq_number" name="pq_number" defaultValue={profile?.pq_number ?? ""} />
          </div>
          <div>
            <Label htmlFor="pq_listed_since">{t(locale, "pqListedSince")}</Label>
            <Input id="pq_listed_since" name="pq_listed_since" type="date" defaultValue={profile?.pq_listed_since ?? ""} />
          </div>
        </div>
        <button type="submit" className="w-full rounded-xl bg-accent px-4 py-2.5 font-medium text-accent-foreground">
          {t(locale, "save")}
        </button>
      </form>
    </div>
  );
}
```
Примечание исполнителю: если `Checkbox`/`Select`/`Input`/`Label` в `src/components/ui/`
имеют другие пропсы (посмотри их файлы перед использованием) — подстрой вызовы,
образец использования: `src/app/(app)/employees/[id]/page.tsx`. Если ключа `save`
нет в messages.ts (`grep -n '"save"' src/lib/i18n/messages.ts`) — добавить:
`npm run i18n:add -- save "Speichern" "Сохранить" "Salvează" "Save" "Kaydet" "Zapisz"`.

- [ ] **Step 2: Визуальная проверка**

Run: `npm run dev`, открыть `/pqkep/profile`, заполнить, сохранить, открыть снова.
Expected: значения сохранились (upsert), редирект на `/pqkep`.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/pqkep/profile/page.tsx"
git commit -m "feat(pqkep): страница PQ-профиля фирмы (Stammdaten анкеты)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: Страница `/pqkep/data` (матрица, обороты, Nachunternehmer)

**Files:**
- Create: `src/app/(app)/pqkep/data/page.tsx`

- [ ] **Step 1: Написать страницу**

```tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getPqYearData } from "@/lib/pqkep/query";
import {
  addPqSubcontractor,
  archivePqSubcontractor,
  saveHeadcountOverrides,
  savePqRevenue,
  savePqSubcontractorRevenue,
} from "@/lib/actions/pqkep";
import type { EmploymentType } from "@/types/database";

const CATEGORIES: { key: EmploymentType; label: string }[] = [
  { key: "full_time", label: "pqFullTime" },
  { key: "part_time", label: "pqPartTime" },
  { key: "temporary", label: "pqTemporary" },
  { key: "lent_out", label: "pqLentOut" },
  { key: "mini_job", label: "pqMiniJob" },
  { key: "borrowed", label: "pqBorrowed" },
  { key: "managing_director", label: "pqManagingDir" },
];

const euro = (cents: number | null) => (cents === null ? "" : String(Math.round(cents / 100)));
const cents = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : Math.round(Number(s) * 100);
};
const intOrNull = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : Math.max(0, Math.round(Number(s)));
};

export default async function PqDataPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getPqYearData(session.organization.id);
  const today = new Date().toISOString().slice(0, 10);

  async function saveYear(formData: FormData) {
    "use server";
    const year = Number(formData.get("year"));
    await saveHeadcountOverrides({
      year,
      rows: CATEGORIES.map(({ key }) => ({
        category: key,
        total_count: intOrNull(formData.get(`${key}_total`)),
        kep_count: intOrNull(formData.get(`${key}_kep`)),
      })),
    });
  }

  async function saveRevenue(formData: FormData) {
    "use server";
    const year = Number(formData.get("year"));
    const isCurrent = year === Number(today.slice(0, 4));
    await savePqRevenue({
      year,
      total_cents: cents(formData.get("total")),
      kep_cents: cents(formData.get("kep")),
      through_date: isCurrent ? today : null,
    });
  }

  async function addSub(formData: FormData) {
    "use server";
    await addPqSubcontractor({
      name: String(formData.get("name") ?? ""),
      address: String(formData.get("address") ?? ""),
    });
  }

  async function saveSubRevenue(formData: FormData) {
    "use server";
    await savePqSubcontractorRevenue({
      subcontractor_id: String(formData.get("subcontractor_id")),
      year: Number(formData.get("year")),
      amount_cents: cents(formData.get("amount")),
    });
  }

  async function archiveSub(formData: FormData) {
    "use server";
    await archivePqSubcontractor({ id: String(formData.get("id")) });
  }

  const input = "w-16 rounded-lg border border-border bg-background px-1.5 py-1 text-right text-sm";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "pqDataTitle")}</h1>
        <Link href="/pqkep" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>

      {data.unknownCount > 0 && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">
          {tFormat(locale, "pqUnknownWarning", { count: data.unknownCount })}
        </p>
      )}

      {/* Матрица численности: форма на каждый год */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "pqHeadcountTitle")}</p>
        <p className="text-xs text-muted-foreground">{t(locale, "pqOverrideHint")}</p>
        <div className="overflow-x-auto">
          {data.years.map((year) => (
            <form key={year} action={saveYear} className="mb-4">
              <input type="hidden" name="year" value={year} />
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-1 text-left font-medium">{year}</th>
                    <th className="px-1 text-right font-medium">{t(locale, "pqGesamtCol")}</th>
                    <th className="px-1 text-right font-medium">{t(locale, "pqKepCol")}</th>
                  </tr>
                </thead>
                <tbody>
                  {CATEGORIES.map(({ key, label }) => {
                    const override = data.overrides[year].find((o) => o.category === key);
                    const computed = data.computed[year][key];
                    return (
                      <tr key={key} className="border-t border-border">
                        <td className="py-1.5 pr-2">{t(locale, label)}</td>
                        <td className="px-1 text-right">
                          <input
                            name={`${key}_total`}
                            type="number"
                            min={0}
                            className={input}
                            defaultValue={override?.total_count ?? ""}
                            placeholder={String(computed.total)}
                          />
                        </td>
                        <td className="px-1 text-right">
                          <input
                            name={`${key}_kep`}
                            type="number"
                            min={0}
                            className={input}
                            defaultValue={override?.kep_count ?? ""}
                            placeholder={String(computed.kep)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button type="submit" className="mt-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs">
                {t(locale, "save")} · {year}
              </button>
            </form>
          ))}
        </div>
      </section>

      {/* Обороты */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "pqRevenueTitle")}</p>
        {data.years.map((year) => {
          const r = data.revenues[year];
          return (
            <form key={year} action={saveRevenue} className="flex items-end gap-2">
              <input type="hidden" name="year" value={year} />
              <span className="w-12 pb-2 text-sm font-medium">{year}</span>
              <label className="flex-1 text-xs text-muted-foreground">
                {t(locale, "pqRevenueTotal")}
                <input name="total" type="number" min={0} defaultValue={euro(r?.total_cents ?? null)}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-right text-sm" />
              </label>
              <label className="flex-1 text-xs text-muted-foreground">
                {t(locale, "pqRevenueKep")}
                <input name="kep" type="number" min={0} defaultValue={euro(r?.kep_cents ?? null)}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-right text-sm" />
              </label>
              <button type="submit" className="rounded-full border border-border bg-card px-3 py-1.5 text-xs">
                {t(locale, "save")}
              </button>
            </form>
          );
        })}
      </section>

      {/* Nachunternehmer */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "pqSubcontractorsTitle")}</p>
        {data.subcontractors.length === 0 && (
          <p className="text-sm text-muted-foreground">{t(locale, "pqNoSubcontractors")}</p>
        )}
        {data.subcontractors.map((s) => (
          <div key={s.id} className="rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{s.name}</p>
                {s.address && <p className="text-xs text-muted-foreground">{s.address}</p>}
              </div>
              <form action={archiveSub}>
                <input type="hidden" name="id" value={s.id} />
                <button type="submit" className="text-xs text-muted-foreground hover:underline">
                  {t(locale, "pqArchive")}
                </button>
              </form>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {[data.years[1], data.years[2]].map((year) => (
                <form key={year} action={saveSubRevenue} className="flex items-end gap-1">
                  <input type="hidden" name="subcontractor_id" value={s.id} />
                  <input type="hidden" name="year" value={year} />
                  <label className="text-xs text-muted-foreground">
                    {tFormat(locale, "pqSubRevenueYear", { year })}
                    <input name="amount" type="number" min={0} defaultValue={euro(s.revenues[year])}
                      className="mt-1 w-28 rounded-lg border border-border bg-background px-2 py-1 text-right text-sm" />
                  </label>
                  <button type="submit" className="rounded-full border border-border px-2 py-1 text-xs">✓</button>
                </form>
              ))}
            </div>
          </div>
        ))}
        <form action={addSub} className="flex items-end gap-2">
          <label className="flex-1 text-xs text-muted-foreground">
            {t(locale, "pqSubName")}
            <input name="name" required className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm" />
          </label>
          <label className="flex-1 text-xs text-muted-foreground">
            {t(locale, "pqSubAddress")}
            <input name="address" className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm" />
          </label>
          <button type="submit" className="rounded-full border border-border bg-card px-3 py-1.5 text-xs">
            {t(locale, "pqAddSubcontractor")}
          </button>
        </form>
      </section>
    </div>
  );
}
```
Примечание: если `tFormat` не существует (`grep -n "tFormat" src/lib/i18n/messages.ts`) —
использовать существующий механизм подстановки проекта (см. использование
`vacationRemaining` в `src/app/(app)/employees/[id]/page.tsx:136`); ключ `archive`
проверить греп-ом, при отсутствии добавить через i18n:add:
`npm run i18n:add -- archive "Archivieren" "В архив" "Arhivează" "Archive" "Arşivle" "Archiwizuj"`.

- [ ] **Step 2: Визуальная проверка**

Run: `npm run dev`, открыть `/pqkep/data`.
Expected: матрица трёх лет с placeholder-значениями авторасчёта; ввод переопределения
сохраняется и после перезагрузки показан в input (placeholder остаётся расчётным);
обороты сохраняются; субподрядчик добавляется, оборот к нему сохраняется, архив убирает из списка.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/pqkep/data/page.tsx"
git commit -m "feat(pqkep): страница данных по годам — матрица численности, обороты, Nachunternehmer

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Ссылки с главной `/pqkep`

**Files:**
- Modify: `src/app/(app)/pqkep/page.tsx` (после заголовка, перед секцией автопарка)

- [ ] **Step 1: Добавить навигационные карточки**

После закрывающего `</div>` блока заголовка (строка ~37) вставить:
```tsx
      <div className="grid grid-cols-2 gap-2">
        <Link href="/pqkep/profile" className="rounded-2xl bg-card p-3 text-sm font-medium shadow-sm hover:bg-muted">
          {t(locale, "pqProfileLink")} →
        </Link>
        <Link href="/pqkep/data" className="rounded-2xl bg-card p-3 text-sm font-medium shadow-sm hover:bg-muted">
          {t(locale, "pqDataLink")} →
        </Link>
      </div>
```

- [ ] **Step 2: Проверка**

Run: `npm run dev`, открыть `/pqkep`.
Expected: две карточки-ссылки ведут на подстраницы.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/pqkep/page.tsx"
git commit -m "feat(pqkep): ссылки на профиль и данные по годам с главной PQ-KEP

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Seed пилотных данных

**Files:**
- Modify: `scripts/seed-pilot.ts` (после вставки employees, строка ~173)

- [ ] **Step 1: Дополнить seed**

После блока `console.log("Inserted", employees.length, "employees")` добавить
(идентификатор организации в seed уже есть — использовать ту же переменную, что в
соседних insert'ах, далее `orgId`):
```ts
  // ——— PQ-KEP v2: категории занятости, профиль, обороты, Nachunternehmer ———
  {
    const { data: seededEmployees } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .order("full_name");
    const list = seededEmployees ?? [];
    // Разнообразие категорий: большинство — Vollzeit, пара Teilzeit, один Minijob,
    // один GF ausführend; один не-KEP (например, офис).
    for (let i = 0; i < list.length; i++) {
      const employment_type =
        i === 0 ? "managing_director" : i <= 2 ? "part_time" : i === 3 ? "mini_job" : "full_time";
      await supabase
        .from("employees")
        .update({
          employment_type,
          is_kep: i !== 4,
          employed_since: i % 2 === 0 ? "2024-03-01" : "2025-02-01",
        })
        .eq("id", list[i].id);
    }

    await supabase.from("pq_company_profiles").upsert(
      {
        organization_id: orgId,
        legal_form: "GmbH",
        hr_registered: true,
        hr_number: "HRB 12345",
        hr_court: "Amtsgericht Dortmund",
        street: "Musterstraße 12",
        postal_code: "44135",
        city: "Dortmund",
        homepage: "www.beispiel-kurier.de",
        branches: [],
        clients: ["GLS Germany", "DPD Deutschland"],
        contact_name: "Mustermann, Max",
        contact_function: "Geschäftsführer",
        contact_phone: "+49 175 000 00 00",
        contact_email: "info@beispiel-kurier.de",
        pq_status: "in_progress",
      },
      { onConflict: "organization_id" },
    );

    const year = new Date().getFullYear();
    await supabase.from("pq_revenues").upsert(
      [
        { organization_id: orgId, year: year - 2, total_cents: 89000000, kep_cents: 87500000 },
        { organization_id: orgId, year: year - 1, total_cents: 112000000, kep_cents: 109800000 },
        {
          organization_id: orgId,
          year,
          total_cents: 59000000,
          kep_cents: 58100000,
          through_date: new Date().toISOString().slice(0, 10),
        },
      ],
      { onConflict: "organization_id,year" },
    );

    // Переопределение года N-2 (до внедрения KEPwise).
    await supabase.from("pq_headcount_overrides").upsert(
      [
        { organization_id: orgId, year: year - 2, category: "full_time", total_count: 12, kep_count: 12 },
        { organization_id: orgId, year: year - 2, category: "mini_job", total_count: 2, kep_count: 2 },
      ],
      { onConflict: "organization_id,year,category" },
    );

    const { data: sub } = await supabase
      .from("pq_subcontractors")
      .insert({ organization_id: orgId, name: "Flink Kurier UG", address: "Hansastr. 8, 44137 Dortmund" })
      .select("id")
      .single();
    if (sub) {
      await supabase.from("pq_subcontractor_revenues").upsert(
        [
          { organization_id: orgId, subcontractor_id: sub.id, year: year - 1, amount_cents: 8600000 },
          { organization_id: orgId, subcontractor_id: sub.id, year, amount_cents: 4450000 },
        ],
        { onConflict: "subcontractor_id,year" },
      );
    }
    console.log("Seeded PQ-KEP v2 data");
  }
```
Примечание: перед вставкой посмотреть, как в файле называется переменная id
организации (строки ~150-175), и использовать её имя вместо `orgId`, если отличается.

- [ ] **Step 2: Прогнать seed**

Run: `npm run db:reset && npm run seed`
Expected: «Seeded PQ-KEP v2 data»; `/pqkep/data` под `admin@kepwise.local` показывает
категории, overrides года N-2 и обороты.

- [ ] **Step 3: Commit**

```bash
git add scripts/seed-pilot.ts
git commit -m "feat(seed): пилотные данные PQ-KEP v2 (профиль, категории, обороты, Nachunternehmer)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Финальная проверка этапа

- [ ] **Step 1: Полный прогон**

Run: `npm run lint && npm run test:run && npm run build`
Expected: всё зелёное.

- [ ] **Step 2: Сквозная визуальная проверка**

Run: `npm run dev`; под `admin@kepwise.local / kepwise-demo`:
1. `/settings/team` — модуль PQ-KEP выдаётся сотруднику.
2. Карточка сотрудника — новые категории занятости, дата увольнения, чекбокс KEP.
3. `/pqkep` → карточки-ссылки → `/pqkep/profile` и `/pqkep/data` работают, данные сохраняются.
4. Архивирование сотрудника проставляет `employed_until` (проверить в карточке после восстановления — поле очищено).

- [ ] **Step 3: Подготовить миграцию для облака**

Вывести пользователю в чат ПОЛНЫЙ текст `supabase/migrations/20260720120000_070_pqkep_v2.sql`
+ проверочный запрос:
```sql
select count(*) from information_schema.tables
where table_name in ('pq_company_profiles','pq_headcount_overrides','pq_revenues',
  'pq_subcontractors','pq_subcontractor_revenues','pq_documents','employee_ausweis_notices');
-- ожидается 7
```
Напомнить: применить в SQL Editor облака ДО `/ship` этого этапа.

---

## Вне этапа 1 (следующие планы)

- Этап 2 — реестр справок `/pqkep/documents` + upload + `nachweise.ts` + напоминания.
- Этап 3 — редизайн `/pqkep` в «Центр готовности» (кольцо, задачи) + `computeReadiness`.
- Этап 4 — отчёт PDF (обложка + Ampel + Datenblatt) + перестройка Excel.
- Этап 5 — уведомления § 2a (генерация + журнал + покрытие).
