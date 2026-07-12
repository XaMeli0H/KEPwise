# Этап 1: Кабинет-лендинг платформы + режим наблюдателя/поддержки

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Платформенный админ после входа попадает в кабинет `/platform`; в чужой организации он наблюдатель (только чтение, принуждение в БД), правки — только через «режим поддержки» (причина, 60 минут, аудит).

**Architecture:** Новая таблица `platform_support_sessions` + правка двух RLS-хелперов записи (байпас платформенного админа действует только при активной сессии поддержки). Сессия приложения получает флаги `observerMode`/`supportMode`; `canEditModule`/`canAdmin` учитывают их. Кабинет `/platform` уже существует (создание орг, вход с причиной, аудит, 2FA) — меняется лендинг и баннер.

**Tech Stack:** Next.js App Router (server actions), Supabase (RLS, миграции), Vitest, i18n 6 локалей.

**Спека:** `docs/superpowers/specs/2026-07-11-platform-cabinet-observer-employee-link-design.md`

**Важный контекст для исполнителя (что УЖЕ есть, не создавать заново):**
- `/platform` (src/app/(app)/platform/page.tsx): 2FA-гейт, `CreateOrgForm`, список организаций (`OrgRow` со счётчиками машин/аккаунтов/ИИ), интеграции, модели ИИ, инбокс обращений, журнал доступа.
- `setActiveOrg(orgId, reason)` в `src/lib/actions/platform.ts`: обязательная причина, проверка согласия `support_access_enabled`, кука `kepwise-active-org`, запись `enter_org` в `platform_access_log`, письмо владельцу. **Не менять** — это и есть «вход наблюдателем».
- `clearActiveOrg()` — выход (удаляет куку).
- Баннер платформенного админа в `src/components/layout/app-shell.tsx` (~строки 166–175): «Вы в компании {org}» + кнопка выхода.
- Сид уже пишет `platform_admins` для `admin@kepwise.local` (scripts/seed-pilot.ts:132).
- RLS-хелперы с байпасом — миграция `20260628140000_034_platform_admin.sql`.

---

### Task 1: Миграция 060 — support-сессии и условный байпас записи

**Files:**
- Create: `supabase/migrations/20260711120000_060_platform_support_sessions.sql`

- [ ] **Step 1: Написать миграцию**

```sql
-- 060: «Режим поддержки» платформенного админа. Наблюдатель = только чтение;
-- запись в чужую орг — лишь при активной сессии поддержки (причина + TTL 60 мин).
-- Двухслойная защита: этот же факт проверяют и хелперы RLS, и код приложения.

begin;

create table if not exists public.platform_support_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  reason text not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz
);
create index if not exists platform_support_sessions_active_idx
  on public.platform_support_sessions (admin_user_id, organization_id, expires_at desc);

alter table public.platform_support_sessions enable row level security;
create policy "platform admin reads own support sessions"
  on public.platform_support_sessions for select to authenticated
  using (public.is_platform_admin() and admin_user_id = auth.uid());
create policy "platform admin starts own support sessions"
  on public.platform_support_sessions for insert to authenticated
  with check (public.is_platform_admin() and admin_user_id = auth.uid());
create policy "platform admin ends own support sessions"
  on public.platform_support_sessions for update to authenticated
  using (public.is_platform_admin() and admin_user_id = auth.uid())
  with check (public.is_platform_admin() and admin_user_id = auth.uid());

-- Активная сессия поддержки текущего пользователя для организации.
create or replace function public.has_active_support_session(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.platform_support_sessions s
    where s.admin_user_id = auth.uid()
      and s.organization_id = p_org_id
      and s.ended_at is null
      and s.expires_at > now()
  );
$fn$;
grant execute on function public.has_active_support_session(uuid) to authenticated;

-- Хелперы ЗАПИСИ: платформенный админ проходит только при активной поддержке.
-- Ветка членства не меняется (в своей орг права по членству).
create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
        and (m.is_owner or (m.module_access ->> $$admin$$) = $$edit$$)
    );
$fn$;

create or replace function public.current_user_can_edit_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
        and (
          m.is_owner
          or (m.module_access ->> $$admin$$) = $$edit$$
          or (m.module_access ->> p_module) = $$edit$$
        )
    );
$fn$;

commit;
```

