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
import { fleetAttentionGroups, warmAttention } from "./attention-server";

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
  it("строка компании из двух депо — одна, побеждает первое депо", () => {
    const out = mergeReminders([
      { orgId: "H", reminders: [rem("ma:company")] },
      { orgId: "S", reminders: [rem("ma:company")] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "ma:company", orgId: "H" });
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
});

describe("scopeAttentionLinks", () => {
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
            { label: "Склад", href: "/inventory" },
          ],
        }),
      ],
      new Map(),
      depotName,
    );
    expect(g.items).toEqual([
      { label: "B-2", href: "/locations/pick?next=%2Ffleet%2Fv2", note: "x" },
      { label: "Склад", href: "/locations/pick?next=%2Finventory" },
    ]);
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
        ? [inspectionRem("inspection-v1", "v1"), rem("ma:company", { category: "task", href: "/marktzugang" })]
        : [inspectionRem("inspection-v2", "v2"), rem("ma:company", { category: "task", href: "/marktzugang" })],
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
    expect(service.href).toBe("/locations/pick?next=%2Ffleet%3Fstage%3Dservice");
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
