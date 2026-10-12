// Трекеры фирмы (этап 6): IMEI как у Telematic, госномер к единому виду,
// разбор списка машин, причины отказа словами, подсказка номеров.
import { describe, expect, it, vi } from "vitest";
import {
  listAfterWrite,
  cleanPassport,
  freePlateSuggestions,
  limitFromDetail,
  normalizeBrand,
  normalizeImei,
  normalizePlate,
  parseFirmTracker,
  parseFirmVehicles,
  plateHintKey,
  plateTakenBy,
  trackerReasonKey,
} from "./kepgeo-trackers";
import { messages } from "@/lib/i18n/messages";

describe("normalizeImei — как normalized_imei в Telematic", () => {
  it("принимает ровно 15 цифр, края обрезает", () => {
    expect(normalizeImei("356307049900077")).toBe("356307049900077");
    expect(normalizeImei("  356307049900077\n")).toBe("356307049900077");
  });
  it("отклоняет короткий, длинный, с буквами и с пробелом внутри", () => {
    expect(normalizeImei("12")).toBeNull();
    expect(normalizeImei("3563070499000771")).toBeNull();
    expect(normalizeImei("35630704990007a")).toBeNull();
    expect(normalizeImei("356307 049900077")).toBeNull();
    expect(normalizeImei("")).toBeNull();
    expect(normalizeImei(null)).toBeNull();
  });
});

describe("normalizePlate — как _clean_plate", () => {
  it("схлопывает пробелы и поднимает регистр", () => {
    expect(normalizePlate("  b-kep   7777 ")).toBe("B-KEP 7777");
    expect(normalizePlate("")).toBe("");
    expect(normalizePlate(undefined)).toBe("");
  });
});

describe("normalizeBrand", () => {
  it("пусто — пусто, известная марка — id, чужое слово — null", () => {
    expect(normalizeBrand("")).toBe("");
    expect(normalizeBrand(" Mercedes ")).toBe("mercedes");
    expect(normalizeBrand("lada")).toBeNull();
  });
});

describe("parseFirmVehicles", () => {
  it("разбирает машины и беды, мусор пропускает", () => {
    const r = parseFirmVehicles({
      vehicles: [
        { id: "veh_1", plate: "B-KEP 1011", name: "SIM-01", trackerId: "356307040000001", trackerModel: "FMC150", brand: "man", vehicleModel: "TGE" },
        { plate: "без id" },
        null,
      ],
      problems: [{ name: "E2E", trackerId: "356307049900001", reason: "no-plate" }, {}],
    });
    expect(r.trackers).toEqual([
      { id: "veh_1", plate: "B-KEP 1011", name: "SIM-01", imei: "356307040000001", trackerModel: "FMC150", brand: "man", vehicleModel: "TGE", tankLiters: null, tankFrom: null },
    ]);
    expect(r.problems).toEqual([{ name: "E2E", imei: "356307049900001", reason: "no-plate" }]);
  });
  it("пустое или не-объектное тело — пустые списки", () => {
    expect(parseFirmVehicles(null)).toEqual({ trackers: [], problems: [] });
    expect(parseFirmVehicles("x")).toEqual({ trackers: [], problems: [] });
  });
});

describe("parseFirmTracker — объём бака, который знает KEPgeo", () => {
  const base = { id: "veh_1", plate: "B-KEP 1", name: "Bus 1", trackerId: "356307040000001" };
  it("объём из паспорта и чьё это число", () => {
    expect(parseFirmTracker({ ...base, tankLiters: 71, tankLitersFrom: "link" })).toMatchObject({ tankLiters: 71, tankFrom: "link" });
    expect(parseFirmTracker({ ...base, tankLiters: 93, tankLitersFrom: "manual" })).toMatchObject({ tankLiters: 93, tankFrom: "manual" });
  });
  it("выведенный из показаний объём паспортом не считается — в строке его нет", () => {
    expect(parseFirmTracker({ ...base, tankLiters: 75, tankLitersDerived: true })).toMatchObject({ tankLiters: null, tankFrom: null });
  });
  it("объёма нет — так и говорим", () => {
    expect(parseFirmTracker(base)).toMatchObject({ tankLiters: null, tankFrom: null });
    expect(parseFirmTracker({ ...base, tankLiters: "71" })).toMatchObject({ tankLiters: null, tankFrom: null });
  });
});

