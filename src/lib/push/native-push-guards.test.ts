// Сторожа нативного push (262): устройства APNs в той же push_subscriptions.
// Ломается молча: функция, открытая anon или людям вместо служебного ключа;
// право записи в таблицу в обход функций; check формы строки без имени (FCM потом
// пересоздаёт один именованный check); решение без записи в реестре.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migrationFile = readdirSync("supabase/migrations").find((f) => /_262_native_push\.sql$/.test(f));
const sql = migrationFile ? readFileSync(`supabase/migrations/${migrationFile}`, "utf8") : "";

describe("миграция 262 — устройства APNs", () => {
  it("файл на месте", () => {
    expect(migrationFile).toBeTruthy();
  });

  it("функции людей: закрыты от anon, открыты authenticated", () => {
    for (const fn of ["push_subscribe_apns(text, text)", "push_refresh_apns(uuid, text)", "chat_unread_badge()"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon;`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
  });

  it("подсчёт по чужому user_id — только служебный ключ", () => {
    for (const fn of ["chat_unread_badge_for(uuid)", "chat_unread_counts_for(uuid)"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
  });

  it("форма строки — один именованный check", () => {
    expect(sql).toMatch(/constraint push_subscriptions_kind_shape/);
  });

  it("писать в таблицу людям по-прежнему нельзя — только функциями", () => {
    expect(sql).not.toMatch(/grant [^;]*(insert|update)[^;]* on public\.push_subscriptions to authenticated/);
  });

  it("решение записано в qa/decisions.md", () => {
    const decisions = readFileSync("qa/decisions.md", "utf8");
    expect(decisions).toMatch(/kind = 'apns'/);
  });
});
