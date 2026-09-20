# Годовой инструктаж — план фазы 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Менеджер проводит годовой инструктаж по охране труда, собирает подпись каждого сотрудника за один обход депо с телефона и выгружает PDF-Nachweis для проверки BG Verkehr.

**Architecture:** Одна миграция (153) с двумя таблицами и стражами в БД; чистые правила в `src/lib/briefings/` с Vitest; server actions с гардом `compliance`; четыре экрана в хабе `/compliance-management`; PDF на существующем конвейере отчётов (`ReportDocument` → `renderPdf`); групповые напоминания в существующей ленте.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase (Postgres + RLS + Storage), Vitest, @react-pdf/renderer через `src/lib/reports/render/pdf.tsx`.

**Spec:** `docs/superpowers/specs/2026-09-16-annual-briefing-design.md` — читать вместе с планом.

## Global Constraints

- Модуль — `compliance`. Чтение: `module_org_ids('compliance')` в RLS и `hasModuleAccess(session, "compliance")` на страницах. Запись: `edit_org_ids('compliance')` в RLS и `canEditModule(session, "compliance")` в actions (включает биллинг-гейт `canWrite`).
- RLS — только через set-returning хелперы миграции 116 (`member_org_ids()`, `module_org_ids(p_module)`, `edit_org_ids(p_module)`). Скалярные `current_user_has_module` не использовать никогда: перф-инцидент 12.09.
- Ошибки из server actions — `new ActionError("код")` из `src/lib/actions/action-error.ts`, на клиенте `errorCode(e)` из `@/lib/i18n/action-errors`. `throw new Error` в прод-сборке теряет текст.
- Даты «сегодня» на сервере — `todayIn(session.organization.timezone)`, в клиентских формах — `localToday()` из `src/lib/i18n/local-date.ts`. `new Date().toISOString().slice(0,10)` запрещён сторожем.
- Выборки растущих таблиц — `readAll` из `src/lib/supabase/paged.ts` (PostgREST режет на 1000 строк молча).
- `.delete()` и `.update()`, от результата которых зависит логика, — с `.select("id")`: отказ RLS даёт ноль строк без ошибки.
- Никаких `select("*")` в payload страниц — явные списки колонок.
- Ссылки на `/api/...` — обычный `<a>`, не `<Link>`: Next исполняет роут дважды.
- Новые строки — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, все 6 локалей сразу. Термины по `docs/i18n-glossary.md`: `Unterweisung`, `Jahresunterweisung`, `Nachweis` по-немецки не переводятся.
- `src/lib/assistant/app-guide.ts` правится **в том же коммите**, что и новый экран, иначе падает `app-guide.test.ts`.
- Миграция применяется в облаке владельцем через SQL Editor **до** пуша зависимого кода; файл всё равно лежит в `supabase/migrations/` для `npm run db:reset`.
- После `npm run db:reset` — всегда `docker restart supabase_kong_kepwise`, иначе сид падает с 502.
- Подписи и материалы — приватные бакеты; путь строится на сервере из `organization_id` сессии, никогда из формы.
- Проверка поведения и текстов ошибок — только прод-сборкой (`npm run build && PORT=3100 npm run start`).

## Структура файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260916150000_153_annual_briefing.sql` | две таблицы, RLS, гранты, стражи |
| `src/types/database.ts` | типы `StaffBriefing`, `StaffBriefingParticipant`, enum'ы |
| `src/lib/briefings/rules.ts` | чистые правила: кто участвует, цикл, охват, можно ли закрыть |
| `src/lib/briefings/rules.test.ts` | Vitest на правила |
| `src/lib/briefings/query.ts` | чтение для экранов (явные колонки, `readAll`) |
| `src/lib/actions/briefings.ts` | все server actions + гард + журнал |
| `src/app/(app)/compliance-management/briefings/page.tsx` | список и долги |
| `src/app/(app)/compliance-management/briefings/new/page.tsx` | создание |
| `src/app/(app)/compliance-management/briefings/[id]/page.tsx` | карточка, закрытие, аннулирование |
| `src/app/(app)/compliance-management/briefings/[id]/round/page.tsx` | обход |
| `src/components/briefings/*` | клиентские формы, лист подписи, шаг закрытия |
| `src/lib/briefings/export-server.ts` | сбор `ReportDocument` + подписи в `ImageMap` |
| `src/app/api/reports/briefing/route.ts` | выгрузка PDF |
| `src/lib/reminders/query.ts` | блок напоминаний `briefing` |

---

### Task 1: Миграция 153 и типы

