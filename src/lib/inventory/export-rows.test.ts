import { describe, expect, it } from "vitest";
import {
  companyLocationIds, defaultFiscalYear, exportGroups, exportSections, lastCountByItem, latestCountState,
  type ExportCount, type ExportCountLine, type ExportItem, type ExportLocation,
} from "./export-rows";
import type { PlaceRow } from "./place-tree";

function item(over: Partial<ExportItem> & { id: string }): ExportItem {
  return {
    inventory_number: over.id.toUpperCase(),
    name: `Вещь ${over.id}`,
    kind: "piece",
    category: "it",
    manufacturer: null,
    model: null,
    serial_number: null,
    place_id: "room-1",
    place_label: "Zentrale · Büro",
    last_counted_on: null,
    purchased_on: null,
    unit_cost_net: null,
    supplier: null,
    invoice_number: null,
    quantity: 1,
    unit: "pcs",
    status: "active",
    disposed_on: null,
    disposal_reason: null,
    disposal_proceeds_net: null,
    ...over,
  };
}

const LOCS: ExportLocation[] = [
  { id: "loc-1", kind: "location", label: "Zentrale", included: true, countStatus: "closed" },
  { id: "loc-2", kind: "location", label: "Depot Süd", included: false, countStatus: null },
];

describe("defaultFiscalYear", () => {
  it("до 31.03 включительно — прошлый год, дальше — текущий", () => {
    expect(defaultFiscalYear("2027-01-01")).toBe(2026);
    expect(defaultFiscalYear("2027-03-31")).toBe(2026);
    expect(defaultFiscalYear("2027-04-01")).toBe(2027);
    expect(defaultFiscalYear("2027-12-31")).toBe(2027);
  });
});

