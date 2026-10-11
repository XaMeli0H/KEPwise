// Мастерская общая на фирму: вход в неё решает право в ЛЮБОЙ локации фирмы, а не в активной.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { companyModuleLevel } from "./session";

const session = (over: Partial<SessionContext>): SessionContext =>
  ({
    isPlatformAdmin: false,
    membership: { is_owner: false, module_access: { fleet: "edit" } },
    companyAccess: {},
    ...over,
  }) as unknown as SessionContext;

describe("companyModuleLevel", () => {
  it("права нет ни в одной локации — null", () => {
    expect(companyModuleLevel(session({}), "maintenance")).toBeNull();
  });

  it("право в другом депо фирмы открывает раздел; edit сильнее view", () => {
    const s = session({
      companyAccess: {
        nord: { is_owner: false, module_access: { fleet: "edit" } },
        sued: { is_owner: false, module_access: { maintenance: "view" } },
      },
    });
    expect(companyModuleLevel(s, "maintenance")).toBe("view");
    s.companyAccess!.ost = { is_owner: false, module_access: { maintenance: "edit" } };
    expect(companyModuleLevel(s, "maintenance")).toBe("edit");
  });

  it("владелец или админ в любой локации — полный доступ; платформа — тоже", () => {
    expect(companyModuleLevel(session({ companyAccess: { a: { is_owner: true, module_access: null } } }), "maintenance")).toBe("edit");
    expect(companyModuleLevel(session({ companyAccess: { a: { is_owner: false, module_access: { admin: "edit" } } } }), "maintenance")).toBe("edit");
    expect(companyModuleLevel(session({ isPlatformAdmin: true }), "maintenance")).toBe("edit");
  });

  it("частичная сессия без companyAccess не падает", () => {
    expect(companyModuleLevel(session({ companyAccess: undefined }), "maintenance")).toBeNull();
  });
});