**Files:**
- Create: `supabase/migrations/20260916150000_153_annual_briefing.sql`
- Modify: `src/types/database.ts`

**Interfaces:**
- Consumes: хелперы `member_org_ids()`, `module_org_ids(text)`, `edit_org_ids(text)` (миграция 116), триггер `set_updated_at()`.
- Produces: таблицы `staff_briefings`, `staff_briefing_participants`; типы `StaffBriefing`, `StaffBriefingParticipant`, `BriefingCategory`, `BriefingStatus`, `BriefingParticipantStatus`, `BriefingDeliveryMode`.

- [ ] **Шаг 1: Написать миграцию**

```sql
-- 153: годовой инструктаж (Jahresunterweisung) с подписью каждого сотрудника.
-- § 12 ArbSchG (в рабочее время, привязан к рабочему месту), § 4 DGUV Vorschrift 1
-- (минимум раз в год, документируется, «раздать документы недостаточно»),
-- § 14 Abs. 2 GefStoffV (устно + подтверждение), § 29 Abs. 2 JArbSchG (полгода до 18).
-- Подписи — улика: append-only, правятся только до закрытия и только через 'voided'.

create table public.staff_briefings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  category text not null check (category in
    ('arbeitsschutz','datenschutz','fahrer_uvv','ladungssicherung','brandschutz','gefahrstoffe')),
  title text not null check (length(btrim(title)) > 0),
  content_summary text not null default '',
  briefing_date date not null,
  duration_minutes integer not null check (duration_minutes between 1 and 600),
  instructor_name text not null check (length(btrim(instructor_name)) > 0),
  instructor_role text not null default '',
  job_roles text[] not null check (array_length(job_roles, 1) >= 1),
  material_path text,
  material_name text,
  delivery_mode text check (delivery_mode in ('praesenz','video_live','material_plus_gespraech')),
  comprehension_checked boolean not null default false,
  comprehension_note text not null default '',
  questions_logged boolean not null default false,
  status text not null default 'draft' check (status in ('draft','closed','annulled')),
  closed_at timestamptz,
  annulled_at timestamptz,
  annulled_by uuid references auth.users (id) on delete set null,
  annul_reason text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_briefings_annul_reason check (
    status <> 'annulled' or length(btrim(coalesce(annul_reason, ''))) > 0)
);
create index staff_briefings_org_idx on public.staff_briefings (organization_id);
create index staff_briefings_org_date_idx on public.staff_briefings (organization_id, briefing_date desc);
create index staff_briefings_org_cat_idx on public.staff_briefings (organization_id, category, briefing_date desc);

create table public.staff_briefing_participants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  briefing_id uuid not null references public.staff_briefings (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  job_role text not null,
  status text not null default 'pending'
    check (status in ('pending','signed','paper','absent','voided')),
  signer_name text,
  signature_path text,
  confirm_locale text check (confirm_locale in ('de','ru','ro','en','tr','pl')),
  cycle_months integer not null default 12 check (cycle_months in (6, 12)),
  absent_reason text,
  void_reason text,
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint staff_briefing_participants_void_reason check (
    status <> 'voided' or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint staff_briefing_participants_signed check (
    status not in ('signed','paper') or (signature_path is not null and signed_at is not null))
);
-- Живая строка на человека одна; отменённые подписи остаются рядом как след правки.
create unique index staff_briefing_participants_alive_idx
  on public.staff_briefing_participants (briefing_id, employee_id)
  where status <> 'voided';
create index staff_briefing_participants_org_idx on public.staff_briefing_participants (organization_id);
create index staff_briefing_participants_briefing_idx on public.staff_briefing_participants (briefing_id);
create index staff_briefing_participants_employee_idx
  on public.staff_briefing_participants (organization_id, employee_id, created_at desc);

create trigger staff_briefings_set_updated_at
  before update on public.staff_briefings
  for each row execute function public.set_updated_at();

-- Страж 1: закрытая запись неизменяема, кроме догрузки материала и аннулирования.
create or replace function public.staff_briefings_guard()
returns trigger language plpgsql as $$
declare
  pending_count integer;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if old.status = 'annulled' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status = 'closed' then
    if new.status = 'annulled' then
      return new;
    end if;
    if (new.category, new.title, new.content_summary, new.briefing_date, new.duration_minutes,
        new.instructor_name, new.instructor_role, new.job_roles, new.delivery_mode,
        new.comprehension_checked, new.questions_logged, new.status)
       is distinct from
       (old.category, old.title, old.content_summary, old.briefing_date, old.duration_minutes,
        old.instructor_name, old.instructor_role, old.job_roles, old.delivery_mode,
        old.comprehension_checked, old.questions_logged, old.status) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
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
  end if;

  return new;
end;
$$;

create trigger staff_briefings_guard_trg
  before update or delete on public.staff_briefings
  for each row execute function public.staff_briefings_guard();

-- Страж 2: подпись — улика.
create or replace function public.staff_briefing_participants_guard()
returns trigger language plpgsql as $$
declare
  parent_status text;
begin
  select status into parent_status from public.staff_briefings
   where id = coalesce(new.briefing_id, old.briefing_id);

  if tg_op = 'DELETE' then
    if old.status in ('signed','paper','voided') then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if parent_status <> 'draft' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status in ('signed','paper') and new.status not in ('voided', old.status) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if old.status in ('signed','paper') and new.status = old.status
     and (new.signature_path, new.signed_at, new.signer_name)
         is distinct from (old.signature_path, old.signed_at, old.signer_name) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if old.status = 'voided' and new.status <> 'pending' then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger staff_briefing_participants_guard_trg
  before update or delete on public.staff_briefing_participants
  for each row execute function public.staff_briefing_participants_guard();

alter table public.staff_briefings enable row level security;
alter table public.staff_briefing_participants enable row level security;

grant select, insert, update, delete on public.staff_briefings to authenticated;
grant select, insert, update, delete on public.staff_briefing_participants to authenticated;

create policy "staff briefings select" on public.staff_briefings
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('compliance')));

create policy "staff briefings write" on public.staff_briefings
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')));

create policy "staff briefing participants select" on public.staff_briefing_participants
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('compliance')));

create policy "staff briefing participants write" on public.staff_briefing_participants
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')));
```

