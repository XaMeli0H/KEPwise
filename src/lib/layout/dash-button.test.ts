// Кнопка дашборда в шапке телефона и в меню планшета (спек 2026-10-12, § 8):
// какой дашборд у адреса, куда ведёт кнопка и нажата ли она.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DASH_PARAM, dashButtonFor, type DashRights } from "./dash-button";

const ALL: DashRights = { employees: true, fleet: true, workshop: true };
const NONE: DashRights = { employees: false, fleet: false, workshop: false };

describe("dashButtonFor — раздел и адрес", () => {
  it("корень «Сотрудников» ведёт на /employees?dash=1", () => {
    expect(dashButtonFor("/employees", "", ALL)).toEqual({ section: "employees", href: "/employees?dash=1", pressed: false });
  });

  it("корень «Автопарка» ведёт на /fleet?dash=1", () => {
    expect(dashButtonFor("/fleet", "", ALL)).toEqual({ section: "fleet", href: "/fleet?dash=1", pressed: false });
  });

  it("«Мастерская» ведёт на /workshop/overview", () => {
    expect(dashButtonFor("/workshop", "", ALL)).toEqual({ section: "workshop", href: "/workshop/overview", pressed: false });
  });

  it("вложенные страницы раздела: карточки, списки и вкладки — кнопка своего раздела", () => {
    expect(dashButtonFor("/employees/abc-1", "", ALL)?.href).toBe("/employees?dash=1");
    expect(dashButtonFor("/fleet/abc-1", "", ALL)?.href).toBe("/fleet?dash=1");
    expect(dashButtonFor("/fleet/abc-1", "tab=docs", ALL)?.href).toBe("/fleet?dash=1");
    expect(dashButtonFor("/fleet/abc-1/history", "", ALL)?.href).toBe("/fleet?dash=1");
    expect(dashButtonFor("/fleet/usage", "", ALL)?.href).toBe("/fleet?dash=1");
    expect(dashButtonFor("/workshop/repairs", "tab=plan&stage=open", ALL)?.href).toBe("/workshop/overview");
    expect(dashButtonFor("/workshop/repairs/r-1", "", ALL)?.href).toBe("/workshop/overview");
    expect(dashButtonFor("/workshop/stock/s-1", "", ALL)?.href).toBe("/workshop/overview");
    expect(dashButtonFor("/workshop/equipment", "", ALL)?.pressed).toBe(false);
  });

  it("фильтр списка кнопке не мешает и в её адрес не переносится", () => {
    expect(dashButtonFor("/employees", "status=vacation&loc=d1", ALL)).toEqual({ section: "employees", href: "/employees?dash=1", pressed: false });
    expect(dashButtonFor("/fleet", "stage=free&fuel=electric", ALL)).toEqual({ section: "fleet", href: "/fleet?dash=1", pressed: false });
  });

  it("чужие разделы — кнопки нет", () => {
    for (const p of ["/", "/tools", "/fuel/audit", "/cards/registry", "/kepgeo", "/settings", "/reminders", "/maintenance", "/maintenance/new", "/worktime", "/platform"]) {
      expect(dashButtonFor(p, "", ALL), p).toBeNull();
    }
  });

  it("похожий префикс — не раздел", () => {
    expect(dashButtonFor("/fleetwood", "", ALL)).toBeNull();
    expect(dashButtonFor("/employees-archive", "", ALL)).toBeNull();
    expect(dashButtonFor("/workshops", "", ALL)).toBeNull();
  });
});

