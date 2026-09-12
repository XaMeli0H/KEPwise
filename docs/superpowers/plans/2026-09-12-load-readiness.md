# Готовность к большому онлайну — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Приложение держит 30+ одновременных пользователей на одном инстансе Supabase Micro без роста TTFB выше 2× от одиночного, и регрессия ловится сторожем `qa:load`.

**Architecture:** Три источника нагрузки, найденные 12.09 (анализ в памяти проекта `concurrency-bottleneck-sep12`): (1) middleware зовёт GoTrue дважды на каждый из ~12 запросов одной страницы; (2) политики RLS зовут SECURITY DEFINER-функции на каждую строку — переписываем все 161 политику на форму `organization_id in (select public.<helper>_org_ids())`, которую планировщик считает один раз на запрос (эксперимент: 17 мс → 1,3 мс, буферы 2174 → 144, видимых строк столько же); (3) движок напоминаний в оболочке тянет всю историю заправок и читает `employees` трижды. Всё это меряется одним новым сторожем `qa:load` (6 сессий против 1).

**Tech Stack:** Next 16.2.7 (App Router, middleware), @supabase/ssr 0.10 / supabase-js 2.107 (`getClaims`), Postgres RLS, Playwright (для логина в сторожах), Vitest.

**Spec:** это обсуждение в чате 12.09.2026 + заметка памяти `concurrency-bottleneck-sep12.md`. Числа-ориентиры: сейчас 1 → 6 сессий = TTFB ×10 в браузере, ×2 без префетчей; цель — ≤ ×2 в браузере.

## Global Constraints

- Миграции только новыми файлами (`new-migration`): следующий номер **116**, отметка времени сегодняшняя и больше `20260911120000`. Старые файлы не трогать (хук).
- Каждая новая функция БД — `security definer`, `stable`, `set search_path = public`, `grant execute … to authenticated`.
- После миграции — `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed && npm run seed:heavy`.
- Старые хелперы `current_user_*` **не удалять**: их зовут функции `can_use_import_sheet`, `finish_import_run`, `claim_import_rollback`, `increment_ai_usage`, `vehicle_catalog_add` и две политики `import_row_snapshots` с `r.organization_id`.
- Семантика прав не меняется ни на одну строку: сторож — счёт видимых строк по каждой таблице для каждого пользователя сида до и после (Task 2, шаг 6).
- Ошибки из server actions — только `ActionError`; даты — `todayIn`/`localToday`; выборки растущих таблиц — `readAll`.
- Релиз меняет то, что видит человек (скорость) → запись в `CHANGELOG.md` v0.35.0, `whatsNew1…N` в 6 локалях, `WHATS_NEW_VERSION = "0.35.0"` (Task 6).
- Коммитов не делать без команды пользователя; в облако миграции применяет пользователь (Task 7 отдаёт текст) **вне рабочих часов клиента**: 116 пересоздаёт 158 политик в одной транзакции, каждый `drop policy` ждёт `AccessExclusiveLock`; в шапке `set local lock_timeout = '5s'` — при живой выгрузке миграция падает и повторяется, а не останавливает прод.
- `getUser()` в `getSessionContext` (`src/lib/auth/session.ts`) остаётся **сетевым намеренно**: это мгновенный отзыв доступа (уволенный, отключённый провайдер). `getClaims` туда не переносить — с ES256 JWT жил бы до часа после отзыва.
- Middleware редиректит на `/login` только при **отсутствии сессии**; при ошибке Auth (500 GoTrue под нагрузкой, сеть) запрос идёт дальше — страница перепроверит через `getSessionContext`. Иначе пик нагрузки выбрасывает всех на форму входа.
- Окно истории заправок — **только в движке напоминаний**; `/fuel`, реестр карт, карточка авто и ассистент читают полную историю, как раньше (иначе три разных ответа на «есть ли данные по машине»).
- Автор коммитов `XaMeli0H <dizertot@gmail.com>`; сообщения заканчивать `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

---

### Task 1: Одна проверка сессии на запрос в middleware

**Files:**
- Modify: `src/lib/supabase/middleware.ts` (весь файл, 31 строка)
- Modify: `src/middleware.ts:41-70`
- Test: `src/middleware.test.ts` (создать)
- Test: `src/lib/qa/single-session-check.test.ts` (создать — сторож по исходнику, образец `src/lib/qa/action-error.test.ts`)

**Interfaces:**
- Produces: `updateSession(request: NextRequest): Promise<{ response: NextResponse; userId: string | null }>`.
- Consumes: `supabase.auth.getClaims()` из supabase-js 2.107 — при HS256 внутри зовёт `getUser` (сеть), при ES256 проверяет подпись локально через JWKS; в обоих случаях сначала `getSession()`, который обновляет протухший токен и через `setAll` кладёт новые куки.

- [ ] **Step 1: Сторож по исходнику (падает сейчас)**

```ts
// src/lib/qa/single-session-check.test.ts
// Middleware проверяет сессию один раз на запрос. До 12.09 их было две
// (updateSession + повторный createServerClient), и на каждый из ~12 запросов
// одной страницы (HTML + префетчи вкладок) уходило 24 вызова GoTrue.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("middleware: одна проверка сессии", () => {
  const src = readFileSync("src/middleware.ts", "utf8");
  it("не создаёт второй клиент Supabase", () => {
    expect(src).not.toMatch(/createServerClient/);
    expect(src).not.toMatch(/auth\.getUser\(/);
  });
  it("берёт пользователя из updateSession", () => {
    expect(src).toMatch(/const \{ response, userId \} = await updateSession\(request\)/);
  });
});
```

- [ ] **Step 2: Запустить, убедиться что падает**

Run: `npx vitest run src/lib/qa/single-session-check.test.ts`
Expected: FAIL — `createServerClient` найден, `userId` не найден.

- [ ] **Step 3: Переписать `updateSession`**

```ts
// src/lib/supabase/middleware.ts
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Обновляет куки сессии и отдаёт id пользователя — ОДНИМ обращением к Auth.
 *
 * `getClaims()` сначала делает `getSession()` (обновляет протухший access
 * token по refresh token и через `setAll` кладёт новые куки в ответ), затем
 * проверяет подпись. С асимметричным ключом проекта (ES256, Dashboard →
 * JWT Signing Keys) проверка локальная, без сети; с унаследованным HS256
 * библиотека сама откатывается на `getUser()` — один сетевой вызов, не два.
 */