- [ ] **Шаг 2: Прогнать локально**

```bash
npm run db:reset && docker restart supabase_kong_kepwise && npm run seed
```
Ожидается: миграции применились без ошибок, сид прошёл.

- [ ] **Шаг 3: Проверить стражей запросом**

```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres -c "
insert into public.staff_briefings (organization_id, category, title, briefing_date, duration_minutes, instructor_name, job_roles)
select id, 'arbeitsschutz', 'Test', current_date, 45, 'Chef', array['driver'] from public.organizations limit 1
returning id;"
```
Затем перевод этой записи в `closed` без участников — ожидается `briefing_no_participants`; после вставки одного участника в `pending` — `briefing_participants_pending`. Тестовые строки удалить.

- [ ] **Шаг 4: Добавить типы**

В `src/types/database.ts` рядом с `JobRole`:

```ts
export type BriefingCategory =
  | "arbeitsschutz" | "datenschutz" | "fahrer_uvv"
  | "ladungssicherung" | "brandschutz" | "gefahrstoffe";
export const BRIEFING_CATEGORIES: BriefingCategory[] = [
  "arbeitsschutz", "datenschutz", "fahrer_uvv", "ladungssicherung", "brandschutz", "gefahrstoffe",
];
export type BriefingStatus = "draft" | "closed" | "annulled";
export type BriefingDeliveryMode = "praesenz" | "video_live" | "material_plus_gespraech";
export type BriefingParticipantStatus = "pending" | "signed" | "paper" | "absent" | "voided";

export interface StaffBriefing {
  id: string;
  organization_id: string;
  category: BriefingCategory;
  title: string;
  content_summary: string;
  briefing_date: string;
  duration_minutes: number;
  instructor_name: string;
  instructor_role: string;
  job_roles: JobRole[];
  material_path: string | null;
  material_name: string | null;
  delivery_mode: BriefingDeliveryMode | null;
  comprehension_checked: boolean;
  comprehension_note: string;
  questions_logged: boolean;
  status: BriefingStatus;
  closed_at: string | null;
  annulled_at: string | null;
  annulled_by: string | null;
  annul_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaffBriefingParticipant {
  id: string;
  organization_id: string;
  briefing_id: string;
  employee_id: string;
  job_role: JobRole;
  status: BriefingParticipantStatus;
  signer_name: string | null;
  signature_path: string | null;
  confirm_locale: string | null;
  cycle_months: 6 | 12;
  absent_reason: string | null;
  void_reason: string | null;
  signed_at: string | null;
  created_at: string;
}
```

- [ ] **Шаг 5: Проверки и коммит**

```bash
npm run test:run && npm run lint
git add supabase/migrations/20260916150000_153_annual_briefing.sql src/types/database.ts
git commit -m "feat(briefings): миграция 153 — инструктажи и подписи участников"
```

---

### Task 2: Чистые правила и тесты

