import { describe, expect, it } from "vitest";
import type { WarenschadenClaim } from "@/types/database";
import { groupEmployeeSummary, keepOwnRefs, toListItem } from "./query";

const base = {
  id: "c1",
  status: "open",
  search_due_at: "2026-10-30T21:59:59.000Z",
  driver_id: "d1",
  complaint_id: null,
  received_on: "2026-10-26",
  amount_eur: 100,
  company_eur: null,
  driver_eur: null,
} as unknown as WarenschadenClaim;

const ctx = { today: "2026-10-27", holidays: new Map(), timeZone: "Europe/Berlin" };

describe("toListItem", () => {
  it("водитель без имени или без id — пустое имя", () => {
    expect(toListItem({ ...base, driver_id: null }, new Map(), ctx).driverName).toBe("");
    expect(toListItem(base, new Map(), ctx).driverName).toBe("");
    expect(toListItem(base, new Map([["d1", "Иван"]]), ctx).driverName).toBe("Иван");
  });

  it("open со сроком впереди — тон ok, ожидаемое — none", () => {
    expect(toListItem(base, new Map(), ctx).search.tone).toBe("ok");
    expect(toListItem({ ...base, status: "expected", search_due_at: null }, new Map(), ctx).search.tone).toBe("none");
  });

  it("ссылка на жалобу: найдена — отдаём, нет (другое депо) — null", () => {
    const row = { ...base, complaint_id: "k1" };
    const refs = new Map([["k1", { id: "k1", client_task_no: "T1" }]]);
    expect(toListItem(row, new Map(), ctx, refs).complaintRef).toEqual({ id: "k1", client_task_no: "T1" });
    expect(toListItem(row, new Map(), ctx, new Map()).complaintRef).toBeNull();
    expect(toListItem(base, new Map(), ctx, refs).complaintRef).toBeNull();
  });
});

describe("groupEmployeeSummary", () => {
  it("группирует по месяцу, месяцы по убыванию, ожидаемое без даты — отдельно в конце", () => {
    const rows = [
      { id: "a", received_on: "2026-09-02", amount_eur: 50.1, company_eur: 50.1, driver_eur: 0, organization_id: "o1" },
      { id: "b", received_on: "2026-10-05", amount_eur: 10, company_eur: null, driver_eur: null, organization_id: "o1" },
      { id: "c", received_on: "2026-09-20", amount_eur: 20.2, company_eur: 10, driver_eur: 10.2, organization_id: "o2" },
      { id: "d", received_on: null, amount_eur: null, company_eur: null, driver_eur: null, organization_id: "o1" },
    ] as unknown as WarenschadenClaim[];
    const out = groupEmployeeSummary(rows);
    expect(out.map((g) => g.month)).toEqual(["2026-10", "2026-09", null]);
    expect(out[1]).toEqual({
      month: "2026-09",
      count: 2,
      amount: 70.3,
      company: 60.1,
      driver: 10.2,
      ids: ["a", "c"],
      claims: [
        { id: "a", received_on: "2026-09-02", amount: 50.1, organization_id: "o1" },
        { id: "c", received_on: "2026-09-20", amount: 20.2, organization_id: "o2" },
      ],
    });
    expect(out[2]).toMatchObject({ count: 1, amount: 0, ids: ["d"], claims: [{ id: "d", received_on: null, amount: null }] });
  });

  it("пусто — пусто", () => {
    expect(groupEmployeeSummary([])).toEqual([]);
  });
});

describe("keepOwnRefs", () => {
  it("чужая organization_id отсекается", () => {
    const rows = [
      { id: "a", client_task_no: "1", organization_id: "o1" },
      { id: "b", client_task_no: "2", organization_id: "o2" },
    ];
    const out = keepOwnRefs(rows, ["o1"]);
    expect([...out.keys()]).toEqual(["a"]);
    expect(out.get("a")).toEqual({ id: "a", client_task_no: "1" });
  });
});
