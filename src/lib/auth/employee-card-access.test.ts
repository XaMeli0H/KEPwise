import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { canOpenEmployeeCard } from "./session";
import { reminderHrefForViewer } from "@/lib/reminders/viewer-href";

function session(access: Record<string, string>, owner = false): SessionContext {
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "o1" } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: null, company: { id: "o1" } as never,
    depots: [], scope: { all: false, eligible: false },
  } as unknown as SessionContext;
}

describe("canOpenEmployeeCard", () => {
  it("владелец и админ — да", () => {
    expect(canOpenEmployeeCard(session({}, true))).toBe(true);
    expect(canOpenEmployeeCard(session({ admin: "edit" }))).toBe(true);
  });
  it("«Персонал» и «Автопарк» — да, на просмотре тоже", () => {
    expect(canOpenEmployeeCard(session({ hr: "view" }))).toBe(true);
    expect(canOpenEmployeeCard(session({ hr: "edit" }))).toBe(true);
    expect(canOpenEmployeeCard(session({ fleet: "view" }))).toBe(true);
    expect(canOpenEmployeeCard(session({ fleet: "edit" }))).toBe(true);
  });
  it("только Compliance, «Отпуска», «Команда» — нет (17.11.2026)", () => {
    expect(canOpenEmployeeCard(session({ compliance: "edit" }))).toBe(false);
    expect(canOpenEmployeeCard(session({ scheduling: "edit" }))).toBe(false);
    expect(canOpenEmployeeCard(session({ team: "edit" }))).toBe(false);
    expect(canOpenEmployeeCard(session({}))).toBe(false);
  });
});

describe("reminderHrefForViewer", () => {
  const sick = { category: "sick_note", href: "/employees/e1?leave=abc-1#leave-abc-1" };
  const bday = { category: "birthday", href: "/employees/e1" };
  it("с правом на карточку — адрес как есть", () => {
    expect(reminderHrefForViewer(sick, true)).toBe(sick.href);
    expect(reminderHrefForViewer(bday, true)).toBe(bday.href);
  });
  it("без права: больничный — в календарь, день рождения — без ссылки", () => {
    expect(reminderHrefForViewer(sick, false)).toBe("/scheduling#sick-abc-1");
    expect(reminderHrefForViewer(bday, false)).toBeNull();
  });
  it("чужие адреса не трогает", () => {
    expect(reminderHrefForViewer({ category: "document", href: "/fleet" }, false)).toBe("/fleet");
  });
});