**Files:**
- Create: `src/lib/briefings/rules.ts`, `src/lib/briefings/rules.test.ts`

**Interfaces:**
- Consumes: типы из Task 1.
- Produces:
  - `worksOn(e: BriefingEmployee, date: string): boolean`
  - `participantsFor(employees: BriefingEmployee[], jobRoles: JobRole[], date: string): { included: { employee_id: string; job_role: JobRole; cycle_months: 6 | 12 }[]; excluded: { employee_id: string; reason: "not_working" | "other_role" }[] }`
  - `cycleMonths(e: BriefingEmployee, date: string): 6 | 12`
  - `nextDueOn(from: string, months: 6 | 12): string`
  - `lastCoverage(rows: CoverageRow[], category: BriefingCategory): CoverageRow | null`
  - `briefingStatus(last: CoverageRow | null, today: string): "ok" | "due_soon" | "overdue" | "never"`
  - `canClose(b: ClosableBriefing, rows: { status: BriefingParticipantStatus }[]): { ok: true } | { ok: false; code: string }`
  - `coverageGaps(employees: BriefingEmployee[], rows: CoverageRow[], briefings: { category: BriefingCategory; job_roles: JobRole[]; status: BriefingStatus }[], today: string)`
- Тип `BriefingEmployee = Pick<Employee, "id" | "job_role" | "is_active" | "birth_date" | "employed_since" | "internship_started_on" | "employed_until" | "archived_at">`.

- [ ] **Шаг 1: Написать падающие тесты**

```ts
import { describe, it, expect } from "vitest";
import { worksOn, participantsFor, cycleMonths, nextDueOn, briefingStatus, canClose } from "./rules";

const base = {
  id: "e1", job_role: "driver" as const, is_active: true, birth_date: null,
  employed_since: null, internship_started_on: null, employed_until: null, archived_at: null,
};

describe("worksOn", () => {
  it("человек без дат считается работающим: у импорта дата контракта часто пуста", () => {
    expect(worksOn(base, "2026-09-16")).toBe(true);
  });
  it("стажёр без контракта работает от даты стажировки", () => {
    expect(worksOn({ ...base, internship_started_on: "2026-09-01" }, "2026-09-16")).toBe(true);
    expect(worksOn({ ...base, internship_started_on: "2026-10-01" }, "2026-09-16")).toBe(false);
  });
  it("принятый в день инструктажа попадает, уволенный в день инструктажа тоже", () => {
    expect(worksOn({ ...base, employed_since: "2026-09-16" }, "2026-09-16")).toBe(true);
    expect(worksOn({ ...base, employed_until: "2026-09-16" }, "2026-09-16")).toBe(true);
  });
  it("архивированный и неактивный не попадают", () => {
    expect(worksOn({ ...base, archived_at: "2026-09-01T10:00:00Z" }, "2026-09-16")).toBe(false);
    expect(worksOn({ ...base, is_active: false }, "2026-09-16")).toBe(false);
  });
});

describe("participantsFor", () => {
  it("называет причину, по которой человек не попал", () => {
    const res = participantsFor(
      [base, { ...base, id: "e2", job_role: "office" }, { ...base, id: "e3", is_active: false }],
      ["driver"], "2026-09-16");
    expect(res.included.map((r) => r.employee_id)).toEqual(["e1"]);
    expect(res.excluded).toEqual([
      { employee_id: "e2", reason: "other_role" },
      { employee_id: "e3", reason: "not_working" },
    ]);
  });
});

describe("cycleMonths", () => {
  it("до 18 — полгода (§ 29 Abs. 2 JArbSchG), возраст на дату инструктажа", () => {
    expect(cycleMonths({ ...base, birth_date: "2009-10-01" }, "2026-09-16")).toBe(6);
    expect(cycleMonths({ ...base, birth_date: "2008-09-16" }, "2026-09-16")).toBe(12);
  });
  it("без даты рождения — годовой цикл", () => {
    expect(cycleMonths(base, "2026-09-16")).toBe(12);
  });
});

describe("nextDueOn", () => {
  it("держит конец месяца: 31 августа + 6 месяцев = 28 февраля", () => {
    expect(nextDueOn("2025-08-31", 6)).toBe("2026-02-28");
  });
  it("29 февраля + 12 месяцев = 28 февраля", () => {
    expect(nextDueOn("2024-02-29", 12)).toBe("2025-02-28");
  });
});

describe("briefingStatus", () => {
  const row = (date: string, months: 6 | 12) => ({ briefing_date: date, cycle_months: months, category: "arbeitsschutz" as const });
  it("нет подписи — never", () => expect(briefingStatus(null, "2026-09-16")).toBe("never"));
  it("за 30 дней до срока — due_soon", () =>
    expect(briefingStatus(row("2025-10-10", 12), "2026-09-16")).toBe("due_soon"));
  it("после срока — overdue", () =>
    expect(briefingStatus(row("2025-09-01", 12), "2026-09-16")).toBe("overdue"));
});

describe("canClose", () => {
  const b = { category: "arbeitsschutz" as const, delivery_mode: "praesenz" as const,
    comprehension_checked: false, questions_logged: false };
  it("не закрывает, пока кто-то не отмечен", () => {
    expect(canClose(b, [{ status: "signed" }, { status: "pending" }]))
      .toEqual({ ok: false, code: "briefingParticipantsPending" });
  });
  it("дистанционный формат требует понимания и вопросов", () => {
    expect(canClose({ ...b, delivery_mode: "material_plus_gespraech" }, [{ status: "signed" }]))
      .toEqual({ ok: false, code: "briefingProofIncomplete" });
  });
  it("опасные вещества — только очно (§ 14 Abs. 2 GefStoffV)", () => {
    expect(canClose({ ...b, category: "gefahrstoffe", delivery_mode: "video_live" }, [{ status: "signed" }]))
      .toEqual({ ok: false, code: "briefingOralRequired" });
  });
  it("очный формат с отмеченными участниками закрывается", () => {
    expect(canClose(b, [{ status: "signed" }, { status: "absent" }])).toEqual({ ok: true });
  });
  it("отменённые подписи не считаются участниками", () => {
    expect(canClose(b, [{ status: "voided" }])).toEqual({ ok: false, code: "briefingNoParticipants" });
  });
});
```

