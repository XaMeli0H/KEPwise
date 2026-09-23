import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Один человек — один аккаунт в двух фирмах (23.09). Проверяем границы по
 * исходнику: правило безопасности тут дороже кода, и потерять его при следующей
 * правке легко.
 */
const migration = readFileSync(
  "supabase/migrations/20260923140000_175_account_in_two_companies.sql",
  "utf8",
);
const team = readFileSync("src/lib/actions/team.ts", "utf8");
const depots = readFileSync("src/lib/actions/depots.ts", "utf8");
const shell = readFileSync("src/components/layout/app-shell.tsx", "utf8");

describe("аккаунт в двух фирмах", () => {
  it("платформенный аккаунт членством не добавляется никогда", () => {
    expect(migration).toContain("platform_admins");
    expect(migration).toContain("user_belongs_elsewhere");
  });

  it("чужой аккаунт добавляет только админ КАЖДОЙ его фирмы", () => {
    // Иначе, зная почту, фирма вписала бы человека себе и забрала его вход:
    // членство даёт админ-API над аккаунтом (сброс пароля и 2FA).
    expect(migration).toContain("admin_org_ids()");
    expect(migration).toContain("not in (");
  });

  it("приложение не дублирует правило, а спрашивает базу", () => {
    expect(team).toContain("company_set_member_access");
    expect(team).toContain("findUserIdByEmail");
    // Письма при добавлении существующего аккаунта нет — и экран об этом знает.
    expect(team).toContain("invited: false");
  });

  it("смена фирмы проверяет членство и не верит cookie", () => {
    const fn = depots.slice(depots.indexOf("export async function switchCompany"));
    expect(fn.slice(0, 900)).toContain("session.companies.some");
    expect(fn.slice(0, 900)).toContain("Forbidden");
  });

  it("переключатель в шапке появляется только при двух фирмах", () => {
    expect(shell).toContain("companies.length > 1");
  });
});
