// Чистые части общего загрузчика списка сотрудников (ПК 03.10, задача 4):
// тег статуса строки и право на колонку списка — то же, что гард /employees.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import type { SessionContext } from "@/types/database";

// ── Поддельная база для загрузчика: фильтры eq/in применяются к строкам в памяти,
// поэтому чтение «только активной» локации теряет людей второго депо, как в жизни.
// Сервисный клиент (госномера) — та же база, его фильтры по организации пишутся
// отдельно: видно, какие депо он читал.
type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const adminOrgFilters: unknown[] = [];
/** Потолок PostgREST: без `.range()` отдаёт первую тысячу строк — со статусом 200 и без ошибки. */
const MAX_ROWS = 1000;
function fakeQuery(table: string, admin = false) {
  const preds: ((r: Row) => boolean)[] = [];
  const q: Record<string, unknown> = {};
  let window: [number, number] | null = null;
  for (const m of ["select", "order", "not", "lte", "gte", "or"]) q[m] = () => q;
  q.range = (from: number, to: number) => {
    window = [from, to];
    return q;
  };
  q.eq = (c: string, v: unknown) => {
    if (admin && c === "organization_id") adminOrgFilters.push(["eq", v]);
    preds.push((r) => r[c] === v);
    return q;
  };
  q.in = (c: string, vs: unknown[]) => {
    if (admin && c === "organization_id") adminOrgFilters.push(["in", vs]);
    preds.push((r) => vs.includes(r[c]));
    return q;
  };
  q.then = (resolve: (v: unknown) => unknown) => {
    const rows = (db[table] ?? []).filter((r) => preds.every((p) => p(r)));
    const page = window ? rows.slice(window[0], Math.min(window[1] + 1, window[0] + MAX_ROWS)) : rows.slice(0, MAX_ROWS);
    return Promise.resolve({ data: page, error: null }).then(resolve);
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => fakeQuery(t) }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => fakeQuery(t, true) }) }));
vi.mock("@/lib/personnel/sick-notes-server", () => ({ employeePhotoHrefs: async () => new Map(), companyOrgIdsOf: async () => [] }));

import { employeesDashTiles, employeesFilterHref, employeesListRight, loadEmployeeRoster, rosterTags, summaryForLoc } from "./roster-view";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { DOCUMENT_EXPIRY_WARN_DAYS, documentStatus } from "@/lib/personnel/documents";
import { absentEmployeesInRange } from "@/lib/scheduling/absence";
import { addDays } from "@/lib/tourenplanung/week";

function sessionWith(modules: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u1",
    email: "u@x",
    profile: null,
    membership: {
      organization_id: "org-1",
      user_id: "u1",
      is_owner: false,
      is_active: true,
      module_access: modules,
    } as unknown as SessionContext["membership"],
    organization: { id: "org-1", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    supportExpiresAt: null,
    billing: null,
    company: null,
    depots: [],
    companies: [],
    scope: { all: false, eligible: false },
    ...extra,
  };
}

describe("rosterTags", () => {
  const onSick = new Set(["s"]);
  const onVacation = new Set(["v", "s"]);
  it("больничный важнее отпуска, иначе отпуск, иначе доступен", () => {
    expect(rosterTags("s", onSick, onVacation)).toEqual(["sick"]);
    expect(rosterTags("v", onSick, onVacation)).toEqual(["vacation"]);
    expect(rosterTags("a", onSick, onVacation)).toEqual(["available"]);
  });
});

describe("employeesListRight", () => {
  it("админ, только hr, только fleet — колонка есть", () => {
    expect(employeesListRight(sessionWith({ admin: "edit" }))).toBe(true);
    expect(employeesListRight(sessionWith({ hr: "edit" }))).toBe(true);
    expect(employeesListRight(sessionWith({ hr: "view" }))).toBe(true);
    expect(employeesListRight(sessionWith({ fleet: "view" }))).toBe(true);
  });
  it("только scheduling, только fuel — колонки нет", () => {
    expect(employeesListRight(sessionWith({ scheduling: "edit" }))).toBe(false);
    expect(employeesListRight(sessionWith({ fuel: "edit" }))).toBe(false);
    expect(employeesListRight(sessionWith({}))).toBe(false);
  });
});

