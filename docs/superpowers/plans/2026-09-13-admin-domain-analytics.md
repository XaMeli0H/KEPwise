# Админский домен и статистика активности — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Кабинет `/platform` живёт на `admin.kepwise.de` и недоступен на клиентском хосте; приложение собирает присутствие и события (просмотры, клики, действия) по людям и показывает их владельцу на четырёх экранах `/platform/stats`.

**Architecture:** Один Next-проект, второй домен. Правило хоста — чистая функция в `src/lib/auth/admin-host.ts`, применяется в middleware, оболочке `(app)/layout` и гарде `requirePlatform`. Сбор — клиентский трекер в оболочке → `POST /api/track` → таблицы `presence` и `usage_events` под RLS пользователя; серверные действия пишут `action` сервисным клиентом. Агрегаты — функции базы (`security definer`, гейт `is_platform_admin()`); `readAll` только для ленты одного человека за день.

**Tech Stack:** Next 16 App Router, Supabase (RLS, plpgsql), Vitest, Playwright для живой проверки.

**Spec:** `docs/superpowers/specs/2026-09-13-admin-domain-analytics-design.md`

## Global Constraints

- Миграция одна: `130`. После неё `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed`. Файл 128/129 не трогать.
- Все новые ключи i18n — во все 6 локалей через `npm run i18n:add -- key de ru ro en tr pl`; глоссарий (`src/lib/i18n/glossary.test.ts`) запрещает Ihnen/Ihre.
- Server actions кидают `ActionError("код")`, не `Error`; сторож `src/lib/qa/action-error.test.ts`.
- Растущие таблицы читать только `readAll` из `src/lib/supabase/paged.ts`.
- Даты «сегодня» на сервере — `todayIn(tz)`; на клиенте `localToday()`. Экраны статистики считают дни по `Europe/Berlin`.
- `ADMIN_HOST` — серверная переменная, в бандл не попадает. Без неё правило хоста выключено.
- Коммиты с `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Не пушить.
- `ai_usage_events`, `platform_access_log` — образцы схемы событий и логов.

---

### Task 1: Миграция 130 — presence, usage_events, агрегаты

**Files:**
- Create: `supabase/migrations/20260913120000_130_presence_usage_events.sql`
- Modify: `src/types/database.ts` (типы `Presence`, `UsageEvent`, `UsageEventKind`, `ActivityDevice`)

**Interfaces:**
- Produces: таблицы `public.presence`, `public.usage_events`; функции `activity_online()`, `activity_companies(p_days int)`, `activity_top_names(p_company uuid, p_days int, p_limit int)`; типы TS.

- [ ] **Step 1: Написать миграцию**

```sql
-- 130. Статистика активности (спек 2026-09-13-admin-domain-analytics-design):
--   presence — кто онлайн (одна строка на аккаунт), usage_events — просмотры,
--   клики, действия. Пишет сам пользователь под RLS, читает только платформа.
--   company_id — головная организация (127): цифры по компании не плавают при
--   удалении депо или аккаунта (user_id → null, а не каскад).
--   Агрегаты считает база: 60 человек × месяц ≈ 180 000 строк, readAll на
--   экран — минуты. Функции security definer с гейтом is_platform_admin().
begin;
set local lock_timeout = '5s';

create table public.presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  path text not null default '/',
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  updated_at timestamptz not null default now()
);
create index presence_company_seen_idx on public.presence (company_id, last_seen_at desc);
create trigger presence_set_updated_at before update on public.presence
  for each row execute function public.set_updated_at();

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('view', 'click', 'action')),
  name text not null check (length(name) <= 80),
  path text not null default '/' check (length(path) <= 160),
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index usage_events_company_created_idx on public.usage_events (company_id, created_at desc);
create index usage_events_user_created_idx on public.usage_events (user_id, created_at desc);
create index usage_events_company_name_idx on public.usage_events (company_id, kind, name, created_at desc);

