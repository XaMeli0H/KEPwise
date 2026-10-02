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

describe("companyLegalName — реестр Marktzugang, без него название компании", () => {
  const db = (rows: Record<string, unknown>, errors: Record<string, { message: string }> = {}) => {
    const tables: string[] = [];
    return {
      tables,
      from: (t: string) => {
        tables.push(t);
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: rows[t] ?? null, error: errors[t] ?? null }),
        };
        return chain;
      },
    };
  };

  it("имя по реестру — первым, обрезано", async () => {
    const d = db({ ma_company_profiles: { legal_name: "  Beispiel GmbH " }, organizations: { name: "GLS Pilot" } });
    expect(await companyLegalName(d as never, "c1")).toBe("Beispiel GmbH");
    expect(d.tables.sort()).toEqual(["ma_company_profiles", "organizations"]);
  });
  it("фирма не в Marktzugang — название головной компании (02.10)", async () => {
    expect(await companyLegalName(db({ organizations: { name: " Sigma Spedition GmbH " } }) as never, "c1")).toBe(
      "Sigma Spedition GmbH",
    );
    expect(
      await companyLegalName(
        db({ ma_company_profiles: { legal_name: "" }, organizations: { name: "Sigma Spedition GmbH" } }) as never,
        "c1",
      ),
    ).toBe("Sigma Spedition GmbH");
  });
  it("нет ничего — пустая строка; ошибка — исключение", async () => {
    expect(await companyLegalName(db({}) as never, "c1")).toBe("");
    await expect(
      companyLegalName(db({}, { ma_company_profiles: { message: "boom" } }) as never, "c1"),
    ).rejects.toThrow("legal name: boom");
  });
});
