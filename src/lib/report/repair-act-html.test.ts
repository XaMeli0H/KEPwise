import { describe, expect, it } from "vitest";
import type { RepairDetail } from "@/lib/maintenance/query";
import { buildRepairActHtml, repairActFilename } from "./repair-act-html";

const part = (over: Record<string, unknown>) =>
  ({
    id: "p1",
    name: "Motoröl 5W-30",
    part_number: "OIL-5W30",
    source: "stock",
    supplier: "",
    quantity: 15,
    unit: "liter",
    unit_price: 7.35,
    price_known: true,
    removed_at: null,
    lineTotal: 110.25,
    ...over,
  }) as unknown as RepairDetail["parts"][number];

const detail = (over: Partial<RepairDetail> = {}): RepairDetail =>
  ({
    repair: {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "repair",
      cause: "breakdown",
      status: "done",
      description: "Kupplung <rutscht> bei Last",
      comment: "",
      occurred_on: "2026-10-11",
      odometer: 99200,
      finished_odometer: 99250,
      labor_cost: 120,
      service_name: "",
      invoice_number: "",
      under_warranty: false,
      work_warranty_until: "2027-10-11",
      counter_before: null,
      authorName: "Eval Bot",
    },
    parts: [part({})],
    events: [
      { id: "e1", from_stage: null, to_stage: "new", reason: "", created_at: "2026-10-09T08:00:00Z", actorName: "Finn" },
      { id: "e2", from_stage: "in_progress", to_stage: "done", reason: "", created_at: "2026-10-11T15:00:00Z", actorName: "Mia" },
    ],
    resets: [],
    vehicle: { plateNumber: "B-KEP 1016", make: "Mercedes-Benz", model: "Sprinter", year: 2021, locationLabel: "KEP Pilot" },
    partsCost: 110.25,
    total: 230.25,
    ...over,
  }) as unknown as RepairDetail;

const html = (d: RepairDetail, chrome = false) =>
  buildRepairActHtml(d, {
    locale: "ru",
    tz: "Europe/Berlin",
    companyName: "KEP Pilot GmbH",
    chrome: chrome ? { filename: "x.html", backHref: "/workshop/repairs/1" } : null,
  });

describe("акт ремонта", () => {
  it("несёт машину, работу, запчасти, итог и журнал; пользовательский текст экранирован", () => {
    const out = html(detail());
    expect(out).toContain("Акт ремонта");
    expect(out).toContain("B-KEP 1016");
    expect(out).toContain("Kupplung &lt;rutscht&gt; bei Last");
    expect(out).not.toContain("<rutscht>");
    expect(out).toContain("Motoröl 5W-30");
    expect(out).toContain("230,25 €");
    expect(out).toContain("Новый");
    expect(out).toContain("Mia");
  });

  it("убранная запчасть в акт не попадает; запчасть без цены названа и в сумму не входит", () => {
    const out = html(
      detail({
        parts: [
          part({}),
          part({ id: "p2", name: "Bremsscheiben vorn", removed_at: "2026-10-11T10:00:00Z" }),
          part({ id: "p3", name: "Dichtmasse", price_known: false, unit_price: 0, lineTotal: 0, unit: "pcs", quantity: 1 }),
        ],
      }),
    );
    expect(out).not.toContain("Bremsscheiben vorn");
    expect(out).toContain("Dichtmasse");
    expect(out).toContain("неизвестн");
  });

  it("без запчастей — так и сказано; кнопки «Поделиться» только в онлайн-просмотре", () => {
    expect(html(detail({ parts: [], partsCost: 0, total: 120 }))).toContain("Без запчастей.");
    expect(html(detail())).not.toContain("__share");
    expect(html(detail(), true)).toContain("__share");
  });

  it("имя файла — только ASCII", () => {
    expect(repairActFilename("B-KEP 1016", "2026-10-11")).toBe("kepwise-repair-B-KEP-1016-2026-10-11.html");
  });
});