alter table public.presence enable row level security;
alter table public.usage_events enable row level security;

-- Пишет только сам человек в свою организацию. Читает только платформа.
create policy "presence insert own" on public.presence for insert to authenticated
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "presence update own" on public.presence for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "presence platform reads" on public.presence for select to authenticated
  using (public.is_platform_admin());
create policy "presence platform deletes" on public.presence for delete to authenticated
  using (public.is_platform_admin());

create policy "usage_events insert own" on public.usage_events for insert to authenticated
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "usage_events platform reads" on public.usage_events for select to authenticated
  using (public.is_platform_admin());
create policy "usage_events platform deletes" on public.usage_events for delete to authenticated
  using (public.is_platform_admin());

grant select, insert, update, delete on public.presence to authenticated;
grant select, insert, delete on public.usage_events to authenticated;

-- Сейчас онлайн: пинг моложе двух минут.
create or replace function public.activity_online()
returns table (user_id uuid, full_name text, organization_id uuid, organization_name text,
               company_id uuid, company_name text, path text, device text, last_seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.user_id, coalesce(pr.full_name, '') as full_name, p.organization_id, o.name, p.company_id, c.name,
         p.path, p.device, p.last_seen_at
    from public.presence p
    join public.organizations o on o.id = p.organization_id
    join public.organizations c on c.id = p.company_id
    left join public.profiles pr on pr.id = p.user_id
   where public.is_platform_admin()
     and p.last_seen_at > now() - interval '2 minutes'
   order by p.last_seen_at desc;
$$;

-- По компаниям: активные за p_days дней (по Берлину), последний вход, три частых раздела.
create or replace function public.activity_companies(p_days integer)
returns table (company_id uuid, company_name text, active_users integer, events bigint,
               last_seen_at timestamptz, top_paths text[])
language sql stable security definer set search_path = public as $$
  with since as (
    select (date_trunc('day', now() at time zone 'Europe/Berlin') - make_interval(days => greatest(p_days, 1) - 1))
           at time zone 'Europe/Berlin' as ts
  ),
  ev as (
    select e.company_id, e.user_id, e.kind, e.path, e.created_at
      from public.usage_events e, since
     where e.created_at >= since.ts
  )
  select c.id, c.name,
         (select count(distinct ev.user_id)::int from ev where ev.company_id = c.id and ev.user_id is not null),
         (select count(*) from ev where ev.company_id = c.id),
         (select max(ev.created_at) from ev where ev.company_id = c.id),
         (select coalesce(array_agg(path order by n desc), '{}')
            from (select ev.path, count(*) n from ev where ev.company_id = c.id and ev.kind = 'view'
                  group by ev.path order by n desc limit 3) t)
    from public.organizations c
   where public.is_platform_admin() and c.parent_id is null
   order by c.name;
$$;

-- Топ имён кнопок/действий за период; p_company null = все компании.
create or replace function public.activity_top_names(p_company uuid, p_days integer, p_limit integer)
returns table (kind text, name text, hits bigint, companies integer, users integer)
language sql stable security definer set search_path = public as $$
  select e.kind, e.name, count(*) as hits, count(distinct e.company_id)::int, count(distinct e.user_id)::int
    from public.usage_events e
   where public.is_platform_admin()
     and e.kind in ('click', 'action')
     and e.created_at >= now() - make_interval(days => greatest(p_days, 1))
     and (p_company is null or e.company_id = p_company)
   group by e.kind, e.name
   order by hits desc
   limit greatest(p_limit, 1);
$$;

revoke all on function public.activity_online() from public, anon;
revoke all on function public.activity_companies(integer) from public, anon;
revoke all on function public.activity_top_names(uuid, integer, integer) from public, anon;
grant execute on function public.activity_online() to authenticated;
grant execute on function public.activity_companies(integer) to authenticated;
grant execute on function public.activity_top_names(uuid, integer, integer) to authenticated;

commit;
```

Проверить в 001/116, что `member_org_ids_direct()` существует (иначе `member_org_ids()`); `set_updated_at()` — из 001.

- [ ] **Step 2: Типы в `src/types/database.ts`**

```ts
export type ActivityDevice = "phone" | "desktop";
export type UsageEventKind = "view" | "click" | "action";
export interface Presence { user_id: string; organization_id: string; company_id: string; last_seen_at: string; path: string; device: ActivityDevice; updated_at: string; }
export interface UsageEvent { id: string; organization_id: string; company_id: string; user_id: string | null; kind: UsageEventKind; name: string; path: string; device: ActivityDevice; meta: Record<string, unknown>; created_at: string; }
```

- [ ] **Step 3: `npm run db:reset && docker restart supabase_kong_kepwise && sleep 4 && npm run seed`** — зелёное.
- [ ] **Step 4: Прогнать `npm run qa:grants`, `npm run qa:rls`** (rls проверит, что чужие строки не видны).
- [ ] **Step 5: Живой SQL-тест гейта:** под `eval@` (через `set role authenticated; set request.jwt.claims`) `select * from activity_online()` даёт 0 строк; под `admin@` — строки. Записать команду в `qa/decisions.md` не нужно.
- [ ] **Step 6: Commit** `feat(activity): миграция 130 — presence, usage_events, агрегаты`.

---

### Task 2: Правило хоста — библиотека, middleware, оболочка, гарды

**Files:**
- Create: `src/lib/auth/admin-host.ts`, `src/lib/auth/admin-host.test.ts`
- Modify: `src/middleware.ts`, `src/app/(app)/layout.tsx`, `src/lib/actions/platform.ts` (`requirePlatform`), `src/app/(app)/platform/page.tsx`, `src/lib/auth/home.ts`, `src/lib/actions/auth.ts` (signIn target), `src/components/layout/app-shell.tsx` («В кабинет»), `src/app/(app)/tools/page.tsx` (HubRow «platform»), `src/app/robots.ts`, `.env.example`
- Create: `src/app/(app)/platform/not-here/page.tsx`? Нет — страницы: `src/app/not-here/page.tsx` (для не-платформенной сессии на админском хосте) и текст «Кабинет на admin…» внутри `platform/page.tsx`.

**Interfaces:**
- Produces: `adminHost(): string | null` (из `process.env.ADMIN_HOST`), `isAdminHost(host: string | null, admin: string | null): boolean`, `hostOf(headers): string` (`x-forwarded-host` → `host`, без порта сравнивать нельзя: локально порт часть имени), `adminUrl(path): string | null`, `hostRule(host, pathname, admin): "ok" | "not-found" | "landing-only"`.

- [ ] **Step 1: Тест `admin-host.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { hostRule, isAdminHost, requestHost } from "./admin-host";

describe("admin host", () => {
  it("без ADMIN_HOST правило выключено", () => {
    expect(hostRule("kepwise.de", "/platform", null)).toBe("ok");
  });
  it("клиентский хост: /platform закрыт, остальное открыто", () => {
    expect(hostRule("kepwise.de", "/platform", "admin.kepwise.de")).toBe("platform-elsewhere");
    expect(hostRule("www.kepwise.de", "/platform/stats", "admin.kepwise.de")).toBe("platform-elsewhere");
    expect(hostRule("kepwise.de", "/fleet", "admin.kepwise.de")).toBe("ok");
  });
  it("админский хост: всё открыто", () => {
    expect(hostRule("admin.kepwise.de", "/platform", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("admin.kepwise.de", "/fleet", "admin.kepwise.de")).toBe("ok");
  });
  it("чужой хост: только лендинг и юридические", () => {
    expect(hostRule("evil.example", "/fleet", "admin.kepwise.de")).toBe("not-found");
    expect(hostRule("evil.example", "/", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("evil.example", "/datenschutz", "admin.kepwise.de")).toBe("ok");
  });
  it("превью Vercel и localhost считаются клиентскими", () => {
    expect(hostRule("kepwise-git-x.vercel.app", "/fleet", "admin.kepwise.de")).toBe("ok");
    expect(hostRule("localhost:3100", "/platform", "admin.localhost:3100")).toBe("platform-elsewhere");
  });
  it("x-forwarded-host важнее host, регистр и порт по умолчанию не мешают", () => {
    expect(requestHost(new Headers({ host: "kepwise.de", "x-forwarded-host": "Admin.KEPwise.de" }))).toBe("admin.kepwise.de");
    expect(isAdminHost("admin.kepwise.de:443", "admin.kepwise.de")).toBe(true);
  });
});
```

Логика: `KNOWN_CLIENT = ["kepwise.de","www.kepwise.de"]`; хост, оканчивающийся на `.vercel.app`, или `localhost`/`127.0.0.1` (с любым портом) — клиентский; всё прочее, не равное admin, — `not-found`, кроме `/`, `/login`? Нет: `/login` на чужом хосте не нужен — только `/`, `/datenschutz`, `/impressum`, `/legal`, `/nutzungsbedingungen`, `/offline`, `/manifest.webmanifest`, `/icon-*`, `/apple-icon`, `/opengraph-image`.

- [ ] **Step 2: Реализовать `admin-host.ts`** (без I/O, кроме `process.env`).
- [ ] **Step 3: Middleware:** после ветки `_next/api`: `const rule = hostRule(requestHost(request.headers), pathname, adminHost())`; `not-found` → `NextResponse.rewrite(new URL("/404", request.url))` со статусом 404 (`new NextResponse(null,{status:404})` проще); `platform-elsewhere` → пропустить дальше (страница сама решит: 404 или ссылка платформенному). Обычный поток дальше как был.
- [ ] **Step 4: Оболочка `(app)/layout.tsx`:** если `isAdminHost(requestHost(await headers()), adminHost()) && !session.isPlatformAdmin` → `await signOut()`-эквивалент нельзя из layout (это action); вместо этого `redirect("/not-here")`, а страница `/not-here` (публичная в middleware `PUBLIC_PATHS`) серверным действием при рендере… Проще: layout → `redirect("/not-here")`; `/not-here/page.tsx` показывает «Не здесь: приложение на kepwise.de» и форму `signOut`. Добавить `/not-here` в `PUBLIC_PATHS`.
- [ ] **Step 5: `requirePlatform()`:** после проверки роли: `if (adminHost() && !isAdminHost(requestHost(await headers()), adminHost())) throw new ActionError("Forbidden");`.
- [ ] **Step 6: `platform/page.tsx`:** в начале: если правило `platform-elsewhere`: платформенному — экран «Кабинет на admin.kepwise.de» с ссылкой `adminUrl("/platform")`; остальным — `notFound()`.
- [ ] **Step 7: Пути владельца:** `homePath` — если `!session.organization && isPlatformAdmin` и текущий хост не админский → `adminUrl("/platform") ?? "/platform"` (redirect умеет абсолютные URL); `signIn` target аналогично; «В кабинет» (`clearActiveOrg` → redirect) и `HubRow` в `/tools` — абсолютный `adminUrl`.
- [ ] **Step 8: `robots.ts`:** для админского хоста `disallow: /` (robots читается без хоста — сделать через `headers()` в `robots.ts`, он динамический).
- [ ] **Step 9: i18n:** `notHereTitle`, `notHereText`, `platformElsewhere` (6 локалей).
- [ ] **Step 10:** `.env.example`: `ADMIN_HOST=admin.localhost:3100`. Локальная проверка: `ADMIN_HOST=admin.localhost:3100 PORT=3100 npm run start`, `curl -sI -H 'Host: kepwise.de' localhost:3100/platform` → 404/страница; `http://admin.localhost:3100/platform` в браузере — кабинет.
- [ ] **Step 11:** `npm run test:run`, commit `feat(admin-host): кабинет только на admin-хосте`.

---

### Task 3: Ссылки в письмах — от NEXT_PUBLIC_SITE_URL

**Files:**
- Modify: `src/lib/actions/team.ts` (удалить `siteOrigin`, использовать `siteUrl` из `@/lib/site`), `src/lib/actions/platform.ts` (2 места), `src/lib/site.ts` (комментарий)

- [ ] **Step 1:** заменить `${await siteOrigin()}/auth/callback` на `${siteUrl}/auth/callback` (4 места), удалить `siteOrigin`, убрать импорт `headers` если больше не нужен.
- [ ] **Step 2:** grep `siteOrigin` → 0. `npm run lint`, `npm run test:run`.
- [ ] **Step 3:** Записать в `docs/superpowers/specs/...` уже есть; в отчёт владельцу: добавить `https://admin.kepwise.de/auth/callback` и `/auth/reset` в Supabase Auth → Redirect URLs.
- [ ] **Step 4:** commit `fix(mail): ссылки в письмах от NEXT_PUBLIC_SITE_URL, не от хоста запроса`.

---

### Task 4: Сбор — чистая логика, трекер, /api/track

**Files:**
- Create: `src/lib/activity/names.ts`, `src/lib/activity/names.test.ts`, `src/lib/activity/queue.ts`, `src/lib/activity/queue.test.ts`, `src/components/layout/activity-tracker.tsx`, `src/app/api/track/route.ts`, `src/lib/activity/track-server.ts` (`trackAction`)
- Modify: `src/app/(app)/layout.tsx` (монтировать `<ActivityTracker … />` только если `!session.isPlatformAdmin && session.organization`), `src/lib/actions/cards.ts` (`addCardHandover`), `src/lib/actions/import.ts` (`importAll`), действие добавления документа сотрудника (найти в `src/lib/actions/`, grep `employee_documents`) — вызов `trackAction`.

**Interfaces:**
- `pathPattern(pathname: string): string` — UUID и числовые сегменты → `[id]`.
- `clickName(el: Element): string | null` — правила спека: `a` → `link:<pathPattern(href)>`; `button|summary|[data-track]` → `data-track` | `aria-label` | текст ≤ 40; `null` если 4 цифры подряд или пусто.
- `clicksAllowed(pathname): boolean` — false для `/scheduling` и `/employees/[id]` с `#absences`/`?tab=absences` (сверить реальный путь раздела отсутствий; если это одна страница карточки — не собирать клики на `/employees/[id]` вообще, только `view`).
- `Queue` — `push(ev)`, `drain(): ev[]` (макс 50), `deviceOf(userAgent, width): ActivityDevice`.
- `POST /api/track` body `{ presence?: { path, device }, events?: [{kind,name,path,device,meta?}] }` → 204; 401 без сессии; платформенный → 204 без записи; `organization_id`/`company_id` берутся из сессии (`session.organization.id`, `session.company?.id ?? organization.id`), не из тела.
- `trackAction(session, name, result: "ok" | `error:${string}`)` — сервисный клиент, `kind: "action"`, пропускает платформенных.

- [ ] **Step 1: Тесты `names.test.ts`**

```ts
it("ссылка — только путь с [id]", () => expect(nameFor({ tag: "a", href: "/employees/8d9e…-uuid", text: "Иванов Иван" })).toBe("link:/employees/[id]"));
it("кнопка — data-track, потом aria-label, потом текст до 40", …);
it("четыре цифры подряд — имя отбрасывается", () => expect(nameFor({ tag: "button", text: "Карта 482941: заблокировать" })).toBeNull());
it("на путях отпусков клики не собираются", () => expect(clicksAllowed("/scheduling")).toBe(false));
it("pathPattern: uuid и числа → [id]", …);
```

`nameFor` принимает плоский объект (tag, href, dataTrack, ariaLabel, text), а `clickName(el)` — тонкая DOM-обёртка над ним; так тест без jsdom.

- [ ] **Step 2: Реализовать `names.ts`, `queue.ts`.**
- [ ] **Step 3: `activity-tracker.tsx`** ("use client"): `useEffect` — слушатель `click` на `document` (capture), `usePathname` → `view`; таймер 10 с → `fetch("/api/track", {method:"POST", keepalive:true})`; `visibilitychange`/`pagehide` → `navigator.sendBeacon`; пинг присутствия раз в 60 с при `document.visibilityState === "visible"`. Никаких значений `input`.
- [ ] **Step 4: `/api/track/route.ts`:** `getSessionContext()`; без организации → 401; платформенный → 204; валидация (zod нет в проекте? проверить; иначе руками: kind ∈ 3, name ≤ 80, path ≤ 160, ≤ 50 событий); `presence` upsert через клиент пользователя (RLS); `usage_events` insert пачкой (все строки с одинаковым набором ключей — грабли PostgREST про NULL). Всегда 204, ошибки в `console.error`.
- [ ] **Step 5: `track-server.ts`** + 3 вызова в действиях (после успеха/ошибки, без `await` блокировки? — `await`, запись быстрая; в `catch` не кидать).
- [ ] **Step 6: Сторож приватности** `src/lib/activity/privacy.test.ts`: строит DOM-подобный объект списка сотрудников (ссылки с фамилиями) и формы с заполненным `input`; прогоняет `nameFor` по всем элементам; проверяет, что ни «Иванов», ни значение поля не встречаются ни в одном имени.
- [ ] **Step 7:** живая проверка на :3100 под `eval@`: походить, нажать; `select kind,name,path from usage_events order by created_at desc limit 20;` и `select * from presence;`. Под `admin@` в поддержке — строк не прибавляется.
- [ ] **Step 8:** `npm run test:run`, commit `feat(activity): сбор присутствия и событий`.

---

### Task 5: Экраны `/platform/stats`

**Files:**
- Create: `src/app/(app)/platform/stats/page.tsx` (онлайн), `stats/companies/page.tsx`, `stats/people/page.tsx`, `stats/buttons/page.tsx`, `src/lib/activity/query.ts`, `src/lib/activity/aggregate.ts` + `aggregate.test.ts` (только чистые преобразования: группировка ленты по часу, форматирование), `src/components/platform/stats-nav.tsx`, `src/components/platform/online-refresh.tsx` (клиент, `router.refresh()` раз в 30 с)
- Modify: `src/app/(app)/platform/page.tsx` (ссылка «Статистика» в шапке кабинета)

**Interfaces:**
- `getOnline()`, `getCompanies(days)`, `getTopNames(company|null, days, limit)` — `supabase.rpc(...)` под сессией платформы; `getPersonDay(userId, dayIso)` — `readAll` по `usage_events` за `[day 00:00 Berlin, +1d)`.
- Все страницы: гейт `requirePlatform`-эквивалент для страниц (`session.isPlatformAdmin` + хост, `redirect(homePath)` иначе) — вынести `requirePlatformPage()` в `src/lib/auth/platform-page.ts`, использовать и в `platform/page.tsx`.

- [ ] **Step 1:** i18n ключи: `statsTitle`, `statsOnline`, `statsCompanies`, `statsPeople`, `statsButtons`, `statsNobodyOnline`, `statsActive1`, `statsActive7`, `statsActive30`, `statsLastSeen`, `statsTopPaths`, `statsNoEvents`, `statsPeriod7`, `statsPeriod30`, `statsHits`, `statsCompaniesCount`, `statsUsersCount`, `statsBerlinNote`, `statsPickPerson`, `statsDevicePhone`, `statsDeviceDesktop` — 6 локалей.
- [ ] **Step 2:** `query.ts` + `aggregate.ts` с тестами (группировка событий по часу; человекочитаемое имя `link:/employees/[id]` → «Сотрудник · карточка» по карте путей `PATH_LABELS` в `aggregate.ts`, fallback — сам путь).
- [ ] **Step 3:** четыре страницы, таблицы в стиле `/platform` (`rounded-2xl bg-card p-4 shadow-sm`), пустые состояния словами, `statsBerlinNote` в подзаголовке.
- [ ] **Step 4:** `qa:routes`: добавить проход «платформа на админском хосте» — `scripts/qa-routes.mjs` принимает `QA_ADMIN_HOST`; если задан, обходит `/platform`, `/platform/stats/**` под `admin@` (2FA! — у сида админа нет TOTP: обход только страниц до гейта 2FA, поэтому проверять, что страница отвечает 200 и не падает; полноценно — руками).
- [ ] **Step 5:** живая проверка руками через Chrome: `http://admin.localhost:3100/platform/stats` под admin@ (2FA), после клика eval@ в другой вкладке — он в «Сейчас онлайн».
- [ ] **Step 6:** commit `feat(platform): экраны статистики активности`.

---

### Task 6: Хранение, тексты, крон, документы

**Files:**
- Create: `src/lib/activity/sweep.ts` (`sweepActivity()`: удалить `usage_events` старше 90 дней пачками по 5 000 через сервисный клиент — `delete … in (select id … limit 5000)` циклом до 0; `presence` старше 30 дней), `src/lib/activity/sweep.test.ts` (чистая функция расчёта порога)
- Modify: `src/app/api/platform/subscriptions-sweep/route.ts` (прицеп с `catch`), `src/components/settings/support-section.tsx` (строка `activityLogNote`), `src/app/(public)/datenschutz/page.tsx` и `src/app/(public)/legal/avv/...` (абзац `activityLogLegal`, найти реальные файлы), `CHANGELOG.md` (v0.36.0), `src/lib/whats-new.ts` + `whatsNew1…N`, `docs/QA.md` (новые сторожа), `qa/decisions.md` (владелец собственной фирмы не в статистике; тумблер не влияет; пути отпусков без кликов), `.env.example`
- Modify: `scripts/seed-pilot.ts` — 40 событий и 2 строки presence для GLS Pilot (чтобы экраны не были пустыми на локале)

- [ ] **Step 1:** `sweepActivity` + прицеп; тест порога.
- [ ] **Step 2:** тексты: у тумблера, Datenschutz, AVV (de/ru/ro/en/tr/pl где страницы локализованы; юридические страницы на de — проверить).
- [ ] **Step 3:** CHANGELOG v0.36.0 «Кабинет на своём адресе; статистика активности», `WHATS_NEW_VERSION = "0.36.0"`, пункты `whatsNew1…3` (для клиента видимо только: строка у тумблера про журнал; «В кабинет» для платформенных; остальное невидимо — заметка короткая, 2 пункта).
- [ ] **Step 4:** `qa/decisions.md`, `docs/QA.md`, память.
- [ ] **Step 5:** сид; `db:reset` + seed; `npm run lint && npm run test:run && npm run build`; `qa:map`, `qa:grants`, `qa:rls`, `qa:routes` (с `QA_ADMIN_HOST`), `qa:timing` (оболочка не должна стать медленнее: трекер — клиент, layout без новых await).
- [ ] **Step 6:** commit `feat(activity): хранение 90 дней, тексты, заметка v0.36.0`.

---

### Task 7: Стыки и полный прогон

- [ ] **Step 1:** агент `integration-seams` по diff задач 1–6.
- [ ] **Step 2:** `/qa` (сторожа + 4 ревьюера + verify) — отдельно после слова владельца.
- [ ] **Step 3:** Отчёт владельцу: что настроить руками — домен `admin.kepwise.de` в Vercel (CNAME на INWX), `ADMIN_HOST=admin.kepwise.de` в env Vercel, Supabase Redirect URLs, миграция 130 через SQL Editor, `qa:cloud`.
