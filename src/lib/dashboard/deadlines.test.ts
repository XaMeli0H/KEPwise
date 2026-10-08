import { describe, expect, it } from "vitest";
import { deadlineItems, deadlineMonths, groupByKind, mergeDots, type DeadlineItem, type DeadlinePolicyInput } from "./deadlines";

// Машины в шкале — номер и депо: в «Все локации» срок ведёт в локацию машины.
const vehicles = new Map([
  ["v1", { plate: "KW BL 43", orgId: "H" }],
  ["v2", { plate: "KW BL 75", orgId: "S" }],
]);
const today = "2026-10-05";
const base = { policies: [] as DeadlinePolicyInput[], fx: new Map<string, string>(), vehicles, today };

describe("deadlineItems", () => {
  it("истёкшая гарантия не идёт, будущая в окне — идёт", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "warranty", expires_on: "2024-01-01" },
        { vehicle_id: "v2", doc_type: "warranty", expires_on: "2026-11-20" },
      ],
    });
    expect(r.items.map((i) => i.vehicleId)).toEqual(["v2"]);
  });

  it("просроченный HU — overdue, вне окна — нет", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-09-30" },
        { vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2027-03-01" },
      ],
    });
    expect(r.items).toEqual([expect.objectContaining({ vehicleId: "v1", overdue: true, kind: "hu" })]);
  });

  it("граница окна: 31.12 идёт, 01.01 — нет", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "registration", expires_on: "2026-12-31" },
        { vehicle_id: "v2", doc_type: "registration", expires_on: "2027-01-01" },
      ],
    });
    expect(r.items.map((i) => i.vehicleId)).toEqual(["v1"]);
  });

  it("сегодняшний срок не просрочен", () => {
    const r = deadlineItems({ ...base, docs: [{ vehicle_id: "v1", doc_type: "leasing", expires_on: today }] });
    expect(r.items).toEqual([expect.objectContaining({ kind: "leasing", overdue: false })]);
  });

  it("прочие типы документов (other, accounting_control) на шкалу не идут", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "other", expires_on: "2026-10-20" },
        { vehicle_id: "v1", doc_type: "accounting_control", expires_on: "2026-10-20" },
      ],
    });
    expect(r.items).toEqual([]);
  });

  it("архивная машина не идёт", () => {
    const r = deadlineItems({
      ...base,
      docs: [{ vehicle_id: "v9", doc_type: "tuv_hu", expires_on: "2026-10-20" }],
      fx: new Map([["v9", "2026-10-31"]]),
    });
    expect(r.items).toEqual([]);
  });

  it("без права на полисы — пометка", () => {
    expect(deadlineItems({ ...base, docs: [], policies: null }).policiesHidden).toBe(true);
    expect(deadlineItems({ ...base, docs: [] }).policiesHidden).toBe(false);
  });

  it("полис: окончание и последний день расторжения — свои даты, активный только", () => {
    const active: DeadlinePolicyInput = {
      organization_id: "H",
      vehicle_id: "v1",
      expires_on: "2026-12-24",
      main_due_on: "2027-01-15", // −3 мес = 15.10
      notice_months: 3,
      status: "active",
    };
    const cancelled = { ...active, vehicle_id: "v2", status: "cancelled" as const };
    const r = deadlineItems({ ...base, docs: [], policies: [active, cancelled] });
    expect(r.items.map((i) => [i.kind, i.date, i.vehicleId])).toEqual(
      expect.arrayContaining([
        ["policyEnd", "2026-12-24", "v1"],
        ["policyNotice", "2026-10-15", "v1"],
      ]),
    );
    expect(r.items).toHaveLength(2);
  });

  it("огнетушитель: срок-месяц в окне идёт, просроченный — overdue", () => {
    const r = deadlineItems({
      ...base,
      docs: [],
      fx: new Map([
        ["v1", "2026-09-30"],
        ["v2", "2026-11-30"],
      ]),
    });
    expect(r.items.map((i) => [i.kind, i.vehicleId, i.overdue])).toEqual([
      ["extinguisher", "v1", true],
      ["extinguisher", "v2", false],
    ]);
  });

  it("третий месяц окна не пуст для полиса через 80 дней", () => {
    const policy: DeadlinePolicyInput = {
      organization_id: "H",
      vehicle_id: "v1",
      expires_on: "2026-12-24",
      main_due_on: null,
      notice_months: null,
      status: "active",
    };
    const r = deadlineItems({ ...base, docs: [], policies: [policy] });
    const dec = deadlineMonths(r.items, today).find((m) => m.month === "2026-12")!;
    expect(dec.items).toEqual([expect.objectContaining({ kind: "policyEnd", date: "2026-12-24" })]);
  });
});

