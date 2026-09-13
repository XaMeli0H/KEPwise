import { describe, expect, it } from "vitest";
import { companyIdOf, depotLabel, depotsFor, resolveActiveOrg } from "./active-org";

const m = (org: string, at: string) => ({ organization_id: org, created_at: at });
const HEAD = { id: "head", name: "GLS Pilot", parent_id: null };
const SUED = { id: "sued", name: "Depot Süd", parent_id: "head" };
const NORD = { id: "nord", name: "Depot Nord", parent_id: "head" };
const OTHER = { id: "other", name: "Andere GmbH", parent_id: null };

describe("resolveActiveOrg", () => {
  it("cookie побеждает, если человек член этой организации", () => {
    expect(resolveActiveOrg([m("head", "2026-01-01"), m("sued", "2026-02-01")], "sued")).toBe("sued");
  });

  it("cookie от депо, откуда убрали, заменяется первым членством", () => {
    // Иначе человек «застревал» бы в депо, куда доступа больше нет.
    expect(resolveActiveOrg([m("head", "2026-01-01")], "sued")).toBe("head");
  });

  it("без cookie — первое членство по дате, а не по порядку ответа базы", () => {
    expect(resolveActiveOrg([m("sued", "2026-02-01"), m("head", "2026-01-01")], null)).toBe("head");
  });

  it("при равных датах порядок задаёт id, а не ответ базы", () => {
    // Строки одного insert получают одинаковый created_at.
    expect(resolveActiveOrg([m("sued", "2026-02-01"), m("nord", "2026-02-01")], null)).toBe("nord");
    expect(resolveActiveOrg([m("nord", "2026-02-01"), m("sued", "2026-02-01")], null)).toBe("nord");
  });

  it("нет членств — нет организации", () => {
    expect(resolveActiveOrg([], "head")).toBeNull();
  });
});

describe("companyIdOf / depotsFor", () => {
  it("компания депо — родитель, компания головной — она сама", () => {
    expect(companyIdOf(SUED)).toBe("head");
    expect(companyIdOf(HEAD)).toBe("head");
  });

  it("депо человека — только его членства внутри компании, головная первой", () => {
    const depots = depotsFor([HEAD, SUED, NORD, OTHER], [m("nord", "2026-03-01"), m("head", "2026-01-01")], "head");
    expect(depots.map((d) => d.id)).toEqual(["head", "nord"]);
    expect(depots[0].isHead).toBe(true);
  });

  it("бухгалтер с доступом к одному депо не видит остальных", () => {
    expect(depotsFor([HEAD, SUED, NORD], [m("sued", "2026-01-01")], "head").map((d) => d.id)).toEqual(["sued"]);
  });

  it("другая компания в список не попадает, даже при членстве", () => {
    expect(depotsFor([HEAD, OTHER], [m("head", "2026-01-01"), m("other", "2026-01-02")], "head").map((d) => d.id)).toEqual(["head"]);
  });
});

describe("depotLabel — имя основной локации (133)", () => {
  it("основная без своего имени подписана как «Основная», с именем — своим", () => {
    const [head] = depotsFor([HEAD], [m("head", "2026-01-01")], "head");
    expect(head.name).toBe("");
    expect(depotLabel(head, "Основная")).toBe("Основная");
    const [named] = depotsFor([{ ...HEAD, location_name: "Depot Nord" }], [m("head", "2026-01-01")], "head");
    expect(depotLabel(named, "Основная")).toBe("Depot Nord");
  });
  it("дочерняя локация всегда под своим именем", () => {
    expect(depotLabel({ name: "Depot Süd", isHead: false }, "Основная")).toBe("Depot Süd");
  });
});
