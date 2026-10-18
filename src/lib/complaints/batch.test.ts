import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  photoErrorKey,
  validateCard,
  batchDuplicates,
  duplicateBlocksSave,
  toComplaintInput,
  cardFromExtraction,
  buildComplaintInput,
  findSameComplaint,
  mergeExtractions,
  sameParcel,
  type BatchCardData,
} from "./batch";

const ok: BatchCardData = {
  parcelNumber: "123456789",
  occurredOn: "2026-07-07",
  kind: "not_received",
  description: "Empfänger reklamiert",
  value: 25,
  driverId: null,
  tourNumber: "6402",
  comment: "",
  extra: {},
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
  it("номер посылки обязателен (не прочитался — человек вписывает)", () => {
    expect(validateCard({ ...ok, parcelNumber: " " })).toContain("parcelNumber");
  });
  it("ловит тип вне enum", () => {
    expect(validateCard({ ...ok, kind: "unknown" as never })).toContain("kind");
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
      kind: "not_received",
      description: "Empfänger reklamiert, Paket nicht erhalten — GEO prüfen",
      value: 0,
      driverId: null,
      tourNumber: "6402",
      comment: "Tour 6402",
      extra: { clientTaskNo: "TSK DE2000 0204344", clientFlags: { interview: true }, taskEvents: [{ code: "POD" }] },
    } as BatchCardData,
    missing: [] as string[],
  };
  const paketdaten = {
    data: {
      parcelNumber: "43015589868",
      occurredOn: "2026-07-09", // подставленное «сегодня» — даты на бумаге не было
      kind: "other",
      description: "BusinessParcel, Zugestellt 25.06, BRO LOGISTIK",
      value: 120,
      driverId: "drv-1",
      tourNumber: "",
      comment: "Tour 6402",
      extra: { deliveredAt: "2026-07-31T10:41", deliveredInfo: "Braun", clientFlags: { geo_match: true }, taskEvents: [] },
    } as BatchCardData,
    missing: ["occurredOn", "value"],
  };

  it("недостающее берёт у партнёра: дата с Task Report, водитель и сумма с Paketdaten", () => {
    const m = mergeExtractions(paketdaten, taskReport);
    expect(m.data.occurredOn).toBe("2026-07-02"); // не подставленное «сегодня»
    expect(m.data.kind).toBe("not_received"); // конкретный тип побеждает other
    expect(m.data.driverId).toBe("drv-1");
    expect(m.data.value).toBe(120);
    expect(m.data.description).toContain("Empfänger reklamiert");
    expect(m.data.description).toContain("BusinessParcel");
    expect(m.data.comment).toBe("Tour 6402"); // дубль не задваивается
  });
  it("слияние: данные обеих бумаг в extra, флаги складываются, пустые таблицы не затирают", () => {
    const m = mergeExtractions(paketdaten, taskReport);
    expect(m.data.tourNumber).toBe("6402");
    expect(m.data.extra.clientTaskNo).toBe("TSK DE2000 0204344");
    expect(m.data.extra.deliveredAt).toBe("2026-07-31T10:41");
    expect(m.data.extra.deliveredInfo).toBe("Braun");
    expect(m.data.extra.clientFlags).toEqual({ interview: true, geo_match: true });
    expect(m.data.extra.taskEvents).toEqual([{ code: "POD" }]);
  });
  it("missing остаётся только если поле не прочиталось с ОБЕИХ бумаг", () => {
    const m = mergeExtractions(paketdaten, taskReport);
    expect(m.missing).toEqual([]);
    // value не читался у обеих → остаётся в missing (пересечение)
    const m2 = mergeExtractions(paketdaten, { ...taskReport, missing: ["value"] });
    expect(m2.missing).toEqual(["value"]);
  });
});

