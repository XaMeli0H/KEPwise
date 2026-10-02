import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { listModuleFor } from "./list-access";

const member = (module_access: Record<string, string>) =>
  ({
    isPlatformAdmin: false,
    organization: { id: "o1" },
    membership: { is_owner: false, role: "fleet", module_access },
  }) as unknown as SessionContext;

describe("listModuleFor — список сотрудников по праву раздела (/qa 02.10)", () => {
  it("только «Автопарк» — выгрузка по fleet, а не отказ по hr", () => {
    expect(listModuleFor(member({ fleet: "view" }), ["hr", "fleet"])).toBe("fleet");
  });
  it("«Персонал» — по hr", () => {
    expect(listModuleFor(member({ hr: "view" }), ["hr", "fleet"])).toBe("hr");
  });
  it("ни того ни другого — первое право, решают «Отчёты»", () => {
    expect(listModuleFor(member({ fuel: "view" }), ["hr", "fleet"])).toBe("hr");
  });
});