export async function updateSession(
  request: NextRequest,
): Promise<{ response: NextResponse; userId: string | null }> {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Нет сессии → { data: null, error: null }. Ошибка Auth (GoTrue 500 под
  // нагрузкой, сеть, невалидный refresh token) → { data: null, error } —
  // это НЕ «выйти»: middleware пропускает, страница перепроверит через
  // getSessionContext → getUser и сама уведёт на /login, если сессии правда нет.
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? null;

  return { response: supabaseResponse, userId, authError: Boolean(error) };
}
```

Сигнатура: `Promise<{ response: NextResponse; userId: string | null; authError: boolean }>`.

- [ ] **Step 4: Переписать `middleware`**

Заменить в `src/middleware.ts` всё от `const response = await updateSession(request);` до `return response;` (строки 41–70) на:

```ts
  const { response, userId, authError } = await updateSession(request);

  // Строгое совпадение по границе сегмента: `/login` и `/login/2fa` — публичны,
  // но `/loginXXX` (случайный/вредоносный префикс) — НЕТ. Иначе будущий защищённый
  // роут под таким префиксом молча стал бы публичным.
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return response;
  }

  // Сессию уже проверил updateSession — второго похода в Auth нет (12.09:
  // два вызова на каждый из ~12 запросов страницы = 24 вызова GoTrue).
  // Ошибка Auth — не «нет сессии»: пропускаем, страница перепроверит сама.
  if (!userId && !authError) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
```

Удалить из файла блок с `supabaseUrl`/`supabaseKey`/`import("@supabase/ssr")`.

- [ ] **Step 5: Тест поведения middleware с моком**

```ts
// src/middleware.test.ts
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateSession = vi.fn();
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: (r: NextRequest) => updateSession(r) }));

const { middleware } = await import("./middleware");

function req(path: string) {
  return new NextRequest(new URL(`http://localhost${path}`));
}

describe("middleware", () => {
  beforeEach(() => updateSession.mockReset());

  it("без пользователя уводит на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Ffleet");
  });

  it("с пользователем пропускает и не зовёт Auth второй раз", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: "u1", authError: false });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(200);
    expect(updateSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка Auth (GoTrue 500) — пропускает, не выкидывает на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: true });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(200);
  });

  it("публичный путь отдаёт ответ updateSession без редиректа", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null });
    const res = await middleware(req("/login"));
    expect(res.status).toBe(200);
  });

  it("/loginXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null });
    const res = await middleware(req("/loginXXX"));
    expect(res.status).toBe(307);
  });
});
```

- [ ] **Step 6: Прогнать оба теста**

Run: `npx vitest run src/middleware.test.ts src/lib/qa/single-session-check.test.ts`
Expected: PASS (4 + 2).

- [ ] **Step 7: Живая проверка счётчиком Kong**

Прод-сборка на :3100 (`npm run build && kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN); PORT=3100 npm run start &`), затем одна загрузка `/employees` в Playwright и счёт строк `GET /auth/v1/user … "Next.js Middleware"` в `docker logs supabase_kong_kepwise` за окно (см. заметку памяти: до правки — 22 на логин + страницу, ожидание — ≤ 12).

- [ ] **Step 8: Коммит (по команде пользователя)**

```bash
git add src/middleware.ts src/lib/supabase/middleware.ts src/middleware.test.ts src/lib/qa/single-session-check.test.ts
git commit -m "perf(auth): одна проверка сессии на запрос в middleware вместо двух"
```

---

### Task 2: Политики RLS — подзапрос один раз на запрос (миграция 116)

**Files:**
- Create: `scripts/gen-rls-policies.mjs` (генератор миграции из `pg_policies` локальной базы)
- Create: `scripts/qa-rls-counts.mjs` (сторож: видимые строки по таблицам и пользователям)
- Create: `supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql` (сгенерированный, затем прочитанный руками)
- Test: `qa/rls-counts-before.json` → сравнение с `after`

**Interfaces:**
- Produces (SQL): `public.member_org_ids()`, `public.member_org_ids_direct()`, `public.module_org_ids(p_module text)`, `public.edit_org_ids(p_module text)`, `public.admin_org_ids()`, `public.admin_org_ids_direct()`, `public.support_org_ids()` — все `returns setof uuid`, `stable security definer set search_path = public`, `grant execute to authenticated`.
- Замены в quals (регулярные выражения по деparse-тексту из `pg_policies`):

| Было | Стало |
|---|---|
| `current_user_is_active_member(<col>)` | `<col> in (select public.member_org_ids())` |
| `current_user_is_active_member_direct(<col>)` | `<col> in (select public.member_org_ids_direct())` |
| `current_user_has_module(<col>, 'm'::text)` | `<col> in (select public.module_org_ids('m'))` |
| `current_user_can_edit_module(<col>, 'm'::text)` | `<col> in (select public.edit_org_ids('m'))` |
| `current_user_is_org_admin(<col>)` | `<col> in (select public.admin_org_ids())` |
| `current_user_is_org_admin_direct(<col>)` | `<col> in (select public.admin_org_ids_direct())` |
| `has_active_support_session(<col>)` | `<col> in (select public.support_org_ids())` |
| `is_platform_admin()` | `(select public.is_platform_admin())` |
| `auth.uid()` | `(select auth.uid())` |

`<col>` — одно слово (`organization_id`, `id`); `r.organization_id` и `can_use_import_sheet(...)` не трогаются — генератор печатает список нетронутых политик.

- [ ] **Step 1: Снять базовую линию видимости ДО миграции**

```js
// scripts/qa-rls-counts.mjs — сколько строк каждой таблицы видит каждый
// пользователь сида. Запуск до и после миграции политик: наборы обязаны
// совпасть строка в строку — иначе миграция изменила права.
// Использование: node scripts/qa-rls-counts.mjs > qa/rls-counts-before.json
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter(l => l.includes("=") && !l.startsWith("#")).map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SRK = env.SUPABASE_SERVICE_ROLE_KEY;
const USERS = ["admin@kepwise.local", "petru@kepwise.local", "ciprian@kepwise.local", "eval@kepwise.local", "empty@kepwise.local"];
const admin = createClient(URL_, SRK);
const { data: tables } = await admin.rpc("qa_public_tables").catch(() => ({ data: null }));
const names = tables ?? (await admin.from("pg_tables_view").select("tablename")).data;
// pg_tables недоступен через PostgREST — список таблиц берём из docker psql:
import { execSync } from "node:child_process";
const list = execSync(`docker exec supabase_db_kepwise psql -U postgres -tAc "select tablename from pg_tables where schemaname='public' order by 1"`).toString().trim().split("\n");
const out = {};
for (const email of USERS) {
  const c = createClient(URL_, KEY, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: "kepwise-demo" });
  if (error) { out[email] = { _error: error.message }; continue; }
  out[email] = {};
  for (const t of list) {
    const { count, error: e } = await c.from(t).select("*", { count: "exact", head: true });
    out[email][t] = e ? `ERR ${e.code}` : count;
  }
}
console.log(JSON.stringify(out, null, 2));
```

(Строки с `qa_public_tables`/`pg_tables_view` убрать — список таблиц берётся через `docker exec`; оставлено, чтобы исполнитель не искал RPC.) `admin@kepwise.local` может требовать 2FA только в UI; для API-входа пароль достаточен (aal1), чтения под aal1 разрешены.

Run: `mkdir -p qa && node scripts/qa-rls-counts.mjs > qa/rls-counts-before.json && head -c 400 qa/rls-counts-before.json`
Expected: JSON с пятью пользователями и ~69 таблицами, без `_error`.

- [ ] **Step 2: Генератор миграции**

```js
// scripts/gen-rls-policies.mjs — печатает миграцию 116 из pg_policies локальной
// базы. Политики нельзя изменить по месту: drop policy if exists + create policy,
// имена, команды и роли сохраняются. Семантика функций-хелперов повторена
// множествами организаций (см. таблицу замен в плане 2026-09-12-load-readiness).
import { execSync } from "node:child_process";
const sql = `select json_agg(json_build_object('t', tablename, 'n', policyname, 'cmd', cmd, 'q', qual, 'w', with_check) order by tablename, policyname)
  from pg_policies where schemaname='public'`;