// Фильтры по датам в загрузчике (T-4, 04.10) обязаны давать то же, что чистые
// функции на всём списке: сторож на фикстуре — предикат запроса против правила.
describe("loadEmployeeRoster — фильтры по датам совпадают с правилами", () => {
  const today = "2026-10-04";

  it("документы: expires_on ≤ today + 60 ⟺ documentStatus expired/expiring", () => {
    const dates = [null, "2026-01-01", "2026-10-03", today, "2026-12-03", "2026-12-04", "2027-05-01"];
    const cutoff = addDays(today, DOCUMENT_EXPIRY_WARN_DAYS);
    for (const d of dates) {
      const byQuery = d !== null && d <= cutoff;
      const st = documentStatus(d, today);
      expect(byQuery, String(d)).toBe(st === "expired" || st === "expiring");
    }
  });

  it("отсутствия: starts_on ≤ today и (ends_on ≥ today или без конца) ⟺ absentEmployeesInRange(today, today)", () => {
    const periods = [
      { employee_id: "past", starts_on: "2026-09-01", ends_on: "2026-10-03" },
      { employee_id: "ends-today", starts_on: "2026-09-30", ends_on: today },
      { employee_id: "starts-today", starts_on: today, ends_on: "2026-10-10" },
      { employee_id: "future", starts_on: "2026-10-05", ends_on: "2026-10-10" },
      { employee_id: "open", starts_on: "2026-09-20", ends_on: null },
      { employee_id: "open-future", starts_on: "2026-10-06", ends_on: null },
    ];
    const byQuery = periods.filter((p) => p.starts_on <= today && (p.ends_on === null || p.ends_on >= today));
    expect(absentEmployeesInRange(byQuery, today, today)).toEqual(absentEmployeesInRange(periods, today, today));
    expect([...absentEmployeesInRange(periods, today, today)].sort()).toEqual(["ends-today", "open", "starts-today"]);
  });
});

// Второй слой (M-1, 04.10): загрузчик сам отказывает без права на список —
// до первого запроса к базе.
describe("loadEmployeeRoster — без права на список", () => {
  it("сессия без права → Forbidden", async () => {
    await expect(loadEmployeeRoster(sessionWith({ scheduling: "edit" }))).rejects.toMatchObject({ name: "ActionError", digest: "Forbidden" });
  });
});

describe("employeesFilterHref — статус и локация", () => {
  it("статус держит локацию, локация держит статус; null снимает свою ось", () => {
    expect(employeesFilterHref({ status: null, loc: null }, { status: "sick" })).toBe("/employees?status=sick");
    expect(employeesFilterHref({ status: null, loc: "S" }, { status: "sick" })).toBe("/employees?status=sick&loc=S");
    expect(employeesFilterHref({ status: "sick", loc: null }, { loc: "S" })).toBe("/employees?status=sick&loc=S");
    expect(employeesFilterHref({ status: "sick", loc: "S" }, { status: null })).toBe("/employees?loc=S");
    expect(employeesFilterHref({ status: "sick", loc: null }, { status: null })).toBe("/employees");
  });
});

