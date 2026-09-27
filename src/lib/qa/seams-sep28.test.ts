// Стыки RC v0.46.0 (28.09): места, где каждая задача сама по себе верна, а вместе
// они расходились. Каждый блок — один стык; текст падения говорит, что вернулось.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { erasureAccessPlan } from "@/lib/personnel/erasure";

const read = (p: string) => readFileSync(p, "utf8");
const fnBody = (src: string, name: string) => {
  const at = src.indexOf(`export async function ${name}`);
  const next = src.indexOf("\nexport ", at + 1);
  return src.slice(at, next === -1 ? undefined : next);
};

describe("п. 3: стирание по ст. 17 не прячет открытый вход уволенного", () => {
  const src = read("src/lib/actions/employee-data.ts");
  const erase = fnBody(src, "deleteEmployeeData");

  it("вход уволенного закрывается ДО того, как стирание отвяжет аккаунт", () => {
    const close = erase.indexOf("closeDismissalAccess(admin, employeeId, session.userId)");
    expect(close, "deleteEmployeeData обязан закрыть вход уволенного").toBeGreaterThan(-1);
    // Правило цели SEC1a — то же, что у увольнения.
    expect(erase).toMatch(/dismissalAccessHold\(admin, session, employeeId\)/);
    // Раньше любых изменений: следов в журнале, удаления строки, обезличивания.
    for (const mark of ['.from("audit_log")', ".delete()", "erasedEmployeePatch("]) {
      expect(close, mark).toBeLessThan(erase.indexOf(mark));
    }
  });

  it("не закрылось — стирание отказывает понятным кодом", () => {
    expect(erase).toMatch(/=== "blocked"\) return \{ ok: false, error: "errEraseCloseAccessFirst" \}/);
    expect(read("src/lib/i18n/action-errors.ts")).toContain('"errEraseCloseAccessFirst"');
  });

  it("действующему вход не закрывают, но говорят об этом до и после", () => {
    expect(erase).toContain("accountLeftOpen");
    expect(src).toContain("export async function employeeErasurePreview");
    const ui = read("src/components/personnel/employee-data-actions.tsx");
    expect(ui).toContain("employeeErasurePreview(employeeId)");
    expect(ui.indexOf("employeeErasurePreview(employeeId)")).toBeLessThan(ui.indexOf("await confirm("));
    expect(ui).toContain('t("eraseAccountStaysWarning")');
    expect(ui).toContain('t("eraseDoneAccountOpen")');
  });

  it("решение по ответу close_access_on_dismissal", () => {
    expect(erasureAccessPlan(true, "closed")).toBe("close");
    expect(erasureAccessPlan(true, "will_close")).toBe("close");
    for (const s of ["last_admin", "held", "error", "not_found"]) expect(erasureAccessPlan(true, s), s).toBe("blocked");
    for (const s of ["no_account", "no_access", "still_employed", "platform_admin", "owner"]) {
      expect(erasureAccessPlan(true, s), s).toBe("none");
    }
    for (const s of ["will_close", "last_admin", "owner"]) expect(erasureAccessPlan(false, s), s).toBe("stays");
    for (const s of ["no_account", "no_access", "still_employed", "platform_admin"]) {
      expect(erasureAccessPlan(false, s), s).toBe("none");
    }
  });
});

describe("п. 4: удаление аккаунта не упирается в журналы", () => {
  const m198 = read("supabase/migrations/20260928030000_198_fuel_card_move_and_void.sql");
  const m200 = read("supabase/migrations/20260928050000_200_briefings_groups.sql");

  it("198: отмена передачи пропускает только каскадное обнуление автора", () => {
    const fn = m198.slice(m198.indexOf("create or replace function public.fuel_card_handovers_append_only"));
    expect(fn).toMatch(/pg_trigger_depth\(\) > 1\s+and old\.voided_by is not null and new\.voided_by is null/);
    expect(fn).toMatch(/new\.voided_at is not distinct from old\.voided_at/);
  });

  it("198: перенос карты не держит учётную запись (set null, не restrict)", () => {
    const table = m198.slice(m198.indexOf("create table if not exists public.fuel_card_moves"));
    expect(table.slice(0, table.indexOf(");"))).not.toMatch(/moved_by[^\n]*on delete restrict/);
    expect(m198).toMatch(/foreign key \(moved_by\) references auth\.users \(id\) on delete set null/);
    expect(m198).toContain("alter table public.fuel_card_moves alter column moved_by drop not null;");
  });

  it("200: страж ведомостей пропускает каскад created_by/annulled_by и только его", () => {
    const fn = m200.slice(m200.indexOf("create or replace function public.staff_briefings_guard()"));
    const branch = fn.slice(fn.indexOf("-- tg_op = 'UPDATE' далее."), fn.indexOf("if new.hire_employee_id is distinct from old.hire_employee_id"));
    expect(branch).toContain("pg_trigger_depth() > 1");
    expect(branch).toContain("(to_jsonb(new) - 'created_by' - 'annulled_by') = (to_jsonb(old) - 'created_by' - 'annulled_by')");
  });

  it("200: что держит аккаунт — из каталога, функция только служебному ключу", () => {
    expect(m200).toContain("create or replace function public.account_delete_blockers(p_user uuid)");
    expect(m200).toMatch(/c\.confdeltype in \('r', 'a'\)/);
    expect(m200).toContain("revoke all on function public.account_delete_blockers(uuid) from public, anon, authenticated;");
  });

  it("deleteMember спрашивает ДО удаления и говорит понятно", () => {
    const body = fnBody(read("src/lib/actions/team.ts"), "deleteMember");
    const ask = body.indexOf('admin.rpc("account_delete_blockers"');
    expect(ask).toBeGreaterThan(-1);
    expect(ask).toBeLessThan(body.indexOf("deleteUser("));
    expect(body).toContain('error: "errAccountKeptForRecords"');
    expect(read("src/lib/i18n/action-errors.ts")).toContain('"errAccountKeptForRecords"');
  });
});

describe("п. 5: откат загрузки не сбрасывает день в должности на сегодня", () => {
  it("триггер не перетирает явно переданную дату", () => {
    const m200 = read("supabase/migrations/20260928050000_200_briefings_groups.sql");
    const fn = m200.slice(m200.indexOf("create or replace function public.employees_job_role_since()"));
    const guard = fn.indexOf("if new.job_role_since is distinct from old.job_role_since then");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(fn.indexOf("new.job_role_since := "));
  });

  it("снимок старше 200 (без колонки) — откат возвращает пусто отдельной правкой", () => {
    const src = read("src/lib/actions/import-archive.ts");
    expect(src).toMatch(/"job_role" in patch && !\("job_role_since" in patch\)/);
    expect(src).toMatch(/\.update\(\{ job_role_since: null \}\)/);
  });
});
