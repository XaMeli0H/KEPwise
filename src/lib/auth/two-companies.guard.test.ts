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

  it("смена фирмы ставит в cookie своё членство внутри фирмы, а не id головной (H1)", () => {
    const fn = depots.slice(depots.indexOf("export async function switchCompany"), depots.indexOf("export async function switchDepot"));
    expect(fn).toContain("entryOrgInCompany(");
    // Куку ставит общий помощник (active-org-cookie.ts, 07.10) — с членством `entry`.
    expect(fn).toContain("setActiveOrgCookie(store, entry");
    expect(fn).not.toContain("setActiveOrgCookie(store, orgId");
  });

  it("наблюдатель платформы без сессии поддержки не меняет локацию по cookie (L12)", () => {
    const fn = depots.slice(depots.indexOf("export async function switchDepot"));
    expect(fn.slice(0, 1500)).toContain("session.observerMode && !session.supportMode");
    // Переключатель один — в шапке, и наблюдателя он знает (placeSwitchOptions).
    // Прежний список в «Инструментах» убран 29.09 и не должен вернуться в обход.
    expect(shell).toContain("placeSwitchOptions({ cabinetOnly, observerMode");
    expect(shell).not.toContain("DepotSwitcher");
  });

  it("в режиме поддержки смена локации — только внутри фирмы и с переносом сессии в журнал", () => {
    const fn = depots.slice(depots.indexOf("export async function switchDepot"), depots.indexOf("async function requireCompanyAdmin"));
    // Цель — среди локаций ЭТОЙ компании, проверка до переноса сессии.
    expect(fn.indexOf("session.depots.some")).toBeLessThan(fn.indexOf("carrySupportSession("));
    const lib = readFileSync("src/lib/platform/support-session.ts", "utf8");
    // Без живой сессии на текущей локации переносить нечего — отказ.
    expect(lib).toMatch(/if \(!current\) return false/);
    expect(lib).toContain('action: "enter_org"');
    expect(lib).toContain('action: "support_start"');
    // Файл без «use server»: помощники доверяют adminUserId и не должны стать действиями.
    expect(lib).not.toContain('"use server"');
    expect(shell).toContain("supportMode: supportActive");
  });

  it("«Завершить» закрывает поддержку во всей компании, а не на одной локации", () => {
    const platform = readFileSync("src/lib/actions/platform.ts", "utf8");
    const fn = platform.slice(platform.indexOf("export async function endSupportSession"), platform.indexOf("export async function clearActiveOrg"));
    expect(fn).toContain('.in("organization_id", orgIds)');
    expect(fn).toContain("parent_id.eq.${companyId}");
  });

  it("переключатель в шапке появляется только при двух фирмах", () => {
    // С 27.09 правило живёт в placeSwitchOptions (фирмы и локации), шапка его зовёт.
    expect(shell).toContain("placeSwitchOptions(");
    expect(readFileSync("src/lib/auth/place-switch.ts", "utf8")).toContain("companies: i.companies.length > 1");
  });
});
