// Сторож порядка в удалении своего аккаунта (273, спек 2026-10-20).
//
// Прогулка по спеку нашла три ошибки, каждая из которых делала функцию мёртвой
// на проде и живой на localhost: проверка пароля публичным клиентом (капча
// Turnstile → любой пароль «неверный»), журнал cookie-клиентом после снятия
// членств (RLS → «половинчатый отказ» у всех), ветка «пустышка» без бана.
// Границы сверяем по исходнику, как access-audit.guard.test.ts: правило дороже
// кода, и потерять его при следующей правке легко.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/actions/account.ts", "utf8");
const body = src.slice(src.indexOf("export async function deleteOwnAccount("));

const at = (needle: string) => {
  const i = body.indexOf(needle);
  expect(i, `в deleteOwnAccount нет «${needle}»`).toBeGreaterThan(-1);
  return i;
};

describe("deleteOwnAccount: проверки раньше необратимого", () => {
  it("пароль — через verifyOwnPassword (сервисный ключ), не публичным входом", () => {
    expect(src).toContain("verifyOwnPassword(");
    expect(src).not.toContain("signInWithPassword");
    expect(body).toContain('check === "rate_limited"');
  });

  it("пароль, владелец и блокеры читаются до первого delete/update", () => {
    const firstWrite = Math.min(at(".delete()"), at(".update("));
    expect(at("verifyOwnPassword(")).toBeLessThan(firstWrite);
    expect(at("errAccountDeleteOwner")).toBeLessThan(firstWrite);
    expect(at("account_delete_blockers")).toBeLessThan(firstWrite);
  });

  it("журнал — служебным ключом и до снятия членств", () => {
    const audit = at('from("audit_log").insert(');
    expect(body.slice(audit - 60, audit)).toContain("admin");
    expect(audit).toBeLessThan(at('from("organization_members").delete()'));
    expect(body).toContain('"account_self_deleted"');
    expect(body).toContain("employeeId:");
  });

  it("членства сняты раньше карточек, карточки получают отметку", () => {
    expect(at('from("organization_members").delete()')).toBeLessThan(at("account_self_deleted_at: new Date()"));
  });

  it("учётная запись: deleteUser только без блокеров, иначе пустышка с баном и без факторов", () => {
    expect(at("account_delete_blockers")).toBeLessThan(at("deleteUser("));
    expect(body).toContain('ban_duration: "876000h"');
    expect(body).toContain("mfa.deleteFactor(");
    expect(body).toContain("@kepwise.invalid");
  });

  it("выход убирает те же cookie, что signOut(), и ошибка signOut не считается отказом", () => {
    for (const cookie of ["PUSH_DEVICE_COOKIE", '"kepwise-active-org"', "SCOPE_COOKIE"]) {
      expect(body).toContain(`store.delete(${cookie})`);
    }
    expect(body).toContain("signOut().catch(");
    expect(body).toContain('redirect("/login?notice=account_deleted")');
  });

  it("демо и платформенный админ — отказ до пароля", () => {
    expect(at("errDemoRestricted")).toBeLessThan(at("verifyOwnPassword("));
    expect(at("errAccountDeletePlatform")).toBeLessThan(at("verifyOwnPassword("));
  });
});

describe("кнопка и отметка там, где обещано", () => {
  const profile = readFileSync("src/app/(app)/settings/profile/page.tsx", "utf8");
  const login = readFileSync("src/app/login/page.tsx", "utf8");
  const team = readFileSync("src/lib/actions/team.ts", "utf8");

  it("Профиль: секция есть, но не демо и не платформенному админу", () => {
    expect(profile).toContain("{!demo && !session.isPlatformAdmin && <DeleteAccountSection />}");
  });

  it("/login без доступа: та же кнопка и нейтральная строка после удаления", () => {
    expect(login).toContain("<DeleteAccountButton />");
    expect(login.indexOf("<DeleteAccountButton />")).toBeLessThan(login.indexOf("redirect(safeNext)"));
    expect(login).toContain('params.notice === "account_deleted"');
  });

  it("новая выдача доступа снимает отметку", () => {
    expect(team.match(/account_self_deleted_at: null/g)?.length).toBe(2);
  });
});
