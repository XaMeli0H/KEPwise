import { describe, expect, it } from "vitest";
import {
  AUDIT_ASSIGNED_NOTE,
  assignableIds,
  findingWindow,
  holdersForPeriod,
  holdingSegments,
  inBatch,
  overlappingAssignments,
  overrideBatches,
  overrideNoteKey,
  overrideNoteText,
  rowsOfFinding,
  a9RowSets,
  segmentWindow,
  type FindingSubject,
  type HandoverRow,
  type OverrideRow,
} from "./finding-details";
import type { A9Kind } from "./a9-kind";

const h = (action: "issued" | "returned", employee: string | null, day: string, created = `${day}T08:00:00Z`): HandoverRow => ({
  action,
  employee_id: employee,
  occurred_on: day,
  created_at: created,
});

describe("держатели карты по журналу (B1)", () => {
  it("выдача → возврат → выдача другому: отрезки с днём следующей записи", () => {
    expect(holdingSegments([h("issued", "anna", "2026-08-01"), h("returned", "anna", "2026-08-31"), h("issued", "bob", "2026-09-18")])).toEqual([
      { employeeId: "anna", from: "2026-08-01", until: "2026-08-31" },
      { employeeId: "bob", from: "2026-09-18", until: null },
    ]);
  });

  it("порядок строк в ответе базы не важен, в один день побеждает созданная последней", () => {
    const segs = holdingSegments([
      h("issued", "bob", "2026-09-10", "2026-09-10T12:00:00Z"),
      h("issued", "anna", "2026-09-01"),
      h("issued", "anna", "2026-09-10", "2026-09-10T09:00:00Z"),
    ]);
    // Анна до 10.09, с 10.09 — Боб: в день передачи держатель тот, чья запись позже (решение 17).
    expect(segs).toEqual([
      { employeeId: "anna", from: "2026-09-01", until: "2026-09-10" },
      { employeeId: "bob", from: "2026-09-10", until: null },
    ]);
  });

  it("первая запись — возврат: карта была у него с начала журнала (как holderAt)", () => {
    expect(holdingSegments([h("returned", "anna", "2026-09-05")])).toEqual([{ employeeId: "anna", from: null, until: "2026-09-05" }]);
  });

  it("выдал и забрал в тот же день — держателя в этот день нет", () => {
    expect(holdingSegments([h("issued", "anna", "2026-09-05"), h("returned", "anna", "2026-09-05", "2026-09-05T18:00:00Z")])).toEqual([]);
  });

  it("повторная выдача тому же — один отрезок", () => {
    expect(holdingSegments([h("issued", "anna", "2026-09-01"), h("issued", "anna", "2026-09-05")])).toEqual([
      { employeeId: "anna", from: "2026-09-01", until: null },
    ]);
  });

  it("в период держатель был — только он, без «до» и «после»", () => {
    const segs = holdingSegments([h("issued", "anna", "2026-08-01"), h("returned", "anna", "2026-09-03")]);
    const r = holdersForPeriod(segs, "2026-09-01", "2026-09-15");
    expect(r.during.map((s) => s.employeeId)).toEqual(["anna"]);
    expect(r.before).toBeNull();
    expect(r.after).toBeNull();
  });

  it("день возврата в период не входит: вернул 01.09 — в 01–15.09 держателя нет", () => {
    const segs = holdingSegments([h("issued", "anna", "2026-08-01"), h("returned", "anna", "2026-09-01")]);
    expect(holdersForPeriod(segs, "2026-09-01", "2026-09-15").during).toEqual([]);
  });

  it("пусто в периоде — последний до и первый после, с датами", () => {
    const segs = holdingSegments([
      h("issued", "zoe", "2026-06-01"),
      h("returned", "zoe", "2026-07-01"),
      h("issued", "anna", "2026-08-01"),
      h("returned", "anna", "2026-08-31"),
      h("issued", "bob", "2026-09-18"),
      h("returned", "bob", "2026-09-25"),
      h("issued", "carl", "2026-10-01"),
    ]);
    const r = holdersForPeriod(segs, "2026-09-01", "2026-09-15");
    expect(r.during).toEqual([]);
    expect(r.before).toEqual({ employeeId: "anna", from: "2026-08-01", until: "2026-08-31" });
    expect(r.after).toEqual({ employeeId: "bob", from: "2026-09-18", until: "2026-09-25" });
  });

  it("пустой журнал — ни держателя, ни соседей", () => {
    expect(holdersForPeriod(holdingSegments([]), "2026-09-01", "2026-09-15")).toEqual({ during: [], before: null, after: null });
  });
});

