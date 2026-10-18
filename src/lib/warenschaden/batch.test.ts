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
  applyLink,
  confirmAllTargets,
  editCard,
  isUnread,
  linkKeyOf,
  onceById,
  placeGroups,
  type BatchCardData,
  type BatchClaimCard,
  type FileRead,
  type LinkLike,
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
    clientClaimNo: "DE1234567",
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
  it("битый файл в группы не попадает — ни карточкой, ни «прочим» соседней", () => {
    const broken: FileRead = { id: "fx", fileName: "36425551336.pdf", kind: "unknown", source: "none", parcelNumber: "36425551336", error: "unreadable" };
    const groups = groupByParcel([uhb, broken]);
    expect(groups).toHaveLength(1);
    expect(groups[0].others).toHaveLength(0);
    expect(groupByParcel([broken])).toEqual([]);
  });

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
    expect(card.clientClaimNo).toBe("DE1234567");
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
    expect(card.clientClaimNo).toBe("");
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

  it("доп. посылка требования тоже ведёт к нему; чужие строки без требования не считаются", () => {
    const map = existingByParcel(
      [{ id: "c1", parcel_base: "36425551336", status: "open" }],
      [
        { claim_id: "c1", parcel_base: "22222222222" },
        { claim_id: "gone", parcel_base: "33333333333" },
      ],
    );
    expect(map["22222222222"]).toEqual({ id: "c1", status: "open" });
    expect(map["33333333333"]).toBeUndefined();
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

describe("карточки экрана", () => {
  const today = TODAY;
  let n = 0;
  const ctx = { today, existing: {}, newKey: () => `k${++n}` };
  const fresh = () => placeGroups([], groupByParcel([uhb]), ctx)[0] as BatchClaimCard;
  const link = (driver: string | null, tour = ""): LinkLike => ({
    tone: "green",
    closeComplaintAsLost: false,
    complaint: { driver_id: driver, driverName: "Ion", client_tour_no: tour, delivered_at: null },
  });

  it("applyLink: из жалобы — водитель и тур; связь пропала — подставленное снимается", () => {
    const withLink = applyLink(fresh(), link("d1", "6402"), "x");
    expect(withLink.data.driverId).toBe("d1");
    expect(withLink.data.driverSource).toBe("complaint");
    expect(withLink.data.clientTourNo).toBe("6402");
    const lost = applyLink(withLink, { tone: "red", closeComplaintAsLost: false, complaint: null }, "y");
    expect(lost.data.driverId).toBe("");
    expect(lost.data.driverSource).toBeNull();
    expect(lost.data.clientTourNo).toBe("");
  });

  it("applyLink: новая жалоба без водителя снимает водителя прежней; тур прежней жалобы заменяется", () => {
    const first = applyLink(fresh(), link("d1", "6402"), "x");
    const second = applyLink(first, link(null, "7001"), "y");
    expect(second.data.driverId).toBe("");
    expect(second.data.driverSource).toBeNull();
    expect(second.driverName).toBeUndefined();
    expect(second.data.clientTourNo).toBe("7001");
    expect(second.tourFromComplaint).toBe(true);
    const third = applyLink(second, link(null, ""), "z");
    expect(third.data.clientTourNo).toBe("");
    expect(third.tourFromComplaint).toBe(false);
  });

  it("applyLink: водитель по плану и ручной тур новой жалобой без водителя не снимаются", () => {
    const planned = { ...fresh(), data: { ...fresh().data, driverId: "p1", driverSource: "plan" as const, clientTourNo: "55" } };
    const r = applyLink(planned, link(null, "7001"), "y");
    expect(r.data.driverId).toBe("p1");
    expect(r.data.clientTourNo).toBe("55");
  });

  it("applyLink: ручной водитель и ручной тур не трогаются", () => {
    const manual = editCard(applyLink(fresh(), link("d1", "6402"), "x"), { driverId: "d2", driverSource: "manual", clientTourNo: "7" }, true);
    const lost = applyLink(manual, { tone: "red", closeComplaintAsLost: false, complaint: null }, "y");
    expect(lost.data.driverId).toBe("d2");
    expect(lost.data.clientTourNo).toBe("7");
  });

  it("editCard: смена Schaden-Nr. снимает «уже есть»", () => {
    const dup = { ...fresh(), existsId: "c1", error: "уже есть" };
    expect(editCard(dup, { clientClaimNo: "DE999" }).existsId).toBeUndefined();
    expect(editCard(dup, { amountEur: 5 }).existsId).toBe("c1");
  });

  it("confirmAllTargets: без нераспознанных, сохраняемых и заблокированных", () => {
    const ready = { ...fresh(), linkFor: linkKeyOf(fresh().data) };
    const scan: FileRead = { id: "s", fileName: "s.jpg", kind: "unknown", source: "none", parcelNumber: "11111111111" };
    const unread = { ...(placeGroups([], groupByParcel([scan]), ctx)[0] as BatchClaimCard), linkFor: "11111111111|lost" };
    const saving = { ...ready, key: "z", status: "saving" as const };
    const dup = { ...ready, key: "d", existsId: "c1" };
    expect(isUnread(unread)).toBe(true);
    expect(confirmAllTargets([ready, unread, saving, dup]).map((c) => c.key)).toEqual([ready.key]);
  });

  it("placeGroups: бумаги той же посылки из второго выбора — в неподтверждённую карточку", () => {
    const first = placeGroups([], groupByParcel([uhb]), ctx);
    const second = placeGroups(first, groupByParcel([rve]), ctx);
    expect(second).toHaveLength(1);
    const c = second[0] as BatchClaimCard;
    expect(c.data.files.map((f) => f.kind)).toEqual(["uhb", "rve"]);
    expect(c.reads).toHaveLength(2);
  });

  it("placeGroups: без карточки — группа без UHB с требованием по посылке", () => {
    const [c] = placeGroups([], groupByParcel([rve]), { ...ctx, existing: { "36425551336": { id: "w1", status: "open" } } });
    expect(c.type).toBe("attach");
    expect((c as { existing: unknown }).existing).toEqual({ id: "w1", status: "open" });
  });

  it("onceById: параллельный вызов получает тот же Promise, отказ забывается", async () => {
    const cache = new Map<string, Promise<string>>();
    let calls = 0;
    const run = () => Promise.resolve(`p${++calls}`);
    const [a, b] = await Promise.all([onceById(cache, "f", run), onceById(cache, "f", run)]);
    expect([a, b, calls]).toEqual(["p1", "p1", 1]);
    const failing = new Map<string, Promise<string>>();
    await expect(onceById(failing, "f", () => Promise.reject(new Error("x")))).rejects.toThrow();
    await Promise.resolve();
    expect(failing.has("f")).toBe(false);
  });
});