describe("deadlineItems — локация срока («Все локации»)", () => {
  it("срок машины несёт депо машины, полис без машины — своё депо", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-10-20" },
        { vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2026-10-21" },
      ],
      fx: new Map([["v2", "2026-10-31"]]),
      policies: [
        { organization_id: "S", vehicle_id: null, insurer: "HUK", expires_on: "2026-11-30", main_due_on: null, notice_months: null, status: "active" },
        { organization_id: "S", vehicle_id: "v2", expires_on: "2026-11-15", main_due_on: null, notice_months: null, status: "active" },
      ],
    });
    expect(r.items.map((i) => [i.kind, i.vehicleId, i.orgId])).toEqual([
      ["hu", "v1", "H"],
      ["hu", "v2", "S"],
      ["extinguisher", "v2", "S"],
      ["policyEnd", "v2", "S"],
      ["policyEnd", null, "S"],
    ]);
  });
});

describe("deadlineMonths", () => {
  it("три месяца окна, просроченные — в начале первого, дальше по дате", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2026-10-20" },
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-10-10" },
        { vehicle_id: "v1", doc_type: "registration", expires_on: "2026-09-01" },
        { vehicle_id: "v2", doc_type: "leasing", expires_on: "2026-11-02" },
      ],
    });
    const months = deadlineMonths(r.items, today);
    expect(months.map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(months[0].items.map((i) => i.date)).toEqual(["2026-09-01", "2026-10-10", "2026-10-20"]);
    expect(months[0].items[0].overdue).toBe(true);
    expect(months[2].items).toEqual([]);
  });

  it("конец месяца: сегодня 30.11 → окно до 31.01, 01.02 — вне", () => {
    const r = deadlineItems({
      ...base,
      today: "2026-11-30",
      docs: [
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2027-01-31" },
        { vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2027-02-01" },
      ],
    });
    expect(r.items.map((i) => i.vehicleId)).toEqual(["v1"]);
    expect(deadlineMonths(r.items, "2026-11-30")[2]).toEqual({ month: "2027-01", items: [expect.objectContaining({ date: "2027-01-31" })] });
  });

  it("переход через год: окт–дек и ноя–янв", () => {
    expect(deadlineMonths([], "2026-11-30").map((m) => m.month)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("deadlineItems — продление документа", () => {
  it("старый просроченный HU вытеснен новым за окном: на шкале ничего", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-09-30" },
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2028-09-30" },
      ],
    });
    expect(r.items).toEqual([]);
  });

  it("новый срок в окне — одна строка с новой датой, не две", () => {
    const r = deadlineItems({
      ...base,
      docs: [
        { vehicle_id: "v1", doc_type: "registration", expires_on: "2026-08-01" },
        { vehicle_id: "v1", doc_type: "registration", expires_on: "2026-11-15" },
      ],
    });
    expect(r.items.map((i) => [i.date, i.overdue])).toEqual([["2026-11-15", false]]);
  });
});

describe("deadlineItems — истёкший активный полис", () => {
  it("окончание в прошлом — overdue в начале первого месяца; прошедшее расторжение — нет", () => {
    const expired: DeadlinePolicyInput = {
      organization_id: "H",
      vehicle_id: "v1",
      expires_on: "2026-08-31",
      main_due_on: "2026-08-31", // −3 мес = 31.05 — давно прошло
      notice_months: 3,
      status: "active",
    };
    const r = deadlineItems({ ...base, docs: [], policies: [expired] });
    expect(r.items).toEqual([expect.objectContaining({ kind: "policyEnd", date: "2026-08-31", vehicleId: "v1", overdue: true })]);
    const first = deadlineMonths(r.items, today)[0];
    expect(first.items[0]).toMatchObject({ kind: "policyEnd", overdue: true });
  });

  it("расторгнутый истёкший полис — не на шкале", () => {
    const r = deadlineItems({
      ...base,
      docs: [],
      policies: [{ organization_id: "H", vehicle_id: "v1", expires_on: "2026-08-31", main_due_on: null, notice_months: null, status: "cancelled" }],
    });
    expect(r.items).toEqual([]);
  });
});

describe("groupByKind", () => {
  const it_ = (date: string, kind: DeadlineItem["kind"], plate: string, overdue = false): DeadlineItem => ({ date, kind, vehicleId: plate, plate, orgId: "H", overdue });
  it("одна группа на вид, группы — по самой ранней дате, внутри — по дате; счёт просрочки", () => {
    const g = groupByKind([
      it_("2026-11-20", "hu", "C"),
      it_("2026-11-05", "registration", "Z"),
      it_("2026-11-02", "hu", "A", true),
      it_("2026-11-14", "hu", "B"),
    ]);
    expect(g.map((x) => x.kind)).toEqual(["hu", "registration"]);
    expect(g[0].items.map((x) => x.plate)).toEqual(["A", "B", "C"]);
    expect(g[0].overdue).toBe(1);
    expect(g[1].overdue).toBe(0);
  });
  it("пусто — пусто", () => {
    expect(groupByKind([])).toEqual([]);
  });
});

describe("mergeDots", () => {
  it("одна позиция — одна точка; налезающие сливаются в первую, красная — если любая красная", () => {
    expect(mergeDots([{ x: 50, red: false }, { x: 10, red: false }, { x: 10, red: true }, { x: 15, red: false }, { x: 30, red: false }], 12)).toEqual([
      { x: 10, red: true, n: 3 },
      { x: 30, red: false, n: 1 },
      { x: 50, red: false, n: 1 },
    ]);
  });
});
