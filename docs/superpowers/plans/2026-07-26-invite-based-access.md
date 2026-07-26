# Доступы через приглашения — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Убрать пароль как артефакт — создатель компании и создатель аккаунта
сотрудника вводят только имя и email, человек получает письмо-приглашение и
задаёт пароль сам; список участников в «Команда и права» сворачивается в
аккордеон.

**Architecture:** Везде, где сейчас `admin.auth.admin.createUser` + случайный
пароль + показ пароля в `CredentialsBox`, ставится
`admin.auth.admin.inviteUserByEmail` — admin-эндпоинт GoTrue, который сам шлёт
письмо и не требует капчи. Ссылка ведёт на уже написанный, но не подключённый
приёмник `/auth/callback`. Никаких миграций БД.

**Tech Stack:** Next.js App Router (server actions), Supabase JS 2.107
(`auth.admin`), TypeScript, Vitest, Tailwind. Локальная почта — Mailpit
на `http://127.0.0.1:54324`.

**Спека:** `docs/superpowers/specs/2026-07-26-invite-based-access-design.md`

## Global Constraints

- **i18n — паритет 6 локалей обязателен.** Новый ключ добавлять только через
  `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, порядок
  значений строго `de, ru, ro, en, tr, pl`. Хардкод строк в UI запрещён.
- **Гарды не ослаблять.** `requireAdmin()` в `team.ts` (aal2 + `assertCanWrite`)
  и `requirePlatform()` в `platform.ts` (aal2) остаются на всех изменяемых
  действиях.
- **Действия, шлющие письма, принимают только id** (`memberId`, `orgId`), email
  достают сами сервисным клиентом. Принимать email параметром нельзя — это
  превратило бы кнопку в рассыльщик по произвольным адресам.
- **Миграций БД в этой работе нет.** Ни одной новой колонки.
- **Коммит после каждой задачи.** Автор коммитов — глобальный git config
  (`XaMeli0H <dizertot@gmail.com>`), сообщения заканчивать строкой
  `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Не пушить.** Пуш/деплой — только по отдельной команде пользователя (`/ship`).
- **Эмпирика, на которой стоит план** (проверено пробами 2026-07-26, не по
  документации): `inviteUserByEmail` новому адресу — шлёт письмо;
  тому, кто не принял приглашение — шлёт повторно; тому, кто принял — возвращает
  `email_exists`; `resetPasswordForEmail` с сервера — падает на капче
  (`captcha protection: request disallowed`); `generateLink` писем не шлёт.

---

### Task 1: Сводка прав `summarizeAccess`

Чистая функция для свёрнутой строки аккордеона. Единственная часть работы с
настоящей логикой, поэтому единственная с юнит-тестами.

**Files:**
- Modify: `src/lib/team/module-access.ts`
- Test: `src/lib/team/module-access.test.ts` (создать)

**Interfaces:**
- Consumes: существующая константа `MODULES` (`module-access.ts:7`).
- Produces: `summarizeAccess(access: ModuleAccess, isOwner: boolean): { key: string; count: number }`
  — `key` это i18n-ключ (`ownerFullAccess` | `noModuleAccess` | `moduleAccessCount`),
  `count` — число модулей (0, если ключ не `moduleAccessCount`). Используется в
  Task 2.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/team/module-access.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { summarizeAccess } from "./module-access";
import type { ModuleAccess } from "@/types/database";

