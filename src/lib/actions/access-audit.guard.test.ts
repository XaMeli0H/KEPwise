import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { supportRequestOrgIds } from "@/lib/auth/support-request";

/**
 * Доступы и платформа (прогон 27.09, раздел PLATFORM/ACCESS). Границы сверяем
 * по исходнику, как two-companies.guard.test.ts: правило безопасности дороже
 * кода, и потерять его при следующей правке легко.
 */
const team = readFileSync("src/lib/actions/team.ts", "utf8");
const platform = readFileSync("src/lib/actions/platform.ts", "utf8");
const auth = readFileSync("src/lib/actions/auth.ts", "utf8");
const login = readFileSync("src/app/login/page.tsx", "utf8");
const setPw = readFileSync("src/components/auth/set-password-form.tsx", "utf8");
const layout = readFileSync("src/app/(app)/layout.tsx", "utf8");
const org = readFileSync("src/lib/actions/organization.ts", "utf8");

/** Тело одной функции до следующего экспорта. */
function fn(src: string, name: string): string {
  const from = src.indexOf(`async function ${name}(`);
  expect(from, name).toBeGreaterThan(0);
  const next = src.indexOf("\nexport ", from + 1);
  return next > 0 ? src.slice(from, next) : src.slice(from);
}

describe("M7: каждое изменение доступа оставляет след", () => {
  it.each([
    ["updateMemberAccess", "access_changed"],
    ["changeMemberEmail", "login_email_changed"],
    ["resetMemberTwoFa", "two_fa_reset"],
    ["deleteMember", "account_deleted"],
    ["setMemberActive", "account_disabled"],
    ["grantEmployeeAccess", "employee_access_granted"],
    ["linkEmployeeAccount", "employee_access_linked"],
    ["unlinkEmployeeAccess", "employee_access_unlinked"],
  ])("%s → журнал «%s»", (name, action) => {
    expect(fn(team, name)).toContain("auditAccess(");
    expect(fn(team, name)).toContain(action);
  });

  it("в журнал не попадают адреса почты", () => {
    expect(fn(team, "changeMemberEmail")).toContain('auditAccess(session, "login_email_changed", userId);');
  });

  it("платформа: смена почты владельца и повторное приглашение — в platform_access_log", () => {
    expect(fn(platform, "setOwnerEmail")).toContain('"owner_email_changed"');
    expect(fn(platform, "resendOwnerInvite")).toContain('"owner_invite_resent"');
  });
});

describe("M8: аккаунт компании не уходит веткой «чужой»", () => {
  it("адрес ищется точно, членство проверяется по id, сбой — отказ", () => {
    const invite = fn(team, "inviteToOrg");
    expect(invite).toContain("findUserIdByEmail(email)");
    expect(invite).toContain("isUserInCompany(admin, userId");
    expect(invite).toContain("inCompany === null");
    expect(team).not.toContain("isEmailInCompany");
  });
});

describe("L: удаление fail-closed", () => {
  it("deleteMember: упавшая проверка других фирм не сносит аккаунт", () => {
    const body = fn(team, "deleteMember");
    expect(body).toContain("othersErr || platformErr");
    expect(body.indexOf("othersErr || platformErr")).toBeLessThan(body.indexOf("deleteUser("));
  });

  it("deleteOrganization: платформенных не удаляет, упавшая проверка — не «других нет»", () => {
    const body = fn(platform, "deleteOrganization");
    expect(body).toContain("platformIds.has(id)");
    expect(body).toContain("if (othersErr)");
    expect(body).not.toContain("error: error.message");
  });

  it("deleteOrganization: компания с депо удаляется целиком (240, R19), аккаунты депо тоже подчищаются", () => {
    const body = fn(platform, "deleteOrganization");
    // Депо со следами инвентаря не удаляется по одному никогда — отказ «сначала депо»
    // сделал бы такую компанию неудаляемой. Депо уносит delete_organization_cascade головы.
    expect(body).not.toMatch(/if \(children\?\.length\) return/);
    expect(body).toMatch(/\.in\("organization_id", orgIds\)/);
  });

  it("сырые тексты базы и GoTrue не уходят на экран", () => {
    expect(fn(platform, "requestSupportAccess")).not.toContain("error: error.message");
    expect(fn(platform, "markFeedbackHandled")).not.toContain("throw new Error(");
    for (const name of ["setInitialPassword", "changeOwnPassword", "establishInviteSession"]) {
      expect(fn(auth, name), name).not.toMatch(/error: (error|vErr)\.message/);
    }
  });
});

describe("L13: запрос доступа — на компании, баннер видит его из любой локации", () => {
  it("флаг согласия читается у головной, запрос кладётся на компанию", () => {
    const body = fn(platform, "requestSupportAccess");
    expect(body).toContain("supportEnabledFor(supabase, org)");
    expect(body).toContain("organization_id: companyId");
  });

  it("баннер и решение ищут по компании и своим локациям", () => {
    expect(layout).toContain("supportRequestOrgIds(session)");
    expect(org).toContain("supportRequestOrgIds(session)");
    expect(
      supportRequestOrgIds({ organization: { id: "d1" }, company: { id: "h" }, depots: [{ id: "h" }, { id: "d1" }, { id: "d2" }] }),
    ).toEqual(["h", "d1", "d2"]);
  });
});

describe("M3: свой пароль и почта", () => {
  it("проверку старого пароля больше не пропускают при капче", () => {
    expect(fn(auth, "changeOwnPassword")).not.toMatch(/check skipped|мягко пропускаем/);
    expect(fn(auth, "changeOwnPassword")).toContain("confirmOwnPassword(");
  });

  it("смена почты: 2FA, пароль, письмо на старый адрес", () => {
    const body = fn(auth, "changeOwnEmail");
    expect(body).toContain("getAuthenticatorAssuranceLevel");
    expect(body).toContain("confirmOwnPassword(");
    expect(body).toContain("sendEmail(");
    expect(body.indexOf("confirmOwnPassword(")).toBeLessThan(body.indexOf("auth.updateUser("));
  });

  it("смена почты — заявка своей сессией с письмом на новый адрес, не служебным ключом (13.11)", () => {
    // Служебный ключ ставил адрес «подтверждённым» сразу — захват чужого ящика.
    const body = fn(auth, "changeOwnEmail");
    expect(body).not.toContain("updateUserById");
    expect(body).not.toContain("createAdminClient");
    expect(body).toContain("emailRedirectTo");
  });
});

describe("M5/M6: экраны входа говорят причину", () => {
  it("форма пароля по приглашению проверяет результат ссылки", () => {
    expect(setPw).toContain("res.ok ?");
    expect(setPw).toContain('t("inviteLinkInvalid")');
    expect(setPw).toContain("linkSessionStatus()");
  });

  it("/login: вошёл без фирмы — причина и «Выйти», а не пустая форма", () => {
    expect(login).toContain("!session.isPlatformAdmin && !session.organization");
    expect(login).toContain('"loginNoAccessTitle"');
    expect(login).toContain("action={signOut}");
    // Экран причины — до редиректа по ?next=, иначе вернулась бы петля.
    expect(login.indexOf("loginNoAccessTitle")).toBeLessThan(login.indexOf("redirect(safeNext)"));
  });
});