// Плитки дашборда «Сотрудники» на ПК: держат `?loc=` и считают по срезу локации —
// как плитки телефона и список под ними (они совпадают по построению).
describe("employeesDashTiles / summaryForLoc", () => {
  const cards = [
    { tags: ["available", "loc:H"], orgId: "H" },
    { tags: ["sick", "loc:H"], orgId: "H" },
    { tags: ["vacation", "loc:S"], orgId: "S" },
  ];
  const summary = [
    { n: 1, key: "available", cls: "text-success", status: "available" as const },
    { n: 1, key: "vacation", cls: "text-warning", status: "vacation" as const },
    { n: 1, key: "onSick", cls: "text-danger", status: "sick" as const },
  ];
  const label = (k: string) => k;

  it("без локации — как прежде: числа сводки, адреса без ?loc=", () => {
    const tiles = employeesDashTiles({ cards, summary }, { status: "sick", loc: null }, { label, total: "all" });
    expect(tiles.map((x) => [x.label, x.n, x.href, x.pressed])).toEqual([
      ["all", 3, "/employees", false],
      ["available", 1, "/employees?status=available", false],
      ["vacation", 1, "/employees?status=vacation", false],
      ["onSick", 1, "/employees", true],
    ]);
  });

  it("с локацией — числа её среза, ?loc= в каждом адресе (и у «всего»)", () => {
    const tiles = employeesDashTiles({ cards, summary }, { status: "sick", loc: "H" }, { label, total: "all" });
    expect(tiles.map((x) => [x.label, x.n, x.href, x.pressed])).toEqual([
      ["all", 2, "/employees?loc=H", false],
      ["available", 1, "/employees?status=available&loc=H", false],
      ["vacation", 0, "/employees?status=vacation&loc=H", false],
      ["onSick", 1, "/employees?loc=H", true],
    ]);
  });

  it("«всего» — первой, белым и нажата без фильтра; цвета статусов из сводки", () => {
    const tiles = employeesDashTiles({ cards, summary }, { status: null, loc: null }, { label, total: "all" });
    expect(tiles.map((x) => [x.label, x.pressed, x.tone])).toEqual([
      ["all", true, "text-foreground"],
      ["available", false, "text-success"],
      ["vacation", false, "text-warning"],
      ["onSick", false, "text-danger"],
    ]);
  });

  it("summaryForLoc: без локации — та же сводка, с локацией — пересчёт по тегам", () => {
    expect(summaryForLoc({ cards, summary }, null)).toBe(summary);
    expect(summaryForLoc({ cards, summary }, "S").map((x) => x.n)).toEqual([0, 1, 0]);
  });
});