describe("закрепления машин в окне", () => {
  const rows = [
    { employee_id: "anna", vehicle_id: "v1", assigned_at: "2026-08-01T06:00:00Z", released_at: "2026-09-10T06:00:00Z", start_known: true },
    { employee_id: "anna", vehicle_id: "v2", assigned_at: "2026-09-10T06:00:00Z", released_at: null, start_known: true },
    { employee_id: "bob", vehicle_id: "v3", assigned_at: "2026-10-01T06:00:00Z", released_at: null, start_known: false },
  ];

  it("обе машины, пересекающие окно, по порядку закрепления", () => {
    const w = segmentWindow({ from: null, until: null }, "Europe/Berlin", { from: "2026-09-01", to: "2026-09-15" });
    expect(overlappingAssignments(rows, { employeeId: "anna" }, w.fromAt, w.toAt).map((a) => a.vehicle_id)).toEqual(["v1", "v2"]);
  });

  it("start_known = false действует с начала времён", () => {
    const w = segmentWindow({ from: null, until: null }, "Europe/Berlin", { from: "2026-09-01", to: "2026-09-15" });
    expect(overlappingAssignments(rows, { vehicleId: "v3" }, w.fromAt, w.toAt).map((a) => a.employee_id)).toEqual(["bob"]);
  });

  it("конец закрепления не включается: снято ровно в начале окна — не его", () => {
    const w = segmentWindow({ from: null, until: null }, "UTC", { from: "2026-09-10", to: "2026-09-10" });
    const shifted = [{ ...rows[0], released_at: "2026-09-10T00:00:00Z" }];
    expect(overlappingAssignments(shifted, { employeeId: "anna" }, w.fromAt, w.toAt)).toEqual([]);
  });

  it("окно — полночь по поясу организации, а не по UTC", () => {
    const w = segmentWindow({ from: "2026-09-01", until: null }, "Europe/Berlin", { from: "2026-09-01", to: "2026-09-15" });
    expect(w.fromAt).toBe("2026-08-31T22:00:00.000Z");
    expect(w.toAt).toBe("2026-09-15T22:00:00.000Z");
  });
});

const finding = (over: Partial<FindingSubject>): FindingSubject => ({
  rule: "A9",
  subject_kind: "card_period",
  transaction_id: null,
  vehicle_id: null,
  card_id: null,
  period_from: "2026-09-01",
  period_to: "2026-09-15",
  details: { card: "7000 1234" },
  ...over,
});

const row = (over: Partial<OverrideRow>): OverrideRow => ({
  id: "t1",
  product: "diesel",
  card_id: null,
  card_number_raw: "70001234",
  vehicle_id: null,
  resolution: "no_card",
  occurred_local: "2026-09-05T10:00",
  vehicle_override_id: null,
  override_by: null,
  override_at: null,
  override_note: "",
  ...over,
});

