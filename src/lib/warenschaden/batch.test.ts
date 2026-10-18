import { describe, expect, it } from "vitest";
import {
  buildWarenschadenInput,
  cardFromGroup,
  existingByParcel,
  fileErrorKey,
  groupByParcel,
  readSourceKey,
  sourceFilesOf,
  validateBatchCard,
  type BatchCardData,
  type FileRead,
} from "./batch";

const TODAY = "2026-10-18";

const uhb: FileRead = {
  id: "f1",
  fileName: "UHB 36425551336.pdf",
  kind: "uhb",
  parcelNumber: "36425551336",
  source: "text",
  extraction: {
    parcelNumber: "36425551336",
    glsClaimNo: "DE1234567",
    amountEur: 74.99,
    withheldEur: 74.99,
    amountMismatch: false,
    kind: "lost",
    letterDate: "2026-10-10",
    aplDate: "2026-09-30",
    weightKg: 2.5,
    deliveryAddress: "Hauptstr. 1, 10115 Berlin",
    invoiceNote: "R-42",
    addressee: "Muster GmbH",
    creditorNo: "K-7",
    depotCode: "64",
  },
};
const rve: FileRead = { id: "f2", fileName: "rve.pdf", kind: "rve", parcelNumber: "364255513361", source: "text" };
const paket: FileRead = { id: "f3", fileName: "paket.pdf", kind: "paketdaten", parcelNumber: "36425551336", source: "text" };

describe("groupByParcel", () => {
  it("UHB + RVE + Paketdaten одной посылки (с контрольной цифрой и без) — одна группа", () => {
    const groups = groupByParcel([rve, uhb, paket]);
    expect(groups).toHaveLength(1);
    expect(groups[0].parcelBase).toBe("36425551336");
    expect(groups[0].uhb?.id).toBe("f1");
    expect(groups[0].others).toHaveLength(2);
  });

  it("файл без номера — своя группа parcelBase: null", () => {
    const loose: FileRead = { id: "f9", fileName: "scan.jpg", kind: "unknown", source: "none", error: "ai_disabled" };
    const groups = groupByParcel([uhb, loose]);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.parcelBase === null)?.uhb?.id).toBe("f9");
  });

  it("номер из ссылки «Бумага пришла» подставляется файлам без номера", () => {
    const loose: FileRead = { id: "f9", fileName: "scan.jpg", kind: "unknown", source: "none" };
    const groups = groupByParcel([loose], "36425551336");
    expect(groups[0].parcelBase).toBe("36425551336");
  });

  it("нераспознанный файл в группе без UHB занимает место UHB (человек заполнит сам)", () => {
    const scan: FileRead = { id: "f5", fileName: "36425551336.jpg", kind: "unknown", parcelNumber: "36425551336", source: "none" };
    const [g] = groupByParcel([paket, scan]);
    expect(g.uhb?.id).toBe("f5");
    expect(g.others.map((f) => f.id)).toEqual(["f3"]);
  });

  it("распознанные бумаги без UHB — группа без UHB", () => {
    const [g] = groupByParcel([paket, rve]);
    expect(g.uhb).toBeUndefined();
    expect(g.others).toHaveLength(2);
  });
});

describe("cardFromGroup", () => {
  it("без UHB — null", () => {
    expect(cardFromGroup({ parcelBase: "36425551336", others: [rve] }, TODAY)).toBeNull();
  });

  it("с UHB — поля из extraction, дата поступления сегодня, UHB первым файлом", () => {
    const card = cardFromGroup(groupByParcel([rve, uhb])[0], TODAY)!;
    expect(card.parcelNumber).toBe("36425551336");
    expect(card.receivedOn).toBe(TODAY);
    expect(card.amountEur).toBe(74.99);
    expect(card.glsClaimNo).toBe("DE1234567");
    expect(card.kind).toBe("lost");
    expect(card.weightKg).toBe(2.5);
    expect(card.files[0]).toEqual({ id: "f1", kind: "uhb" });
    expect(card.files[1]).toEqual({ id: "f2", kind: "rve" });
  });

  it("нераспознанный скан — пустые поля, номер из группы, крестик по умолчанию «утеряна»", () => {
    const scan: FileRead = { id: "f5", fileName: "x.jpg", kind: "unknown", parcelNumber: "36425551336", source: "none" };
    const card = cardFromGroup(groupByParcel([scan])[0], TODAY)!;
    expect(card.parcelNumber).toBe("36425551336");
    expect(card.amountEur).toBeNull();
    expect(card.glsClaimNo).toBe("");
    expect(card.kind).toBe("lost");
    expect(card.files).toEqual([{ id: "f5", kind: "uhb" }]);
  });

  it("неизвестный тип прочитанного файла — «Другое»", () => {
    const odd: FileRead = { id: "f7", fileName: "odd.pdf", kind: "unknown", parcelNumber: "36425551336", source: "text" };
    const card = cardFromGroup(groupByParcel([uhb, odd])[0], TODAY)!;
    expect(card.files[1]).toEqual({ id: "f7", kind: "other" });
  });

  it("расхождение Forderung и удержания переносится", () => {
    const off = { ...uhb, extraction: { ...uhb.extraction!, withheldEur: 70, amountMismatch: true } };
    expect(cardFromGroup(groupByParcel([off])[0], TODAY)!.amountMismatch).toBe(true);
  });
});