describe("batchDuplicates", () => {
  const none = { tasks: new Set<string>(), parcels: new Set<string>() };
  it("дубль по номеру задачи (любые пробелы/регистр) важнее дубля по посылке", () => {
    const cards = [
      { id: "a", clientTaskNo: "TSK DE2000 0204344", parcelNumber: "481529158714" },
      { id: "b", clientTaskNo: "tskde2000 0204344", parcelNumber: "999" },
      { id: "c", clientTaskNo: "TSK DE2000 1", parcelNumber: "481529158710" }, // та же база посылки, что у a
    ];
    const d = batchDuplicates(cards, none);
    expect(d.get("a")).toBe("task");
    expect(d.get("b")).toBe("task");
    expect(d.get("c")).toBe("parcel");
  });
  it("посылка: контрольная цифра не мешает; пустые номера дублями не считаются", () => {
    const cards = [
      { id: "a", parcelNumber: "481529158714" },
      { id: "b", parcelNumber: "48152915871" },
      { id: "d", parcelNumber: "" },
      { id: "e", parcelNumber: "" },
    ];
    expect([...batchDuplicates(cards, none).keys()].sort()).toEqual(["a", "b"]);
  });
  it("посылка в пачке — дубль только при той же причине перевозчика (спек: посылка + причина)", () => {
    const d = batchDuplicates(
      [
        { id: "a", parcelNumber: "481529158714", carrierReason: "Nicht erhalten" },
        { id: "b", parcelNumber: "48152915871", carrierReason: "nicht erhalten " },
        { id: "c", parcelNumber: "481529158714", carrierReason: "Beschädigt" },
      ],
      none,
    );
    expect(d.get("a")).toBe("parcel");
    expect(d.get("b")).toBe("parcel");
    expect(d.has("c")).toBe(false);
  });
  it("записать нельзя только ту же задачу; посылка — предупреждение", () => {
    expect(duplicateBlocksSave("task")).toBe(true);
    expect(duplicateBlocksSave("parcel")).toBe(false);
    expect(duplicateBlocksSave(undefined)).toBe(false);
  });
  it("совпадение с базой по задаче и по посылке", () => {
    const d = batchDuplicates(
      [
        { id: "a", clientTaskNo: "TSK X 1", parcelNumber: "1" },
        { id: "b", parcelNumber: "481529158714" },
        { id: "c", parcelNumber: "222" },
      ],
      { tasks: new Set(["TSKX1"]), parcels: new Set(["48152915871"]) },
    );
    expect(d.get("a")).toBe("task");
    expect(d.get("b")).toBe("parcel");
    expect(d.has("c")).toBe(false);
  });
});

describe("toComplaintInput", () => {
  it("Task Report целиком: поля 1:1, тур и машина раздельно, тип по таблице причин", () => {
    const i = toComplaintInput(
      {
        parcelNumber: "481529158714",
        clientTaskNo: "TSK DE2000 0204344",
        clientTaskStatus: "in Bearbeitung",
        carrierCategory: "Service Qualität – Kundenbeschwerde",
        carrierReason: "Empfänger:in hat Paket nicht entgegengenommen, unklar wie es zur Zustellung kam",
        dueAt: "2026-09-10T08:53",
        tourNumber: "6472",
        clientVehicleNo: "6474",
        clientFlags: { interview: true },
        infoRaw: "Y (Befragung)",
        handwrittenNote: "Wo ist das PK?",
        taskEvents: [{ code: "POD Unstimmigkeit" }],
        deliveredAt: "2026-07-31T10:41",
        deliveredInfo: "Braun",
        deliveryAddress: "Max Muster, Hauptstr. 1, 12345 Berlin",
        driver: "Ion Popescu",
      },
      "2026-10-14",
    );
    expect(i).toMatchObject({
      parcelNumber: "481529158714",
      occurredOn: "2026-10-14",
      kind: "not_received",
      clientTaskNo: "TSK DE2000 0204344",
      documentDueAt: "2026-09-10T08:53",
      clientTourNo: "6472",
      clientVehicleNo: "6474",
      clientFlags: { interview: true },
      handwrittenNote: "Wo ist das PK?",
      deliveredAt: "2026-07-31T10:41",
      deliveredInfo: "Braun",
      clientDriverName: "Ion Popescu",
    });
  });
  it("kindSuggestion модели — только если таблица причин молчит; иначе other", () => {
    expect(toComplaintInput({ kindSuggestion: "damage" }, "2026-10-14").kind).toBe("damage");
    expect(toComplaintInput({}, "2026-10-14").kind).toBe("other");
  });
});

describe("cardFromExtraction + buildComplaintInput", () => {
  it("карточка хранит остальное в extra, запись собирается обратно без потерь", () => {
    const card = cardFromExtraction(
      { parcelNumber: "481529158714", clientTaskNo: "TSK A 1", tourNumber: "6472", clientVehicleNo: "6474", taskEvents: [{ code: "x" }] },
      "2026-10-14",
    );
    expect(card.tourNumber).toBe("6472");
    expect(card.extra.clientVehicleNo).toBe("6474");
    const input = buildComplaintInput({ ...card, driverId: "d1" }, ["p1.jpg"]);
    expect(input).toMatchObject({
      parcelNumber: "481529158714",
      clientTaskNo: "TSK A 1",
      clientTourNo: "6472",
      clientVehicleNo: "6474",
      driverId: "d1",
      sourcePhotoPaths: ["p1.jpg"],
      taskEvents: [{ code: "x" }],
    });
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
    expect(photoErrorKey("parcel_not_read")).toBe("cbatchNoParcel");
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
