import { describe, it, expect } from "vitest";
import { companyLegalName, employerCompanyId } from "./company-legal-name-server";

describe("employerCompanyId — работодатель из сессии, без подъёма по цепочке", () => {
  it("головная из сессии", () => {
    expect(employerCompanyId({ company: { id: "c1" }, organization: { id: "d1", parent_id: "c1" } })).toBe("c1");
  });
  it("сессии без company — parent_id организации, у головной — она сама", () => {
    expect(employerCompanyId({ company: null, organization: { id: "d1", parent_id: "c1" } })).toBe("c1");
    expect(employerCompanyId({ organization: { id: "c1", parent_id: null } })).toBe("c1");
  });
});

describe("companyLegalName — один запрос к профилю Marktzugang", () => {
  const db = (data: unknown, error: { message: string } | null = null) => {
    const tables: string[] = [];
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data, error }),
    };
    return { tables, from: (t: string) => (tables.push(t), chain) };
  };

  it("имя обрезано; одна выборка", async () => {
    const d = db({ legal_name: "  Beispiel GmbH " });
    expect(await companyLegalName(d as never, "c1")).toBe("Beispiel GmbH");
    expect(d.tables).toEqual(["ma_company_profiles"]);
  });
  it("профиля нет — пустая строка; ошибка — исключение", async () => {
    expect(await companyLegalName(db(null) as never, "c1")).toBe("");
    await expect(companyLegalName(db(null, { message: "boom" }) as never, "c1")).rejects.toThrow("legal name: boom");
  });
});
