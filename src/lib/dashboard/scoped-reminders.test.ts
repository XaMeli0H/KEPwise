import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("server-only", () => ({}));

const getRemindersMock = vi.fn();
vi.mock("@/lib/reminders/query", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/reminders/query")>();
  return { ...orig, getReminders: (...args: unknown[]) => getRemindersMock(...args) };
});

import type { Reminder } from "@/lib/reminders/query";
import type { SessionContext } from "@/types/database";
import type { AttentionGroup } from "./attention";
import { attentionModule, hrefOrgMap, mergeReminders, scopeAttentionLinks } from "./scoped-reminders";
import type { EmployeeRoster } from "@/lib/personnel/roster-view";
import { employeeAttentionGroups, fleetAttentionGroups, warmAttention } from "./attention-server";

const rem = (key: string, o: Partial<Reminder> = {}): Reminder => ({
  key,
  category: "task",
  title: key,
  detail: "",
  href: "/fleet",
  severity: "yellow",
  actionRequired: true,
  ...o,
});

describe("mergeReminders", () => {
  it("строка компании (Marktzugang) из двух депо — одна, побеждает первое депо", () => {
    const out = mergeReminders([
      { orgId: "H", reminders: [rem("ma-checks")] },
      { orgId: "S", reminders: [rem("ma-checks")] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "ma-checks", orgId: "H" });
  });

  it("сводные строки депо с одним ключом — НЕ дубли: обе остаются со своим депо", () => {
    const out = mergeReminders([
      { orgId: "H", reminders: [rem("vdoc-missing-reg", { detail: "2" }), rem("briefing-annual-overdue")] },
      { orgId: "S", reminders: [rem("vdoc-missing-reg", { detail: "5" }), rem("briefing-annual-overdue"), rem("vacation-balance-missing")] },
    ]);
    expect(out.map((r) => [r.key, r.orgId])).toEqual([
      ["vdoc-missing-reg", "H"],
      ["briefing-annual-overdue", "H"],
      ["vdoc-missing-reg", "S"],
      ["briefing-annual-overdue", "S"],
      ["vacation-balance-missing", "S"],
    ]);
  });

  it("inventory reminder appears once across depots", () => {
    // Инвентарь общий на фирму (240): каждое депо считает ту же строку по голове.
    const out = mergeReminders([
      { orgId: "H", reminders: [rem("inventory-min", { href: "/inventory?low=1" }), rem("inventory-open-c1")] },
      { orgId: "S", reminders: [rem("inventory-min", { href: "/inventory?low=1" }), rem("inventory-open-c1")] },
    ]);
    expect(out.map((r) => [r.key, r.orgId])).toEqual([
      ["inventory-min", "H"],
      ["inventory-open-c1", "H"],
    ]);
    // В карту «путь → депо» строка фирмы не идёт: своего депо у неё нет.
    expect(hrefOrgMap(out).has("/inventory")).toBe(false);
  });

  it("разные ключи сохраняются со своим депо", () => {
    const out = mergeReminders([
      { orgId: "H", reminders: [rem("task-1")] },
      { orgId: "S", reminders: [rem("task-2")] },
    ]);
    expect(out.map((r) => [r.key, r.orgId])).toEqual([
      ["task-1", "H"],
      ["task-2", "S"],
    ]);
  });
});

describe("hrefOrgMap", () => {
  it("ключ — путь без query и якоря", () => {
    const m = hrefOrgMap([{ ...rem("a", { href: "/employees/e1?tab=sick#x" }), orgId: "S" }]);
    expect(m.get("/employees/e1")).toBe("S");
  });

  it("путь у строк двух депо — ничей (→ «Выбери локацию»), строка компании — без депо", () => {
    const m = hrefOrgMap([
      { ...rem("vacation-balance-missing", { href: "/scheduling?tab=vac" }), orgId: "H" },
      { ...rem("vacation-balance-missing", { href: "/scheduling" }), orgId: "S" },
      { ...rem("ma-checks", { href: "/marktzugang" }), orgId: "H" },
    ]);
    expect(m.get("/scheduling")).toBeFalsy();
    expect(m.has("/marktzugang")).toBe(false);
    const [g] = scopeAttentionLinks(
      [{ id: "tasks", severity: "yellow", count: 1, label: "x", items: [{ label: "s", href: "/scheduling" }] }],
      m,
      (id) => id,
    );
    expect(g.items[0].href).toBe("/locations/pick?next=%2Fscheduling");
  });
});

describe("scopeAttentionLinks", () => {
  it("«Hauptstandort» без экрана выбора: заголовок и строка без депо ведут прямо в раздел", () => {
    const [g] = scopeAttentionLinks(
      [{ id: "tasks", severity: "yellow", count: 1, label: "x", href: "/scheduling", items: [{ label: "s", href: "/scheduling?tab=vac" }] }],
      new Map(),
      (id) => id,
      false,
    );
    expect(g.href).toBe("/scheduling");
    expect(g.items[0].href).toBe("/scheduling?tab=vac");
  });

  const depotName = (id: string) => ({ H: "Основная", S: "Süd" })[id] ?? id;
  const group = (o: Partial<AttentionGroup>): AttentionGroup => ({
    id: "inspection",
    severity: "yellow",
    count: 1,
    label: "Обходы",
    items: [],
    ...o,
  });

  it("карточка машины депо S — вход в депо, локация перед подписью", () => {
    const [g] = scopeAttentionLinks(
      [group({ items: [{ label: "B-1", href: "/fleet/v1", note: "HU 15.09" }] })],
      new Map([["/fleet/v1", "S"]]),
      depotName,
    );
    expect(g.items[0]).toEqual({ label: "B-1", href: "/locations/open?org=S&to=%2Ffleet%2Fv1", note: "Süd · HU 15.09" });
  });

  it("без подписи — только имя локации", () => {
    const [g] = scopeAttentionLinks(
      [group({ items: [{ label: "Ivan", href: "/employees/e1" }] })],
      new Map([["/employees/e1", "H"]]),
      depotName,
    );
    expect(g.items[0]).toEqual({ label: "Ivan", href: "/locations/open?org=H&to=%2Femployees%2Fe1", note: "Основная" });
  });

  it("ссылка с query ищется по пути, а в депо ведёт целиком", () => {
    const [g] = scopeAttentionLinks(
      [group({ items: [{ label: "Ivan", href: "/employees/e1?tab=sick" }] })],
      new Map([["/employees/e1", "S"]]),
      depotName,
    );
    expect(g.items[0].href).toBe("/locations/open?org=S&to=%2Femployees%2Fe1%3Ftab%3Dsick");
  });

  it("заголовок группы — «Выбери локацию»", () => {
    const [g] = scopeAttentionLinks([group({ href: "/inspection" })], new Map(), depotName);
    expect(g.href).toBe("/locations/pick?next=%2Finspection");
  });

  it("строка без депо в карте и путь раздела — «Выбери локацию», подпись не трогаем", () => {
    const [g] = scopeAttentionLinks(
      [
        group({
          items: [
            { label: "B-2", href: "/fleet/v2", note: "x" },
            { label: "Склад", href: "/workshop" },
          ],
        }),
      ],
      new Map(),
      depotName,
    );
    expect(g.items).toEqual([
      { label: "B-2", href: "/locations/pick?next=%2Ffleet%2Fv2", note: "x" },
      { label: "Склад", href: "/locations/pick?next=%2Fworkshop" },
    ]);
  });

  // IS1 (08.10): депо известно — вход в него по ЛЮБОМУ пути записи, не только машина/сотрудник.
  it("обход, полис, сводная по сотруднику с известным депо — вход в депо с подписью", () => {
    const [g] = scopeAttentionLinks(
      [
        group({
          items: [
            { label: "B-1", href: "/inspection/v1", note: "d" },
            { label: "B-2", href: "/insurance/p2" },
            { label: "Ivan", href: "/employees/e1?tab=docs" },
          ],
        }),
      ],
      new Map([["/inspection/v1", "S"], ["/insurance/p2", "H"], ["/employees/e1", "S"]]),
      depotName,
    );
    expect(g.items).toEqual([
      { label: "B-1", href: "/locations/open?org=S&to=%2Finspection%2Fv1", note: "Süd · d" },
      { label: "B-2", href: "/locations/open?org=H&to=%2Finsurance%2Fp2", note: "Основная" },
      { label: "Ivan", href: "/locations/open?org=S&to=%2Femployees%2Fe1%3Ftab%3Ddocs", note: "Süd" },
    ]);
  });

  it("адрес, открытый в общем режиме, — как есть (заголовок и строка), даже если депо известно", () => {
    const [g] = scopeAttentionLinks(
      [group({ href: "/fleet?stage=service", items: [{ label: "Все", href: "/employees", note: "n" }] })],
      new Map([["/employees", "S"]]),
      depotName,
    );
    expect(g.href).toBe("/fleet?stage=service");
    expect(g.items[0]).toEqual({ label: "Все", href: "/employees", note: "n" });
  });

  it("группа без ссылки остаётся без ссылки", () => {
    const [g] = scopeAttentionLinks([group({ href: undefined, summary: "s" })], new Map(), depotName);
    expect(g.href).toBeUndefined();
  });
});

// ── Сервер: обычный режим не тронут, общий — по всем депо ─────────────────────

const ACCESS_FLEET = { is_owner: false, module_access: { fleet: "view" } };
const baseSession = {
  userId: "u",
  isPlatformAdmin: false,
  observerMode: false,
  profile: { locale: "ru" },
  membership: { is_owner: false, module_access: { fleet: "view" } },
  organization: { id: "H", timezone: "Europe/Berlin", parent_id: null },
  company: { id: "H" },
  depots: [
    { id: "H", name: "", isHead: true, federal_state: null },
    { id: "S", name: "Süd", isHead: false, federal_state: null },
  ],
  billing: null,
};
const normalSession = { ...baseSession, scope: { all: false, eligible: true } } as unknown as SessionContext;
const allSession = {
  ...baseSession,
  scope: { all: true, eligible: true, orgIds: ["H", "S"], access: { H: ACCESS_FLEET, S: ACCESS_FLEET } },
} as unknown as SessionContext;

const inspectionRem = (key: string, vehicle: string) =>
  rem(key, { category: "inspection", title: `${vehicle} · Ford`, href: `/fleet/${vehicle}`, detail: "d" });

describe("attentionModule", () => {
  it("автопарк — fleet; сотрудники — hr при праве на кадры, иначе fleet", () => {
    expect(attentionModule(normalSession, "fleet")).toBe("fleet");
    expect(attentionModule(normalSession, "employees")).toBe("fleet");
    const hr = { ...baseSession, membership: { is_owner: false, module_access: { hr: "view" } } } as unknown as SessionContext;
    expect(attentionModule(hr, "employees")).toBe("hr");
  });
});

describe("fleetAttentionGroups", () => {
  beforeEach(() => getRemindersMock.mockReset());

  it("обычный режим: один вызов движка, ссылки как есть", async () => {
    getRemindersMock.mockResolvedValue([inspectionRem("inspection-v1", "v1")]);
    const groups = await fleetAttentionGroups(normalSession, []);
    expect(getRemindersMock).toHaveBeenCalledTimes(1);
    expect(getRemindersMock.mock.calls[0].slice(0, 3)).toEqual(["H", "Europe/Berlin", "H"]);
    const g = groups.find((x) => x.id === "inspection")!;
    expect(g.href).toBe("/inspection");
    expect(g.items[0].href).toBe("/fleet/v1");
    expect(g.items[0].note).toBe("d");
  });

  it("общий режим: каждое депо по разу, без дублей, ссылки в своё депо", async () => {
    getRemindersMock.mockImplementation(async (orgId: string) =>
      orgId === "H"
        ? [inspectionRem("inspection-v1", "v1"), rem("ma-checks", { category: "task", href: "/marktzugang" })]
        : [inspectionRem("inspection-v2", "v2"), rem("ma-checks", { category: "task", href: "/marktzugang" })],
    );
    const groups = await fleetAttentionGroups(allSession, [{ id: "v3", plate: "B-3", kmLeft: 100, orgId: "S" }]);
    expect(getRemindersMock).toHaveBeenCalledTimes(2);
    expect(getRemindersMock.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ["H", "Europe/Berlin", "H"],
      ["S", "Europe/Berlin", "H"],
    ]);
    const insp = groups.find((x) => x.id === "inspection")!;
    expect(insp.href).toBe("/locations/pick?next=%2Finspection");
    expect(insp.items.map((i) => [i.href, i.note])).toEqual([
      ["/locations/open?org=H&to=%2Ffleet%2Fv1", "Основная · d"],
      ["/locations/open?org=S&to=%2Ffleet%2Fv2", "Süd · d"],
    ]);
    const tasks = groups.find((x) => x.id === "tasks")!;
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0].href).toBe("/locations/pick?next=%2Fmarktzugang");
    // ТО по пробегу: строка автопарка со своим депо — тоже вход в депо.
    const service = groups.find((x) => x.id === "service")!;
    expect(service.items[0].href).toBe("/locations/open?org=S&to=%2Ffleet%2Fv3");
    // Заголовок «ТО» — /fleet (плитки «Сервис» с 20.10 нет): открыт в общем режиме, ведёт как есть (IS1).
    expect(service.href).toBe("/fleet");
  });

  it("общий режим: «нет Zulassung» H (2) и S (5) — в группе 7", async () => {
    getRemindersMock.mockImplementation(async (orgId: string) => [
      rem("vdoc-missing-reg", { category: "document", title: "Zulassung", detail: orgId === "H" ? "2" : "5", severity: "red" }),
    ]);
    const groups = await fleetAttentionGroups(allSession, []);
    const g = groups.find((x) => x.id === "missingReg")!;
    expect(g).toMatchObject({ count: 7, summary: "У 7 машин нет Zulassung" });
    expect(g.href).toBeUndefined();
  });

  it("прогрев в общем режиме зовёт движок с теми же аргументами, что группы", async () => {
    getRemindersMock.mockResolvedValue([]);
    await warmAttention(allSession, "fleet");
    const warm = getRemindersMock.mock.calls.map((c) => [...c]);
    getRemindersMock.mockClear();
    await fleetAttentionGroups(allSession, []);
    expect(getRemindersMock.mock.calls.map((c) => [...c])).toEqual(warm);
  });
});