describe("validateBatchCard", () => {
  const card = cardFromGroup(groupByParcel([uhb])[0], TODAY)!;
  it("готовая карточка — без ошибок", () => {
    expect(validateBatchCard(card)).toEqual([]);
  });
  it("нужны номер посылки и дата поступления", () => {
    expect(validateBatchCard({ ...card, parcelNumber: " " })).toContain("parcelNumber");
    expect(validateBatchCard({ ...card, receivedOn: "18.10.2026" })).toContain("receivedOn");
  });
  it("пустая сумма — не блок; кривая — блок", () => {
    expect(validateBatchCard({ ...card, amountEur: null })).toEqual([]);
    expect(validateBatchCard({ ...card, amountEur: Number.NaN })).toContain("amountEur");
    expect(validateBatchCard({ ...card, amountEur: -1 })).toContain("amountEur");
  });
});

describe("buildWarenschadenInput", () => {
  const card: BatchCardData = cardFromGroup(groupByParcel([uhb, rve])[0], TODAY)!;
  const paths = { f1: "org/warenschaden/a.pdf", f2: "org/warenschaden/b.pdf" };

  it("кладёт пути и типы файлов по путям", () => {
    const input = buildWarenschadenInput(card, paths);
    expect(input.sourceFilePaths).toEqual(["org/warenschaden/a.pdf", "org/warenschaden/b.pdf"]);
    expect(input.sourceFileKinds).toEqual({ "org/warenschaden/a.pdf": "uhb", "org/warenschaden/b.pdf": "rve" });
  });

  it("поля бумаги: пусто — null, без пробелов в номере, водитель без источника не уходит", () => {
    const input = buildWarenschadenInput(
      { ...card, parcelNumber: " 3642 5551336 ", letterDate: "", driverId: "", driverSource: "plan" },
      paths,
    );
    expect(input.parcelNumber).toBe("36425551336");
    expect(input.letterDate).toBeNull();
    expect(input.driverId).toBeNull();
    expect(input.driverSource).toBeNull();
    expect(input.amountEur).toBe(74.99);
    expect(input.amountMismatch).toBe(false);
  });

  it("незагруженный файл не попадает во вход", () => {
    expect(buildWarenschadenInput(card, { f1: "org/warenschaden/a.pdf" }).sourceFilePaths).toEqual([
      "org/warenschaden/a.pdf",
    ]);
  });
});

describe("sourceFilesOf", () => {
  it("пары путь+тип для «Приложить к существующему»", () => {
    expect(sourceFilesOf([{ id: "f2", kind: "rve" }], { f2: "org/warenschaden/b.pdf" })).toEqual([
      { path: "org/warenschaden/b.pdf", kind: "rve" },
    ]);
  });
});

describe("existingByParcel", () => {
  it("по посылке — живое требование главнее закрытого", () => {
    const map = existingByParcel([
      { id: "c1", parcel_base: "36425551336", status: "lost" },
      { id: "c2", parcel_base: "36425551336", status: "open" },
      { id: "c3", parcel_base: "11111111111", status: "expected" },
    ]);
    expect(map["36425551336"]).toEqual({ id: "c2", status: "open" });
    expect(map["11111111111"]).toEqual({ id: "c3", status: "expected" });
  });
});

describe("fileErrorKey / readSourceKey", () => {
  it("у каждого отказа маршрута — свой текст", () => {
    expect(fileErrorKey("ai_none_user")).toBe("aiNoAccess");
    expect(fileErrorKey("ai_disabled")).toBe("aiDisabledByOrg");
    expect(fileErrorKey("not_configured")).toBe("aiUnavailable");
    expect(fileErrorKey("ai_limit_reached")).toBe("aiLimitReached");
    expect(fileErrorKey("provider_limit")).toBe("aiProviderLimit");
    expect(fileErrorKey("unreadable")).toBe("uhbErrUnreadable");
    expect(fileErrorKey("ai_unavailable")).toBe("uhbScanNeedsAi");
    expect(fileErrorKey("bad_file")).toBe("uhbErrBadFile");
    expect(fileErrorKey("failed")).toBe("cbatchFail");
    expect(fileErrorKey(undefined)).toBeNull();
  });
  it("откуда поля: текст PDF, ИИ или не распознано", () => {
    expect(readSourceKey("text")).toBe("uhbBatchReadText");
    expect(readSourceKey("ai")).toBe("uhbBatchReadAi");
    expect(readSourceKey("none")).toBe("uhbNotRecognized");
  });
});