- [ ] **Шаг 2: Убедиться, что тесты падают**

Run: `npx vitest run src/lib/briefings/rules.test.ts`
Ожидается: FAIL, модуль не найден.

- [ ] **Шаг 3: Реализовать правила**

`worksOn`: `is_active && !archived_at && (employed_until == null || employed_until >= date) && startOf(e) <= date`, где `startOf` — ранняя из `employed_since` и `internship_started_on`, а если обеих нет — считается «работает» (`startOf` возвращает `null` → условие истинно). Сравнение дат — лексикографическое по `YYYY-MM-DD`, без `new Date()`.

`cycleMonths`: возраст на дату инструктажа считается по строкам (`birth_date` + 18 лет ≤ date → 12, иначе 6); пустая дата → 12.

`nextDueOn`: прибавить месяцы к `YYYY-MM-DD` с зажимом дня в последний день месяца (никакого `setMonth` на `Date` — он переносит 31-е на 3-е число).

`lastCoverage`: последняя по `briefing_date` строка нужной категории со `status in ('signed','paper')` из незакрытых-неаннулированных исключается — берутся только записи со `status = 'closed'`.

`briefingStatus`: `never` при `last == null`; иначе `due = nextDueOn(last.briefing_date, last.cycle_months)`; `overdue` если `today > due`, `due_soon` если `today >= due − 30 дней`, иначе `ok`.

`canClose`: порядок проверок — `delivery_mode` есть → `gefahrstoffe` требует `praesenz` → дистанционный требует обеих галочек → нет `pending` → есть хотя бы один участник не `voided`. Коды возврата совпадают с ключами i18n (Task 9).

`coverageGaps`: для каждого активного сотрудника и каждой категории, по которой существует закрытый инструктаж, охватывающий его должность, — `briefingStatus`; возвращает `{ never: string[]; overdue: string[]; dueSoon: string[]; uncoveredRoles: JobRole[] }`, где `uncoveredRoles` — должности активных сотрудников, не встречавшиеся ни в одном закрытом инструктаже.

- [ ] **Шаг 4: Тесты зелёные**

Run: `npx vitest run src/lib/briefings/rules.test.ts` → PASS.

- [ ] **Шаг 5: Коммит**

```bash
git add src/lib/briefings/rules.ts src/lib/briefings/rules.test.ts
git commit -m "feat(briefings): правила состава, цикла и охвата"
```

---

### Task 3: Server actions

**Files:**
- Create: `src/lib/actions/briefings.ts`, `src/lib/briefings/query.ts`
- Modify: `src/lib/storage/paths.ts` (добавить `signatures: "signatures"` в `STORAGE_BUCKETS`)