describe("employeeAttentionGroups", () => {
  beforeEach(() => getRemindersMock.mockReset());

  const OWNER = { is_owner: true, module_access: {} };
  const ownerAll = {
    ...baseSession,
    membership: { is_owner: true, module_access: {} },
    scope: { all: true, eligible: true, orgIds: ["H", "S"], access: { H: OWNER, S: OWNER } },
  } as unknown as SessionContext;
  const roster = { docList: [], obList: [] } as unknown as EmployeeRoster;
  const briefing = (key: string) =>
    rem(key, { category: "briefing", href: "/compliance-management/briefings", severity: "red" });

  it("тема инструктажа только в депо S — не теряется; одна тема из двух депо — одна", async () => {
    getRemindersMock.mockImplementation(async (orgId: string) =>
      orgId === "H"
        ? [briefing("briefing-annual-overdue")]
        : [briefing("briefing-annual-overdue"), briefing("briefing-gdpr-never")],
    );
    const groups = await employeeAttentionGroups(ownerAll, roster);
    const g = groups.find((x) => x.id === "briefing")!;
    expect(g).toMatchObject({ count: 2, summary: "тем: 2" });
    expect(g.href).toBe("/locations/pick?next=%2Fcompliance-management%2Fbriefings");
  });
  it("документы и онбординг из списка ведут в депо сотрудника (orgId строк)", async () => {
    getRemindersMock.mockResolvedValue([]);
    const withRows = {
      docList: [{ id: "e2", full_name: "Boris", orgId: "S" }],
      obList: [{ id: "e1", full_name: "Anna", orgId: "H" }],
    } as unknown as EmployeeRoster;
    const groups = await employeeAttentionGroups(ownerAll, withRows);
    expect(groups.find((x) => x.id === "empDocs")?.items[0].href).toBe("/locations/open?org=S&to=%2Femployees%2Fe2");
    expect(groups.find((x) => x.id === "onboarding")?.items[0].href).toBe("/locations/open?org=H&to=%2Femployees%2Fe1");
  });
});