const rows = JSON.parse(execSync(`docker exec supabase_db_kepwise psql -U postgres -tAc "${sql.replace(/"/g, '\\"')}"`).toString());
const R = [
  [/\bcurrent_user_is_active_member_direct\((\w+)\)/g, "$1 in (select public.member_org_ids_direct())"],
  [/\bcurrent_user_is_active_member\((\w+)\)/g, "$1 in (select public.member_org_ids())"],
  [/\bcurrent_user_has_module\((\w+), '([a-z_]+)'::text\)/g, "$1 in (select public.module_org_ids('$2'))"],
  [/\bcurrent_user_can_edit_module\((\w+), '([a-z_]+)'::text\)/g, "$1 in (select public.edit_org_ids('$2'))"],
  [/\bcurrent_user_is_org_admin_direct\((\w+)\)/g, "$1 in (select public.admin_org_ids_direct())"],
  [/\bcurrent_user_is_org_admin\((\w+)\)/g, "$1 in (select public.admin_org_ids())"],
  [/\bhas_active_support_session\((\w+)\)/g, "$1 in (select public.support_org_ids())"],
  [/(?<!select )\bis_platform_admin\(\)/g, "(select public.is_platform_admin())"],
  [/(?<!select )\bauth\.uid\(\)/g, "(select auth.uid())"],
];
const rewrite = (s) => (s == null ? null : R.reduce((acc, [re, to]) => acc.replace(re, to), s));
const untouched = [], out = [];
for (const p of rows) {
  const q = rewrite(p.q), w = rewrite(p.w);
  if (q === p.q && w === p.w) { untouched.push(`${p.t}.${p.n}`); continue; }
  out.push(`drop policy if exists "${p.n}" on public.${p.t};`);
  const using = q ? `\n  using (${q})` : "";
  const check = w && w !== q ? `\n  with check (${w})` : (p.cmd === "ALL" && q && !w ? `\n  with check (${q})` : (p.cmd !== "SELECT" && p.cmd !== "DELETE" && !w && q ? `\n  with check (${q})` : ""));
  out.push(`create policy "${p.n}" on public.${p.t}\n  for ${p.cmd.toLowerCase()} to authenticated${using}${check};\n`);
}
process.stdout.write(out.join("\n"));
process.stderr.write(`policies rewritten: ${rows.length - untouched.length}, untouched: ${untouched.length}\n${untouched.join("\n")}\n`);
```

Внимание исполнителю: `with_check` в `pg_policies` для `for all`/`update` бывает `null`, когда при создании его не задали — тогда Postgres использует `using` и для проверки; генератор в этом случае явно пишет `with check (<using>)`, что эквивалентно. Для `insert` `qual` null, `with_check` есть.

Run: `node scripts/gen-rls-policies.mjs > /tmp/policies.sql; wc -l /tmp/policies.sql`
Expected (stderr): `policies rewritten: ~155, untouched: ~6` — нетронутые: две `import_row_snapshots`, `profiles` (`id = auth.uid()` перепишется, это ок), `organizations` со вложенным `EXISTS`, `true`.

- [ ] **Step 3: Собрать файл миграции по шаблону скилла `new-migration`**

Шапка (журнал решения) + функции + вывод генератора, всё в `begin; … commit;`:

```sql
-- 116. Политики RLS считаются один раз на запрос, а не на каждую строку.
--
-- 12.09 клиент с 5+ людьми онлайн получил TTFB до 2,8 с. Замер под ролью
-- authenticated: select 322 сотрудников = 20 мс и 2174 обращения к буферам,
-- потому что `current_user_is_active_member(organization_id)` и до шести
-- `current_user_has_module(...)` — SECURITY DEFINER-функции, и планировщик
-- зовёт их на КАЖДУЮ строку. Та же выборка с политикой вида
-- `organization_id in (select public.member_org_ids())` — 1,3 мс и 144
-- буфера: подзапрос без ссылки на строку становится hashed SubPlan и
-- считается один раз. Видимых строк ровно столько же (сторож
-- scripts/qa-rls-counts.mjs, до/после).
--
-- Решение: семь функций-множеств «организации, где текущий пользователь …»
-- и перепись всех политик через них (сгенерировано scripts/gen-rls-policies.mjs
-- из pg_policies, прочитано руками). Старые булевы хелперы остаются: их зовут
-- функции импорта, учёт ИИ и две политики import_row_snapshots с r.organization_id.
-- `is_platform_admin()` и `auth.uid()` в политиках обёрнуты в `(select …)` по
-- той же причине.

