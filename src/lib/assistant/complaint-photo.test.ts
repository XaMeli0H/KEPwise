import { describe, it, expect } from "vitest";
import { normalizeComplaintExtraction } from "./complaint-photo";

describe("normalizeComplaintExtraction", () => {
  it("пропускает валидные поля и режет длину", () => {
    const out = normalizeComplaintExtraction({
      parcelNumber: " 123456789 ",
      occurredOn: "2026-07-01",
      kindSuggestion: "damage",
      description: "x".repeat(600),
      value: 49.999,
      driver: "Ion Popescu",
    });
    expect(out.parcelNumber).toBe("123456789");
    expect(out.occurredOn).toBe("2026-07-01");
    expect(out.kindSuggestion).toBe("damage");
    expect(out.description).toHaveLength(500);
    expect(out.value).toBe(50);
    expect(out.driver).toBe("Ion Popescu");
  });

  it("мусор отбрасывает, не выдумывает", () => {
    const out = normalizeComplaintExtraction({
      occurredOn: "01.07.2026", // не ISO — мимо
      kindSuggestion: "explosion", // не из enum — мимо
      value: -5,
      parcelNumber: "",
    });
    expect(out).toEqual({});
  });

  it("не-объект — пустой результат", () => {
    expect(normalizeComplaintExtraction(null)).toEqual({});
    expect(normalizeComplaintExtraction("str")).toEqual({});
  });
});

describe("normalizeComplaintExtraction — Task Report и Paketdaten целиком", () => {
  it("номер посылки с контрольной цифрой — целиком, без пробелов", () => {
    expect(normalizeComplaintExtraction({ parcelNumber: "48152915871 4" }).parcelNumber).toBe("481529158714");
  });

  it("Fahrzeug-Nr и Tour-Nr раздельно", () => {
    const out = normalizeComplaintExtraction({ tourNumber: "6472", clientVehicleNo: "6474" });
    expect(out.tourNumber).toBe("6472");
    expect(out.clientVehicleNo).toBe("6474");
  });

  it("Zugestellt с бумаги -> местная минута", () => {
    expect(normalizeComplaintExtraction({ deliveredAt: "31.07.2026 10:41:46" }).deliveredAt).toBe("2026-07-31T10:41");
    expect(normalizeComplaintExtraction({ deliveredAt: "kein Datum" }).deliveredAt).toBeUndefined();
  });

  it("Fälligkeits-Datum -> dueAt, номер задачи без лишних пробелов", () => {
    const out = normalizeComplaintExtraction({ dueAt: "10.09.2026 08:53:52", clientTaskNo: "  TSK DE2000   0204344 " });
    expect(out.dueAt).toBe("2026-09-10T08:53");
    expect(out.clientTaskNo).toBe("TSK DE2000 0204344");
  });

  it("флаги берутся из текста Information", () => {
    const out = normalizeComplaintExtraction({
      infoRaw: "Y (Befragung) N (Ermahnung) Geodaten stimmen überein",
    });
    expect(out.clientFlags).toEqual({ interview: true, warning: false, geo_match: true });
  });

  it("«Geodaten stimmen nicht überein» не даёт geo_match", () => {
    const out = normalizeComplaintExtraction({ infoRaw: "Geodaten stimmen nicht überein" });
    expect(out.clientFlags?.geo_match).toBeUndefined();
  });

  it("флаги от модели, если в тексте их нет", () => {
    const out = normalizeComplaintExtraction({ infoRaw: "x", flags: { warning: true, geoMatch: false } });
    expect(out.clientFlags).toEqual({ warning: true, geo_match: false });
  });

  it("мусорные таблицы событий -> []", () => {
    expect(normalizeComplaintExtraction({ taskEvents: "oops", parcelEvents: { a: 1 } })).toMatchObject({
      taskEvents: [],
      parcelEvents: [],
    });
  });

  it("строки событий: нужные поля, дата локальная, пустое и чужое отброшено", () => {
    const out = normalizeComplaintExtraction({
      taskEvents: [
        {
          at: "07.09.2026 08:53",
          location: "DE2000",
          event_no: "808.229",
          code: "POD Unstimmigkeit",
          cause: "(NoV) Unterschrift unbekannt – PK fehlt",
          evil: "x",
        },
        {},
        "str",
      ],
    });
    expect(out.taskEvents).toEqual([
      {
        at: "2026-09-07T08:53",
        location: "DE2000",
        event_no: "808.229",
        code: "POD Unstimmigkeit",
        cause: "(NoV) Unterschrift unbekannt – PK fehlt",
      },
    ]);
  });

  it("длинные строки обрезаются", () => {
    const out = normalizeComplaintExtraction({
      infoRaw: "i".repeat(5000),
      handwrittenNote: "h".repeat(900),
      deliveryAddress: "a".repeat(900),
      carrierReason: "r".repeat(900),
      taskEvents: [{ info: "z".repeat(900) }],
    });
    expect(out.infoRaw).toHaveLength(2000);
    expect(out.handwrittenNote).toHaveLength(500);
    expect(out.deliveryAddress).toHaveLength(300);
    expect(out.carrierReason).toHaveLength(300);
    expect(out.taskEvents?.[0].info).toHaveLength(300);
  });

  it("Abholung-субподрядчик не наш: бумага может дать только имя Zustellung", () => {
    expect(normalizeComplaintExtraction({ subcontractorName: " BRO LOGISTIK GmbH " }).subcontractorName).toBe(
      "BRO LOGISTIK GmbH",
    );
  });
});