**Interfaces:**
- Consumes: правила Task 2, `getSessionContext`, `hasOrgContext`, `canEditModule`, `ActionError`, `recordAuditEvent`, `parseSignatureDataUrl`, `readAll`, `todayIn`.
- Produces: `createBriefing`, `recomposeParticipants`, `signParticipant`, `markParticipantPaper`, `markParticipantAbsent`, `voidParticipantSignature`, `markRemainingAbsent`, `closeBriefing`, `annulBriefing`, `deleteDraftBriefing`; чтения `listBriefings`, `getBriefing`, `getRoundList`, `getCoverage`.

- [ ] **Шаг 1: Гард и создание**

```ts
async function requireBriefingAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "compliance")) throw new ActionError("Forbidden");
  return session;
}
```

`createBriefing(input)`: гард → `participantsFor` по активным сотрудникам организации (чтение явных колонок через `readAll`) → вставка записи (`.select("id")`) → вставка строк участников одним `insert` **однородных** объектов (PostgREST в пакетной вставке подставляет NULL, а не умолчание схемы — поэтому все ключи одинаковы) → `recordAuditEvent({ entityType: "staff_briefing", action: "created", payload: { category, job_roles, participants: n } })`.

- [ ] **Шаг 2: Подпись**

`signParticipant({ briefingId, participantId, dataUrl, locale })`: гард → `parseSignatureDataUrl` (null → `ActionError("briefingSignatureInvalid")`) → путь `${orgId}/briefing/${briefingId}/${employeeId}.png`, загрузка в бакет `signatures` с `upsert: false` → `update` строки: `status='signed'`, `signer_name` = снимок `employees.full_name`, `signature_path`, `confirm_locale`, `signed_at = new Date().toISOString()`, с `.select("id")`; ноль строк → `ActionError("briefingSignatureImmutable")` → журнал.

`markParticipantPaper` — тот же путь, файл скана `${orgId}/briefing/${briefingId}/paper-${employeeId}.<ext>`, `status='paper'`.
`markParticipantAbsent` — `status='absent'` + причина.
`voidParticipantSignature` — `status='voided'` + `void_reason`, затем вставка новой строки `pending` для того же сотрудника (частичный уникальный индекс это разрешает).
`markRemainingAbsent({ briefingId, reason })` — один `update ... where status='pending'` на всю запись.

- [ ] **Шаг 3: Закрытие, аннулирование, удаление**

`closeBriefing`: гард → читает запись и строки → `canClose` → при отказе `ActionError(code)` (тот же код, что вернёт триггер, — интерфейс объясняет до отправки, БД ловит гонку) → `update status='closed', closed_at` → журнал.
`annulBriefing({ id, reason })`: пустая причина → `ActionError("briefingAnnulReasonRequired")`; `update status='annulled'` с `.select("id")`; журнал `action: "annulled"`.
`deleteDraftBriefing`: отказ, если есть строки со `status <> 'pending'` (`ActionError("briefingHasSignatures")`); иначе `delete().select("id")`.
`recomposeParticipants`: пересчёт `participantsFor`; если подписавший выпадает из нового набора — `ActionError("briefingRecomposeSigned")` со списком имён в `payload` журнала; иначе добавить недостающих и удалить лишние `pending`.

- [ ] **Шаг 4: Тест на гард**

```ts
it("отказ без права compliance не трогает данные", async () => { /* мок сессии без модуля */ });
```
Пишется по образцу существующих тестов actions в `src/lib/actions/*.test.ts`.

- [ ] **Шаг 5: Проверки и коммит**

```bash
npm run test:run && npm run lint
git add src/lib/actions/briefings.ts src/lib/briefings/query.ts src/lib/storage/paths.ts
git commit -m "feat(briefings): действия — создание, подписи, закрытие, аннулирование"
```

---

### Task 4: Список и создание

**Files:**
- Create: `src/app/(app)/compliance-management/briefings/page.tsx`, `.../new/page.tsx`, `src/components/briefings/briefing-form.tsx`, `src/components/briefings/role-picker.tsx`

**Interfaces:** Consumes Task 2 и 3. Produces экраны и компонент выбора должностей.

- [ ] **Шаг 1:** Список: строки инструктажей (дата, категория, название, должности, «41 из 47», статус), сверху блок долгов из `coverageGaps` («12 просрочены», «3 без инструктажа», «должности без инструктажа: склад, офис»), пусто — одна подсказка «Создать инструктаж» со ссылкой, а не пустая таблица.
- [ ] **Шаг 2:** Форма создания: категория (селект), название, дата (`localToday()` по умолчанию), продолжительность, кто проводит и роль, темы (textarea), `RolePicker` с галочками и живым счётчиком «попадёт N», раскрывающаяся строка «не попадут M — показать» со списком и причиной, файл материала.
- [ ] **Шаг 3:** Гард страниц: `hasModuleAccess(session, "compliance")`, иначе `redirect(homePath(session))`.
- [ ] **Шаг 4:** Глазами на прод-сборке в 390 px и 1280 px.
- [ ] **Шаг 5:** Коммит `feat(briefings): список и создание инструктажа`.

