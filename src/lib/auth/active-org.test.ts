import { describe, expect, it } from "vitest";
import { companyIdOf, depotLabel, depotsFor, entryOrgInCompany, resolveActiveOrg } from "./active-org";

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

describe("entryOrgInCompany — куда входить при смене фирмы (H1, 27.09)", () => {
  // Фирма A — основная локация; фирма B — только локация «Depot Süd».
  const B_HEAD = { id: "b-head", name: "B GmbH", parent_id: null };
  const B_SUED = { id: "b-sued", name: "Depot Süd", parent_id: "b-head" };
  const B_NORD = { id: "b-nord", name: "Depot Nord", parent_id: "b-head" };
  const orgs = [HEAD, OTHER, B_HEAD, B_SUED, B_NORD];

  it("членства [A-основная, B-локация]: входим в локацию B, и cookie её принимает", () => {
    const memberships = [m("head", "2026-01-01"), m("b-sued", "2026-03-01")];
    const target = entryOrgInCompany(orgs, memberships, "b-head");
    expect(target).toBe("b-sued");
    // Ровно то, что сессия потом прочтёт из cookie: не откат в фирму A.
    expect(resolveActiveOrg(memberships, target)).toBe("b-sued");
    // А вот id головной B cookie отбрасывала — это и был баг.
    expect(resolveActiveOrg(memberships, "b-head")).toBe("head");
    // В шапке после смены — локации фирмы B, куда человек может войти.
    expect(depotsFor(orgs, memberships, "b-head").map((d) => d.id)).toEqual(["b-sued"]);
  });

  it("есть членство в основной локации — входим в неё", () => {
    expect(entryOrgInCompany(orgs, [m("b-sued", "2026-01-01"), m("b-head", "2026-05-01")], "b-head")).toBe("b-head");
  });

  it("несколько локаций без основной — первая по названию, как в списке", () => {
    expect(entryOrgInCompany(orgs, [m("b-sued", "2026-01-01"), m("b-nord", "2026-05-01")], "b-head")).toBe("b-nord");
  });

  it("нет членства в фирме — null, а не чужая локация", () => {
    expect(entryOrgInCompany(orgs, [m("head", "2026-01-01")], "b-head")).toBeNull();
  });
});
