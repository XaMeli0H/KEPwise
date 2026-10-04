// Правила отбора плиток ключевых цифр машины (задача 6b): чистая функция без
// i18n — отдаёт ключи подписей, страница переводит.
import { describe, expect, it } from "vitest";
import { formatKm, nearestVehicleDoc, SERVICE_DANGER_KM, SERVICE_WARN_KM, serviceTone, vehicleKeyTiles } from "./key-tiles";

const today = "2026-10-03";
const base = { odometer: 81200, untilServiceKm: 11500, docs: [], today, locale: "ru" as const };

describe("vehicleKeyTiles", () => {
  it("пробег и «до ТО» — те же строки, что у фактов (formatKm)", () => {
    const tiles = vehicleKeyTiles(base);
    expect(tiles).toEqual([
      { labelKey: "odometer", value: formatKm(81200, "ru") },
      { labelKey: "untilService", value: formatKm(11500, "ru") },
    ]);
    expect(formatKm(1000000, "ru")).toBe(`${(1000000).toLocaleString("ru")} km`);
    expect(formatKm(1000000, "de")).toBe("1.000.000 km");
  });

  it("пробег 0 — плитки нет (не «0 km»); «до ТО» null — плитки нет", () => {
    expect(vehicleKeyTiles({ ...base, odometer: 0, untilServiceKm: null })).toEqual([]);
    expect(vehicleKeyTiles({ ...base, odometer: -5, untilServiceKm: null })).toEqual([]);
  });

  it("«до ТО»: красное от 500 включительно и в минусе, жёлтое до 2000, выше — без тона (T-2)", () => {
    expect(SERVICE_WARN_KM).toBe(2000);
    expect(SERVICE_DANGER_KM).toBe(500);
    expect(serviceTone(500)).toBe("danger");
    expect(serviceTone(-300)).toBe("danger");
    expect(serviceTone(501)).toBe("warning");
    expect(serviceTone(2000)).toBe("warning");
    expect(serviceTone(2001)).toBeUndefined();
    expect(vehicleKeyTiles({ ...base, untilServiceKm: 2000 })[1]).toMatchObject({ tone: "warning" });
    expect(vehicleKeyTiles({ ...base, untilServiceKm: -907300 })[1]).toMatchObject({ tone: "danger", value: formatKm(-907300, "ru") });
    expect(vehicleKeyTiles({ ...base, untilServiceKm: 2001 })[1].tone).toBeUndefined();
  });

  it("ближайший документ — минимум по expires_on, документы без срока не считаются", () => {
    const tiles = vehicleKeyTiles({
      ...base,
      docs: [
        { doc_type: "registration", expires_on: null },
        { doc_type: "warranty", expires_on: "2027-05-01" },
        { doc_type: "tuv_hu", expires_on: "2026-10-17" },
        { doc_type: "other", expires_on: "2028-01-01" },
      ],
    });
    expect(tiles).toHaveLength(3);
    expect(tiles[2]).toEqual({ labelKey: "vdocTuvHu", value: "17.10.2026", subKey: "docExpiring", tone: "warning" });
  });

  it("только документы без срока — плитки документа нет", () => {
    expect(vehicleKeyTiles({ ...base, docs: [{ doc_type: "registration", expires_on: null }] })).toHaveLength(2);
  });

  it("тон по documentStatus: истёк → danger, скоро → warning, действителен → без тона; подпись состояния — та же, что у бейджа", () => {
    const one = (expires_on: string) =>
      vehicleKeyTiles({ ...base, docs: [{ doc_type: "insurance", expires_on }] })[2];
    expect(one("2026-09-13")).toEqual({ labelKey: "vdocInsurance", value: "13.09.2026", subKey: "docExpired", tone: "danger" });
    expect(one("2026-11-30")).toEqual({ labelKey: "vdocInsurance", value: "30.11.2026", subKey: "docExpiring", tone: "warning" });
    expect(one("2027-08-24")).toEqual({ labelKey: "vdocInsurance", value: "24.08.2027", subKey: "docValid", tone: undefined });
    // Срок сегодня — ещё действует, «скоро истекает».
    expect(one(today)).toMatchObject({ subKey: "docExpiring", tone: "warning" });
  });

  it("истёкшая гарантия не держит плитку: HU через 14 дней → HU жёлтым (R23)", () => {
    const tiles = vehicleKeyTiles({
      ...base,
      docs: [
        { doc_type: "warranty", expires_on: "2020-03-01" },
        { doc_type: "tuv_hu", expires_on: "2026-10-17" },
      ],
    });
    expect(tiles[2]).toEqual({ labelKey: "vdocTuvHu", value: "17.10.2026", subKey: "docExpiring", tone: "warning" });
  });

  it("у одного типа считается последний срок: HU 2024 + HU 2028 → 2028 без тона", () => {
    const tiles = vehicleKeyTiles({
      ...base,
      docs: [
        { doc_type: "tuv_hu", expires_on: "2024-05-01" },
        { doc_type: "tuv_hu", expires_on: "2028-05-01" },
      ],
    });
    expect(tiles[2]).toEqual({ labelKey: "vdocTuvHu", value: "01.05.2028", subKey: "docValid", tone: undefined });
  });

  it("только истёкшая гарантия/пакет — плитки документа нет; `other` — каждый сам по себе", () => {
    expect(
      vehicleKeyTiles({
        ...base,
        docs: [
          { doc_type: "warranty", expires_on: "2020-03-01" },
          { doc_type: "maintenance_package", expires_on: "2025-01-01" },
        ],
      }),
    ).toHaveLength(2);
    expect(
      nearestVehicleDoc(
        [
          { doc_type: "other", expires_on: "2026-01-01" },
          { doc_type: "other", expires_on: "2029-01-01" },
        ],
        today,
      ),
    ).toEqual({ doc_type: "other", expires_on: "2026-01-01" });
    // Действующая гарантия остаётся кандидатом.
    expect(nearestVehicleDoc([{ doc_type: "warranty", expires_on: "2027-01-01" }], today)?.doc_type).toBe("warranty");
  });

  it("неизвестный тип документа — подпись «другой документ»", () => {
    expect(vehicleKeyTiles({ ...base, docs: [{ doc_type: "mystery", expires_on: "2027-01-01" }] })[2].labelKey).toBe("otherDoc");
  });

  it("ничего нет → пустой список", () => {
    expect(vehicleKeyTiles({ odometer: 0, untilServiceKm: null, docs: [], today, locale: "de" })).toEqual([]);
  });
});
