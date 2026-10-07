// Сторож: второй фактор держит и база (197, SEC2), а не только приложение.
//
// До 197 гейт 2FA стоял только в `getSessionContext`: JWT после пароля (aal1)
// оставался живым ключом к PostgREST и Storage — у кого аутентификатор включён,
// тот без кода читал и писал фирму мимо приложения. Теперь «кто я» для всех
// корневых хелперов прав — `public.verified_uid()` (auth.uid(), только если
// сессия aal2 или подтверждённого фактора нет). Ошибка здесь тихая: новая
// редакция хелпера с `auth.uid()` вернёт дыру, и ни сборка, ни тесты, ни экран
// этого не покажут. Исполнением это держит `npm run qa:rls` (aal1 с фактором —
// ноль строк), а этот файл — текстом миграций, без поднятой базы.
//
// Заодно: SEC1 (связь сотрудника с аккаунтом — только админу), S8 (провайдер в
// `current_user_has_module` только с сессией поддержки) и SEC3 (снимок акта —
// только своей машины).

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const versionOf = (f: string) => Number(/_(\d{3})_/.exec(f)?.[1] ?? 0);

/** Последняя по порядку миграций редакция функции: тело до закрывающего `$…$;`. */
function lastDefinition(qualified: string): { file: string; body: string } | null {
  const [schema, name] = qualified.includes(".") ? qualified.split(".") : ["public", qualified];
  const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(?:${schema}\\.)${name}\\s*\\(`, "gi");
  let found: { file: string; body: string } | null = null;
  for (const file of files) {
    const sql = readFileSync(join(DIR, file), "utf8");
    for (const m of sql.matchAll(head)) {
      const rest = sql.slice(m.index);
      const end = /^\s*\$[a-z_]*\$\s*;/im.exec(rest.slice(1));
      found = { file, body: end ? rest.slice(0, end.index + 1) : rest };
    }
  }
  return found;
}

/** Функции, которые сами решают «кто я» по organization_members/platform_*. */
const ROOT_HELPERS = [
  "is_platform_admin",
  "has_active_support_session",
  "member_org_ids",
  "member_org_ids_direct",
  "module_org_ids",
  "support_org_ids",
  "edit_org_ids",
  "admin_org_ids",
  "admin_org_ids_direct",
  "member_head_org_ids",
  "current_user_is_active_member",
  "current_user_is_active_member_direct",
  "current_user_is_org_admin",
  "current_user_is_org_admin_direct",
  "current_user_can_edit_module",
  "current_user_has_module",
  "company_caller_depots",
  "company_caller_full",
  "company_right_or_raise",
  "company_admin_or_raise",
  "company_leave",
  "fuel_read_company_ids",
  "fuel_edit_company_ids",
  "inventory_read_company_ids",
  "inventory_edit_company_ids",
  "ai.member_of",
  "ai.member_has_module",
];

/** Код, который не выдаёт доступа, а только ставит автора/сверяет себя. */
function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

describe("второй фактор в базе (197)", () => {
  it("verified_uid смотрит на aal из JWT и на подтверждённый фактор", () => {
    const def = lastDefinition("verified_uid");
    expect(def, "public.verified_uid() не найдена в миграциях").not.toBeNull();
    const body = stripComments(def!.body);
    expect(body).toMatch(/auth\.jwt\(\)\s*->>\s*'aal'/);
    expect(body).toMatch(/auth\.mfa_factors/);
    expect(body).toMatch(/status\s*=\s*'verified'/);
  });

  it("каждый корневой хелпер прав в последней редакции спрашивает verified_uid, а не auth.uid", () => {
    const bad: string[] = [];
    for (const name of ROOT_HELPERS) {
      const def = lastDefinition(name);
      if (!def) {
        bad.push(`${name}: определение не найдено`);
        continue;
      }
      const body = stripComments(def.body);
      if (/auth\.uid\(\)/.test(body) || !/verified_uid\(\)/.test(body)) {
        bad.push(`${name} (${def.file})`);
      }
    }
    expect(
      bad,
      `Хелпер прав снова решает «кто я» через auth.uid(): сессия aal1 при включённом\n` +
        `факторе (пароль без кода) опять читает и пишет фирму через PostgREST. Замени\n` +
        `auth.uid() на public.verified_uid() (197) и прогони npm run qa:rls.\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("новые функции-определители после 197 не ищут членство по голому auth.uid()", () => {
    const bad: string[] = [];
    for (const file of files.filter((f) => versionOf(f) > 197)) {
      const sql = stripComments(readFileSync(join(DIR, file), "utf8"));
      for (const m of sql.matchAll(/create\s+or\s+replace\s+function\s+([\w.]+)\s*\(([\s\S]*?)^\s*\$[a-z_]*\$\s*;/gim)) {
        const body = m[2];
        if (!/security\s+definer/i.test(body)) continue;
        if (/organization_members[\s\S]{0,200}user_id\s*=\s*\(?\s*(?:select\s+)?auth\.uid\(\)/i.test(body)) {
          bad.push(`${file}: ${m[1]}`);
        }
      }
    }
    expect(
      bad,
      `Функция-определитель проверяет членство по auth.uid() мимо хелперов: на aal1 с\n` +
        `включённым фактором она пустит. Бери хелперы (member_org_ids, edit_org_ids, …)\n` +
        `или public.verified_uid().\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("провайдер проходит current_user_has_module только с сессией поддержки (S8)", () => {
    const body = stripComments(lastDefinition("current_user_has_module")!.body);
    expect(body).toMatch(/is_platform_admin\(\)\s+and\s+public\.has_active_support_session\(p_org_id\)/);
  });
});

describe("связь сотрудника с аккаунтом (197, SEC1)", () => {
  it("триггер на employees.user_id есть и не снят позже", () => {
    const all = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
    const created = all.lastIndexOf("create trigger employees_user_link_guard");
    const dropped = all.lastIndexOf("drop trigger if exists employees_user_link_guard");
    expect(created, "триггер employees_user_link_guard не создан").toBeGreaterThan(-1);
    expect(created).toBeGreaterThan(dropped);
    const body = stripComments(lastDefinition("employees_user_link_guard")!.body);
    expect(body).toMatch(/current_user_is_org_admin\(new\.organization_id\)/);
  });

  it("откат импорта не возвращает user_id из снимка", () => {
    const src = readFileSync("src/lib/actions/import-archive.ts", "utf8");
    const skip = /const SKIP_COLUMNS = new Set\(\[([\s\S]*?)\]\)/.exec(src)?.[1] ?? "";
    expect(skip).toMatch(/"user_id"/);
  });
});

describe("снимок акта повреждений (SEC3)", () => {
  it("?snapshot=1 сначала сверяет, что акт — этой машины и этой локации", () => {
    const src = readFileSync("src/app/(app)/fleet/[id]/damage/report/[reportId]/route.ts", "utf8");
    const branch = src.slice(src.indexOf('get("snapshot") === "1"'));
    const check = branch.indexOf('.eq("vehicle_id", vehicleId)');
    const download = branch.indexOf('.from("reports")');
    expect(check, "проверка машины в ветке снимка пропала").toBeGreaterThan(-1);
    expect(check).toBeLessThan(download);
  });
});

describe("согласие с AVV при входе с 2FA (197)", () => {
  // На aal1 при включённом факторе база с 197 не пишет строк фирмы: запись AVV
  // из signIn молча терялась бы. Её откладывают до кода и дописывают после.
  const src = readFileSync("src/lib/actions/auth.ts", "utf8");
  const signIn = src.slice(src.indexOf("export async function signIn"), src.indexOf("/** Согласие с AVV, отложенное"));

  it("signIn пишет AVV сразу только без второго фактора, иначе откладывает", () => {
    expect(signIn).toMatch(/if \(needsTwoFa\) \{[\s\S]*?AVV_PENDING_COOKIE[\s\S]*?\} else \{\s*await recordAvvConsent\(supabase\);/);
    expect(signIn, "прямая запись organizations в signIn обходит отсрочку").not.toMatch(/from\("organizations"\)\s*\.update/);
  });

  it("экран кода дописывает отложенное согласие после проверки кода", () => {
    expect(src).toMatch(/export async function completeLoginConsent/);
    const ui = readFileSync("src/components/auth/two-factor.tsx", "utf8");
    const afterVerify = ui.slice(ui.lastIndexOf("mfa.verify("));
    expect(afterVerify).toMatch(/await completeLoginConsent\(\)[\s\S]*?router\.push\(redirectTo\)/);
  });
});

describe("снимок акта передачи после переезда машины", () => {
  it("сверяет акт с машиной, потом ищет файл по локациям своей компании", () => {
    const src = readFileSync("src/app/(app)/fleet/[id]/handover-report/[reportId]/route.ts", "utf8");
    const check = src.indexOf('.eq("vehicle_id", vehicleId)');
    const download = src.indexOf('.from("reports")');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(download);
    expect(src).toMatch(/session\.depots\.map/);
    expect(src).toMatch(/createAdminClient\(\)/);
  });
});