describe("trackerReasonKey", () => {
  it("известные причины — свои ключи, синонимы хоста тоже", () => {
    expect(trackerReasonKey("relay-raised")).toBe("kgTrkRelayUp");
    expect(trackerReasonKey("relay")).toBe("kgTrkRelayUp");
    expect(trackerReasonKey("device-limit")).toBe("kgTrkLimitHit");
    expect(trackerReasonKey("imei-not-in-pool")).toBe("kgTrkNotInPool");
    expect(trackerReasonKey("assigned")).toBe("kgTrkNotInPool");
    expect(trackerReasonKey("tracker-busy")).toBe("kgTrkImeiBusy");
    expect(trackerReasonKey("imei-exists")).toBe("kgTrkImeiBusy");
    expect(trackerReasonKey("same-tracker")).toBe("kgTrkSameTracker");
    expect(trackerReasonKey("bad-imei")).toBe("kgTrkBadImei");
    expect(trackerReasonKey("bad-passport")).toBe("kgTrkBadPassport");
    expect(trackerReasonKey("plate-required")).toBe("kgTrkPlateRequired");
  });
  it("неизвестная причина — общий отказ", () => {
    expect(trackerReasonKey("something-new")).toBe("kgTrkRefused");
    expect(trackerReasonKey(null)).toBe("kgTrkRefused");
  });
});

describe("limitFromDetail", () => {
  it("вынимает предел из текста отказа", () => {
    expect(limitFromDetail("Предел машин фирмы исчерпан: 10. Попросите хоста поднять предел.")).toBe(10);
    expect(limitFromDetail("без числа")).toBeNull();
    expect(limitFromDetail(undefined)).toBeNull();
  });
});

describe("freePlateSuggestions", () => {
  it("предлагает только машины без трекера, без дублей, по алфавиту", () => {
    const out = freePlateSuggestions(["B-KEP 1014", "B-KEP 1011", "BKEP1011", "B-KEP 1001", ""], ["B-KEP 1011"]);
    expect(out).toEqual(["B-KEP 1001", "B-KEP 1014"]);
  });
});

describe("plateTakenBy", () => {
  const list = [
    { id: "veh_1", plate: "B-KEP 1011", name: "", imei: "1", trackerModel: null, brand: null, vehicleModel: null, tankLiters: null, tankFrom: null },
    { id: "veh_2", plate: "B-KEP 1014", name: "", imei: "2", trackerModel: null, brand: null, vehicleModel: null, tankLiters: null, tankFrom: null },
  ];
  it("находит другой трекер с тем же номером в любом написании", () => {
    expect(plateTakenBy(list, "bkep 1014")?.id).toBe("veh_2");
    expect(plateTakenBy(list, "B-KEP 1014", "veh_2")).toBeNull();
    expect(plateTakenBy(list, "B-KEP 7777")).toBeNull();
    expect(plateTakenBy(list, "")).toBeNull();
  });
});

describe("cleanPassport", () => {
  it("госномер обязателен, марка — из списка, остальное обрезано", () => {
    expect(cleanPassport({ plate: " b-kep 7777 ", name: " Bus 7 ", brand: "MAN", model: " TGE " })).toEqual({
      plate: "B-KEP 7777",
      name: "Bus 7",
      brand: "man",
      model: "TGE",
    });
    expect(cleanPassport({ plate: "   " })).toBe("kgTrkPlateRequired");
    expect(cleanPassport({ plate: "B-KEP 1", brand: "lada" })).toBe("kgTrkBadPassport");
    expect(cleanPassport({ plate: "B-KEP 1", name: 5 })).toEqual({ plate: "B-KEP 1", name: "", brand: "", model: "" });
  });
});

// /qa 26.09, E2: пустой парк или все машины с трекером — под полем номера не
// «подсказки — машины без трекера» над пустым списком, а напоминание сверить
// номер с автопарком (как у хоста `kgHostPlateHintNone`).
describe("plateHintKey", () => {
  it("есть свободные машины — подсказка списком", () => {
    expect(plateHintKey(["B-KW 1"])).toBe("kgTrkPlateSuggestHint");
  });
  it("свободных нет — напоминание, что номер должен совпасть с автопарком", () => {
    expect(plateHintKey([])).toBe("kgTrkPlateHintNone");
    expect(messages.ru[plateHintKey([])]).toMatch(/автопарк/);
  });
});

// Аудит 27.09, M4: запись удалась, а `GET /v1/vehicles` после неё отказал —
// раньше человек видел «Ошибка» и повторял запись.
describe("список после записи", () => {
  it("список прочитался — отдаём его", async () => {
    expect(await listAfterWrite(async () => ({ n: 1 }))).toEqual({ n: 1 });
  });

  it("чтение упало — null, а не исключение: запись уже случилась", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(listAfterWrite(async () => { throw new Error("KEPgeo: /v1/vehicles 502"); })).resolves.toBeNull();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