begin;
-- Каждый drop policy берёт AccessExclusiveLock на таблицу; в рабочее время
-- клиента он встанет за живой выгрузкой и остановит всех. Лучше упасть и
-- повториться, чем заморозить прод: применять вне рабочих часов.
set local lock_timeout = '5s';

create or replace function public.member_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.member_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active;
$$;

create or replace function public.module_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) in ('view', 'edit'))
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.support_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.organization_id from public.platform_support_sessions s
  where s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.edit_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
$$;

grant execute on function public.member_org_ids() to authenticated;
grant execute on function public.member_org_ids_direct() to authenticated;
grant execute on function public.module_org_ids(text) to authenticated;
grant execute on function public.support_org_ids() to authenticated;
grant execute on function public.edit_org_ids(text) to authenticated;
grant execute on function public.admin_org_ids() to authenticated;
grant execute on function public.admin_org_ids_direct() to authenticated;

-- ниже: вывод scripts/gen-rls-policies.mjs (drop policy if exists + create policy)

commit;
```

Run: `node scripts/gen-rls-policies.mjs >> supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql` — затем перенести `commit;` в конец файла, прочитать файл целиком, сверить три политики с раздельными `qual`/`with_check` (`vehicle_damage_inspections.damage inspections update draft`, `platform_access_requests.org admins decide their access requests`, `vehicle_handovers.handovers update draft`).

- [ ] **Step 4: Агент `migration-guard` на файл**

Dispatch `migration-guard` с путём миграции; ожидание — без находок уровня «мультиарендность/RLS сломаны».

- [ ] **Step 5: Применить локально**

Run: `npm run db:reset && docker restart supabase_kong_kepwise && sleep 3 && npm run seed && npm run seed:heavy`
Expected: миграция применилась без ошибок; сид прошёл.

- [ ] **Step 6: Сторож видимости — до/после совпадают**

Run: `node scripts/qa-rls-counts.mjs > qa/rls-counts-after.json && diff qa/rls-counts-before.json qa/rls-counts-after.json && echo SAME`
Expected: `SAME`. Любая разница — миграция изменила права, разбирать до продолжения. Снимать «до» и «после» **в один день**: сид строит даты от `new Date()`, через полночь счётчики сдвинутся сами.

- [ ] **Step 6а: Сторож эквивалентности — старый и новый текст каждой политики исполняются на одних строках, включая `with_check` и путь поддержки**

Счётчик из шага 6 видит только SELECT под пятью аккаунтами; `with_check` INSERT/UPDATE и ветка «платформенный админ в сессии поддержки» (в сиде `platform_support_sessions` пуст) не исполняются ни разу. Поэтому второй сторож: `scripts/qa-rls-equivalence.mjs` берёт из `pg_policies` старый текст, применяет те же регулярные выражения (импорт функции `rewrite` из генератора) и в одной откатываемой транзакции под ролью `postgres` (обходит RLS, поэтому считает по ВСЕМ строкам таблицы; `auth.uid()` берётся из `request.jwt.claims`) для каждого пользователя сида сравнивает `count(*) where <old>` с `count(*) where <new>` — для `qual` и для `with_check` отдельно. Плюс синтетический случай: перед сравнением `insert into platform_support_sessions (admin_user_id, organization_id, expires_at, reason)` для `admin@kepwise.local` (платформенный админ в сиде) и организации `empty@kepwise.local` — так исполняются `support_org_ids()`/`edit_org_ids()`/`admin_org_ids()` в ветке поддержки. Новые функции создаются внутри той же транзакции из текста миграции (до `-- ниже: вывод`), поэтому сторож работает и ДО применения 116, и после.

```js
// scripts/qa-rls-equivalence.mjs — для каждой политики: старый qual/with_check
// против нового на одних и тех же строках, под каждым пользователем сида и в
// синтетической сессии поддержки. Всё в одной транзакции с rollback.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { rewrite } from "./gen-rls-policies.mjs";
const P = (sql) => execSync(`docker exec -i supabase_db_kepwise psql -U postgres -v ON_ERROR_STOP=1 -tA`, { input: sql }).toString();
const policies = JSON.parse(P(`select json_agg(json_build_object('t', tablename, 'n', policyname, 'q', qual, 'w', with_check)) from pg_policies where schemaname='public'`));
const users = JSON.parse(P(`select json_agg(json_build_object('email', email, 'id', id)) from auth.users where email like '%@kepwise.local'`));
const emptyOrg = P(`select organization_id from organization_members m join auth.users u on u.id=m.user_id where u.email='empty@kepwise.local' limit 1`).trim();
const adminId = users.find((u) => u.email === "admin@kepwise.local").id;
const mig = readFileSync(process.argv[2], "utf8");
const fns = mig.slice(mig.indexOf("create or replace function"), mig.indexOf("-- ниже: вывод"));
const checks = [];
for (const u of users) for (const p of policies) for (const [kind, old] of [["qual", p.q], ["check", p.w]]) {
  if (!old) continue;
  const neu = rewrite(old);
  if (neu === old) continue;
  checks.push(`select '${u.email}' u, '${p.t}.${p.n}' pol, '${kind}' k, (select count(*) from public.${p.t} where ${old}) o, (select count(*) from public.${p.t} where ${neu}) n`);
}
const sql = `begin;\n${fns}\ninsert into public.platform_support_sessions (admin_user_id, organization_id, expires_at, reason) values ('${adminId}', '${emptyOrg}', now() + interval '1 hour', 'qa');\n` +
  users.map((u) => `select set_config('request.jwt.claims', '{"sub":"${u.id}","role":"authenticated"}', true);\n` +
    checks.filter((c) => c.startsWith(`select '${u.email}'`)).map((c) => `${c} \\gset\n`).join("")).join("") + "rollback;";
