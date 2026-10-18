import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Публичное демо (212). Гарды сверяем по исходнику, как access-audit.guard.test.ts:
 * общий аккаунт посетителя дороже кода — потерять отказ при следующей правке
 * значит запереть демо для всех (сменённый пароль, включённая 2FA) или разослать
 * письма с демо на чужие адреса.
 */
const read = (p: string) => readFileSync(p, "utf8");
const team = read("src/lib/actions/team.ts");
const auth = read("src/lib/actions/auth.ts");
const platform = read("src/lib/actions/platform.ts");
const push = read("src/lib/actions/push.ts");
const demoAuth = read("src/lib/actions/demo-auth.ts");

/** Тело одной функции до следующего экспорта. */
function fn(src: string, name: string): string {
  const from = src.indexOf(`async function ${name}(`);
  expect(from, name).toBeGreaterThan(0);
  const next = src.indexOf("\nexport ", from + 1);
  return next > 0 ? src.slice(from, next) : src.slice(from);
}

describe("«Команда и права» закрыта в демо целиком", () => {
  it("requireAdmin отказывает демо", () => {
    expect(fn(team, "requireAdmin")).toContain("assertNotDemo(session)");
  });

  it("каждое экспортное действие проходит через requireAdmin", () => {
    const names = [...team.matchAll(/^export async function (\w+)\(/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(5);
    for (const name of names) {
      expect(fn(team, name), name).toMatch(/requireAdmin(OrRefusal|Only)?\(\)|resolveMemberUser\(/);
    }
  });

  it("действия с ответом { ok, error } получают отказ кодом, а не экран ошибки", () => {
    expect(fn(team, "requireAdminOrRefusal")).toContain('"errDemoRestricted"');
  });
});

describe("свой аккаунт: пароль, почта, пароль из письма", () => {
  it.each(["changeOwnPassword", "changeOwnEmail", "setInitialPassword"])("%s — отказ демо до записи", (name) => {
    const body = fn(auth, name);
    const guard = body.indexOf("demoAccountLocked(");
    expect(guard, name).toBeGreaterThan(0);
    expect(guard).toBeLessThan(body.search(/updateUser(ById)?\(/));
  });

  it("выход посетителя — только этот браузер (scope local)", () => {
    expect(fn(auth, "signOut")).toContain('isDemoEmail(leaving?.email) ? { scope: "local" }');
  });

  it("«Забыли пароль?» для адресов демо — тихо, без письма", () => {
    const body = fn(auth, "requestPasswordReset");
    expect(body.indexOf("@kepwise.invalid")).toBeLessThan(body.indexOf("resetPasswordForEmail("));
  });
});

describe("письма и push", () => {
  it("письмо владельцу о запросе поддержки — не демо", () => {
    expect(fn(platform, "notifySupportRequest")).toContain("isDemoOrg(admin, orgId)");
  });
  it.each(["setOwnerEmail", "resendOwnerInvite"])("%s — отказ демо", (name) => {
    expect(fn(platform, name)).toContain('if (await isDemoOrg(admin, orgId)) return { ok: false, error: "errDemoRestricted" }');
  });
  it("подписка push — отказ демо", () => {
    expect(fn(push, "savePushSubscription")).toContain("assertNotDemo(session)");
  });
});

describe("вход в демо", () => {
  it("снимает факторы 2FA и ставит пароль ДО входа, вход — с капчей", () => {
    const body = fn(demoAuth, "demoSignIn");
    const del = body.indexOf("deleteFactor(");
    const upd = body.indexOf("updateUserById(");
    const sign = body.indexOf("signInWithPassword(");
    expect(del).toBeGreaterThan(0);
    expect(del).toBeLessThan(upd);
    expect(upd).toBeLessThan(sign);
    expect(body).toContain("options: { captchaToken }");
    expect(body).toContain("allowLoginAttempt(");
  });
  it("«начать заново» выходит только локально", () => {
    expect(fn(demoAuth, "demoRestart")).toContain('signOut({ scope: "local" })');
  });
});

describe("кроны и статистика пропускают демо", () => {
  it.each([
    ["src/lib/marktzugang/reminders-server.ts", "!o.is_demo"],
    ["src/lib/inspection/fx-reminders-server.ts", "!o.is_demo"],
    ["src/lib/warenschaden/sweep-server.ts", "!o.is_demo"],
    ["src/lib/platform/weekly-report.ts", "!o.is_demo"],
    ["src/lib/billing/vehicle-days-server.ts", "!o.is_demo"],
    ["src/lib/telematics/sync-server.ts", "demo.has(c.organization_id"],
    ["src/lib/chat/notify-server.ts", "if (company.is_demo) return;"],
    ["src/app/api/track/route.ts", "isDemoSession(session)"],
  ])("%s", (path, marker) => {
    expect(read(path)).toContain(marker);
  });
});

describe("Настройки общей фирмы в демо закрыты (QA 30.09)", () => {
  // Локация, заведённая посетителем, не is_demo: ночной сброс её не видел, удаление
  // старой компании упиралось в parent_id, и данные прошлых гостей переживали сброс.
  it("локации, настройки фирмы и телематика отказывают демо", () => {
    expect(fn(read("src/lib/actions/depots.ts"), "requireDepotsEdit")).toContain("assertNotDemo(session)");
    expect(fn(read("src/lib/actions/depots.ts"), "requireCompanyAdmin")).toContain("assertNotDemo(session)");
    expect(fn(read("src/lib/actions/organization.ts"), "requireOrgEdit")).toContain("assertNotDemo(session)");
    expect(fn(read("src/lib/actions/telematics.ts"), "requireAdmin")).toContain("assertNotDemo(session)");
  });

  it("сброс забирает и всё, что висит под старой демо-компанией", () => {
    expect(read("src/lib/demo/reset.ts")).toMatch(/\.in\("parent_id", oldCompanyIds\)/);
  });

  it("без токена капчи demoSignIn не делает служебных вызовов", () => {
    const body = fn(demoAuth, "demoSignIn");
    expect(body.indexOf("!captchaToken")).toBeGreaterThan(0);
    expect(body.indexOf("!captchaToken")).toBeLessThan(body.indexOf("createAdminClient()"));
  });
});