Хелперы чтения (`current_user_is_active_member`, `current_user_has_module`) НЕ трогаем.

- [ ] **Step 2: Аудит write-политик на «читающие» хелперы**

Run: `rg -n "for (insert|update|delete)" -A 3 supabase/migrations/*.sql | rg "current_user_is_active_member|current_user_has_module" `

Для каждой найденной write-политики, использующей читающий хелпер, добавить в миграцию 060 `drop policy` + `create policy` с `current_user_can_edit_module(...)` (тот же модуль, что у соседних политик таблицы). Если находок нет — шаг завершён без изменений.

- [ ] **Step 3: Применить и проверить**

Run: `npm run db:reset && npm run seed`
Expected: миграции применяются без ошибок, сид проходит.

- [ ] **Step 4: SQL-смоук хелпера**

Run: `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -c "select public.has_active_support_session('00000000-0000-0000-0000-000000000000');"`
Expected: `f` (false, без ошибки).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260711120000_060_platform_support_sessions.sql
git commit -m "feat(platform): support-сессии — запись в чужую орг только в режиме поддержки (RLS)"
```

---

### Task 2: Флаги observerMode/supportMode в сессии + тесты хелперов

**Files:**
- Modify: `src/types/database.ts` (интерфейс `SessionContext`, ~строка 467)
- Modify: `src/lib/auth/session.ts`
- Create: `src/lib/auth/session-helpers.test.ts`

- [ ] **Step 1: Расширить SessionContext**

В `src/types/database.ts` добавить в `SessionContext` после `isPlatformAdmin: boolean;`:

```ts
  // Платформенный админ в ЧУЖОЙ организации (без членства) — только чтение.
  observerMode: boolean;
  // Активная сессия поддержки для активной организации (разрешает запись).
  supportMode: boolean;
  // Конец сессии поддержки (ISO) — для обратного отсчёта в баннере.
  supportExpiresAt: string | null;