// Простее: собрать один запрос на пользователя и вывести различия.
let bad = 0, total = 0;
for (const u of users) {
  const mine = checks.filter((c) => c.startsWith(`select '${u.email}'`));
  const out = P(`begin;\n${fns}\ninsert into public.platform_support_sessions (admin_user_id, organization_id, expires_at, reason) values ('${adminId}', '${emptyOrg}', now() + interval '1 hour', 'qa');\nselect set_config('request.jwt.claims', '{"sub":"${u.id}","role":"authenticated"}', true);\n${mine.join(" union all\n")};\nrollback;`);
  for (const line of out.trim().split("\n")) {
    if (!line.includes("|")) continue;
    const [email, pol, k, o, n] = line.split("|");
    total++;
    if (o !== n) { bad++; console.error(`DIFF ${email} ${pol} ${k}: old=${o} new=${n}`); }
  }
}
console.log(`qa:rls-equivalence: ${total} сравнений, различий ${bad}`);
process.exit(bad ? 1 : 0);
```

Генератор должен экспортировать `rewrite` (`export const rewrite = …`) и печатать миграцию только при прямом запуске (`if (process.argv[1].endsWith("gen-rls-policies.mjs"))`). Колонки `platform_support_sessions` сверить с миграцией 060 перед запуском (`reason` может называться иначе).

Run: `node scripts/qa-rls-equivalence.mjs supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql`
Expected: `различий 0`. Прогнать ДО `db:reset` (шаг 5) и после.

- [ ] **Step 7: Замер плана**

```bash
UID_=$(docker exec supabase_db_kepwise psql -U postgres -tAc "select id from auth.users where email='eval@kepwise.local'")
ORG=$(docker exec supabase_db_kepwise psql -U postgres -tAc "select organization_id from organization_members where user_id='$UID_' limit 1")
docker exec supabase_db_kepwise psql -U postgres -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$UID_\",\"role\":\"authenticated\"}',true); explain (analyze, buffers, costs off) select id, full_name from public.employees where organization_id='$ORG' and archived_at is null;" | grep -E "Execution|Buffers"
```
Expected: Execution Time < 3 ms, Buffers shared hit < 300 (было 20 мс / 2174).

- [ ] **Step 8: Существующие сторожа**

Run: `npm run qa:grants && npm run qa:rls && npx tsc --noEmit && npm run test:run`
Expected: все зелёные. (`qa:grants` — обязателен, в миграции нет `revoke`, но политики пересозданы.)

- [ ] **Step 9: Коммит (по команде пользователя)**

```bash
git add supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql scripts/gen-rls-policies.mjs scripts/qa-rls-counts.mjs qa/rls-counts-before.json
git commit -m "perf(rls): политики через множества организаций — подзапрос один раз на запрос (116)"
```

---

### Task 3: Индексы по `organization_id` на растущих таблицах истории (миграция 117)

**Files:**
- Create: `supabase/migrations/20260912181000_117_org_indexes_on_history.sql`

**Interfaces:** нет.

- [ ] **Step 1: Файл миграции**

```sql
-- 117. Индексы с organization_id первым на таблицах истории.
--
-- После 116 каждая политика фильтрует `organization_id in (select …)`; у
-- четырёх append-only таблиц индекс был только по vehicle_id/repair_id, и
-- выборка по организации (движок напоминаний, выгрузки) шла полным сканом,
-- растущим с годами хранения (HGB — 10 лет).
-- fuel_card_pins (pk card_id), feedback_messages, platform_* — малы, без индекса.

