import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  photoErrorKey,
  validateCard,
  duplicateParcels,
  findSameComplaint,
  mergeExtractions,
  sameParcel,
  type BatchCardData,
} from "./batch";

const ok: BatchCardData = {
  parcelNumber: "123456789",
  occurredOn: "2026-07-07",
  type: "loss",
  description: "Empfänger reklamiert",
  value: 25,
  driverId: null,
  tourNumber: "6402",
  comment: "",
};

describe("validateCard", () => {
  it("принимает корректную карточку", () => {
    expect(validateCard(ok)).toEqual([]);
  });
  it("ловит пустое описание, кривую дату и отрицательную сумму", () => {
    expect(validateCard({ ...ok, description: "  " })).toContain("description");
    expect(validateCard({ ...ok, occurredOn: "07.07.2026" })).toContain("occurredOn");
    expect(validateCard({ ...ok, value: -1 })).toContain("value");
  });
  it("ловит тип вне enum", () => {
    expect(validateCard({ ...ok, type: "unknown" as never })).toContain("type");
  });
});

describe("sameParcel (номер с контрольной цифрой и без)", () => {
  it("совпадение с точностью до хвостовой контрольной цифры и пробелов", () => {
    expect(sameParcel("43015589868 6", "43015589868")).toBe(true); // Task Report vs Paketdaten
    expect(sameParcel("430155898686", "43015589868")).toBe(true);
    expect(sameParcel("43015589868", "43015589868")).toBe(true);
  });
  it("разные номера и слишком короткие не совпадают", () => {
    expect(sameParcel("43015589868", "43015589869")).toBe(false); // другая последняя цифра, длина равна
    expect(sameParcel("4301558", "43015589868")).toBe(false); // разница больше 1 цифры
    expect(sameParcel("", "43015589868")).toBe(false);
    expect(sameParcel("123", "1234")).toBe(false); // короткие — не рискуем
  });
});

describe("findSameComplaint (2 бумаги одной жалобы)", () => {
  const card = (id: string, parcel: string, weightKg?: number) => ({
    id,
    parcelNumber: parcel,
    weightKg,
  });
  it("находит партнёра по номеру посылки; вес совпадает или неизвестен", () => {
    const existing = [card("a", "43015589868", 17.4), card("b", "111222333")];
    expect(findSameComplaint(existing, card("x", "43015589868", 17.4))?.id).toBe("a");
    expect(findSameComplaint(existing, card("x", "43015589868"))?.id).toBe("a");
    // контрольная цифра на одной из бумаг не мешает склейке
    expect(findSameComplaint(existing, card("x", "430155898686", 17.4))?.id).toBe("a");
    expect(findSameComplaint(existing, card("x", "111222333", 5))?.id).toBe("b");
  });
  it("НЕ склеивает при разном весе или пустом/другом номере", () => {
    const existing = [card("a", "43015589868", 17.4)];
    expect(findSameComplaint(existing, card("x", "43015589868", 9.9))).toBeUndefined();
    expect(findSameComplaint(existing, card("x", ""))).toBeUndefined();
    expect(findSameComplaint(existing, card("x", "999"))).toBeUndefined();
  });
});

describe("mergeExtractions", () => {
  const taskReport = {
    data: {
      parcelNumber: "43015589868",
      occurredOn: "2026-07-02",
      type: "loss",
      description: "Empfänger reklamiert, Paket nicht erhalten — GEO prüfen",
      value: 0,
      driverId: null,
      comment: "Tour 6402",
    } as BatchCardData,
    missing: [] as string[],
  };
  const paketdaten = {
    data: {
      parcelNumber: "43015589868",
      occurredOn: "2026-07-09", // подставленное «сегодня» — даты на бумаге не было
      type: "other",
      description: "BusinessParcel, Zugestellt 25.06, BRO LOGISTIK",
      value: 120,
      driverId: "drv-1",
      comment: "Tour 6402",
    } as BatchCardData,
    missing: ["occurredOn", "value"],
  };

  it("недостающее берёт у партнёра: дата с Task Report, водитель и сумма с Paketdaten", () => {
    const m = mergeExtractions(paketdaten, taskReport);
    expect(m.data.occurredOn).toBe("2026-07-02"); // не подставленное «сегодня»
    expect(m.data.type).toBe("loss"); // конкретный тип побеждает other
    expect(m.data.driverId).toBe("drv-1");
    expect(m.data.value).toBe(120);
    expect(m.data.description).toContain("Empfänger reklamiert");
    expect(m.data.description).toContain("BusinessParcel");
    expect(m.data.comment).toBe("Tour 6402"); // дубль не задваивается
  });
  it("missing остаётся только если поле не прочиталось с ОБЕИХ бумаг", () => {
    const m = mergeExtractions(paketdaten, taskReport);
    expect(m.missing).toEqual([]);
    // value не читался у обеих → остаётся в missing (пересечение)
    const m2 = mergeExtractions(paketdaten, { ...taskReport, missing: ["value"] });
    expect(m2.missing).toEqual(["value"]);
  });
});

describe("duplicateParcels", () => {
  it("помечает совпадения внутри пачки и с базой, пустые номера не считает", () => {
    const cards = [
      { id: "a", parcelNumber: "111" },
      { id: "b", parcelNumber: "111" },
      { id: "c", parcelNumber: "222" },
      { id: "d", parcelNumber: "" },
      { id: "e", parcelNumber: "" },
    ];
    const dup = duplicateParcels(cards, new Set(["222"]));
    expect(dup).toEqual(new Set(["a", "b", "c"]));
  });
});

// L19 (27.09): ИИ, выключенный человеку, и ненастроенный ключ показывались как
// «Не распозналось» — человек жал «Повторить» без конца.
describe("photoErrorKey", () => {
  it("names the reason instead of «not recognized»", () => {
    expect(photoErrorKey("forbidden")).toBe("aiNoAccess");
    expect(photoErrorKey("not_configured")).toBe("aiUnavailable");
    expect(photoErrorKey("ai_limit_reached")).toBe("aiLimitReached");
    expect(photoErrorKey("provider_limit")).toBe("aiProviderLimit");
    expect(photoErrorKey("failed")).toBe("cbatchFail");
    expect(photoErrorKey(undefined)).toBe("cbatchFail");
  });
});

// C8 (ревью Batch A, 08.10): маршрут распознавания во «Все локации» отказывает
// кодом allLocPickToEdit — это «выбери локацию», а не «Не распозналось».
describe("photoErrorKey — «Все локации»", () => {
  it("allLocPickToEdit → текст «выбери локацию»", () => {
    expect(photoErrorKey("allLocPickToEdit")).toBe("allLocPickToEdit");
  });
  // Пакет показывает текст из словаря `labels`, который собирает страница: ключ,
  // которого там нет, дал бы пустую строку вместо причины.
  it("каждый ключ photoErrorKey передан пакету страницей", () => {
    const page = readFileSync("src/app/(app)/complaints/from-photos/page.tsx", "utf8");
    for (const code of ["ai_limit_reached", "provider_limit", "ai_disabled", "forbidden", "not_configured", "allLocPickToEdit", "x"]) {
      expect(page).toContain(`"${photoErrorKey(code)}"`);
    }
  });
});