describe("строки находки", () => {
  it("A9 (№625): старая находка без вида показывает и спокойные строки, с пометкой; действия — по всем", () => {
    const rows = [row({ id: "a" }), row({ id: "b", occurred_local: "2026-09-06T10:00" })];
    const kindOf = (r: { id: string }): A9Kind => (r.id === "a" ? "journal" : "flex");
    const sets = a9RowSets(finding({}), rows, kindOf);
    expect(sets.shown.map((r) => [r.id, r.a9Kind])).toEqual([["a", "journal"], ["b", "flex"]]);
    expect(sets.own.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("A9 (№625): у находки своего вида действия — только по своим строкам, а видно все", () => {
    const rows = [row({ id: "a" }), row({ id: "b", occurred_local: "2026-09-06T10:00" })];
    const kindOf = (r: { id: string }): A9Kind => (r.id === "a" ? "journal" : "real");
    const sets = a9RowSets(finding({ details: { card: "70001234", kind: "journal" } }), rows, kindOf);
    expect(sets.own.map((r) => r.id)).toEqual(["a"]);
    expect(sets.shown.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("A9: непривязанные строки карты по номеру из выписки плюс привязанные руками; обычные — нет", () => {
    const rows = [
      row({ id: "a" }),
      row({ id: "b", resolution: "override", vehicle_id: "v1" }),
      row({ id: "c", resolution: "resolved", vehicle_id: "v2" }),
      row({ id: "d", card_number_raw: "9999" }),
      row({ id: "e", occurred_local: "2026-09-16T00:10" }),
    ];
    expect(rowsOfFinding(finding({}), rows).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("A9: заправки AdBlue той же карты в замечание не входят — ни без привязки, ни привязанные руками (12.11)", () => {
    // Иначе «Указать машину» группы привязало бы и мочевину, которую аудит не проверяет.
    const rows = [
      row({ id: "a" }),
      row({ id: "b", product: "adblue" }),
      row({ id: "c", product: "adblue", resolution: "override", vehicle_id: "v1" }),
      row({ id: "d", product: "other" }),
    ];
    expect(rowsOfFinding(finding({}), rows).map((r) => r.id)).toEqual(["a", "d"]);
    // У других правил карты — все строки, как прежде: A8 считает свой продукт сам.
    const a8 = finding({ rule: "A8", period_from: "2026-09-05", period_to: "2026-09-05" });
    expect(rowsOfFinding(a8, rows).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("A8: все строки карты в этот день; карта узнаётся и по card_id", () => {
    const f = finding({ rule: "A8", card_id: "c1", period_from: "2026-09-05", period_to: "2026-09-05", details: { card: "x" } });
    const rows = [row({ id: "a", card_id: "c1", resolution: "resolved" }), row({ id: "b", card_id: "c1", occurred_local: "2026-09-06T08:00" })];
    expect(rowsOfFinding(f, rows).map((r) => r.id)).toEqual(["a"]);
  });

  it("по машине — строки машины в период; построчная — ровно её строка", () => {
    const rows = [row({ id: "a", vehicle_id: "v1" }), row({ id: "b", vehicle_id: "v2" })];
    expect(rowsOfFinding(finding({ rule: "N", subject_kind: "vehicle_period", vehicle_id: "v1" }), rows).map((r) => r.id)).toEqual(["a"]);
    expect(rowsOfFinding(finding({ rule: "A4", subject_kind: "transaction", transaction_id: "b" }), rows).map((r) => r.id)).toEqual(["b"]);
  });

  it("окно построчной находки — день заправки; без строки окна нет", () => {
    const f = finding({ subject_kind: "transaction", transaction_id: "x" });
    expect(findingWindow(f, "2026-09-05")).toEqual({ from: "2026-09-05", to: "2026-09-05" });
    expect(findingWindow(f)).toBeNull();
  });

  it("«Указать машину» предлагает только строки без машины", () => {
    expect(assignableIds([{ id: "a", vehicle_id: null }, { id: "b", vehicle_id: "v1" }])).toEqual(["a"]);
  });
});

describe("пачки «Указать машину» и отмена (решение прогулки 4)", () => {
  const at = "2026-10-06T10:00:00.123Z";
  const batchRow = (id: string, over: Partial<OverrideRow> = {}) =>
    row({
      id,
      resolution: "override",
      vehicle_id: "v1",
      vehicle_override_id: "v1",
      override_by: "u1",
      // База отдаёт тот же момент в своей записи — пачка обязана узнаваться.
      override_at: "2026-10-06T10:00:00.123+00:00",
      override_note: AUDIT_ASSIGNED_NOTE,
      ...over,
    });

  it("одно нажатие — одна пачка, даже если момент записан по-разному", () => {
    const batches = overrideBatches([batchRow("a"), batchRow("b", { override_at: at })]);
    expect(batches).toHaveLength(1);
    expect(batches[0].txIds).toEqual(["a", "b"]);
  });

  it("другой момент, автор, заметка или машина — другая пачка; свежая сверху", () => {
    const batches = overrideBatches([
      batchRow("a"),
      batchRow("b", { override_at: "2026-10-06T11:00:00Z" }),
      batchRow("c", { override_by: "u2" }),
      batchRow("d", { override_note: "своя" }),
      batchRow("e", { vehicle_override_id: "v9" }),
      row({ id: "f" }),
    ]);
    expect(batches).toHaveLength(5);
    expect(batches[0].txIds).toEqual(["b"]);
  });

  it("отмена узнаёт только строки своей пачки", () => {
    const b = { by: "u1", at, note: AUDIT_ASSIGNED_NOTE, vehicleId: "v1" };
    expect(inBatch(batchRow("a"), b)).toBe(true);
    expect(inBatch(batchRow("a", { override_at: "2026-10-06T10:00:01Z" }), b)).toBe(false);
    expect(inBatch(batchRow("a", { override_by: "u2" }), b)).toBe(false);
    expect(inBatch(batchRow("a", { override_note: "своя" }), b)).toBe(false);
    expect(inBatch(batchRow("a", { vehicle_override_id: "v2" }), b)).toBe(false);
    expect(inBatch(row({ id: "a" }), b)).toBe(false);
  });
});

describe("заметка ручной привязки на экране", () => {
  const t = (key: string) => (key === "fuelOverrideNoteAssigned" ? "Im Audit angegeben" : key);

  it("служебный ключ — подписью на языке экрана, своя заметка — как есть", () => {
    expect(overrideNoteKey(AUDIT_ASSIGNED_NOTE)).toBe("fuelOverrideNoteAssigned");
    expect(overrideNoteText(AUDIT_ASSIGNED_NOTE, t)).toBe("Im Audit angegeben");
    expect(overrideNoteKey("Fahrer hat getauscht")).toBeNull();
    expect(overrideNoteText("Fahrer hat getauscht", t)).toBe("Fahrer hat getauscht");
    expect(overrideNoteText(null, t)).toBe("");
  });
});

describe("overrideBatches: строка, поданная дважды", () => {
  it("считается в пачке один раз (две выборки одной страницы — 06.10 показывало «4» вместо «2»)", () => {
    const row = (id: string) => ({
      id, product: "diesel" as const, card_id: null, card_number_raw: "7008", vehicle_id: null, resolution: "override" as const, occurred_local: "2026-09-22T06:10",
      vehicle_override_id: "v1", override_by: "u1", override_at: "2026-10-06T15:34:14.568Z", override_note: "audit:assigned",
    });
    const batches = overrideBatches([row("a"), row("b"), row("a"), row("b")]);
    expect(batches).toHaveLength(1);
    expect(batches[0].txIds).toEqual(["a", "b"]);
  });
});