begin;
create index if not exists vehicle_odometer_entries_org_idx on public.vehicle_odometer_entries (organization_id, recorded_at desc);
create index if not exists vehicle_status_events_org_idx on public.vehicle_status_events (organization_id, created_at desc);
create index if not exists vehicle_assignments_org_idx on public.vehicle_assignments (organization_id);
create index if not exists repair_parts_org_idx on public.repair_parts (organization_id);
commit;
```

Перед записью сверить имена колонок дат: `docker exec supabase_db_kepwise psql -U postgres -tAc "select table_name, column_name from information_schema.columns where table_name in ('vehicle_odometer_entries','vehicle_status_events') and data_type like 'timestamp%'"` — если `recorded_at` нет, использовать `created_at`.

- [ ] **Step 2: Применить и проверить**

Run: `npm run db:reset && docker restart supabase_kong_kepwise && sleep 3 && npm run seed && docker exec supabase_db_kepwise psql -U postgres -tAc "select indexname from pg_indexes where indexname like '%_org_idx'"`
Expected: четыре имени.

- [ ] **Step 3: Коммит (по команде пользователя)**

```bash
git add supabase/migrations/20260912181000_117_org_indexes_on_history.sql
git commit -m "perf(db): индексы organization_id на таблицах истории (117)"
```

---

### Task 4: Движок напоминаний дешевле — окно заправок, один запрос сотрудников, дедупликация на запрос

**Files:**
- Modify: `src/lib/fuel/query.ts:105-142` (`loadOrg`), `:143-165` (`getFuelOverview`)
- Modify: `src/lib/reminders/query.ts:177-215` (вход в `getReminders`), `:208-215` (сотрудники, секция 2), `:402-408` (секция 7), `:788-793` (секция 15)
- Modify: `src/lib/reminders/personal.ts:18` (обернуть `getReminders` в `cache`)
- Test: `src/lib/fuel/window.test.ts` (создать), `src/lib/fuel/window.ts` (создать)

**Interfaces:**
- Produces: `fuelWindowStart(todayIso: string, months: number): string` — первое число месяца, отстоящего на `months` назад (`"2026-09-12", 13 → "2025-08-01"`).
- Produces: `getFuelOverview(orgId, opts?: { sinceIso?: string })`; движок и страница `/fuel` зовут с `sinceIso = fuelWindowStart(today, 13)`; `getFuelReport`/`getVehicleFuelHistory`/`getFuelMonthsByVehicle` — без окна (полная история для отчёта, карточки авто и карт).
- Semantics: в `computeRows` первый месяц окна становится baseline (без метрик) — для «последнего месяца» это эквивалентно полной истории, пока у машины есть заправка за предыдущие 12 месяцев; иначе последний месяц окажется baseline и аномалия не посчитается — допустимо (машина год не заправлялась).

- [ ] **Step 1: Тест окна**

```ts
// src/lib/fuel/window.test.ts
import { describe, expect, it } from "vitest";
import { fuelWindowStart } from "./window";

describe("fuelWindowStart", () => {
  it("13 месяцев назад, первое число", () => {
    expect(fuelWindowStart("2026-09-12", 13)).toBe("2025-08-01");
  });
  it("переход через год", () => {
    expect(fuelWindowStart("2026-01-31", 2)).toBe("2025-11-01");
  });
  it("0 месяцев — текущий месяц", () => {
    expect(fuelWindowStart("2026-09-12", 0)).toBe("2026-09-01");
  });
});
```

- [ ] **Step 2: Запустить — падает (модуля нет)**

Run: `npx vitest run src/lib/fuel/window.test.ts`
Expected: FAIL — cannot find module `./window`.

- [ ] **Step 3: Реализация**

```ts
// src/lib/fuel/window.ts
/**
 * Первое число месяца на `months` назад от даты — окно истории заправок для
 * обзора и напоминаний. Полная история (годы) нужна только отчёту и карточке
 * авто; обзор смотрит на последний месяц и предыдущий для тренда.
 */
export function fuelWindowStart(todayIso: string, months: number): string {
  const [y, m] = todayIso.slice(0, 7).split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return `${yy}-${String(mm).padStart(2, "0")}-01`;
}

export const FUEL_OVERVIEW_MONTHS = 13;
```

- [ ] **Step 4: Тест проходит**

Run: `npx vitest run src/lib/fuel/window.test.ts` → PASS.

- [ ] **Step 5: Окно в `loadOrg` и `getFuelOverview`**

В `src/lib/fuel/query.ts`:

```ts
async function loadOrg(orgId: string, sinceIso?: string) {
  const supabase = await createClient();
  const [{ data: vehicles }, { data: entries }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model, fuel_type, current_odometer, avg_fuel_consumption")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number"),
    readAll((from, to) => {
      let q = supabase
        .from("fuel_entries")
        .select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by")
        .eq("organization_id", orgId)
        .order("period_month", { ascending: true })
        .range(from, to);
      // Окно: обзору и напоминаниям нужен последний месяц и предыдущий;
      // без границы запрос рос с историей (облако 12.09: 35 мс и первое место).
      if (sinceIso) q = q.gte("period_month", sinceIso);
      return q;
    }),
  ]);
  …
}

export async function getFuelOverview(orgId: string, opts?: { sinceIso?: string }): Promise<VehicleFuel[]> {
  const { vehicles, entries } = await loadOrg(orgId, opts?.sinceIso);
  …
}
```

Вызов с окном — **только** `src/lib/reminders/query.ts:273` → `getFuelOverview(orgId, { sinceIso: fuelWindowStart(today, FUEL_OVERVIEW_MONTHS) })`. `/fuel`, `src/lib/cards/query.ts`, `src/lib/assistant/execute.ts` — без изменений (прогулка 12.09: иначе машина с заправкой 14 месяцев назад показывала бы «нет данных» в списке, историю в карточке и цифры у ассистента — три ответа на один вопрос).

- [ ] **Step 5а: Сид — машины со старыми заправками (окно должно исполняться сторожами)**

В `scripts/seed-pilot.ts` рядом с созданием `fuel_entries` (строки ~1113–1160) добавить для двух машин записи: одна — `period_month` за −14 и −13 месяцев от сегодня (в окно 13 месяцев не попадает ни одна → у колокольчика нет аномалии, на `/fuel` история видна); вторая — за −14 месяцев и текущий месяц (разрыв: в окне одна запись → baseline, аномалии нет; без окна старый код считал л/100 по километрам за 14 месяцев). Месяцы считать через `fuelWindowStart`-подобную арифметику от `new Date()`, не литералами. Повторный сид безопасен (upsert по образцу соседних записей).

- [ ] **Step 6: Один запрос сотрудников в движке**

В `getReminders` сразу после `const out: Reminder[] = [];` добавить общий запрос и убрать три частных (секции 2, 7, 15):

```ts
  // Сотрудники организации — ОДИН запрос на весь движок (до 12.09 их было три
  // с разными колонками: удостоверения, дни рождения, приём на работу).
  const { data: staff } = await supabase
    .from("employees")
    .select("id, full_name, is_driver, archived_at, birth_date, job_role, onboarding, employed_since")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  const drivers = staff ?? [];
  const birthdayEmps = drivers.filter((e) => e.birth_date != null);
  const newcomers = drivers;
