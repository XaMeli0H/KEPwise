import { describe, expect, it } from "vitest";
import { orgEditState } from "./org-edit";

describe("orgEditState", () => {
  it("админ с полной подпиской — правит", () => {
    expect(orgEditState({ canEdit: true, hasRight: true, isAdmin: true, canWrite: true })).toBe("edit");
  });
  it("сотрудник с правом org: edit — правит", () => {
    expect(orgEditState({ canEdit: true, hasRight: true, isAdmin: false, canWrite: true })).toBe("edit");
  });
  it("сотрудник с правом при «только чтение» — подписка, а не «нет прав»", () => {
    expect(orgEditState({ canEdit: false, hasRight: true, isAdmin: false, canWrite: false })).toBe("subscription");
  });
  it("админ при «только чтение» — формы открыты, как и было", () => {
    expect(orgEditState({ canEdit: false, hasRight: true, isAdmin: true, canWrite: false })).toBe("edit");
    expect(orgEditState({ canEdit: false, hasRight: false, isAdmin: true, canWrite: false })).toBe("edit");
  });
  it("без права — «нет прав», с подпиской и без", () => {
    expect(orgEditState({ canEdit: false, hasRight: false, isAdmin: false, canWrite: true })).toBe("no_right");
    expect(orgEditState({ canEdit: false, hasRight: false, isAdmin: false, canWrite: false })).toBe("no_right");
  });
});
