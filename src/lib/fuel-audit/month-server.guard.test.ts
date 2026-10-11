import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Загрузчик месяцев аудита (спек 2026-10-11, § 3.5 «Один загрузчик входа») — по исходнику:
 * он читает служебным клиентом, RLS обойдён, и забытая граница компании или подмешанная
 * сессия не видны ни в типах, ни в обычных тестах. Сотрудник депо и головной офис получают
 * одно «осталось N» только потому, что вход приводится к голове и читается одинаково.
 */
const src = readFileSync("src/lib/fuel-audit/month-server.ts", "utf8");
const between = (from: string, to: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

describe("загрузчик месяцев: служебный клиент, без сессии, всё по голове компании", () => {
  it("начинается с server-only и не server action", () => {
    const code = src.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//"));
    expect(code[0]).toBe('import "server-only";');
    expect(src).not.toMatch(/^["']use server["']/m);
  });

  it("читает служебным клиентом, сессию не знает вовсе", () => {
    expect(src).toMatch(/import \{ createAdminClient \} from "@\/lib\/supabase\/admin"/);
    expect(src).not.toContain("getSessionContext");
    expect(src).not.toContain("@/lib/supabase/server");
  });

  it("каждая функция, принимающая локацию, приводит её к голове", () => {
    for (const fn of [
      "export async function loadMonthViews(",
      "export async function firstFuelMonth(",
      "export async function auditStartMonth(",
      "export async function actorNames(",
    ]) {
      const body = between(fn, "\n}\n");
      expect(body, fn).toContain("await fuelHeadOf(anyOrgId)");
      // Сама локация вызова в запросы не идёт: только голова и список локаций по голове.
      expect(body.replace("fuelHeadOf(anyOrgId)", ""), fn).not.toMatch(/\banyOrgId\b(?!:)/);
    }
  });

  it("каждый запрос ограничен головой или локациями компании", () => {
    const chains = [...src.matchAll(/db\.from\("([a-z_]+)"\)([\s\S]*?)(?=;|db\.from\()/g)];
    expect(chains.length).toBeGreaterThanOrEqual(10);
    const HEAD_ONLY = [
      "fuel_transactions", "fuel_invoices", "fuel_invoice_parts", "fuel_statements",
      "fuel_audit_findings", "fuel_audit_month_events", "fuel_audit_settings",
    ];
    for (const [, table, chain] of chains) {
      if (table === "profiles") continue; // имена — отдельная проверка ниже
      if (table === "organizations") expect(chain, table).toContain("id.eq.${head},parent_id.eq.${head}");
      else if (HEAD_ONLY.includes(table)) expect(chain, table).toContain('.eq("organization_id", head)');
      else expect(chain, table).toContain('.in("organization_id", companyIds)');
    }
  });

  it("пробег — одним вызовом функции базы по локациям компании, а не запросом на машину", () => {
    // Аннулированные показания отсекает сама функция (сторож — fuel-company-wide-db.test.ts).
    expect(src).not.toContain('from("vehicle_odometer_entries")');
    expect(src.match(/\.rpc\(/g)?.length).toBe(1);
    expect(src).toContain('db.rpc("fuel_month_odometer_tail", { p_org_ids: companyIds, p_vehicle_ids: vehicleIds })');
    expect(src).toContain('failed("odometer", tail.error)');
  });

  it("имена людей — только full_name и только тех, кто состоит в компании", () => {
    const fn = between("async function memberNames(", "\n}\n");
    expect(fn).toContain('db.from("profiles").select("id, full_name")');
    expect(fn.indexOf('db.from("organization_members")')).toBeGreaterThan(0);
    expect(fn.indexOf('db.from("organization_members")')).toBeLessThan(fn.indexOf('db.from("profiles")'));
    // Имена читаются только по id, прошедшим членство, а не по пришедшему списку.
    expect(fn).toMatch(/chunk\(\[\.\.\.own\], IDS_PER_QUERY\)[\s\S]{0,120}db\.from\("profiles"\)/);
    // profiles нигде больше не читается.
    expect(src.match(/from\("profiles"\)/g)?.length).toBe(1);
    expect(between("export async function actorNames(", "\n}\n")).toContain("memberNames(db, companyIds, ids)");
  });

  it("чтение ничего не пишет", () => {
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    // Единственная функция базы — читающая (stable); её имя проверено выше.
    expect([...src.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1])).toEqual(["fuel_month_odometer_tail"]);
  });
});