---

### Task 5: Карточка, обход и закрытие

**Files:**
- Create: `.../[id]/page.tsx`, `.../[id]/round/page.tsx`, `src/components/briefings/round-view.tsx`, `src/components/briefings/confirm-sheet.tsx`, `src/components/briefings/close-dialog.tsx`

**Interfaces:** Consumes `SignaturePad` (`value: string | null`, `onChange: (dataUrl: string | null) => void`), действия Task 3.

- [ ] **Шаг 1:** Карточка: шапка, ссылка на материал, счётчик, строка «у N участников нет даты рождения — считаем годовой цикл», список участников с состояниями, кнопки «Обход», «Закрыть», «Выгрузить», «Пересобрать состав», «Аннулировать», «Удалить» (по состоянию записи).
- [ ] **Шаг 2:** Обход: одна колонка, поиск, прогресс, переключатель «только неподписавшие» (включён), тык → `ConfirmSheet`.
- [ ] **Шаг 3:** `ConfirmSheet`: над холстом — ФИО, тема, дата, кто проводит и фраза подтверждения; переключатель языка на 6 локалей меняет весь текст листа и уходит в `confirm_locale`; под холстом — «Готово» и «Очистить». После сохранения — сразу следующий неподписавший.
- [ ] **Шаг 4:** `CloseDialog`: формат проведения, две галочки, поле заметки; если остались `pending` — строка «6 не отмечены» и кнопка «отметить отсутствовавшими» с общей причиной. Отказ показывается словами по `errorCode(e)`.
- [ ] **Шаг 5:** Глазами на прод-сборке: обход на 390 px пальцем, поворот в портрет, отмена подписи. Коммит `feat(briefings): обход со сбором подписей и закрытие`.

---

### Task 6: PDF-Nachweis

**Files:**
- Create: `src/lib/briefings/export-server.ts`, `src/app/api/reports/briefing/route.ts`
- Test: `src/lib/briefings/export-server.test.ts`

**Interfaces:** Consumes `ReportDocument`, `ImageMap`, `renderPdf(doc, images)`; produces `buildBriefingDocument(data, locale): ReportDocument` и роут `GET /api/reports/briefing?briefing=<id>`.

- [ ] **Шаг 1:** Тест на сборку документа: аннулированная запись даёт первым блоком `NoteBlock` с причиной; подпись позже даты инструктажа даёт в строке пометку «подписано позже»; `voided` не попадает в основную таблицу, но попадает в примечание «исправления».
- [ ] **Шаг 2:** Реализовать `buildBriefingDocument`: `title` — категория и название; `subject` — организация; `period` — дата инструктажа; `summary.facts` — дата, продолжительность, должности, инструктирующий и роль, формат, отметки понимания и вопросов; секции: «Состав» (строка правила + `TableBlock` ФИО · табельный · должность · состояние · время · язык), «Подписи» (`ImageBlock` по одной картинке на подписавшего), «Исправления» (`NoteBlock`), пометка цикла 6 месяцев у несовершеннолетних.
- [ ] **Шаг 3:** Роут: `runtime = "nodejs"`, гард `canEditModule(session, "compliance")`, только `status <> 'draft'`, подписи скачиваются админ-клиентом в `ImageMap`, готовый PDF кладётся в `report-exports` и отдаётся подписанной ссылкой на 10 минут, заголовок `cache-control: private, no-store`, запись в журнал экспортов.
- [ ] **Шаг 4:** Открыть PDF глазами и прочитать как проверяющий: дата, продолжительность, темы, ФИО, подписи, полнота состава.
- [ ] **Шаг 5:** Коммит `feat(briefings): выгрузка ведомости для проверки`.

---

### Task 7: Напоминания

**Files:** Modify `src/lib/reminders/query.ts`

- [ ] **Шаг 1:** Тест: организация без инструктажей не даёт ни одного напоминания; после закрытого инструктажа годовой давности появляется одна красная строка на группу, а не строка на человека.
- [ ] **Шаг 2:** Добавить `"briefing"` в `ReminderCategory` и в `REMINDER_RESPONSIBILITY` (→ `compliance`).
- [ ] **Шаг 3:** Блок в `getReminders(orgId)` по `coverageGaps`: ключи `briefing-<category>-overdue`, `-never`, `-due-soon`; заголовки с числом людей; ссылка `/compliance-management/briefings`.
- [ ] **Шаг 4:** `npm run test:run`.
- [ ] **Шаг 5:** Коммит `feat(briefings): напоминания о просроченных и неохваченных`.

