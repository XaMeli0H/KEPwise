import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { emailsByUserIds } from "./user-emails";

function fakeAdmin(users: Record<string, { email: string; confirmed_at: string | null }>) {
  let inFlight = 0;
  let peak = 0;
  const calls: string[] = [];
  const admin = {
    auth: {
      admin: {
        getUserById: async (id: string) => {
          calls.push(id);
          inFlight++;
          peak = Math.max(peak, inFlight);
          await new Promise((r) => setTimeout(r, 2));
          inFlight--;
          const u = users[id];
          return u
            ? { data: { user: { id, email: u.email, confirmed_at: u.confirmed_at } }, error: null }
            : { data: { user: null }, error: { message: "User not found" } };
        },
      },
    },
  };
  return { admin, calls, peak: () => peak };
}

describe("emailsByUserIds — почты по id, а не первая страница всех аккаунтов (M8)", () => {
  it("находит 250-го человека — тот, кого listUsers({perPage: 200}) терял", async () => {
    const users: Record<string, { email: string; confirmed_at: string | null }> = {};
    for (let i = 0; i < 300; i++) users[`u${i}`] = { email: `p${i}@x.de`, confirmed_at: i % 2 ? "2026-01-01" : null };
    const { admin, peak } = fakeAdmin(users);
    const res = await emailsByUserIds(admin, ["u250", "u251", "u250"], 8);
    expect(res.get("u250")).toEqual({ email: "p250@x.de", confirmed: false, signedIn: false });
    expect(res.get("u251")).toEqual({ email: "p251@x.de", confirmed: true, signedIn: false });
    expect(peak()).toBeLessThanOrEqual(2);
  });

  it("не больше `concurrency` запросов разом; пропавший аккаунт не роняет остальные", async () => {
    const users: Record<string, { email: string; confirmed_at: string | null }> = {};
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      users[`u${i}`] = { email: `p${i}@x.de`, confirmed_at: "2026-01-01" };
      ids.push(`u${i}`);
    }
    ids.push("gone");
    const { admin, calls, peak } = fakeAdmin(users);
    const res = await emailsByUserIds(admin, ids, 5);
    expect(res.size).toBe(40);
    expect(calls.length).toBe(41);
    expect(peak()).toBeLessThanOrEqual(5);
  });

  it("экраны команды, настроек и кабинета не листают всех пользователей платформы", () => {
    for (const f of [
      "src/app/(app)/settings/team/page.tsx",
      "src/components/settings/ai-usage-section.tsx",
      "src/app/(app)/platform/page.tsx",
      "src/lib/actions/team.ts",
    ]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/\.listUsers\(/);
    }
  });
});