```

- [ ] **Step 2: Написать падающие тесты хелперов**

`src/lib/auth/session-helpers.test.ts` (хелперы — чистые функции от контекста):

```ts
import { describe, expect, it } from "vitest";
import { canAdmin, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

const base: SessionContext = {
  userId: "u1",
  email: "a@b.c",
  profile: null,
  membership: null,
  organization: { id: "org1" } as SessionContext["organization"],
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  supportExpiresAt: null,
};

const member = (module_access: Record<string, string>, is_owner = false) =>
  ({
    ...base,
    membership: { organization_id: "org1", is_owner, module_access, is_active: true },
  }) as unknown as SessionContext;

describe("платформенный админ: наблюдатель и поддержка", () => {
  const observer: SessionContext = {
    ...base,
    isPlatformAdmin: true,
    observerMode: true,
  };
  it("наблюдатель видит модули, но не редактирует", () => {
    expect(hasModuleAccess(observer, "fleet")).toBe(true);
    expect(canEditModule(observer, "fleet")).toBe(false);
    expect(canAdmin(observer)).toBe(false);
  });
  it("режим поддержки открывает запись и админ-зону", () => {
    const support = { ...observer, supportMode: true, supportExpiresAt: "2026-07-11T12:00:00Z" };
    expect(canEditModule(support, "fleet")).toBe(true);
    expect(canAdmin(support)).toBe(true);
  });
  it("в своей орг (есть членство) платформенный админ = обычный владелец", () => {
    const own = { ...member({}, true), isPlatformAdmin: true };
    expect(canEditModule(own, "fleet")).toBe(true);
    expect(canAdmin(own)).toBe(true);
  });
});

describe("обычные пользователи не затронуты", () => {
  it("view видит, но не редактирует", () => {
    const viewer = member({ fleet: "view" });
    expect(hasModuleAccess(viewer, "fleet")).toBe(true);
    expect(canEditModule(viewer, "fleet")).toBe(false);
  });
  it("edit редактирует, владелец — админ", () => {
    expect(canEditModule(member({ fleet: "edit" }), "fleet")).toBe(true);
    expect(canAdmin(member({}, true))).toBe(true);
  });
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `npx vitest run src/lib/auth/session-helpers.test.ts`
Expected: FAIL — `observerMode` не существует в типе / `canEditModule` возвращает true для наблюдателя.

- [ ] **Step 4: Реализовать в session.ts**

В `getSessionContext` (src/lib/auth/session.ts):

1. Убрать фолбэк «первая организация» (строки 43–46 в текущем файле) и **дефолт членства для платформенного админа**. Новая логика выбора активной орг:

```ts
    // Активная организация. Обычный юзер — своя. Платформенный админ выбирает
    // ТОЛЬКО через куку kepwise-active-org (вкл. свою фирму); без куки — кабинет.
    let activeOrgId = isPlatformAdmin ? null : (membership?.organization_id ?? null);
    if (isPlatformAdmin) {
      const cookieOrg = cookieStore.get("kepwise-active-org")?.value;
      if (cookieOrg) {
        const { data } = await supabase.from("organizations").select("id").eq("id", cookieOrg).maybeSingle();
        if (data) activeOrgId = data.id;
      }
    }
```

2. После вычисления `effectiveMembership` добавить запрос активной support-сессии (только когда наблюдатель):

```ts
    const observerMode = isPlatformAdmin && Boolean(activeOrgId) && !effectiveMembership;
    let supportMode = false;
    let supportExpiresAt: string | null = null;
    if (observerMode) {
      const { data: s } = await supabase
        .from("platform_support_sessions")
        .select("expires_at")
        .eq("admin_user_id", user.id)
        .eq("organization_id", activeOrgId!)
        .is("ended_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (s) {
        supportMode = true;
        supportExpiresAt = s.expires_at as string;
      }
    }
```

3. Вернуть новые поля в объекте результата: `observerMode, supportMode, supportExpiresAt`.

4. Хелперы:

```ts
export function canAdmin(session: SessionContext): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  return Boolean(m && (m.is_owner || m.module_access?.admin === "edit"));
}
```

`hasModuleAccess` — без изменений (платформенный админ всегда true).

```ts
export function canEditModule(session: SessionContext, module: string): boolean {
  if (session.isPlatformAdmin && session.observerMode) return session.supportMode;
  if (session.isPlatformAdmin) return true;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.[module as keyof typeof m.module_access] === "edit";
}
```

- [ ] **Step 5: Тесты зелёные + полный прогон**

Run: `npx vitest run src/lib/auth/session-helpers.test.ts && npm run test:run`
Expected: PASS все; паритет i18n не тронут.

- [ ] **Step 6: Commit**

```bash
git add src/types/database.ts src/lib/auth/session.ts src/lib/auth/session-helpers.test.ts
git commit -m "feat(auth): observerMode/supportMode в сессии — наблюдатель без записи"
```

---

### Task 3: Экшены startSupportSession / endSupportSession

**Files:**
- Modify: `src/lib/actions/platform.ts`

- [ ] **Step 1: Добавить экшены** (рядом с `setActiveOrg`; `requirePlatform` уже проверяет 2FA)

```ts
// Включить режим поддержки в чужой организации: причина обязательна.
// TTL 60 минут ставит БД (default + check в миграции 060) — expires_at не передаём.
export async function startSupportSession(
  orgId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const why = reason?.trim();
  if (!why) return { ok: false, error: "accessReasonPrompt" };
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, support_access_enabled")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "notFound" };
  if (!org.support_access_enabled) return { ok: false, error: "supportDisabledMsg" };

  const { error } = await supabase.from("platform_support_sessions").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    reason: why,
  });
  if (error) return { ok: false, error: error.message };
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "support_start",
    reason: why,
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

// Завершить режим поддержки досрочно.
export async function endSupportSession(orgId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { error } = await supabase
    .from("platform_support_sessions")
    .update({ ended_at: new Date().toISOString() })
    .eq("admin_user_id", session.userId)
    .eq("organization_id", orgId)
    .is("ended_at", null);
  if (error) return { ok: false, error: error.message };
  await supabase.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action: "support_end",
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
```

- [ ] **Step 2: Коды журнала в /platform**

В `src/app/(app)/platform/page.tsx` в `ACCESS_ACTION_KEY` добавить:

```ts
  support_start: "accessSupportStart",
  support_end: "accessSupportEnd",
```

(i18n-ключи добавляются в Task 5.)

- [ ] **Step 3: Compile-check**

Run: `npx tsc --noEmit`
Expected: без ошибок.

- [ ] **Step 4: Commit**

```bash
git add src/lib/actions/platform.ts "src/app/(app)/platform/page.tsx"
git commit -m "feat(platform): экшены режима поддержки (start/end, аудит)"
```

---

### Task 4: Лендинг — «куда был в прошлый раз», иначе кабинет

**Files:**
- Modify: `src/lib/actions/platform.ts` (кука в `setActiveOrg`)
- Modify: `src/lib/actions/auth.ts` (функция `signIn`, ~строки 9–71)
- Modify: `src/app/login/page.tsx`
- Modify: `src/components/layout/app-shell.tsx` (обработчик выхода из орг)

- [ ] **Step 0: Кука активной орг живёт 30 дней**

В `setActiveOrg` (src/lib/actions/platform.ts, ~строка 55):

```ts
  store.set("kepwise-active-org", orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 дней: после входа админ попадает туда, где был
  });
```

- [ ] **Step 1: signIn → кабинет, только если организация не выбрана**

В `signIn` после успешного входа (перед `if (needsTwoFa)`), когда `next` остался дефолтным `"/fleet"`: платформенный админ без выбранной орг — в кабинет; с выбранной — как раньше (туда, где был).

```ts
  // Платформенный админ без выбранной компании приземляется в кабинет.
  let target = next;
  if (next === "/fleet") {
    const store = await cookies();
    const hasActiveOrg = Boolean(store.get("kepwise-active-org")?.value);
    if (!hasActiveOrg) {
      const { data: pa } = await supabase
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", userData.user.id)
        .maybeSingle();
      if (pa) target = "/platform";
    }
  }
```

и использовать `target` в обоих redirect'ах (`/login/2fa?next=` и финальном). `userData.user.id` — id из результата `signInWithPassword` (посмотреть имя переменной в файле); импортировать `cookies` из `next/headers`, если ещё нет.

- [ ] **Step 2: /login не показывает форму уже вошедшему**

В начале серверного компонента `src/app/login/page.tsx` (до рендера формы):

```ts
  const session = await getSessionContext();
  if (session) redirect(session.isPlatformAdmin && !session.organization ? "/platform" : "/fleet");
```

(импортировать `getSessionContext` и `redirect`, если их нет). Это закрывает петлю: страницы модулей шлют «без организации» на `/login`, а логин возвращает платформенного админа в кабинет.

- [ ] **Step 3: Выход из организации ведёт в кабинет**

В `src/components/layout/app-shell.tsx` в обработчике кнопки выхода (`startExit(() => clearActiveOrg())`, ~строка 172) добавить переход после очистки куки:

```ts
onClick={() => startExit(async () => { await clearActiveOrg(); router.push("/platform"); })}
```

(`useRouter` из `next/navigation`; если в компоненте уже есть router — использовать его.)

- [ ] **Step 4: Ручная проверка сценария**

Run: `npm run dev`, войти как `admin@kepwise.local / kepwise-demo` (чистые куки).
Expected: после входа — `/platform` (кабинет с 2FA-гейтом), НЕ /fleet. «Войти» в организацию → /fleet с баннером. Перелогин с сохранённой кукой → сразу та же организация (не кабинет). Выход «В кабинет» → кабинет, после перелогина — снова кабинет. Обычный пользователь из сида — как раньше, сразу /fleet.

- [ ] **Step 5: Commit**

```bash
git add src/lib/actions/auth.ts src/app/login/page.tsx src/components/layout/app-shell.tsx
git commit -m "feat(platform): лендинг платформенного админа — кабинет /platform"
```

---

### Task 5: i18n-ключи (все 6 локалей одной командой на ключ)

**Files:**
- Modify: `src/lib/i18n/messages.ts` (через скрипт)

- [ ] **Step 1: Добавить ключи**

```bash
npm run i18n:add -- observerBanner "Beobachter · {org}" "Наблюдатель · {org}" "Observator · {org}" "Observer · {org}" "Gözlemci · {org}" "Obserwator · {org}"
npm run i18n:add -- supportModeBtn "Support-Modus" "Режим поддержки" "Mod asistență" "Support mode" "Destek modu" "Tryb wsparcia"
npm run i18n:add -- supportBanner "Support aktiv · noch {min} Min." "Поддержка · осталось {min} мин" "Asistență · încă {min} min" "Support · {min} min left" "Destek · {min} dk kaldı" "Wsparcie · zostało {min} min"
npm run i18n:add -- supportEndBtn "Beenden" "Завершить" "Încheie" "End" "Bitir" "Zakończ"
npm run i18n:add -- toCabinet "Zur Plattform" "В кабинет" "La platformă" "To cabinet" "Panele git" "Do panelu"
npm run i18n:add -- accessSupportStart "Support-Modus gestartet" "Включён режим поддержки" "Mod asistență pornit" "Support mode started" "Destek modu başlatıldı" "Włączono tryb wsparcia"
npm run i18n:add -- accessSupportEnd "Support-Modus beendet" "Режим поддержки завершён" "Mod asistență încheiat" "Support mode ended" "Destek modu bitirildi" "Zakończono tryb wsparcia"
npm run i18n:add -- accessReasonTitle "Grund für den Zugriff" "Причина доступа" "Motivul accesului" "Access reason" "Erişim nedeni" "Powód dostępu"
npm run i18n:add -- confirmBtn "Bestätigen" "Подтвердить" "Confirmă" "Confirm" "Onayla" "Potwierdź"
npm run i18n:add -- cancelBtn "Abbrechen" "Отмена" "Anulează" "Cancel" "İptal" "Anuluj"
```

Примечание: перед добавлением `confirmBtn`/`cancelBtn` проверить `rg -n '"cancel"|cancelBtn|confirm' src/lib/i18n/messages.ts` — если ключи отмены/подтверждения уже есть, использовать существующие и не плодить дубли.

- [ ] **Step 2: Паритет**

Run: `npm run test:run`
Expected: PASS (в т.ч. `messages.test.ts`).

- [ ] **Step 3: Commit**

```bash
git add src/lib/i18n/messages.ts
git commit -m "feat(i18n): строки наблюдателя и режима поддержки (6 локалей)"
```

---

### Task 6: Диалог причины + баннер наблюдателя/поддержки с живым отсчётом

**Files:**
- Create: `src/components/platform/access-reason-dialog.tsx`
- Modify: `src/components/platform/org-row.tsx` (заменить `prompt()`)
- Modify: `src/app/(app)/layout.tsx`
- Modify: `src/components/layout/app-shell.tsx`

- [ ] **Step 1: Общий мини-диалог причины (вместо браузерного prompt)**

Создать `src/components/platform/access-reason-dialog.tsx`:

```tsx
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";

// Мини-диалог «Причина доступа»: обязательный текст → onConfirm(reason).
// Общий для входа в организацию (org-row) и режима поддержки (app-shell).
export function AccessReasonDialog({
  open,
  defaultReason = "",
  onConfirm,
  onClose,
}: {
  open: boolean;
  defaultReason?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState(defaultReason);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm space-y-3 rounded-2xl bg-card p-4 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm font-semibold">{t("accessReasonTitle")}</p>
        <input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("accessReasonPrompt")}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
        <div className="flex justify-end gap-2 text-sm">
          <button type="button" className="rounded-xl px-3 py-1.5 text-muted-foreground" onClick={onClose}>
            {t("cancelBtn")}
          </button>
          <button
            type="button"
            className="rounded-xl bg-accent px-3 py-1.5 font-medium text-accent-foreground disabled:opacity-50"
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {t("confirmBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}
```

Сверить проектный стиль диалогов: `rg -ln "fixed inset-0" src/components` — если есть готовый модальный примитив, использовать его вместо ручного оверлея. Хук i18n сверить с реальным экспортом `src/lib/i18n/context` (как в `org-row.tsx`).

- [ ] **Step 2: org-row.tsx — на диалог**

Заменить `prompt(t("accessReasonPrompt"))` (~строка 84) на состояние `const [reasonOpen, setReasonOpen] = useState(false)` + `<AccessReasonDialog open={reasonOpen} …>`; в `onConfirm` — прежний вызов `setActiveOrg(org.id, reason)`.

- [ ] **Step 3: Пробросить состояние из layout**

В `src/app/(app)/layout.tsx`: когда `session.observerMode`, вытащить причину последнего входа (для префилла причины поддержки):

```ts
  let lastEnterReason = "";
  if (session.observerMode && session.organization) {
    const supabase = await createClient();
    const { data: lastEnter } = await supabase
      .from("platform_access_log")
      .select("reason")
      .eq("admin_user_id", session.userId)
      .eq("organization_id", session.organization.id)
      .eq("action", "enter_org")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    lastEnterReason = (lastEnter?.reason as string | null) ?? "";
  }
```

В JSX `<AppShell ...>` добавить пропсы:

```tsx
        observerMode={session.observerMode}
        supportMode={session.supportMode}
        supportExpiresAt={session.supportExpiresAt}
        activeOrgId={session.organization?.id ?? null}
        supportReasonPrefill={lastEnterReason}
```

- [ ] **Step 4: Перестроить баннер (3 состояния + живой отсчёт)**

В `src/components/layout/app-shell.tsx` расширить пропсы (`observerMode?: boolean; supportMode?: boolean; supportExpiresAt?: string | null; activeOrgId?: string | null; supportReasonPrefill?: string;`).

Живой отсчёт — состояние с интервалом 30 с; по нулю баннер сам показывает вид наблюдателя (сервер всё равно отклонит запись — БД-слой):

```tsx
  const [minsLeft, setMinsLeft] = useState(() => minutesLeft(supportExpiresAt));
  useEffect(() => {
    setMinsLeft(minutesLeft(supportExpiresAt));
    if (!supportExpiresAt) return;
    const id = setInterval(() => setMinsLeft(minutesLeft(supportExpiresAt)), 30_000);
    return () => clearInterval(id);
  }, [supportExpiresAt]);
  const supportActive = Boolean(supportMode && minsLeft > 0);
```

```ts
function minutesLeft(iso?: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}
```

Заменить существующий блок баннера (~строки 166–175):

```tsx
      {isPlatformAdmin && activeOrgName && (
        <div className={`flex items-center justify-between gap-2 px-4 py-1.5 text-xs ${
          supportActive ? "bg-warning/15 text-warning-foreground" : "bg-accent/10"
        }`}>
          <span className="truncate">
            {observerMode
              ? supportActive
                ? `🛠 ${t("supportBanner").replace("{min}", String(minsLeft))} · ${activeOrgName}`
                : `👁 ${t("observerBanner").replace("{org}", activeOrgName)}`
              : `🛰️ ${t("activeOrgBanner").replace("{org}", activeOrgName)}`}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {observerMode && !supportActive && (
              <button type="button" className="font-medium underline" onClick={() => setSupportDialogOpen(true)}>
                {t("supportModeBtn")}
              </button>
            )}
            {observerMode && supportActive && (
              <button
                type="button"
                className="font-medium underline"
                onClick={() => activeOrgId && startExit(async () => { await endSupportSession(activeOrgId); })}
              >
                {t("supportEndBtn")}
              </button>
            )}
            <button
              type="button"
              className="font-medium underline"
              onClick={() => startExit(async () => { await clearActiveOrg(); router.push("/platform"); })}
            >
              {t("toCabinet")}
            </button>
          </span>
        </div>
      )}
      <AccessReasonDialog
        open={supportDialogOpen}
        defaultReason={supportReasonPrefill}
        onClose={() => setSupportDialogOpen(false)}
        onConfirm={(reason) => {
          setSupportDialogOpen(false);
          if (activeOrgId) startExit(async () => { await startSupportSession(activeOrgId, reason); });
        }}
      />
```

`const [supportDialogOpen, setSupportDialogOpen] = useState(false);` — рядом с остальным состоянием. Импорты: `startSupportSession, endSupportSession, clearActiveOrg` из `@/lib/actions/platform`, `AccessReasonDialog`, `useEffect/useState`, `useRouter` (если ещё нет).

- [ ] **Step 5: Compile + тесты**

Run: `npx tsc --noEmit && npm run test:run`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/platform/access-reason-dialog.tsx src/components/platform/org-row.tsx "src/app/(app)/layout.tsx" src/components/layout/app-shell.tsx
git commit -m "feat(ui): диалог причины доступа + баннер наблюдателя/поддержки с живым отсчётом"
```

---

### Task 7: Сводка в кабинете + сид второй организации

**Files:**
- Modify: `src/app/(app)/platform/page.tsx`
- Modify: `scripts/seed-pilot.ts`

- [ ] **Step 0: Плитки сводки в кабинете**

В `src/app/(app)/platform/page.tsx` сразу после `<h1>` (данные уже загружены — `orgs`, `mrows`, `aiRows`):

```tsx
      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        {[
          { n: ((orgs as Organization[] | null) ?? []).length, k: "platformOrgsCount" },
          { n: (mrows ?? []).length, k: "platformAccountsCount" },
          {
            n: (aiRows ?? []).reduce(
              (s, r) => s + Number(r.input_tokens ?? 0) + Number(r.output_tokens ?? 0),
              0,
            ),
            k: "platformAiTokensMonth",
          },
        ].map(({ n, k }) => (
          <div key={k} className="rounded-xl bg-card p-3 shadow-sm">
            <p className="font-semibold tabular-nums">{n.toLocaleString(locale)}</p>
            <p className="text-muted-foreground">{t(locale, k)}</p>
          </div>
        ))}
      </div>
```

i18n-ключи добавить (проверив дубли):

```bash
npm run i18n:add -- platformOrgsCount "Firmen" "Компаний" "Firme" "Companies" "Firmalar" "Firmy"
npm run i18n:add -- platformAccountsCount "Aktive Konten" "Активных аккаунтов" "Conturi active" "Active accounts" "Aktif hesaplar" "Aktywne konta"
npm run i18n:add -- platformAiTokensMonth "KI-Tokens (Monat)" "ИИ-токены (месяц)" "Tokenuri AI (lună)" "AI tokens (month)" "YZ jetonları (ay)" "Tokeny AI (mies.)"
```

- [ ] **Step 1: Добавить вторую орг**

После создания основной организации (блок `.from("organizations")`, ~строка 79) добавить:

```ts
  // Вторая организация БЕЗ членства платформенного админа — для проверки наблюдателя.
  const { data: org2 } = await supabase
    .from("organizations")
    .upsert({ name: "Demo Nord", vehicle_limit: 10 }, { onConflict: "name" })
    .select("id")
    .single();
```

Если у `organizations.name` нет unique-констрейнта — вместо upsert: select по имени, insert при отсутствии (посмотреть, как сид делает это для первой орг, повторить паттерн). Пару машин добавлять не обязательно — для проверки достаточно пустой орг.

- [ ] **Step 2: Прогнать сид**

Run: `npm run db:reset && npm run seed`
Expected: OK, «Demo Nord» существует.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/platform/page.tsx" src/lib/i18n/messages.ts scripts/seed-pilot.ts
git commit -m "feat(platform): сводка в кабинете + сид второй организации"
```

---

### Task 8: Сквозная визуальная проверка (обязательна — UI-изменения)

**Files:** нет (проверка).

- [ ] **Step 1: Сценарий наблюдателя**

`npm run dev`, Playwright/браузер: войти `admin@kepwise.local` → кабинет → пройти 2FA-гейт (локально TOTP можно не настраивать: если гейт блокирует, зайти в «Demo Nord» напрямую вставкой куки нельзя — тогда настроить TOTP один раз или временно использовать аккаунт с уже пройденным 2FA) → «Войти» в Demo Nord с причиной.
Expected: баннер «👁 Наблюдатель · Demo Nord»; в /fleet НЕТ кнопки «Добавить авто»; /settings недоступен (redirect).

- [ ] **Step 2: У наблюдателя нет записи в UI**

При активном наблюдателе (без поддержки): в /fleet, /employees, /complaints нет кнопок добавления/редактирования; /settings недоступен. Реальная проверка БД-слоя — Step 4.

- [ ] **Step 3: Режим поддержки**

Включить поддержку из баннера: кнопка «Режим поддержки» → мини-диалог (причина префиллится причиной входа) → подтвердить. Диалог свой (не браузерный `prompt`), автоматизации не мешает.
Expected: оранжевый баннер «🛠 Поддержка · осталось ~60 мин», кнопки редактирования появились, «Завершить» возвращает наблюдателя.

- [ ] **Step 4: БД-слой при истёкшей поддержке**

```bash
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -c "update platform_support_sessions set expires_at = now() - interval '1 minute' where ended_at is null;"
```

Не перезагружая страницу (UI ещё показывает кнопки), попытаться добавить сотрудника в Demo Nord.
Expected: ошибка (RLS отклонил insert) — данные НЕ созданы. Это и есть второй слой.

- [ ] **Step 5: Своя фирма и обычный пользователь**

Войти в основную орг из кабинета → полные права (кнопки на месте, баннер без «наблюдателя»). Выйти, войти обычным пользователем из сида → сразу /fleet, ничего платформенного.

- [ ] **Step 6: Прибраться и закоммитить фиксы, если были**

Убрать тестовые строки support-сессий: `npm run db:reset && npm run seed`. Временные скриншоты удалить.

---

### Task 9: Ship + облако

- [ ] **Step 1: `/ship`** (lint → test → build → commit → deploy → READY) — только по команде пользователя.

- [ ] **Step 2: Миграция 060 в облако** — одноразовый node-скрипт с `pg` через session pooler `aws-1-eu-central-1.pooler.supabase.com:5432`, user `postgres.<ref>` (паттерн из AGENTS.md). Скрипт удалить после применения.

- [ ] **Step 3: Продовая проверка** — вход своим аккаунтом создателя: лендинг = кабинет; вход в чужую орг = наблюдатель. (Аккаунт создателя уже в `platform_admins` на облаке — проверить: `select * from platform_admins` через pooler; если нет — добавить вручную.)
