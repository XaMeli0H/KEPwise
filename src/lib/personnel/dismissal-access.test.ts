// Уволенный теряет вход в фирму в день ухода в архив (решение владельца 28.09, 197).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { accessLeftOpen, dismissalAccessRefusal, dismissalHoldReason } from "./dismissal-access-server";

describe("отказ увольнению из-за входа", () => {
  it("владелец и последний админ — отказ с причиной", () => {
    expect(dismissalAccessRefusal("owner")).toBe("errDismissOwnerAccount");
    expect(dismissalAccessRefusal("last_admin")).toBe("errDismissLastAdmin");
  });
  it("остальное увольнению не мешает", () => {
    for (const s of ["will_close", "no_account", "no_access", "still_employed", "platform_admin", "error"] as const) {
      expect(dismissalAccessRefusal(s)).toBeNull();
    }
  });
  it("вход открыт после архива — только сбой, владелец или последний админ", () => {
    expect(accessLeftOpen("error")).toBe(true);
    expect(accessLeftOpen("owner")).toBe(true);
    expect(accessLeftOpen("last_admin")).toBe(true);
    expect(accessLeftOpen("closed")).toBe(false);
    expect(accessLeftOpen("no_account")).toBe(false);
    expect(accessLeftOpen("still_employed")).toBe(false);
  });
});

describe("оба пути увольнения закрывают вход", () => {
  const actions = readFileSync("src/lib/actions/personnel.ts", "utf8");
  const archive = actions.slice(actions.indexOf("export async function archiveEmployee"), actions.indexOf("export async function cancelScheduledDismissal"));
  it("увольнение проверяет вход ДО архива и закрывает после", () => {
    const check = archive.indexOf("checkDismissalAccess(");
    const update = archive.indexOf('.from("employees")\n    .update(patch)');
    const close = archive.indexOf("closeDismissalAccess(");
    expect(check).toBeGreaterThan(-1);
    expect(update).toBeGreaterThan(check);
    expect(close).toBeGreaterThan(update);
  });
  it("восстановление вход не возвращает", () => {
    const restore = actions.slice(actions.indexOf("export async function restoreEmployee"));
    expect(restore).not.toMatch(/company_set_member_active|is_active:\s*true/);
  });
  it("ночная задача закрывает вход вместе с архивом", () => {
    const sweep = readFileSync("src/lib/personnel/dismissal-sweep-server.ts", "utf8");
    expect(sweep).toMatch(/closeDismissalAccess\(db, p\.id, null\)/);
  });
  it("функция базы закрыта для authenticated", () => {
    const sql = readFileSync("supabase/migrations/20260928020000_197_access_hardening.sql", "utf8");
    expect(sql).toMatch(/revoke all on function public\.close_access_on_dismissal\(uuid, boolean, uuid\) from public, anon, authenticated;/);
  });
});

// R2 (/qa 28.09): совет «отвяжи аккаунт» / «дай админа» выполним только админом.
describe("отказ не-админу называет, кого просить", () => {
  it("владелец и последний админ — свои тексты для не-админа", () => {
    expect(dismissalAccessRefusal("owner", false)).toBe("errDismissOwnerAccountAsk");
    expect(dismissalAccessRefusal("last_admin", false)).toBe("errDismissLastAdminAsk");
    expect(dismissalAccessRefusal("owner", true)).toBe("errDismissOwnerAccount");
  });
  it("вход, оставленный открытым правилом цели, — тоже «открыт» для напоминаний", () => {
    expect(accessLeftOpen("held")).toBe(true);
  });
});

// SEC1a (/qa 28.09): правило цели «Команды и прав» (149) при закрытии входа.
describe("не-админ не закрывает вход тому, кого не тронул бы в «Команде и правах»", () => {
  const caller = { userId: "hr", depotIds: ["d1"], full: false };
  const m = (org: string, access: Record<string, string> = {}, owner = false) => ({
    organization_id: org,
    is_owner: owner,
    module_access: access,
  });
  it("админ-вызывающий — всегда закрывает", () => {
    expect(dismissalHoldReason({ ...caller, full: true }, { userId: "x", memberships: [m("d1", { admin: "edit" })] })).toBeNull();
  });
  it("админ фирмы, владелец и держатель «Команды и прав» — не закрывает", () => {
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d1", { admin: "edit" })] })).toBe("errAdminProtected");
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d1", {}, true)] })).toBe("errOwnerProtected");
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d1", { team: "edit" })] })).toBe("errTeamHolderProtected");
  });
  it("человек с доступом в чужую для вызывающего локацию — не закрывает (весь аккаунт)", () => {
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d1"), m("d2")] })).toBe("errMemberOtherLocation");
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d2")] })).toBe("errMemberOtherLocation");
  });
  it("себя — не закрывает", () => {
    expect(dismissalHoldReason(caller, { userId: "hr", memberships: [m("d1")] })).toBe("errOwnAccess");
  });
  it("обычный сотрудник своих локаций и человек без членства — закрывает", () => {
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [m("d1", { hr: "view", team: "view" })] })).toBeNull();
    expect(dismissalHoldReason(caller, { userId: "x", memberships: [] })).toBeNull();
  });
});

describe("правило цели доходит до обоих путей увольнения", () => {
  const actions = readFileSync("src/lib/actions/personnel.ts", "utf8");
  const archive = actions.slice(actions.indexOf("export async function archiveEmployee"), actions.indexOf("export async function cancelScheduledDismissal"));
  it("увольнение спрашивает правило цели и не закрывает вход при отказе", () => {
    expect(archive).toMatch(/dismissalAccessHold\(createAdminClient\(\), session, input\.id\)/);
    expect(archive).toMatch(/accessHold\s*\n?\s*\?\s*"held"/);
    expect(archive).toMatch(/access_hold: accessHold/);
  });
  it("ночная задача читает решение из события назначения", () => {
    const sweep = readFileSync("src/lib/personnel/dismissal-sweep-server.ts", "utf8");
    expect(sweep).toMatch(/accessHeldAtScheduling\(db, p\.organization_id, p\.id\)/);
    expect(sweep).toMatch(/"dismissal_scheduled"/);
  });
  // Стыки 28.09, п. 6: событие назначения пишется в локацию, где назначали; после
  // переезда человека фильтр по ТЕКУЩЕЙ локации терял решение — ночью вход
  // закрывался вопреки правилу цели, а отмена обнуляла конец срочного договора.
  it("решение о входе и прежняя дата ищутся по всей компании, а не по текущей локации", () => {
    const sweep = readFileSync("src/lib/personnel/dismissal-sweep-server.ts", "utf8");
    const lookup = sweep.slice(sweep.indexOf("export async function latestDismissalScheduled"), sweep.indexOf("export async function accessHeldAtScheduling"));
    expect(lookup).toMatch(/rpc\("company_org_ids"/);
    expect(lookup).toMatch(/\.in\("organization_id", companyOrgIds\)/);
    expect(lookup).toMatch(/\.eq\("entity_id", employeeId\)/);
    expect(lookup).not.toMatch(/\.eq\("organization_id"/);
    const held = sweep.slice(sweep.indexOf("export async function accessHeldAtScheduling"));
    expect(held).toMatch(/latestDismissalScheduled\(db, orgId, employeeId\)/);
    const cancel = actions.slice(actions.indexOf("export async function cancelScheduledDismissal"));
    const read = cancel.slice(0, cancel.indexOf('.update({ termination_type: null'));
    expect(read).toMatch(/latestDismissalScheduled\(createAdminClient\(\), orgId, input\.id\)/);
    expect(read).not.toMatch(/from\("audit_log"\)/);
  });
});