describe("summarizeAccess", () => {
  it("владелец — всегда полный доступ, что бы ни лежало в module_access", () => {
    expect(summarizeAccess({}, true)).toEqual({ key: "ownerFullAccess", count: 0 });
    expect(summarizeAccess({ fleet: "edit" }, true)).toEqual({ key: "ownerFullAccess", count: 0 });
  });

  it("пустой доступ", () => {
    expect(summarizeAccess({}, false)).toEqual({ key: "noModuleAccess", count: 0 });
  });

  it("считает прикладные модули независимо от уровня", () => {
    expect(summarizeAccess({ fleet: "view", claims: "edit" }, false)).toEqual({
      key: "moduleAccessCount",
      count: 2,
    });
  });

  // Ключевая тонкость: ai/ai_usage/admin — не прикладные модули.
  // У ai вдобавок инвертированная семантика (нет ключа = разрешено,
  // "none" = запрещено), поэтому считать его наравне с остальными нельзя.
  it("не считает admin, ai и ai_usage", () => {
    expect(summarizeAccess({ admin: "edit", ai_usage: "view" }, false)).toEqual({
      key: "noModuleAccess",
      count: 0,
    });
    expect(summarizeAccess({ ai: "none" }, false)).toEqual({ key: "noModuleAccess", count: 0 });
    expect(summarizeAccess({ fleet: "edit", admin: "edit", ai: "none" }, false)).toEqual({
      key: "moduleAccessCount",
      count: 1,
    });
  });

  it("игнорирует неизвестные ключи", () => {
    const strange = { whatever: "edit" } as unknown as ModuleAccess;
    expect(summarizeAccess(strange, false)).toEqual({ key: "noModuleAccess", count: 0 });
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npx vitest run src/lib/team/module-access.test.ts`
Expected: FAIL — `summarizeAccess is not a function` / ошибка импорта.

- [ ] **Step 3: Реализовать**

Добавить импорт типа **в начало** `src/lib/team/module-access.ts` (после
шапки-комментария, до `export const MODULES`) — ESLint требует импорты вверху:

```ts
import type { ModuleAccess } from "@/types/database";
```

Дописать функцию в конец того же файла:

```ts
// Сводка прав для свёрнутой строки списка участников. Считаем ТОЛЬКО прикладные
// модули из MODULES: admin — не модуль, а ai/ai_usage живут по своим правилам
// (у ai инвертированная семантика: отсутствие ключа = разрешено).
export function summarizeAccess(
  access: ModuleAccess,
  isOwner: boolean,
): { key: string; count: number } {
  if (isOwner) return { key: "ownerFullAccess", count: 0 };
  const count = MODULES.filter((m) => access[m]).length;
  return count === 0
    ? { key: "noModuleAccess", count: 0 }
    : { key: "moduleAccessCount", count };
}
```

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npx vitest run src/lib/team/module-access.test.ts`
Expected: PASS, 5 тестов.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/team/module-access.ts src/lib/team/module-access.test.ts
git commit -m "feat(team): чистая функция сводки прав summarizeAccess

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Аккордеон в «Команда и права»

Свернуть карточки участников в нативные `<details>/<summary>`. Ноль нового
клиентского JS: страница серверная, `MemberAccessForm` остаётся внутри как есть.

**Files:**
- Modify: `src/app/(app)/settings/team/page.tsx:81-122`
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

**Interfaces:**
- Consumes: `summarizeAccess` из Task 1.
- Produces: ничего для следующих задач; ключи `noModuleAccess`,
  `moduleAccessCount`, `inviteNotAccepted` используются в Task 5.

- [ ] **Step 1: Добавить i18n-ключи**

`moduleAccessCount` содержит плейсхолдер `{count}` — подставляется через
существующий `tFormat`.

```bash
npm run i18n:add -- noModuleAccess "Kein Zugriff" "Нет доступа" "Fără acces" "No access" "Erişim yok" "Brak dostępu"
npm run i18n:add -- moduleAccessCount "Zugriff auf {count} Module" "Доступ к {count} модулям" "Acces la {count} module" "Access to {count} modules" "{count} modüle erişim" "Dostęp do {count} modułów"
npm run i18n:add -- inviteNotAccepted "Einladung offen" "Приглашение не принято" "Invitație în așteptare" "Invite pending" "Davet bekliyor" "Zaproszenie oczekuje"
```

- [ ] **Step 2: Проверить паритет локалей**

Run: `npm run test:run`
Expected: PASS, включая `src/lib/i18n/messages.test.ts`.

- [ ] **Step 3: Собрать в странице `confirmed_at` вместе с email**

В `src/app/(app)/settings/team/page.tsx` заменить блок сбора логинов
(строки 80-88) на:

```tsx
  // Логины (email) и статус приглашения — из auth.users через сервисный клиент.
  // confirmed_at === null означает «приглашение ещё не принято»: именно по этому
  // признаку GoTrue решает, сработает ли повторный invite.
  const emailById = new Map<string, string>();
  const acceptedById = new Map<string, boolean>();
  try {
    const admin = createAdminClient();
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of list?.users ?? []) {
      emailById.set(u.id, u.email ?? "");
      acceptedById.set(u.id, Boolean(u.confirmed_at));
    }
  } catch {
    // нет service-role ключа — просто не показываем email и статус
  }
```

- [ ] **Step 4: Обернуть участников в `<details>`**

Добавить импорты в начало файла:

```tsx
import { summarizeAccess } from "@/lib/team/module-access";
```

Заменить блок рендера списка (строки 98-122) на:

```tsx
      <div className="space-y-2">
        {profiles.map(({ member, profile }) => {
          const linkedEmployee = employeeByUserId.get(member.user_id);
          const email = emailById.get(member.user_id);
          const accepted = acceptedById.get(member.user_id) ?? true;
          const summary = summarizeAccess(member.module_access ?? {}, member.is_owner);
          return (
            <details
              key={member.id}
              className="group rounded-2xl border border-border bg-card"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-4 text-sm">
                <span className="font-medium">
                  {profile?.full_name || email || t(locale, "teamMemberNoName")}
                </span>
                {member.is_owner && <span className="text-accent">★</span>}
                {email && <span className="text-xs text-muted-foreground">{email}</span>}
                <span className="text-xs text-muted-foreground">
                  ·{" "}
                  {summary.key === "moduleAccessCount"
                    ? tFormat(locale, "moduleAccessCount", { count: String(summary.count) })
                    : t(locale, summary.key)}
                </span>
                {!accepted && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {t(locale, "inviteNotAccepted")}
                  </span>
                )}
                {linkedEmployee && (
                  <Link
                    href={`/employees/${linkedEmployee.id}`}
                    className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:underline"
                  >
                    {tFormat(locale, "linkedEmployee", { name: linkedEmployee.full_name as string })}
                  </Link>
                )}
                <AppIcon
                  name="chevron"
                  className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="border-t border-border p-4 pt-3">
                <MemberAccessForm member={member} viewerIsOwner={viewerIsOwner} email={email} />
              </div>
            </details>
          );
        })}
      </div>
```

- [ ] **Step 5: Добавить иконку `chevron` в набор**

В проекте её нет (проверено), а `<summary>` с `list-none` остаётся без
указателя на то, что строка раскрывается. Добавить в
`src/components/ui/app-icon.tsx` — стиль набора
«Lucide-подобный», штрих 1.8, так что путь берём прямо из Lucide `chevron-down`:

1. В union `AppIconName` (строки 6-45) добавить `| "chevron"` — например после
   `| "eye"`.
2. В объект `PATHS` добавить запись:

```tsx
  chevron: <path d="m6 9 6 6 6-6" />,
```

Run: `grep -n "chevron" src/components/ui/app-icon.tsx`
Expected: две строки — в типе и в `PATHS`.

- [ ] **Step 6: Убрать двойную рамку в `MemberAccessForm`**

Внешняя рамка теперь у `<details>`, поэтому в
`src/components/team/member-access-form.tsx` убрать её у обеих веток:

- строка 50: `<div className="rounded-2xl border border-border bg-card p-4">` → `<div>`
- строка 60: `<div className="space-y-2 rounded-2xl border border-border bg-card p-4">` → `<div className="space-y-2">`

- [ ] **Step 7: Собрать и посмотреть глазами**

```bash
npm run lint && npm run build
```
Expected: обе команды без ошибок.

Затем `npm run dev`, войти админом (`admin@kepwise.local` / `kepwise-demo`,
пройти 2FA), открыть `/settings/team` и проверить на узком вьюпорте (375px):
строки свёрнуты, у каждой видно имя · email · сводку прав; клик разворачивает
карточку; у владельца — «Полный доступ ко всему»; шеврон поворачивается.
Сохранить скриншот свёрнутого и раскрытого состояния, показать пользователю,
затем удалить файлы скриншотов.

- [ ] **Step 8: Коммит**

```bash
git add src/app/\(app\)/settings/team/page.tsx src/components/team/member-access-form.tsx src/components/ui/app-icon.tsx src/lib/i18n/messages.ts
git commit -m "feat(team): список участников свёрнут в аккордеон со сводкой прав

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Ядро приглашений в `team.ts`

Заменить создание пользователя с паролем на `inviteUserByEmail`. Здесь же —
общий маппер ошибок GoTrue, который до сих пор был скопирован в трёх местах.

**Files:**
- Create: `src/lib/auth/auth-errors.ts`
- Create: `src/lib/auth/auth-errors.test.ts`
- Modify: `src/lib/actions/team.ts:72-165` (`inviteAccount`, `grantEmployeeAccess`)
- Modify: `src/lib/actions/team.ts:228-274` (удалить `createAccount`)
- Modify: `supabase/config.toml:164-168` (allow-list)

**Interfaces:**
- Consumes: существующие `requireAdmin()`, `siteOrigin()` (`team.ts:12`,
  уже написан «для ссылок в письмах-приглашениях»), `createAdminClient()`.
- Produces:
  - `authErrorKey(message?: string): string` — i18n-ключ по тексту ошибки GoTrue.
  - `inviteAccount(input): Promise<{ ok: boolean; error?: string; userId?: string }>`
    — **без** `email`/`password` в ответе.
  - `grantEmployeeAccess(input): Promise<{ ok: boolean; error?: string; invited?: boolean }>`
    — `invited: true` означает «приглашение ушло», даже если `ok: false`
    из-за неудачной привязки. Используется в Task 4.

- [ ] **Step 1: Написать падающий тест маппера ошибок**

Создать `src/lib/auth/auth-errors.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { authErrorKey } from "./auth-errors";

describe("authErrorKey", () => {
  it("занятый email → emailExists", () => {
    expect(authErrorKey("A user with this email address has already been registered")).toBe(
      "emailExists",
    );
    expect(authErrorKey("Email already exists")).toBe("emailExists");
  });

  it("кулдаун отправки → inviteRateLimited", () => {
    expect(authErrorKey("For security purposes, you can only request this after 60 seconds")).toBe(
      "inviteRateLimited",
    );
    expect(authErrorKey("email rate limit exceeded")).toBe("inviteRateLimited");
  });

  it("сломанная почта → emailSendFailed", () => {
    expect(authErrorKey("Error sending invite email")).toBe("emailSendFailed");
  });

  it("неизвестное и пустое → error", () => {
    expect(authErrorKey("boom")).toBe("error");
    expect(authErrorKey(undefined)).toBe("error");
    expect(authErrorKey("")).toBe("error");
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npx vitest run src/lib/auth/auth-errors.test.ts`
Expected: FAIL — модуль не найден.

- [ ] **Step 3: Реализовать маппер**

Создать `src/lib/auth/auth-errors.ts`:

```ts
// Текст ошибки GoTrue → i18n-ключ. Отдельный модуль (не "use server"), чтобы
// его могли импортировать и team.ts, и platform.ts: раньше эта регулярка была
// скопирована в трёх местах.
export function authErrorKey(message?: string): string {
  const m = message ?? "";
  if (!m) return "error";
  if (/registered|already|exists/i.test(m)) return "emailExists";
  if (/rate limit|only request this after|too many/i.test(m)) return "inviteRateLimited";
  if (/sending|smtp|mailer/i.test(m)) return "emailSendFailed";
  return "error";
}
```

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npx vitest run src/lib/auth/auth-errors.test.ts`
Expected: PASS, 4 теста.

- [ ] **Step 5: Добавить i18n-ключи для новых ошибок**

```bash
npm run i18n:add -- inviteRateLimited "Zu viele Anfragen — bitte in einer Minute erneut versuchen" "Слишком часто — попробуйте через минуту" "Prea multe cereri — încercați peste un minut" "Too many requests — try again in a minute" "Çok fazla istek — bir dakika sonra tekrar deneyin" "Zbyt wiele żądań — spróbuj za minutę"
npm run i18n:add -- emailSendFailed "E-Mail konnte nicht gesendet werden — SMTP prüfen" "Письмо не отправлено — проверьте SMTP" "E-mailul nu a putut fi trimis — verificați SMTP" "Email could not be sent — check SMTP" "E-posta gönderilemedi — SMTP ayarlarını kontrol edin" "Nie udało się wysłać e-maila — sprawdź SMTP"
npm run i18n:add -- inviteSent "Einladung gesendet an {email}" "Приглашение отправлено на {email}" "Invitație trimisă la {email}" "Invite sent to {email}" "Davet {email} adresine gönderildi" "Zaproszenie wysłane na {email}"
```

- [ ] **Step 6: Переписать `inviteAccount`**

В `src/lib/actions/team.ts` заменить строки 72-118 на:

```ts
// Пригласить в организацию: GoTrue сам создаёт пользователя БЕЗ пароля и шлёт
// письмо со ссылкой на /auth/callback, где человек задаёт пароль сам. Пароля не
// видит никто, включая админа. inviteUserByEmail — admin-эндпоинт, капча к нему
// не применяется (в отличие от публичного /recover).
// Право «Администрирование» в наборе доступа может выдать только владелец.
export async function inviteAccount(input: {
  fullName: string;
  email: string;
  moduleAccess: ModuleAccess;
}): Promise<{ ok: boolean; error?: string; userId?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  const access: ModuleAccess = { ...input.moduleAccess };
  if (!isOwner(session) && !session.isPlatformAdmin) delete access.admin;

  const email = input.email.trim();
  const fullName = input.fullName.trim();
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
    data: { full_name: fullName },
  });
  // Письмо не ушло — пользователь не создан. «Аккаунт есть, войти некому» не бывает.
  if (error || !data?.user) return { ok: false, error: authErrorKey(error?.message) };

  await admin.from("profiles").upsert({ id: data.user.id, full_name: fullName });
  const { error: mErr } = await admin.from("organization_members").insert({
    organization_id: orgId,
    user_id: data.user.id,
    is_owner: false,
    module_access: access,
    is_active: true,
  });
  if (mErr) return { ok: false, error: mErr.message };
  revalidatePath("/settings/team");
  return { ok: true, userId: data.user.id };
}
```

- [ ] **Step 7: Поправить `grantEmployeeAccess`**

Заменить сигнатуру (строка 126) и тело после вызова `inviteAccount`
(строки 140-165) на:

```ts
): Promise<{ ok: boolean; error?: string; invited?: boolean }> {
```

```ts
  const res = await inviteAccount({
    fullName: input.fullName,
    email: input.email,
    moduleAccess: input.moduleAccess,
  });
  // userId — внутренняя деталь, клиенту его не сериализуем.
  if (!res.ok || !res.userId) return { ok: false, error: res.error };

  const { data: linked, error: linkErr } = await supabase
    .from("employees")
    .update({ user_id: res.userId })
    .eq("id", input.employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null)
    .select("id");
  // Приглашение уже ушло — invited:true, чтобы UI не соврал «ничего не произошло».
  if (linkErr) {
    return {
      ok: false,
      invited: true,
      error: linkErr.code === "23505" ? "alreadyLinked" : linkErr.message,
    };
  }
  // Гонка: сотрудника успели связать параллельно — не перезаписываем чужую связь.
  if (!linked?.length) return { ok: false, invited: true, error: "alreadyLinked" };
  revalidatePath(`/employees/${input.employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true, invited: true };
}
```

- [ ] **Step 8: Удалить мёртвый `createAccount`**

Удалить строки 228-274 целиком (комментарий «Возвращает результат…» + вся
функция `createAccount`). Проверить, что вызовов не осталось:

Run: `grep -rn "createAccount" src`
Expected: только `createAccountBtn` (i18n-ключ кнопки) — саму функцию не
упоминает никто.

- [ ] **Step 9: Подключить импорт маппера, убрать импорт `generatePassword`**

В `src/lib/actions/team.ts`: удалить строку 8
(`import { generatePassword } ...`), добавить:

```ts
import { authErrorKey } from "@/lib/auth/auth-errors";
```

- [ ] **Step 10: Разрешить `/auth/callback` в локальном allow-list**

В `supabase/config.toml` заменить блок `additional_redirect_urls` (строки 163-168):

```toml
# /auth/reset — ссылка из письма сброса пароля, /auth/callback — из письма-приглашения
# (в облаке оба добавляются в Dashboard). GoTrue сверяет redirect_to В МОМЕНТ КЛИКА:
# без записи здесь человек молча окажется на лендинге вместо экрана «задайте пароль».
additional_redirect_urls = [
  "https://127.0.0.1:3000",
  "http://127.0.0.1:3000/auth/reset",
  "http://localhost:3000/auth/reset",
  "http://127.0.0.1:3000/auth/callback",
  "http://localhost:3000/auth/callback",
]
```

Применить: `npx supabase stop && npx supabase start`
(перезапуск нужен, потому что `config.toml` читается при старте контейнеров).

- [ ] **Step 11: Проверить сборку и тесты**

```bash
npm run test:run && npm run lint && npm run build
```
Expected: всё зелёное. Типовые ошибки на этом шаге — оставшиеся обращения к
`res.password` / `res.email` в компонентах; они чинятся в Task 4, поэтому если
`npm run build` ругается именно на них — перейти к Task 4 и вернуться.

- [ ] **Step 12: Коммит**

```bash
git add src/lib/auth/auth-errors.ts src/lib/auth/auth-errors.test.ts src/lib/actions/team.ts src/lib/i18n/messages.ts supabase/config.toml
git commit -m "feat(team): аккаунты создаются приглашением, без генерации пароля

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: UI команды и карточки сотрудника

Убрать показ паролей из двух форм.

**Files:**
- Modify: `src/components/team/add-account-form.tsx`
- Modify: `src/components/personnel/employee-access-section.tsx`

**Interfaces:**
- Consumes: `inviteAccount`, `grantEmployeeAccess` из Task 3 (новые сигнатуры),
  i18n-ключ `inviteSent` из Task 3.
- Produces: ничего.

- [ ] **Step 1: `add-account-form.tsx` — заменить креды на подтверждение**

- Удалить импорт `CredentialsBox` (строка 9).
- Строку 20 заменить: `const [creds, setCreds] = useState<{...}>(null);` →
  ```tsx
  const [sentTo, setSentTo] = useState("");
  ```
- В `submit` (строки 33-44) заменить хвост после успеха:
  ```tsx
      const res = await inviteAccount({ fullName: name, email, moduleAccess: access });
      if (!res.ok) {
        setError(t(res.error ?? "error"));
        return;
      }
      const invitedEmail = email.trim();
      setOpen(false);
      setName("");
      setEmail("");
      setAccess({});
      setSentTo(invitedEmail);
  ```
- В свёрнутом состоянии (строки 47-63) заменить `onClick` и вывод:
  ```tsx
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setSentTo("");
          }}
          className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          ＋ {t("addAccount")}
        </button>
        {sentTo && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("inviteSent").replace("{email}", sentTo)}
          </p>
        )}
  ```

- [ ] **Step 2: `add-account-form.tsx` — поправить подсказку под полем email**

Строка 71: ключ `inviteHint` обещает показать пароль. Заменить на honest-текст:

```bash
npm run i18n:add -- inviteHintEmail "Die Person erhält eine E-Mail mit einem Link und legt ihr Passwort selbst fest" "Человек получит письмо со ссылкой и задаст пароль сам" "Persoana va primi un e-mail cu un link și își va seta singură parola" "The person gets an email with a link and sets their own password" "Kişi bağlantı içeren bir e-posta alır ve şifresini kendisi belirler" "Osoba otrzyma e-mail z linkiem i sama ustawi hasło"
```

Затем в компоненте: `{t("inviteHint")}` → `{t("inviteHintEmail")}`.

- [ ] **Step 3: `employee-access-section.tsx` — убрать креды**

- Удалить импорт `CredentialsBox` (строка 13).
- Удалить состояние `creds` (строки 40-42) и все `setCreds(null)` (строки 57, 67).
- Добавить рядом с `error`:
  ```tsx
  const [sentTo, setSentTo] = useState("");
  ```
- Заменить `submitCreate` (строки 74-93) на:
  ```tsx
  function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setError("");
    start(async () => {
      const res = await grantEmployeeAccess({
        employeeId,
        fullName: name,
        email,
        moduleAccess: access,
      });
      // Приглашение могло уйти даже при неудачной привязке — не врём, что ничего не было.
      if (res.invited) setSentTo(email.trim());
      if (!res.ok) {
        showError(res.error);
        return;
      }
      setMode(null);
    });
  }
  ```
- Заменить блок вывода кредов (строки 251-255) на:
  ```tsx
      {sentTo && (
        <p className="mt-3 rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
          {t("inviteSent").replace("{email}", sentTo)}
        </p>
      )}
  ```

- [ ] **Step 4: Проверить сборку**

```bash
npm run lint && npm run build
```
Expected: без ошибок. `CredentialsBox` на этом шаге ещё жив — его удаляет Task 5
(он до сих пор используется в `create-org-form.tsx`).

- [ ] **Step 5: Живая проверка приглашения через Mailpit**

```bash
npm run dev
```
Войти админом, `/settings/team` → «Добавить аккаунт» → имя + свежий email
(`test-invite-1@example.com`) → сохранить.

Проверить:
1. В форме появилось «Приглашение отправлено на test-invite-1@example.com», пароль нигде не показан.
2. Письмо пришло: открыть `http://127.0.0.1:54324`, тема «You have been invited».
3. Ссылка из письма ведёт на `http://127.0.0.1:3000/auth/callback` (а НЕ на
   лендинг — если на лендинг, значит Task 3 Step 10 не применился, перезапустить
   `npx supabase stop && npx supabase start`).
4. По ссылке открывается «Задайте пароль», пароль сохраняется, происходит вход.
5. Новый участник виден в `/settings/team` без метки «Приглашение не принято»
   (после установки пароля `confirmed_at` проставлен).

- [ ] **Step 6: Коммит**

```bash
git add src/components/team/add-account-form.tsx src/components/personnel/employee-access-section.tsx src/lib/i18n/messages.ts
git commit -m "feat(team): формы показывают факт отправки приглашения вместо пароля

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Повторное приглашение вместо ручного пароля

Убрать из карточки участника поле «Пароль» и дать кнопку, которая работает
только там, где она может работать.

**Files:**
- Modify: `src/lib/actions/team.ts` (`resetMemberPassword` → `resendMemberInvite`)
- Modify: `src/components/team/member-access-form.tsx:76-88`
- Modify: `src/app/(app)/settings/team/page.tsx` (передать `inviteAccepted`)

**Interfaces:**
- Consumes: `resolveMemberUser` (`team.ts:277`), `authErrorKey` из Task 3,
  `acceptedById` из Task 2.
- Produces: `resendMemberInvite(memberId: string): Promise<{ ok: boolean; error?: string }>`.

- [ ] **Step 1: Заменить серверное действие**

В `src/lib/actions/team.ts` заменить `resetMemberPassword` (строки 294-311) на:

```ts
// Повторно отправить приглашение: письмо потерялось/попало в спам. Работает
// ТОЛЬКО пока приглашение не принято — GoTrue шлёт его заново; принявшему он
// ответит email_exists. Пароль уже вошедшего сотрудника админ сменить не может
// вообще: публичный /recover требует капчу, а её токен добывается только в
// браузере самого человека («Забыли пароль?» на входе).
export async function resendMemberInvite(
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { userId, error } = await resolveMemberUser(memberId);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: found, error: gErr } = await admin.auth.admin.getUserById(userId);
  const email = found?.user?.email;
  if (gErr || !email) return { ok: false, error: "notFound" };

  const { error: iErr } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
  });
  if (iErr) return { ok: false, error: authErrorKey(iErr.message) };
  return { ok: true };
}
```

- [ ] **Step 2: Добавить i18n-ключи кнопки и подсказки**

```bash
npm run i18n:add -- resendInvite "Einladung erneut senden" "Отправить приглашение повторно" "Retrimite invitația" "Resend invite" "Daveti yeniden gönder" "Wyślij zaproszenie ponownie"
npm run i18n:add -- inviteResent "Einladung erneut gesendet" "Приглашение отправлено повторно" "Invitație retrimisă" "Invite resent" "Davet yeniden gönderildi" "Zaproszenie wysłane ponownie"
npm run i18n:add -- forgotPasswordSelfHint "Das Passwort ändert die Person selbst: beim Login → «Passwort vergessen?»" "Пароль сотрудник меняет сам: на входе → «Забыли пароль?»" "Parola o schimbă persoana singură: la autentificare → «Ați uitat parola?»" "The person changes their password themselves: on login → «Forgot password?»" "Şifreyi kişi kendisi değiştirir: girişte → «Şifremi unuttum»" "Hasło zmienia sama osoba: przy logowaniu → «Nie pamiętasz hasła?»"
```

- [ ] **Step 3: Переписать блок в `member-access-form.tsx`**

- В импортах (строки 5-12) убрать `resetMemberPassword`, добавить
  `resendMemberInvite`. Убрать импорт `CredentialField` (строка 15), если после
  правки он используется только для email — нет, для email он остаётся, импорт
  сохранить.
- Добавить проп в сигнатуру (строки 19-27):
  ```tsx
  export function MemberAccessForm({
    member,
    viewerIsOwner,
    email,
    inviteAccepted,
  }: {
    member: OrganizationMember;
    viewerIsOwner: boolean;
    email?: string;
    inviteAccepted: boolean;
  }) {
  ```
- Добавить состояние рядом с `twoFaReset` (строка 31):
  ```tsx
  const [inviteResent, setInviteResent] = useState(false);
  ```
- Заменить поле пароля (строки 83-88) на:
  ```tsx
        {inviteAccepted ? (
          <p className="text-xs text-muted-foreground">{t("forgotPasswordSelfHint")}</p>
        ) : (
          <button
            type="button"
            disabled={pending || inviteResent}
            onClick={() =>
              start(async () => {
                const res = await resendMemberInvite(member.id);
                if (res.ok) setInviteResent(true);
              })
            }
            className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
          >
            {inviteResent ? `✓ ${t("inviteResent")}` : t("resendInvite")}
          </button>
        )}
  ```

- [ ] **Step 4: Передать проп со страницы**

В `src/app/(app)/settings/team/page.tsx` в блоке из Task 2 заменить вызов:

```tsx
                <MemberAccessForm
                  member={member}
                  viewerIsOwner={viewerIsOwner}
                  email={email}
                  inviteAccepted={accepted}
                />
```

- [ ] **Step 5: Проверить сборку и тесты**

```bash
npm run test:run && npm run lint && npm run build
```
Expected: всё зелёное.

- [ ] **Step 6: Живая проверка**

`npm run dev` → `/settings/team`:
1. Раскрыть участника, который **не принимал** приглашение (метка «Приглашение
   не принято») → видна кнопка «Отправить приглашение повторно»; нажать →
   «✓ Приглашение отправлено повторно», в Mailpit второе письмо.
2. Раскрыть участника, который **уже заходил** → вместо кнопки текст «Пароль
   сотрудник меняет сам…», поля пароля нет.
3. Нажать повторно два раза подряд у третьего участника → при срабатывании
   кулдауна GoTrue показывается «Слишком часто — попробуйте через минуту», а не
   пустой экран.

- [ ] **Step 7: Коммит**

```bash
git add src/lib/actions/team.ts src/components/team/member-access-form.tsx src/app/\(app\)/settings/team/page.tsx src/lib/i18n/messages.ts
git commit -m "feat(team): повторное приглашение вместо ручной установки пароля

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Платформа — создание компании и владелец

Последняя точка, где генерировался пароль. Здесь же — удаление осиротевшего кода.

**Files:**
- Modify: `src/lib/actions/platform.ts:261-353` (`createOrganization`)
- Modify: `src/lib/actions/platform.ts:428-450` (`resetOwnerPassword` → `resendOwnerInvite`)
- Modify: `src/components/platform/create-org-form.tsx`
- Modify: `src/components/platform/org-row.tsx:414-455`
- Delete: `src/components/team/credentials-box.tsx`
- Delete: `src/lib/auth/password.ts`

**Interfaces:**
- Consumes: `authErrorKey` (Task 3), `requirePlatform()`, i18n-ключи `inviteSent`,
  `resendInvite`, `inviteResent` (Tasks 3 и 5).
- Produces: `createOrganization(input): Promise<{ ok: boolean; error?: string; email?: string }>`
  (`password` из ответа исчезает, `email` остаётся для подтверждения);
  `resendOwnerInvite(orgId: string): Promise<{ ok: boolean; error?: string }>`.

- [ ] **Step 1: Сделать email владельца обязательным в `createOrganization`**

В `src/lib/actions/platform.ts` заменить сигнатуру и блок создания владельца
(строки 261-299) на:

```ts
export async function createOrganization(input: {
  name: string;
  vehicleLimit: number;
  ownerEmail: string;
  carrier?: string;
}): Promise<{ ok: boolean; error?: string; email?: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();

  const ownerEmail = input.ownerEmail.trim();
  if (!ownerEmail) return { ok: false, error: "ownerEmailRequired" };

  // Владельца создаём ПЕРВЫМ: если email занят или письмо не ушло — компанию не
  // создаём (нет «сирот»). Приглашение = пользователь без пароля + письмо со
  // ссылкой на /auth/callback, где он задаёт пароль сам.
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: created, error: iErr } = await admin.auth.admin.inviteUserByEmail(ownerEmail, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
  });
  if (iErr || !created?.user) return { ok: false, error: authErrorKey(iErr?.message) };
  const ownerUserId = created.user.id;
```

- [ ] **Step 2: Убрать условные ветки владельца ниже по функции**

- Строки 310-318 (откат): `if (ownerUserId) {` больше не нужен — владелец есть
  всегда:
  ```ts
    if (error) {
      // Откат: компания не создалась — убираем уже созданного владельца.
      try {
        createAdminClient().auth.admin.deleteUser(ownerUserId);
      } catch {}
      return { ok: false, error: error.message };
    }
  ```
- Строки 320-329 (членство): убрать обёртку `if (ownerUserId) {` и повторный
  `createAdminClient()`, использовать уже созданный `admin`:
  ```ts
    await admin.from("organization_members").insert({
      organization_id: data.id,
      user_id: ownerUserId,
      is_owner: true,
      module_access: {},
      is_active: true,
    });
  ```
- Строка 352 (возврат): `return { ok: true, email, password };` →
  ```ts
    return { ok: true, email: ownerEmail };
  ```

- [ ] **Step 3: Заменить `resetOwnerPassword` на `resendOwnerInvite`**

Заменить строки 428-450 на:

```ts
// Хост: повторно отправить приглашение владельцу (письмо потерялось/в спаме).
// Работает, пока приглашение не принято; принявшему GoTrue ответит email_exists,
// и он меняет пароль сам через «Забыли пароль?» на входе.
export async function resendOwnerInvite(
  orgId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requirePlatform();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return { ok: false, error: "notFound" };

  const { data: found } = await admin.auth.admin.getUserById(owner.user_id as string);
  const email = found?.user?.email;
  if (!email) return { ok: false, error: "notFound" };

  const { error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback`,
  });
  if (error) return { ok: false, error: authErrorKey(error.message) };
  return { ok: true };
}
```

- [ ] **Step 4: Поправить импорты в `platform.ts`**

Удалить `import { generatePassword } from "@/lib/auth/password";` (строка 8),
добавить:

```ts
import { authErrorKey } from "@/lib/auth/auth-errors";
import { siteOrigin } from "@/lib/actions/team";
```

Проверить, что `siteOrigin` действительно экспортируется из `team.ts` и что
циклического импорта не возникает:

Run: `grep -n "from \"@/lib/actions/platform\"" src/lib/actions/team.ts`
Expected: пусто (team.ts не импортирует platform.ts — цикла нет).

- [ ] **Step 5: Добавить i18n-ключ обязательного email**

```bash
npm run i18n:add -- ownerEmailRequired "E-Mail des Inhabers ist erforderlich" "Нужен email владельца" "E-mailul proprietarului este obligatoriu" "Owner email is required" "Sahibin e-postası gerekli" "Wymagany e-mail właściciela"
```

- [ ] **Step 6: Обновить `create-org-form.tsx`**

- Удалить импорт `CredentialsBox` (строка 8).
- Строка 19: `const [creds, setCreds] = ...` → `const [sentTo, setSentTo] = useState("");`
- Строка 28: `setCreds(null)` → `setSentTo("")`
- Строка 34: `{creds && <CredentialsBox .../>}` →
  ```tsx
        {sentTo && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("inviteSent").replace("{email}", sentTo)}
          </p>
        )}
  ```
- В `onSubmit` (строки 44-65):
  ```tsx
        e.preventDefault();
        if (!name.trim() || !ownerEmail.trim()) return;
        setError("");
        start(async () => {
          const res = await createOrganization({
            name,
            vehicleLimit: Number(limit) || 35,
            ownerEmail: ownerEmail.trim(),
            carrier: carrier.trim() || undefined,
          });
          if (!res.ok) {
            setError(t(res.error ?? "error"));
            return;
          }
          const invited = res.email ?? ownerEmail.trim();
          setOpen(false);
          setName("");
          setOwnerEmail("");
          setLimit("35");
          setCarrier("GLS");
          setSentTo(invited);
        });
  ```
- Строка 70: добавить `required` в поле email.
- Строка 71: `{t("inviteHint")}` → `{t("inviteHintEmail")}` (ключ из Task 4).

- [ ] **Step 7: Обновить `org-row.tsx`**

- В импортах заменить `resetOwnerPassword` на `resendOwnerInvite`.
- Заменить кнопку и вывод пароля (строки 423-453) на:
  ```tsx
                <button
                  type="button"
                  disabled={pending || inviteResent}
                  onClick={() =>
                    start(async () => {
                      const r = await resendOwnerInvite(org.id);
                      if (r.ok) setInviteResent(true);
                    })
                  }
                  className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
                >
                  <AppIcon name="key" className="inline size-3.5 -translate-y-px" />{" "}
                  {inviteResent ? `✓ ${t("inviteResent")}` : t("resendInvite")}
                </button>
  ```
- Заменить состояние `newPassword` на `inviteResent`: найти
  `const [newPassword, setNewPassword] = useState(...)` и заменить на
  `const [inviteResent, setInviteResent] = useState(false);`

Run: `grep -n "newPassword\|resetOwnerPassword" src/components/platform/org-row.tsx`
Expected: пусто.

- [ ] **Step 8: Удалить осиротевшие файлы**

```bash
grep -rn "CredentialsBox\|generatePassword" src
```
Expected: пусто. Затем:

```bash
git rm src/components/team/credentials-box.tsx src/lib/auth/password.ts
```

- [ ] **Step 9: Убрать освободившиеся i18n-ключи**

Проверить, что ключи больше не используются:

```bash
grep -rn "credentialsReady\|\"inviteHint\"\|accountPassword" src --exclude=*/i18n/messages.ts
```
Expected: пусто (обрати внимание на кавычки: `inviteHint` не должен спутаться с
`inviteHintEmail`).

Затем удалить строки `credentialsReady:`, `inviteHint:` и `accountPassword:` из
всех шести локальных блоков `src/lib/i18n/messages.ts` (по 3 строки на локаль,
18 строк всего).

- [ ] **Step 10: Проверить сборку и тесты**

```bash
npm run test:run && npm run lint && npm run build
```
Expected: всё зелёное, включая тест паритета локалей.

- [ ] **Step 11: Живая проверка создания компании**

`npm run dev`, войти платформенным админом, `/platform`:
1. «Создать компанию» без email → форма не отправляется (браузерная валидация
   `required`).
2. С именем и свежим email → «Приглашение отправлено на …», пароль не показан.
3. Mailpit: письмо «You have been invited» → ссылка → «Задайте пароль» → вход в
   новую компанию под владельцем.
4. В карточке компании: «Отправить приглашение повторно» → второе письмо.

- [ ] **Step 12: Коммит**

```bash
git add -A
git commit -m "feat(platform): компания создаётся приглашением владельца, пароль больше не генерируется

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Финальная проверка и вычистка