```

Секция 2: из `Promise.all` оставить только `docs`; секция 7: удалить запрос, использовать `birthdayEmps`; секция 15: убрать третий элемент `Promise.all`, использовать `newcomers`. Типы: `onboarding` — jsonb, тип как в текущем запросе секции 15.

- [ ] **Step 7: Дедупликация на запрос**

В `src/lib/reminders/query.ts` обернуть: `export const getReminders = cache(async (orgId: string): Promise<Reminder[]> => { … });` с `import { cache } from "react";` — `/reminders` (страница + колокольчик в оболочке) считает один раз. Проверить `npx tsc --noEmit` (сигнатура не меняется).

- [ ] **Step 8: Тесты и типы**

Run: `npx tsc --noEmit && npm run test:run`
Expected: зелёные; `unbounded-select.test` не ругается на `readAll`-обёртку с условием (проверить текст сторожа, если упадёт — условие `gte` внутри колбэка допустимо).

- [ ] **Step 9: Замер запросов на страницу**

Kong-счётчик как в Task 1 шаг 7: `GET /rest/v1/employees … "node"` за логин + `/employees` — ожидание: 12 → ≤ 8; `fuel_entries` — с `period_month=gte.` в query string.

- [ ] **Step 10: Коммит (по команде пользователя)**

```bash
git add src/lib/fuel/window.ts src/lib/fuel/window.test.ts src/lib/fuel/query.ts src/lib/reminders/query.ts src/lib/reminders/personal.ts "src/app/(app)/fuel/page.tsx" src/lib/cards/query.ts
git commit -m "perf(reminders): окно заправок 13 мес, один запрос сотрудников, cache() на запрос"
```

---

### Task 5: Сторож `qa:load` — 6 сессий против одной

**Files:**
- Create: `scripts/qa-load.mjs`
- Modify: `package.json` (scripts: `"qa:load": "node scripts/qa-load.mjs"`)
- Modify: `docs/QA.md:42` (строка после `qa:timing`) и таблица сторожей `:67-79` (новая строка)

**Interfaces:**
- Env: `BASE` (default `http://localhost:3100`), `N` (default 6), `ROUNDS` (default 3), `EMAIL` (default `eval@kepwise.local`), `MAX_RATIO` (default 2.5), `MAX_P50` (default 400 мс).
- Exit code 1, если `p50(N) / p50(1) > MAX_RATIO` или `p50(N) > MAX_P50` на любой странице.

- [ ] **Step 1: Скрипт**

```js
// scripts/qa-load.mjs — TTFB под N параллельными сессиями одного аккаунта против
// одной. 12.09: 5+ человек у клиента → TTFB ×10 (1,1 с медиана, 2,8 с максимум).
// Логин один через Playwright (ради куки), дальше чистый fetch: браузер здесь не
// нужен, а шесть Chromium на одном Mac сами съели бы CPU и смазали замер.
// Запуск против прод-сборки на :3100 (см. docs/QA.md, шаг 3).
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:3100";
const N = Number(process.env.N ?? 6);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const MAX_RATIO = Number(process.env.MAX_RATIO ?? 2.5);
const MAX_P50 = Number(process.env.MAX_P50 ?? 400);
const ROUTES = ["/employees", "/fleet", "/reminders", "/cards", "/workshop/stock", "/tools"];

async function loginCookie() {
  const br = await chromium.launch();
  const page = await (await br.newContext()).newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(process.env.EMAIL ?? "eval@kepwise.local");
  await page.locator('input[type="password"]').fill("kepwise-demo");
  const c = page.locator('input[type="checkbox"]').first();
  if (await c.count()) { try { await c.check({ timeout: 1500 }); } catch {} }
  await page.getByRole("button", { name: /Войти|Anmelden|Sign in/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  const cookie = (await page.context().cookies()).map((k) => `${k.name}=${k.value}`).join("; ");
  await br.close();
  return cookie;
}

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };

async function run(cookie, n) {
  const worker = async () => {
    const out = [];
    for (let r = 0; r < ROUNDS; r++) for (const u of ROUTES) {
      const t0 = performance.now();
      const res = await fetch(`${BASE}${u}`, { headers: { cookie }, redirect: "manual" });
      const ttfb = performance.now() - t0;
      await res.text();
      out.push({ u, status: res.status, ttfb });
    }
    return out;
  };
  const all = (await Promise.all(Array.from({ length: n }, worker))).flat();
  const bad = all.filter((s) => s.status !== 200);
  if (bad.length) { console.error(`не-200 ответов: ${bad.length} (${[...new Set(bad.map((b) => b.status))]})`); process.exit(1); }
  const by = {};
  for (const s of all) (by[s.u] ??= []).push(s.ttfb);
  return Object.fromEntries(Object.entries(by).map(([u, t]) => [u, { p50: pct(t, 0.5), p90: pct(t, 0.9) }]));
}

const cookie = await loginCookie();
const one = await run(cookie, 1);
const many = await run(cookie, N);
let fail = false;
console.table(ROUTES.map((u) => {
  const ratio = +(many[u].p50 / one[u].p50).toFixed(2);
  const ok = ratio <= MAX_RATIO && many[u].p50 <= MAX_P50;
  if (!ok) fail = true;
  return { route: u, p50_1: one[u].p50, [`p50_${N}`]: many[u].p50, [`p90_${N}`]: many[u].p90, ratio, ok: ok ? "ok" : "FAIL" };
}));
if (fail) { console.error(`qa:load: рост TTFB под ${N} сессиями выше ${MAX_RATIO}× или p50 > ${MAX_P50} мс — в оболочку или страницу вернулась дорогая ступень`); process.exit(1); }
```

