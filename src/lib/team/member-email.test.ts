import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { memberEmailPlan, memberEmailState, neverSignedIn } from "./member-email";

describe("memberEmailPlan — админ меняет почту входа только тому, кто ещё не входил", () => {
  it("человек уже входил — отказ, даже если адрес похож на исправление опечатки", () => {
    expect(
      memberEmailPlan(
        { email: "anna@firma.de", last_sign_in_at: "2026-11-01T08:00:00Z", confirmed_at: "2026-10-30T10:00:00Z" },
        "anna@firma.com",
      ),
    ).toEqual({ kind: "refuse" });
  });

  it("приглашение не принято — меняем адрес и шлём приглашение на новый", () => {
    expect(memberEmailPlan({ email: "ana@firma.de", last_sign_in_at: null, confirmed_at: null }, " anna@firma.de ")).toEqual({
      kind: "reinvite",
      email: "anna@firma.de",
    });
  });

  it("аккаунт с паролем, которым ни разу не входили, — меняем сразу, письма нет", () => {
    expect(
      memberEmailPlan({ email: "ana@firma.de", last_sign_in_at: null, confirmed_at: "2026-06-01T10:00:00Z" }, "anna@firma.de"),
    ).toEqual({ kind: "direct", email: "anna@firma.de" });
  });

  it("тот же адрес (регистр и пробелы не в счёт) — ничего не делаем, и вошедшему не отказываем", () => {
    expect(memberEmailPlan({ email: "Anna@Firma.de", last_sign_in_at: "2026-11-01T08:00:00Z" }, " anna@firma.de")).toEqual({
      kind: "same",
    });
  });

  it("поддержка платформы меняет адрес и вошедшему — путь спасения, когда потеряны и почта, и пароль", () => {
    const signedIn = { email: "chef@firma.de", last_sign_in_at: "2026-11-01T08:00:00Z", confirmed_at: "2026-01-01T10:00:00Z" };
    expect(memberEmailPlan(signedIn, "chef@neu.de", { support: true })).toEqual({ kind: "direct", email: "chef@neu.de" });
    expect(memberEmailPlan(signedIn, "chef@neu.de", { support: false })).toEqual({ kind: "refuse" });
    expect(memberEmailPlan(signedIn, "chef@neu.de")).toEqual({ kind: "refuse" });
  });

  it("экран: поле — тому, кто не входил, и поддержке; «меняет сам» — вошедшему; без ответа Auth — ничего не утверждаем", () => {
    expect(memberEmailState(false, false)).toBe("editable");
    expect(memberEmailState(true, false)).toBe("self");
    expect(memberEmailState(true, true)).toBe("editable");
    expect(memberEmailState(undefined, false)).toBe("unknown");
    expect(memberEmailState(undefined, true)).toBe("unknown");
  });

  it("поля входа нет в ответе Auth — это «не входил», а не «входил»", () => {
    expect(neverSignedIn({})).toBe(true);
    expect(neverSignedIn({ last_sign_in_at: null })).toBe(true);
    expect(neverSignedIn({ last_sign_in_at: "2026-11-01T08:00:00Z" })).toBe(false);
  });
});

// Действие сервера обязано спросить состояние аккаунта у Auth и решить по плану ДО смены
// адреса: экран прячет поле, но действие зовётся и мимо экрана.
describe("changeMemberEmail держит правило на сервере", () => {
  const team = readFileSync("src/lib/actions/team.ts", "utf8");
  const start = team.indexOf("export async function changeMemberEmail");
  const fn = team.slice(start, team.indexOf("\nexport async function ", start + 10));

  it("читает аккаунт и строит план раньше, чем меняет адрес", () => {
    const read = fn.indexOf("admin.auth.admin.getUserById(userId)");
    const plan = fn.indexOf("memberEmailPlan(");
    const write = fn.indexOf("admin.auth.admin.updateUserById(");
    expect(read).toBeGreaterThan(-1);
    expect(plan).toBeGreaterThan(read);
    expect(write).toBeGreaterThan(plan);
  });

  it("вошедшему отвечает своим кодом, а не общим «нет доступа»", () => {
    expect(fn).toMatch(/plan\.kind === "refuse"[\s\S]{0,80}errMemberEmailSelfOnly/);
  });

  it("не прочитали аккаунт — отказ, а не смена вслепую", () => {
    expect(fn).toMatch(/if \(gErr \|\| !found\?\.user\) return \{ ok: false, error: "notFound" \}/);
  });

  it("непринятому приглашению адрес не помечается подтверждённым: иначе письмо на новый адрес не уйдёт", () => {
    const reinvite = fn.slice(fn.indexOf('plan.kind === "reinvite"'));
    expect(reinvite).toMatch(/inviteUserByEmail\(plan\.email/);
    expect(fn).toMatch(/email_confirm: plan\.kind === "direct"/);
  });

  it("исключение для вошедшего — только платформа, не админ фирмы", () => {
    expect(fn).toContain("memberEmailPlan(found.user, email, { support: session.isPlatformAdmin })");
  });

  it("по-прежнему только админ, только аккаунт этой фирмы, и смена пишется в журнал", () => {
    expect(fn).toMatch(/requireAdminOnly\(\)/);
    expect(fn).toMatch(/userConfinedToCompany\(/);
    expect(fn).toContain('auditAccess(session, "login_email_changed", userId);');
  });
});
