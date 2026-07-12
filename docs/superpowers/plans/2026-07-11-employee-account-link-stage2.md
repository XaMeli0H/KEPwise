# Этап 2: Связка сотрудник ↔ аккаунт

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Аккаунт создаётся и привязывается прямо из карточки сотрудника (один флоу вместо двух), связь видна в обе стороны.

**Architecture:** Колонка `employees.user_id` (FK на auth.users, частичный уникальный индекс на организацию). Новые server actions поверх ядра `inviteAccount`. Секция «Доступ в приложение» на карточке сотрудника; метка на странице «Команда».

**Tech Stack:** Next.js App Router (server actions), Supabase (миграция + admin API), Vitest, i18n 6 локалей.

**Спека:** `docs/superpowers/specs/2026-07-11-platform-cabinet-observer-employee-link-design.md` (раздел 4)

**Контекст для исполнителя:**
- Аккаунты создаёт `inviteAccount` (`src/lib/actions/team.ts:63`) — email+случайный пароль, возвращает креды один раз. Пикер прав — `MODULES` в `src/components/team/member-access-form.tsx:16`; форма создания аккаунта — `src/components/team/add-account-form.tsx`; показ кредов — `src/components/team/credentials-box.tsx`.
- Карточка сотрудника: `src/app/(app)/employees/[id]/page.tsx` (секции — `<section className="rounded-2xl bg-card p-4 shadow-sm">`).
- Удаление аккаунта: `deleteMember` (`src/lib/actions/team.ts:222`).
- Гард операций с аккаунтами: `requireAdmin` в team.ts (`isAdmin`).

---

### Task 1: Миграция 061 — employees.user_id

**Files:**
- Create: `supabase/migrations/20260711130000_061_employee_user_link.sql`

- [ ] **Step 1: Миграция**

```sql
-- 061: связь кадровой записи с аккаунтом (auth.users). Один аккаунт — максимум
-- одна кадровая запись в организации. Удаление auth-пользователя рвёт связь.

begin;

alter table public.employees
  add column if not exists user_id uuid references auth.users (id) on delete set null;

create unique index if not exists employees_org_user_unique
  on public.employees (organization_id, user_id)
  where user_id is not null;

commit;
```

RLS не меняется — политики employees уже действуют на строку целиком.

- [ ] **Step 2: Применить**

Run: `npm run db:reset && npm run seed`
Expected: без ошибок.

- [ ] **Step 3: Тип**

В `src/types/database.ts` в `interface Employee` (после `photo_path`):

```ts
  user_id: string | null;
```

- [ ] **Step 4: Compile + commit**

Run: `npx tsc --noEmit`

```bash
git add supabase/migrations/20260711130000_061_employee_user_link.sql src/types/database.ts
git commit -m "feat(employees): колонка user_id — связь с аккаунтом"
```

---

### Task 2: Server actions связки

**Files:**
- Modify: `src/lib/actions/team.ts`

- [ ] **Step 1: grantEmployeeAccess / linkEmployeeAccount / unlinkEmployeeAccess**

В team.ts (после `inviteAccount`):

```ts
// Создать аккаунт для сотрудника и связать: ядро inviteAccount + employees.user_id.
export async function grantEmployeeAccess(input: {
  employeeId: string;
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; email?: string; password?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: emp } = await supabase
    .from("employees")
    .select("id, user_id")
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!emp) return { ok: false, error: "notFound" };
  if (emp.user_id) return { ok: false, error: "alreadyLinked" };

  const res = await inviteAccount({
    fullName: input.fullName,
    email: input.email,
    moduleAccess: input.moduleAccess,
  });
  if (!res.ok) return res;

  // Найдём созданное членство по email через admin (id пользователя не возвращается).
  const admin = createAdminClient();
  const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const userId = (list?.users ?? []).find((u) => u.email === res.email)?.id;
  if (userId) {
    await supabase
      .from("employees")
      .update({ user_id: userId })
      .eq("id", input.employeeId)
      .eq("organization_id", orgId);
  }
  revalidatePath(`/employees/${input.employeeId}`);
  revalidatePath("/settings/team");
  return res;
}
```

Рефакторинг-вариант (предпочесть, если несложно): изменить `inviteAccount`, чтобы возвращал `userId` созданного пользователя (`data.user.id` уже есть внутри) — тогда `listUsers`-поиск не нужен:

```ts
  return { ok: true, email, password, userId: data.user.id };
```

и в `grantEmployeeAccess` использовать `res.userId`. Существующие вызовы `inviteAccount` (см. `rg -n "inviteAccount" src`) от нового поля не ломаются.

```ts
// Привязать существующий аккаунт к сотруднику.
export async function linkEmployeeAccount(
  employeeId: string,
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: member } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!member) return { ok: false, error: "notFound" };

  const { error } = await supabase
    .from("employees")
    .update({ user_id: member.user_id })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null);
  if (error) {
    // 23505 — аккаунт уже привязан к другому сотруднику (уникальный индекс).
    return { ok: false, error: error.code === "23505" ? "alreadyLinked" : error.message };
  }
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
}

// Отвязать аккаунт от сотрудника (аккаунт остаётся жить).
export async function unlinkEmployeeAccess(employeeId: string): Promise<{ ok: boolean }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  await supabase
    .from("employees")
    .update({ user_id: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId);
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
}
```

- [ ] **Step 2: deleteMember рвёт связь**

В `deleteMember` перед удалением членства (после `resolveMemberUser`):

```ts
  // Рвём связь с кадровой записью этой организации (auth-юзер может жить в другой орг).
  await admin
    .from("employees")
    .update({ user_id: null })
    .eq("organization_id", orgId)
    .eq("user_id", userId);
```

- [ ] **Step 3: Compile + commit**

Run: `npx tsc --noEmit && npm run test:run`

```bash
git add src/lib/actions/team.ts
git commit -m "feat(employees): экшены выдачи/привязки/отвязки доступа"
```

---

### Task 3: i18n-ключи

- [ ] **Step 1: Добавить ключи (проверив дубли: `rg -n "appAccess|linkAccount" src/lib/i18n/messages.ts`)**

```bash
npm run i18n:add -- appAccessSection "Zugang zur App" "Доступ в приложение" "Acces la aplicație" "App access" "Uygulama erişimi" "Dostęp do aplikacji"
npm run i18n:add -- createAccountBtn "Konto erstellen" "Создать аккаунт" "Creează cont" "Create account" "Hesap oluştur" "Utwórz konto"
npm run i18n:add -- linkAccountBtn "Vorhandenes Konto verknüpfen" "Привязать существующий" "Leagă cont existent" "Link existing account" "Mevcut hesabı bağla" "Połącz istniejące konto"
npm run i18n:add -- unlinkAccountBtn "Trennen" "Отвязать" "Deconectează" "Unlink" "Bağlantıyı kaldır" "Odłącz"
npm run i18n:add -- noAppAccess "Kein Zugang" "Без доступа" "Fără acces" "No access" "Erişim yok" "Brak dostępu"
npm run i18n:add -- alreadyLinked "Konto bereits verknüpft" "Аккаунт уже привязан" "Cont deja legat" "Account already linked" "Hesap zaten bağlı" "Konto już połączone"
npm run i18n:add -- linkSuggestion "Sieht aus wie {email} – verknüpfen?" "Похоже, это {email} — привязать?" "Pare a fi {email} – legăm?" "Looks like {email} – link it?" "{email} gibi görünüyor – bağlansın mı?" "Wygląda na {email} – połączyć?"
npm run i18n:add -- linkedEmployee "Mitarbeiter: {name}" "Сотрудник: {name}" "Angajat: {name}" "Employee: {name}" "Çalışan: {name}" "Pracownik: {name}"
npm run i18n:add -- accountInactive "Konto deaktiviert" "Аккаунт не активен" "Cont dezactivat" "Account inactive" "Hesap pasif" "Konto nieaktywne"
```

- [ ] **Step 2: `npm run test:run`** → PASS. Commit:

```bash
git add src/lib/i18n/messages.ts
git commit -m "feat(i18n): строки связки сотрудник-аккаунт (6 локалей)"
```

---

### Task 4: Секция «Доступ в приложение» на карточке сотрудника

**Files:**
- Create: `src/components/personnel/employee-access-section.tsx`
- Modify: `src/app/(app)/employees/[id]/page.tsx`

- [ ] **Step 1: Компонент**

`employee-access-section.tsx` («use client»), пропсы:

```ts
{
  employeeId: string;
  employeeName: string;
  linked: { email: string; isActive: boolean; accessSummary: string } | null;
  // Аккаунты орг без привязки к сотрудникам (для селекта и подсказки по имени).
  unlinkedMembers: { memberId: string; email: string; fullName: string }[];
  canManage: boolean; // isAdmin(session)
}
```

Поведение:
- `linked` есть → строка: email + `accessSummary` + бейдж `accountInactive` при `!isActive` + ссылка на `/settings/team` + кнопка `unlinkAccountBtn` (→ `unlinkEmployeeAccess`).
- `linked` нет и `canManage`:
  - Подсказка по имени: если `unlinkedMembers.find(m => m.fullName.trim().toLowerCase() === employeeName.trim().toLowerCase())` — плашка `linkSuggestion` с email и кнопкой в один клик (→ `linkEmployeeAccount`).
  - Кнопка `createAccountBtn` → разворачивает форму: имя (префилл `employeeName`), email, пикер прав (разметку селектов модулей взять из `src/components/team/add-account-form.tsx` — MODULES/уровни те же; если там пикер — отдельный подкомпонент, переиспользовать импортом) → `grantEmployeeAccess` → при успехе показать креды через `CredentialsBox` (`src/components/team/credentials-box.tsx`).
  - Кнопка `linkAccountBtn` → селект `unlinkedMembers` → `linkEmployeeAccount`.
- `linked` нет и `!canManage` → текст `noAppAccess`.

- [ ] **Step 2: Встроить в карточку**

В `src/app/(app)/employees/[id]/page.tsx`: на сервере собрать данные секции —

```ts
  const { data: memberRows } = await supabase
    .from("organization_members")
    .select("id, user_id, is_active, module_access, is_owner")
    .eq("organization_id", orgId);
  const { data: linkedEmps } = await supabase
    .from("employees")
    .select("user_id")
    .eq("organization_id", orgId)
    .not("user_id", "is", null);
```

email'ы участников — через `createAdminClient().auth.admin.listUsers({ perPage: 1000 })` (паттерн есть в `/platform/page.tsx:112`; fail-soft try/catch — без сервисного ключа секция показывает только статус без email). Владельца (`is_owner`) в список «привязать» не включать. `accessSummary` — перечисление модулей с уровнями через запятую (просто `Object.entries(module_access).map(([k,v]) => `${k}:${v}`).join(", ")` или пусто для владельца).

Отрисовать `<EmployeeAccessSection …>` после секции с основными данными (перед `DocumentsSection`).

- [ ] **Step 3: Метка в «Команде»**

В `src/app/(app)/settings/team/page.tsx`: получить `employees (user_id, full_name)` с непустым `user_id`; у члена команды с совпавшим `user_id` вывести бейдж `linkedEmployee` (`{name}`) со ссылкой на `/employees/<id>`.

- [ ] **Step 4: Compile + тесты**

Run: `npx tsc --noEmit && npm run test:run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/personnel/employee-access-section.tsx "src/app/(app)/employees/[id]/page.tsx" "src/app/(app)/settings/team/page.tsx"
git commit -m "feat(employees): секция «Доступ в приложение» + метка в Команде"
```

---

### Task 5: Визуальная проверка (обязательна)

- [ ] **Step 1:** `npm run dev`, владелец основной орг → карточка сотрудника без аккаунта: секция с кнопками. «Создать аккаунт»: имя префилльнуто, email + права → креды показаны один раз; секция стала «привязан»; в «Команде» — бейдж «Сотрудник: …».
- [ ] **Step 2:** «Отвязать» → секция снова пустая, аккаунт в «Команде» жив. Создать сотрудника с именем существующего непривязанного аккаунта → плашка «Похоже, это … — привязать?» работает.
- [ ] **Step 3:** Пользователь без админ-прав видит только статус (`noAppAccess`/email), без кнопок.
- [ ] **Step 4:** Прибраться: тестовых сотрудников/аккаунты удалить или `npm run db:reset && npm run seed`.

---

### Task 6: Ship + облако

- [ ] **Step 1:** `/ship` — по команде пользователя.
- [ ] **Step 2:** Миграция 061 в облако через session pooler (одноразовый `pg`-скрипт, затем удалить).
- [ ] **Step 3:** Прод-проверка на реальной карточке сотрудника.
