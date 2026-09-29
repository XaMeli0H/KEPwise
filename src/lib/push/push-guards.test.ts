// Сторожа push (203): то, что ломается молча — право записи в обход функции,
// забытая уборка подписки при выходе, исключение из «organization_id везде»
// без записи в реестре решений.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migrationFile = readdirSync("supabase/migrations").find((f) => /_203_push_subscriptions\.sql$/.test(f));
const sql = migrationFile ? readFileSync(`supabase/migrations/${migrationFile}`, "utf8") : "";

describe("миграция 203 — push_subscriptions", () => {
  it("файл на месте", () => {
    expect(migrationFile).toBeTruthy();
  });

  it("RLS: только свои строки, только чтение и удаление; писать — функциями", () => {
    expect(sql).toMatch(/alter table public\.push_subscriptions enable row level security/);
    const policies = [...sql.matchAll(/create policy "[^"]+" on public\.push_subscriptions\s+for (\w+)/g)].map((m) => m[1]);
    expect(policies.sort()).toEqual(["delete", "select"]);
    expect(sql).toMatch(/grant select, delete on public\.push_subscriptions to authenticated;/);
    expect(sql).not.toMatch(/grant [^;]*(insert|update)[^;]* on public\.push_subscriptions to authenticated/);
    // «своё» — через verified_uid (2FA держит и здесь), не auth.uid()
    expect(sql).toMatch(/using \(user_id = \(select public\.verified_uid\(\)\)\)/);
  });

  it("служебные функции рассылки закрыты от людей", () => {
    for (const fn of ["chat_push_claim(uuid, uuid, timestamptz, timestamptz)", "push_sweep()"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
    for (const fn of ["push_subscribe(text, text, text, text)", "push_unsubscribe(text)", "chat_set_viewing(uuid, boolean)"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon;`);
    }
  });

  it("исключение без organization_id записано в qa/decisions.md", () => {
    const decisions = readFileSync("qa/decisions.md", "utf8");
    expect(decisions).toMatch(/push_subscriptions[^\n]*без `?organization_id/);
  });
});

describe("выход из аккаунта снимает push этого устройства (Р14)", () => {
  it("signOut удаляет подписку по cookie устройства ДО supabase.auth.signOut", () => {
    const src = readFileSync("src/lib/actions/auth.ts", "utf8");
    const body = src.slice(src.indexOf("export async function signOut"));
    const del = body.indexOf('from("push_subscriptions").delete()');
    // Аргумент — scope для посетителя демо (212): важен только порядок.
    const out = body.indexOf("supabase.auth.signOut(");
    expect(body).toContain("PUSH_DEVICE_COOKIE");
    expect(del).toBeGreaterThan(-1);
    expect(del).toBeLessThan(out);
  });
});

describe("рассылка зовётся после ответа", () => {
  it("sendChatMessage зовёт notifyChatMessage через after()", () => {
    const src = readFileSync("src/lib/actions/chat.ts", "utf8");
    expect(src).toMatch(/after\(\(\) =>\s*notifyChatMessage\(/);
  });
});

describe("выключатель чата — только в «Настройках» (решение владельца 28.09)", () => {
  it("в экране чата нет выключателя уведомлений; в настройках — по фирмам", () => {
    const screen = readFileSync("src/components/chat/chat-screen.tsx", "utf8");
    const push = readFileSync("src/components/chat/chat-push.tsx", "utf8");
    for (const src of [screen, push]) {
      expect(src).not.toMatch(/setChatMuted|ChatMuteButton/);
    }
    const settings = readFileSync("src/components/settings/push-settings-section.tsx", "utf8");
    expect(settings).toMatch(/setChatMuted\(c\.id, !c\.muted\)/);
  });

  it("setChatMuted берёт фирму из списка фирм сессии, не верит форме", () => {
    const src = readFileSync("src/lib/actions/push.ts", "utf8");
    const body = src.slice(src.indexOf("export async function setChatMuted"));
    expect(body).toMatch(/session\.companies\.some\(\(c\) => c\.id === companyId\)/);
  });
});

describe("миграция 203 — после migration-guard", () => {
  it("push_subscribe пускает только адреса push-сервисов", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.push_subscribe"));
    expect(fn).toMatch(/if not public\.push_endpoint_allowed\(p_endpoint\) then\s+raise exception 'push_endpoint_invalid'/);
  });
  it("переход endpoint к другому человеку сбрасывает даты и отказы", () => {
    const upsert = sql.slice(sql.indexOf("on conflict (endpoint) do update"), sql.indexOf("returning s.id"));
    expect(upsert).toMatch(/created_at = now\(\)/);
    expect(upsert).toMatch(/last_success_at = null/);
    expect(upsert).toMatch(/failure_count = 0/);
  });
  it("закрытый доступ без других членств сразу удаляет подписки (триггер на organization_members)", () => {
    expect(sql).toMatch(/create trigger organization_members_push_drop\s+after update of is_active or delete on public\.organization_members/);
    expect(sql).toMatch(/delete from public\.push_subscriptions where user_id = v_user;/);
  });
  it("остаточные риски записаны в реестре решений и спеке", () => {
    const decisions = readFileSync("qa/decisions.md", "utf8");
    const spec = readFileSync("docs/superpowers/specs/2026-09-28-company-chat-design.md", "utf8");
    for (const doc of [decisions, spec]) {
      expect(doc).toMatch(/без выхода из аккаунта/);
      expect(doc).toMatch(/перехват/);
    }
  });
});