---

### Task 8: Хаб, справочник, карта, сид

**Files:** Modify `src/app/(app)/compliance-management/page.tsx`, `src/lib/assistant/app-guide.ts`, `qa/map.json`, `scripts/seed-pilot.ts`

- [ ] **Шаг 1:** Плашка «Годовой инструктаж» → ссылка при праве `compliance`; без права — та же карточка без ссылки и со строкой «нужен доступ к разделу Compliance».
- [ ] **Шаг 2:** `app-guide.ts` — описание четырёх экранов и ответы на вопросы: как создать, почему не закрывается, можно ли переподписать, где взять PDF, почему человек не попал в ведомость.
- [ ] **Шаг 3:** `npm run qa:map`; добавить в `qa/map.json` идентификатор реальной записи для `[id]` (иначе `qa:routes` подставит чужой id и 404 пройдёт как успех — грабля аудита топлива).
- [ ] **Шаг 4:** Сид: один закрытый инструктаж прошлого года (для «просрочен»), один черновик с двумя подписями, голый `IMP01` без инструктажа.
- [ ] **Шаг 5:** `npm run test:run && npm run qa:map`; коммит `feat(briefings): хаб, справочник ассистента, карта и сид`.

---

### Task 9: i18n, заметка «Что нового», проверки

**Files:** Modify `src/lib/i18n/messages.ts` (через `npm run i18n:add`), `CHANGELOG.md`, `src/lib/whats-new.ts`

- [ ] **Шаг 1:** Все строки экранов и коды ошибок (`briefingProofIncomplete`, `briefingOralRequired`, `briefingParticipantsPending`, `briefingNoParticipants`, `briefingSignatureImmutable`, `briefingClosedImmutable`, `briefingHasSignatures`, `briefingRecomposeSigned`, `briefingAnnulReasonRequired`, `briefingSignatureInvalid`) — во все 6 локалей.
- [ ] **Шаг 2:** Переписать `complianceMgmtIntro`: годовой инструктаж перестаёт быть планом, Datenschutz остаётся.
- [ ] **Шаг 3:** Релиз один на всё (решение владельца 16.09). В `CHANGELOG.md` уже есть запись **v0.39.1** «Дни рождения приходят всем» — она НЕ выпущена, её надо переименовать в **v0.40.0**, дать заголовок про инструктаж как главное, а дни рождения оставить вторым блоком внутри той же записи. Второй записи не заводить. Затем `WHATS_NEW_VERSION = "0.40.0"`; `whatsNew1…N` во всех 6 локалях: первые пункты — инструктаж (создать, обойти с подписями, выгрузить ведомость), последним — уже написанный пункт про дни рождения и крестик (сторож `whats-new.test.ts` сверит версию с верхней записью журнала и число ключей).
- [ ] **Шаг 4:** Полный прогон: `npm run test:run`, `lint`, `build`, `qa:map`, `qa:grants`, `qa:rls`, `qa:routes`.
- [ ] **Шаг 5:** Коммит `feat(briefings): тексты в 6 локалях и заметка «Что нового» v0.40.0`.

---

## Самопроверка плана

**Покрытие спека:** § 5 — Task 1; § 6 — Task 2; § 7 — Task 4 и 5; § 8 — Task 6; § 9 — Task 3 (гард, журнал, валидатор PNG) и Task 8 (поведение плашки без права); § 10 — Task 7; § 11 — Task 8 и 9; § 12 — Task 9 шаг 4. Пробелов нет.

**Заглушки:** нет — коды ошибок, имена функций, SQL и пути к файлам заданы буквально.

**Согласованность имён:** `canClose` возвращает те же коды, что кидают `ActionError` в Task 3 и что переводятся в Task 9; `cycle_months` пишется в Task 3, читается в Task 2 и печатается в Task 6; бакет `signatures` объявлен в Task 3 и используется в Task 5 и 6.

**Перед выпуском:** владелец применяет в облаке **обе** миграции разом — 152 (`reminder_dismissals`, «скрыть уведомление») и 153 (инструктаж), затем `npm run qa:cloud` и ответ базы обратно в `supabase/CLOUD.md` — только после этого слияние в main и пуш. Фикс дней рождения из v0.39.1 не выпускается отдельно: он входит в этот же релиз (решение владельца 16.09). Фаза 2 топлива берёт номер 154.