describe("dashButtonFor — нажатое состояние", () => {
  it("открытый дашборд: кнопка нажата и возвращает в корень раздела", () => {
    expect(dashButtonFor("/employees", "dash=1", ALL)).toEqual({ section: "employees", href: "/employees", pressed: true });
    expect(dashButtonFor("/fleet", "dash=1", ALL)).toEqual({ section: "fleet", href: "/fleet", pressed: true });
    expect(dashButtonFor("/workshop/overview", "", ALL)).toEqual({ section: "workshop", href: "/workshop", pressed: true });
  });

  it("dash рядом с другими параметрами — тоже открыт; возврат — в корень без фильтра", () => {
    expect(dashButtonFor("/employees", "loc=d1&dash=1", ALL)).toEqual({ section: "employees", href: "/employees", pressed: true });
  });

  it("dash с другим значением и dash на карточке — не дашборд", () => {
    expect(dashButtonFor("/employees", "dash=0", ALL)?.pressed).toBe(false);
    expect(dashButtonFor("/employees", "dash=", ALL)?.pressed).toBe(false);
    expect(dashButtonFor("/employees/abc-1", "dash=1", ALL)).toEqual({ section: "employees", href: "/employees?dash=1", pressed: false });
    expect(dashButtonFor("/fleet/usage", "dash=1", ALL)?.pressed).toBe(false);
  });

  it("принимает URLSearchParams и строку с «?»", () => {
    expect(dashButtonFor("/fleet", new URLSearchParams("dash=1"), ALL)?.pressed).toBe(true);
    expect(dashButtonFor("/fleet", "?dash=1", ALL)?.pressed).toBe(true);
    expect(dashButtonFor("/fleet", null, ALL)?.pressed).toBe(false);
  });

  it("хвостовой слэш не меняет ответа", () => {
    expect(dashButtonFor("/employees/", "dash=1", ALL)?.pressed).toBe(true);
    expect(dashButtonFor("/workshop/overview/", "", ALL)?.pressed).toBe(true);
  });
});

describe("dashButtonFor — права", () => {
  it("нет права на раздел — нет кнопки в нём", () => {
    expect(dashButtonFor("/employees", "", { ...ALL, employees: false })).toBeNull();
    expect(dashButtonFor("/fleet/abc-1", "", { ...ALL, fleet: false })).toBeNull();
    expect(dashButtonFor("/workshop/overview", "", { ...ALL, workshop: false })).toBeNull();
    expect(dashButtonFor("/employees", "dash=1", NONE)).toBeNull();
  });

  it("право одного раздела не открывает кнопку в другом", () => {
    const onlyWorkshop: DashRights = { ...NONE, workshop: true };
    expect(dashButtonFor("/workshop", "", onlyWorkshop)?.section).toBe("workshop");
    expect(dashButtonFor("/fleet", "", onlyWorkshop)).toBeNull();
    expect(dashButtonFor("/employees", "", onlyWorkshop)).toBeNull();
  });
});

describe("dashButtonFor — на формах кнопки нет (§ 8.6)", () => {
  it("страницы-формы", () => {
    for (const p of [
      "/employees/new",
      "/fleet/new",
      "/fleet/handover",
      "/fleet/replace",
      "/fleet/abc-1/damage",
      "/fleet/abc-1/odometer",
    ]) {
      expect(dashButtonFor(p, "", ALL), p).toBeNull();
    }
    expect(dashButtonFor("/fleet/handover", "mode=return", ALL)).toBeNull();
  });

  it("формы, открытые параметром адреса на карточке или в списке", () => {
    const cases: [string, string][] = [
      ["/employees/abc-1", "edit=1"],
      ["/employees/abc-1", "add=document"],
      ["/employees/abc-1", "move=1"],
      ["/employees/abc-1", "leave=1"],
      ["/fleet/abc-1", "edit=1"],
      ["/fleet/abc-1", "add=task"],
      ["/fleet/abc-1", "status=1"],
      ["/fleet/abc-1", "repair=1"],
      ["/fleet/abc-1", "recorded=1"],
      ["/fleet/abc-1", "transfer=1"],
      ["/fleet/abc-1", "move=1"],
      ["/workshop/repairs", "new=1"],
      ["/workshop/repairs", "recorded=1&tab=plan"],
      ["/workshop/purchases", "add=1"],
      ["/workshop/stock", "add=1"],
    ];
    for (const [p, q] of cases) expect(dashButtonFor(p, q, ALL), `${p}?${q}`).toBeNull();
  });

  it("status в «Сотрудниках» и в корне автопарка — фильтр, не форма", () => {
    expect(dashButtonFor("/employees", "status=sick", ALL)).not.toBeNull();
    expect(dashButtonFor("/fleet", "status=1", ALL)).not.toBeNull();
  });

  it("машина или человек с именем формы в id — не форма", () => {
    expect(dashButtonFor("/fleet/new-1", "", ALL)).not.toBeNull();
    expect(dashButtonFor("/employees/abc-1/new", "", ALL)).not.toBeNull();
  });
});

describe("DASH_PARAM", () => {
  it("имя параметра — то же, что читают страницы разделов (sp.dash)", () => {
    expect(DASH_PARAM).toBe("dash");
    for (const page of ["employees", "fleet"]) {
      const src = readFileSync(join(process.cwd(), `src/app/(app)/${page}/page.tsx`), "utf8");
      expect(src, page).toContain(`sp.${DASH_PARAM} === "1"`);
    }
  });
});
