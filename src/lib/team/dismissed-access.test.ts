import { describe, expect, it } from "vitest";
import { dismissedWithOpenAccess } from "./dismissed-access";

describe("уволен, а вход открыт (197)", () => {
  it("пусто — никого не помечаем", () => {
    expect(dismissedWithOpenAccess([]).size).toBe(0);
  });

  it("уволен и в архиве — помечаем", () => {
    const out = dismissedWithOpenAccess([{ user_id: "u1", archived_at: "2026-09-01T00:00:00Z", termination_type: "employee_notice" }]);
    expect([...out]).toEqual(["u1"]);
  });

  it("архив без основания (откат импорта) — не увольнение, не помечаем", () => {
    const out = dismissedWithOpenAccess([{ user_id: "u1", archived_at: "2026-09-01T00:00:00Z", termination_type: null }]);
    expect(out.size).toBe(0);
  });

  it("назначенное увольнение (ещё не в архиве) — человек работает, не помечаем", () => {
    const out = dismissedWithOpenAccess([{ user_id: "u1", archived_at: null, termination_type: "employee_notice" }]);
    expect(out.size).toBe(0);
  });

  it("уволен в одной локации, работает в другой — не помечаем", () => {
    const out = dismissedWithOpenAccess([
      { user_id: "u1", archived_at: "2026-09-01T00:00:00Z", termination_type: "employee_notice" },
      { user_id: "u1", archived_at: null, termination_type: null },
    ]);
    expect(out.size).toBe(0);
  });
});