**Files:** без изменений кода — только проверки и, при находках, точечные правки.

- [ ] **Step 1: Убедиться, что пароли исчезли из кода полностью**

```bash
grep -rn "generatePassword\|CredentialsBox\|createUser(" src scripts
```
Expected: только `scripts/seed-demo.ts` и `scripts/seed-pilot.ts` (у сидов свои
фиксированные демо-пароли — они локальные, их не трогаем).

- [ ] **Step 2: Полный прогон**

```bash
npm run lint && npm run test:run && npm run build
```
Expected: всё зелёное.

- [ ] **Step 3: Сквозной сценарий на чистой базе**

```bash
npm run db:reset && npm run seed && npm run dev
```

Пройти целиком: платформенный админ создаёт компанию → письмо → владелец задаёт
пароль → входит → заводит сотрудника → выдаёт ему доступ в карточке → письмо →
сотрудник задаёт пароль → входит и видит только выданные модули.

- [ ] **Step 4: Визуальная проверка на мобильной ширине**

`/settings/team` на 375px: аккордеон свёрнут, строки не разъезжаются, метка
«Приглашение не принято» видна. Снять скриншот, показать пользователю, файл
удалить.

- [ ] **Step 5: Проверить, что временных артефактов не осталось**

```bash
git status --porcelain
```
Expected: пусто (никаких `.png`, одноразовых скриптов, `.playwright-mcp/`).

- [ ] **Step 6: Напомнить пользователю про облако**

Перед деплоем пользователь должен сделать в Supabase Dashboard:
1. Custom SMTP (иначе `inviteUserByEmail` вернёт ошибку и аккаунт не создастся).
2. Redirect URL `https://kepwise.de/auth/callback` — GoTrue сверяет адрес в
   момент клика, без записи человек молча попадёт на лендинг.
3. Email OTP Expiration → 24 часа.

После применения — проверить реальным приглашением на живой ящик, а не «на
слово».