// «Все локации» (07.10): общий список по депо, где есть право на кадры (или автопарк).
describe("loadEmployeeRoster — общий режим", () => {
  const person = (id: string, org: string, name: string, extra: Row = {}): Row => ({
    id,
    organization_id: org,
    full_name: name,
    employee_code: null,
    job_role: "driver",
    photo_path: null,
    archived_at: null,
    birth_date: null,
    employed_since: null,
    internship_started_on: null,
    employed_until: null,
    onboarding: { a: "2026-09-01" },
    ...extra,
  });
  const item = (org: string, key: string): Row => ({
    id: `${org}-${key}`,
    organization_id: org,
    key,
    title: key,
    sort_order: 0,
    is_active: true,
    is_default: true,
    item_group: "field",
    introduced_at: null,
  });
  const depots = [
    { id: "H", name: "", isHead: true, federal_state: null },
    { id: "S", name: "Süd", isHead: false, federal_state: null },
    { id: "N", name: "Nord", isHead: false, federal_state: null },
    { id: "W", name: "West", isHead: false, federal_state: null },
  ];
  const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
  const allSession = (extra: Partial<SessionContext> = {}) =>
    sessionWith(
      { hr: "edit", fleet: "edit", admin: "edit" },
      {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
        scope: {
          all: true,
          eligible: true,
          orgIds: ["H", "S", "N", "W"],
          // «Nord» — кадры без автопарка (рассинхрон для госномеров); «West» — без кадров.
          access: {
            H: access({ hr: "edit", fleet: "edit", admin: "edit" }),
            S: access({ hr: "view", fleet: "view" }),
            N: access({ hr: "edit" }),
            W: access({ fleet: "view" }),
          },
        },
        ...extra,
      },
    );

  beforeEach(() => {
    adminOrgFilters.length = 0;
    db.employees = [
      person("e1", "H", "Anna"),
      person("e2", "S", "Boris"),
      person("e3", "N", "Clara"),
      person("e4", "W", "Dora"),
    ];
    // Шаблон «Основной» — два пункта, у «Süd» — один: объединение дало бы Борису 50 %.
    db.onboarding_items = [item("H", "a"), item("H", "b"), item("S", "a"), item("N", "a")];
    db.onboarding_group_roles = [];
    db.employee_documents = [
      { employee_id: "e2", organization_id: "S", expires_on: "2020-01-01" },
    ];
    db.leaves = [];
    db.sick_leaves = [];
    db.tours = [];
    db.vehicles = [
      { plate_number: "B-HH 1", assigned_employee_id: "e1", organization_id: "H", is_archived: false },
      { plate_number: "B-SS 2", assigned_employee_id: "e2", organization_id: "S", is_archived: false },
      { plate_number: "B-NN 3", assigned_employee_id: "e3", organization_id: "N", is_archived: false },
    ];
  });

  it("люди всех депо с правом на кадры, каждый со своим orgId, тегом loc: и входом в депо", async () => {
    const r = await loadEmployeeRoster(allSession());
    expect(r.cards.map((c) => [c.key, c.orgId]).sort()).toEqual([
      ["e1", "H"],
      ["e2", "S"],
      ["e3", "N"],
    ]);
    const boris = r.cards.find((c) => c.key === "e2")!;
    expect(boris.tags).toContain("loc:S");
    expect(boris.haystack).toContain("süd");
    const html = renderToStaticMarkup(boris.node as ReactElement);
    expect(html).toContain(`href="/locations/open?org=S&amp;to=${encodeURIComponent("/employees/e2")}"`);
    expect(html).toContain("Süd");
  });

  it("онбординг — по шаблону депо сотрудника, а не по объединению", async () => {
    const r = await loadEmployeeRoster(allSession());
    // Анна (H): a из a+b — 50 %; Борис (S) и Клара (N): шаблон из одного a — 100 %.
    expect(r.obList.map((e) => [e.id, e.orgId])).toEqual([["e1", "H"]]);
    expect(r.docList.map((e) => [e.id, e.orgId])).toEqual([["e2", "S"]]);
  });

  it("«Внимание» в общем режиме — с подписью депо у человека, в обычном — без", async () => {
    const r = await loadEmployeeRoster(allSession());
    expect(r.docList).toEqual([{ id: "e2", full_name: "Boris", orgId: "S", location: "Süd" }]);
    expect(r.obList).toEqual([{ id: "e1", full_name: "Anna", orgId: "H", location: t(resolveLocale(null), "depotHead") }]);
    db.employee_documents = [{ employee_id: "e1", organization_id: "H", expires_on: "2020-01-01" }];
    const normal = await loadEmployeeRoster(
      sessionWith({ hr: "edit", admin: "edit" }, {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
      }),
    );
    expect(normal.docList).toEqual([{ id: "e1", full_name: "Anna", orgId: "H" }]);
    expect(normal.obList).toEqual([{ id: "e1", full_name: "Anna", orgId: "H" }]);
  });

  // I2 (08.10): сотрудники всех депо вместе с архивом — растут без потолка, а
  // одной выборкой PostgREST молча отдал бы первую тысячу (конец алфавита пропал бы).
  it("больше тысячи сотрудников — никто не теряется (страницами), в общем и в обычном режиме", async () => {
    const many = Array.from({ length: 1150 }, (_, i) =>
      person(`h${i}`, "H", `P${String(i).padStart(4, "0")}`, i % 3 === 0 ? { archived_at: "2025-01-01T00:00:00Z" } : {}),
    );
    db.employees = [...many, person("e2", "S", "Zoe")];
    const allMode = await loadEmployeeRoster(allSession());
    const keys = new Set(allMode.cards.map((c) => c.key));
    expect(keys.has("e2")).toBe(true);
    expect(keys.has("h1148")).toBe(true);
    expect(keys.size).toBe(many.filter((e) => !e.archived_at).length + 1);
    expect(allMode.archivedCards.some((c) => c.key === "h1149")).toBe(true);

    const normal = await loadEmployeeRoster(
      sessionWith({ hr: "edit", admin: "edit" }, {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
      }),
    );
    expect(normal.cards.some((c) => c.key === "h1148")).toBe(true);
  });

  it("госномера сервисным ключом — только депо с правом на автопарк", async () => {
    const r = await loadEmployeeRoster(allSession());
    expect(adminOrgFilters).toEqual([["in", ["H", "S"]]]);
    expect(r.cards.find((c) => c.key === "e2")?.haystack).toContain("b-ss 2");
    // «Nord»: кадры есть, автопарка нет — машину оттуда сервисный ключ не читает.
    expect(r.cards.find((c) => c.key === "e3")?.haystack).not.toContain("b-nn 3");
  });

  it("без права на автопарк нигде — сервисный ключ не читает ничего", async () => {
    const hrOnly = allSession({
      membership: {
        organization_id: "H",
        user_id: "u1",
        is_owner: false,
        is_active: true,
        module_access: { hr: "edit" },
      } as unknown as SessionContext["membership"],
      scope: {
        all: true,
        eligible: true,
        orgIds: ["H", "S"],
        access: { H: access({ hr: "edit" }), S: access({ hr: "view" }) },
      },
    });
    const r = await loadEmployeeRoster(hrOnly);
    expect(adminOrgFilters).toEqual([]);
    expect(r.cards.map((c) => c.key).sort()).toEqual(["e1", "e2"]);
  });

  it("чипы — депо с правом (и с нулём); депо без права — строкой; массового перевода нет", async () => {
    db.employees = db.employees.filter((e) => e.organization_id !== "N");
    const r = await loadEmployeeRoster(allSession({ isPlatformAdmin: true }));
    expect(r.locChips).toEqual([
      { id: "H", label: t(resolveLocale(null), "depotHead"), n: 1 },
      { id: "S", label: "Süd", n: 1 },
      { id: "N", label: "Nord", n: 0 },
    ]);
    expect(r.gaps).toEqual(["West"]);
    expect(r.bulk).toBeUndefined();
  });

  it("без права на кадры список идёт по автопарку", async () => {
    const fleetOnly = allSession({
      membership: {
        organization_id: "H",
        user_id: "u1",
        is_owner: false,
        is_active: true,
        module_access: { fleet: "view" },
      } as unknown as SessionContext["membership"],
      scope: {
        all: true,
        eligible: true,
        orgIds: ["H", "S", "N"],
        access: { H: access({ fleet: "view" }), S: access({ fleet: "view" }), N: access({ hr: "edit" }) },
      },
    });
    const r = await loadEmployeeRoster(fleetOnly);
    expect(r.cards.map((c) => c.key).sort()).toEqual(["e1", "e2"]);
    expect(r.gaps).toEqual(["Nord"]);
  });

  it("обычный режим — только активная локация, без loc:, чипов и строк; ссылка — карточка", async () => {
    const r = await loadEmployeeRoster(
      sessionWith({ hr: "edit", admin: "edit" }, {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
      }),
    );
    expect(r.cards.map((c) => [c.key, c.orgId])).toEqual([["e1", "H"]]);
    expect(r.cards[0].tags).toEqual(["available"]);
    expect(r.locChips).toEqual([]);
    expect(r.gaps).toEqual([]);
    expect(r.bulk?.currentId).toBe("H");
    expect(adminOrgFilters).toEqual([["in", ["H"]]]);
    const html = renderToStaticMarkup(r.cards[0].node as ReactElement);
    expect(html).toContain('href="/employees/e1"');
  });

  it("метку «увольняется» видит право на кадры при полной подписке; под read-only — «работает до»", async () => {
    db.employees = [person("e1", "H", "Anna", { employed_until: "2099-12-31", termination_type: "employer" })];
    const base = {
      organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
      depots,
    };
    const L = resolveLocale(null);
    const leaving = t(L, "empLeavingBadge").split("{")[0].trim();
    const worksUntil = t(L, "empWorksUntilBadge").split("{")[0].trim();
    const full = await loadEmployeeRoster(sessionWith({ hr: "edit" }, base));
    expect(renderToStaticMarkup(full.cards[0].node as ReactElement)).toContain(leaving);
    const ro = await loadEmployeeRoster(
      sessionWith({ hr: "edit" }, { ...base, billing: { accessLevel: "read_only" } as unknown as SessionContext["billing"] }),
    );
    const html = renderToStaticMarkup(ro.cards[0].node as ReactElement);
    expect(html).toContain(worksUntil);
    expect(html).not.toContain(leaving);
  });
});