- [ ] **Step 2: package.json**

Добавить в `scripts` после `"qa:timing"`: `"qa:load": "node scripts/qa-load.mjs",`.

- [ ] **Step 3: Прогнать против прод-сборки**

Run: `npm run build && kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN); PORT=3100 npm run start & sleep 5; npm run qa:load`
Expected: таблица, все `ok`. (До Task 1–4 на этом же стенде ratio был ~1,8 без префетчей; цель после — ≤ 1,5.)

- [ ] **Step 4: docs/QA.md**

После строки 42 (`npm run qa:timing …`) добавить:
```
npm run qa:load                                         # 4б. 6 сессий против 1: рост TTFB ≤ 2,5×, p50 ≤ 400 мс
```
В таблицу сторожей (после строки `qa:rls`):
```
| `qa:load` | оболочка или страница дорожает под несколькими людьми | 12.09: 5 человек у клиента — TTFB ×10, GoTrue 24 вызова на страницу |
```

- [ ] **Step 5: Коммит (по команде пользователя)**

```bash
git add scripts/qa-load.mjs package.json docs/QA.md
git commit -m "qa: сторож qa:load — TTFB под 6 сессиями против одной"
```

---

### Task 6: Заметка «Что нового» v0.35.0

**Files:**
- Modify: `CHANGELOG.md` (новая секция над v0.34.0)
- Modify: `src/lib/i18n/messages.ts` через `npm run i18n:add` (`whatsNew1…N`)
- Modify: `src/lib/whats-new.ts:20` (`WHATS_NEW_VERSION = "0.35.0"`)

**Interfaces:** сторож `src/lib/whats-new.test.ts` сверяет три места.

- [ ] **Step 1: Скилл `whats-new`** — вызвать и следовать ему. Текст пунктов (простой, про то, что видит человек):
  1. de «Die App bleibt schnell, auch wenn viele Kollegen gleichzeitig arbeiten.» / ru «Приложение остаётся быстрым, даже когда одновременно работают много коллег.» / ro / en / tr / pl — перевод по глоссарию.
  2. de «Die Glocke mit Erinnerungen lädt jetzt leichter.» / ru «Колокольчик с напоминаниями теперь грузится легче.» и т. д.

- [ ] **Step 2: Проверка**

Run: `npm run test:run` → `whats-new.test`, `messages.test`, `glossary.test` зелёные.

- [ ] **Step 3: Коммит (по команде пользователя)**

```bash
git add CHANGELOG.md src/lib/i18n/messages.ts src/lib/whats-new.ts
git commit -m "docs(release): v0.35.0 — быстрее при многих пользователях"
```

---

### Task 7: Финальная проверка и передача миграций в облако

**Files:** нет новых.

- [ ] **Step 1: Полная машина**

Run: `npm run lint && npm run test:run && npm run build && npm run qa:map && npm run qa:grants && npm run qa:rls`
Expected: зелёные.

- [ ] **Step 2: Прод-сборка и оба сторожа скорости**

Run: `kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN); PORT=3100 npm run start & sleep 5; npm run qa:timing && npm run qa:load`
Expected: TTFB 130–180 мс одиночно; ratio ≤ 1,5.

- [ ] **Step 3: Обход `qa:routes` под прод-сборкой**

Run: `QA_BASE_URL=http://localhost:3100 npm run qa:routes`
Expected: без новых падений (политики пересозданы — обход под четырьмя ролями обязателен).

- [ ] **Step 4: Агенты-ревьюеры**

`security-guard` на `src/middleware.ts`, `src/lib/supabase/middleware.ts`; `qa-rights-ux` на миграцию 116 (права не изменились — подтвердить по `qa/rls-counts-*.json`); `integration-seams` на стыки Task 1 ↔ 4 ↔ 5.

- [ ] **Step 5: Передача пользователю**

- Полный текст миграций 116 и 117 в чат + `npm run qa:cloud` → пользователь выполняет в SQL Editor **вне рабочих часов клиента** (116 берёт блокировки на 69 таблиц; при `lock_timeout` — просто повторить) → `pbpaste | npm run qa:cloud`.
- Чек-лист пользователя в Dashboard: (а) Project Settings → JWT Signing Keys → создать ES256 и сделать текущим — **рекомендуется до выпуска**: с HS256 `getClaims` в middleware по-прежнему ходит в GoTrue на каждый префетч (12 вызовов на страницу вместо 24), с ES256 — 0; (б) Project Settings → Compute and Disk — записать размер инстанса; (в) не держать Table Editor открытым в рабочие часы клиентов; (г) при первом платном клиенте — Vercel Pro и Supabase Pro.
- После применения в облаке — `/ship` по команде пользователя, затем `/prod-check`.

---

## Самопроверка плана

- Покрытие: причина 1 → Task 1; причина 2 → Task 2 (+3 индексы); причина 3 → Task 4; сторож → Task 5; релизная заметка → Task 6; облако и подписки → Task 7.
- Нет TBD; сигнатуры: `updateSession` → `{ response, userId }` используется в Task 1 шаг 4 и в тесте; `fuelWindowStart` из Task 4 шаг 3 используется в шаге 5; функции БД из Task 2 шага 3 совпадают с таблицей замен генератора.
- Риск: генератор регулярными выражениями — поэтому шаг 6 Task 2 (счёт видимых строк до/после) обязателен, а файл миграции читается глазами целиком.