describe("exportSections", () => {
  it("каждая вещь — в одном разделе ровно один раз", () => {
    const items = [
      item({ id: "a" }),
      item({ id: "m", status: "missing" }),
      item({ id: "d", status: "disposed", disposed_on: "2026-05-01", disposal_reason: "sold", disposal_proceeds_net: 40 }),
    ];
    const s = exportSections(items, [], 2026, LOCS);
    expect(s.active.map((r) => r.id)).toEqual(["a"]);
    expect(s.missing.map((r) => r.id)).toEqual(["m"]);
    expect(s.disposed.map((r) => r.id)).toEqual(["d"]);
  });

  it("списанная в Geschäftsjahr — только в disposed, пропавшая — только в missing", () => {
    const disposed = item({ id: "d", status: "disposed", disposed_on: "2026-02-10", disposal_reason: "scrapped" });
    const missing = item({ id: "m", status: "missing" });
    // Вещь пришла и в items, и в disposals — раздел всё равно один.
    const s = exportSections([missing, disposed], [disposed], 2026, LOCS);
    expect(s.active).toHaveLength(0);
    expect(s.missing.map((r) => r.id)).toEqual(["m"]);
    expect(s.disposed.map((r) => r.id)).toEqual(["d"]);
  });

  it("списанная в другом году не попадает никуда", () => {
    const old = item({ id: "o", status: "disposed", disposed_on: "2025-12-31", disposal_reason: "sold" });
    const later = item({ id: "l", status: "disposed", disposed_on: "2027-01-01", disposal_reason: "sold" });
    const inside = item({ id: "i", status: "disposed", disposed_on: "2026-01-01", disposal_reason: "sold" });
    const s = exportSections([], [old, later, inside], 2026, LOCS);
    expect(s.disposed.map((r) => r.id)).toEqual(["i"]);
    expect(s.active).toHaveLength(0);
    expect(s.missing).toHaveLength(0);
  });

  it("шапка перечисляет вошедшие и исключённые локации и статус пересчёта", () => {
    const s = exportSections([], [], 2026, LOCS);
    expect(s.header.fiscalYear).toBe(2026);
    expect(s.header.included.map((l) => l.id)).toEqual(["loc-1"]);
    expect(s.header.excluded.map((l) => l.id)).toEqual(["loc-2"]);
    expect(s.header.complete).toBe(false);
    expect(s.header.locations.find((l) => l.id === "loc-1")?.countStatus).toBe("closed");
  });

  it("все локации вошли — выгрузка полная", () => {
    const s = exportSections([], [], 2026, [LOCS[0]]);
    expect(s.header.complete).toBe(true);
    expect(s.header.excluded).toEqual([]);
  });

  it("Ort column uses full label", () => {
    const s = exportSections(
      [item({ id: "x", place_label: "Potsdam · Lager" }), item({ id: "y", place_label: "Garage" })],
      [],
      2026,
      LOCS,
    );
    expect(s.active.map((r) => r.placeLabel)).toEqual(["Potsdam · Lager", "Garage"]);
  });

  it("дата последнего пересчёта вещи переезжает в строку", () => {
    const s = exportSections([item({ id: "x", last_counted_on: "2026-12-31" })], [], 2026, LOCS);
    expect(s.active[0].lastCountedOn).toBe("2026-12-31");
  });

  it("цена — за единицу; значение строки = цена × количество; GWG только у штучных", () => {
    const s = exportSections(
      [
        item({ id: "p1", unit_cost_net: 300, quantity: 1 }),
        item({ id: "s1", kind: "stock", unit_cost_net: 1000, quantity: 3, unit: "box" }),
      ],
      [],
      2026,
      LOCS,
    );
    const p = s.active.find((r) => r.id === "p1")!;
    const st = s.active.find((r) => r.id === "s1")!;
    expect(p.unit_cost_net).toBe(300);
    expect(p.valueNet).toBe(300);
    expect(p.gwg).toBe("gwg");
    expect(st.unit_cost_net).toBe(1000);
    expect(st.valueNet).toBe(3000);
    expect(st.gwg).toBeNull();
  });

  it("итоги по разделам: позиции, сумма, без цены, выручка", () => {
    const s = exportSections(
      [
        item({ id: "a1", unit_cost_net: 19.99, quantity: 3 }),
        item({ id: "a2", unit_cost_net: 0.1, quantity: 1 }),
        item({ id: "a3" }),
        item({ id: "m1", status: "missing", unit_cost_net: 50 }),
        item({ id: "d1", status: "disposed", disposed_on: "2026-03-03", disposal_reason: "sold", unit_cost_net: 100, disposal_proceeds_net: 25.5 }),
        item({ id: "d2", status: "disposed", disposed_on: "2026-04-04", disposal_reason: "lost", unit_cost_net: 10, disposal_proceeds_net: null }),
      ],
      [],
      2026,
      LOCS,
    );
    expect(s.totals.active).toEqual({ rows: 3, valueNet: 60.07, withoutPrice: 1 });
    expect(s.totals.missing).toEqual({ rows: 1, valueNet: 50, withoutPrice: 0 });
    expect(s.totals.disposed).toEqual({ rows: 2, valueNet: 110, withoutPrice: 0, proceedsNet: 25.5 });
  });

  it("порядок — по номеру, числа сравниваются как числа", () => {
    const s = exportSections(
      [item({ id: "b", inventory_number: "INV-00010" }), item({ id: "a", inventory_number: "INV-00002" })],
      [],
      2026,
      LOCS,
    );
    expect(s.active.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("пустой реестр — пустые разделы и нулевые итоги, а не ошибка", () => {
    const s = exportSections([], [], 2026, []);
    expect(s.active).toEqual([]);
    expect(s.totals.active).toEqual({ rows: 0, valueNet: 0, withoutPrice: 0 });
    expect(s.header.complete).toBe(true);
  });
});

describe("слепой счёт: остаток вещей по количеству скрыт", () => {
  const stock = (id: string, over: Partial<ExportItem> = {}) =>
    item({ id, kind: "stock", unit: "box", quantity: 4, unit_cost_net: 10, ...over });

  it("количество и значение стираются, строка остаётся, в шапке флаг", () => {
    const s = exportSections([stock("s1", { quantityHidden: true }), stock("s2")], [], 2026, LOCS);
    const hidden = s.active.find((r) => r.id === "s1")!;
    const shown = s.active.find((r) => r.id === "s2")!;
    expect(hidden.quantity).toBeNull();
    expect(hidden.valueNet).toBeNull();
    expect(hidden.unit_cost_net).toBe(10); // цена за единицу — не остаток, остаётся
    expect(shown.quantity).toBe(4);
    expect(shown.valueNet).toBe(40);
    expect(s.header.quantityHidden).toBe(true);
  });

  it("скрытая строка не считается «без цены» и не входит в сумму", () => {
    const s = exportSections([stock("s1", { quantityHidden: true }), stock("s2")], [], 2026, LOCS);
    expect(s.totals.active).toEqual({ rows: 2, valueNet: 40, withoutPrice: 0 });
  });

  it("без скрытых — флаг false; штучная вещь не скрывается никогда", () => {
    expect(exportSections([stock("s1")], [], 2026, LOCS).header.quantityHidden).toBe(false);
    const piece = exportSections([item({ id: "p", quantityHidden: true })], [], 2026, LOCS);
    expect(piece.active[0].quantity).toBe(1);
    expect(piece.header.quantityHidden).toBe(false);
  });
});

describe("lastCountByItem", () => {
  // Старый пересчёт (до 240) — на депо, новый пересчёт фирмы — на голове.
  const counts: ExportCount[] = [
    { id: "old", organization_id: "depot", status: "closed", reference_date: "2025-12-31", closed_at: "2026-01-05T10:00:00Z", place_ids: null },
    { id: "new", organization_id: "head", status: "closed", reference_date: "2026-12-31", closed_at: "2027-01-04T10:00:00Z", place_ids: ["room-1"] },
    { id: "void", organization_id: "head", status: "annulled", reference_date: "2027-03-01", closed_at: null, place_ids: ["room-1"] },
    { id: "open", organization_id: "head", status: "counting", reference_date: "2027-06-30", closed_at: null, place_ids: ["room-1"] },
  ];

  it("last count from lines of old and new counts", () => {
    const lines: ExportCountLine[] = [
      { count_id: "old", item_id: "a", place_id: "room-1" },
      { count_id: "old", item_id: "b", place_id: "room-1" },
      { count_id: "new", item_id: "a", place_id: "room-1" },
      // Аннулированный и открытый пересчёт вещь не «пересчитали».
      { count_id: "void", item_id: "b", place_id: "room-1" },
      { count_id: "open", item_id: "b", place_id: "room-1" },
      { count_id: "new", item_id: null, place_id: "room-1" },
    ];
    const last = lastCountByItem(counts, lines);
    expect(last.get("a")).toBe("2026-12-31");
    expect(last.get("b")).toBe("2025-12-31");
    expect(last.has("c")).toBe(false);
  });
});

describe("exportGroups", () => {
  const place = (o: Partial<PlaceRow> & Pick<PlaceRow, "id" | "kind">): PlaceRow => ({
    name: null, note: null, archived_at: null, location_org_id: null, parent_place_id: null, ...o,
  });
  const locations = [
    { orgId: "head", label: "Zentrale" },
    { orgId: "potsdam", label: "Potsdam" },
  ];
  const rows = [
    place({ id: "loc-head", kind: "location", location_org_id: "head" }),
    place({ id: "room-1", kind: "room", name: "Büro", location_org_id: "head", parent_place_id: "loc-head" }),
    place({ id: "garage", kind: "shared", name: "Garage" }),
  ];

  it("место-локация без доступа — в шапке «ohne Zugriff», общие места — своей строкой", () => {
    const counts: ExportCount[] = [
      { id: "c1", organization_id: "head", status: "closed", reference_date: "2026-12-31", closed_at: null, place_ids: ["room-1"] },
    ];
    const lines: ExportCountLine[] = [{ count_id: "c1", item_id: "a", place_id: "room-1" }];
    expect(exportGroups(rows, locations, counts, lines)).toEqual([
      { id: "head", kind: "location", label: "Zentrale", included: true, countStatus: "closed", countedOn: "2026-12-31" },
      { id: "potsdam", kind: "location", label: "Potsdam", included: false, countStatus: null, countedOn: null },
      { id: "shared", kind: "shared", label: "", included: true, countStatus: null, countedOn: null },
    ]);
  });

  it("открытый пересчёт по месту группы важнее закрытого; без общих мест строки нет", () => {
    const counts: ExportCount[] = [
      { id: "c1", organization_id: "head", status: "closed", reference_date: "2026-12-31", closed_at: null, place_ids: ["room-1"] },
      { id: "c2", organization_id: "head", status: "review", reference_date: "2027-06-30", closed_at: null, place_ids: ["loc-head", "room-1"] },
    ];
    const groups = exportGroups(rows.filter((r) => r.kind !== "shared"), locations, counts, []);
    expect(groups.map((g) => [g.id, g.countStatus])).toEqual([
      ["head", "review"],
      ["potsdam", null],
    ]);
  });
});

describe("latestCountState", () => {
  it("нет пересчётов — null", () => {
    expect(latestCountState([])).toEqual({ status: null, countedOn: null });
    expect(latestCountState([{ status: "annulled", reference_date: "2026-01-01" }])).toEqual({ status: null, countedOn: null });
  });
  it("открытый важнее закрытого", () => {
    expect(
      latestCountState([
        { status: "closed", reference_date: "2026-12-31" },
        { status: "counting", reference_date: "2027-03-01" },
      ]),
    ).toEqual({ status: "counting", countedOn: null });
  });
  it("из закрытых — с самой поздней датой отчёта", () => {
    expect(
      latestCountState([
        { status: "closed", reference_date: "2025-12-31" },
        { status: "closed", reference_date: "2026-12-31" },
        { status: "annulled", reference_date: "2027-06-30" },
      ]),
    ).toEqual({ status: "closed", countedOn: "2026-12-31" });
  });
});

describe("companyLocationIds", () => {
  it("список локаций компании отдаётся без повторов", () => {
    expect(companyLocationIds(["a", "b", "a"], null, "a")).toEqual(["a", "b"]);
  });
  it("ошибка RPC — исключение, а не «только своя локация»", () => {
    expect(() => companyLocationIds(null, { message: "boom" }, "a")).toThrow(/boom/);
  });
  it("пустой ответ или ответ без своей организации — исключение", () => {
    expect(() => companyLocationIds([], null, "a")).toThrow();
    expect(() => companyLocationIds(null, null, "a")).toThrow();
    expect(() => companyLocationIds(["b"], null, "a")).toThrow();
  });
});
