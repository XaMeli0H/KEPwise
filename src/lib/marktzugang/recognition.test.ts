import { describe, expect, it } from "vitest";
import type { HealthInsurer } from "@/types/database";
import {
  docTypeForCompany,
  isSoleProprietor,
  splitAddressee,
  matchGemeinde,
  UNKNOWN_TYPE,
  cleanDate,
  joinChunkSeam,
  type RecognizedDoc,
  insurerMatchIsExact,
  matchDirectorName,
  matchInsurerName,
  needsStrongerModel,
  planChunks,
  normalizeRecognition,
  recognitionBucket,
  successorInsurer,
} from "./recognition";

const TYPES = new Set(["STEUER_FA", "UB_KK", "BNETZA_36_OLD", "IHK", "OTHER"]);
const TODAY = "2026-09-28";
const run = (documents: unknown[], pageCount = 20) =>
  normalizeRecognition({ documents }, { pageCount, typeCodes: TYPES, today: TODAY });

describe("normalizeRecognition — раскладка страниц пакета", () => {
  it("страница только с Datenschutzhinweis не становится документом — уходит к предыдущему", () => {
    const docs = run(
      [
        { doc_type: "STEUER_FA", page_from: 1, page_to: 2, confidence: 0.95 },
        { doc_type: "IHK", page_from: 4, page_to: 4, confidence: 0.9 },
      ],
      4,
    );
    expect(docs.map((d) => [d.docType, d.pageFrom, d.pageTo])).toEqual([
      ["STEUER_FA", 1, 3],
      ["IHK", 4, 4],
    ]);
  });

  it("пересечение диапазонов режется в пользу предыдущего; пустой — выбрасывается", () => {
    const docs = run(
      [
        { doc_type: "UB_KK", page_from: 1, page_to: 3, confidence: 0.9 },
        { doc_type: "UB_KK", page_from: 2, page_to: 3, confidence: 0.9 },
        { doc_type: "IHK", page_from: 3, page_to: 5, confidence: 0.9 },
      ],
      5,
    );
    expect(docs.map((d) => [d.docType, d.pageFrom, d.pageTo])).toEqual([
      ["UB_KK", 1, 3],
      ["IHK", 4, 5],
    ]);
  });

  it("незнакомый код типа — UNKNOWN; страницы вне файла обрезаются", () => {
    const docs = run([{ doc_type: "FUEHRERSCHEIN", page_from: 1, page_to: 99, confidence: 0.9 }], 3);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ docType: UNKNOWN_TYPE, pageFrom: 1, pageTo: 3 });
  });

  it("пустой или битый ответ — один нераспознанный документ на весь файл", () => {
    expect(run([], 2)).toEqual([expect.objectContaining({ docType: UNKNOWN_TYPE, pageFrom: 1, pageTo: 2, confidence: 0 })]);
    expect(normalizeRecognition("oops", { pageCount: 1, typeCodes: TYPES, today: TODAY })).toHaveLength(1);
  });

  it("первые страницы без документа — к следующему документу", () => {
    const docs = run([{ doc_type: "IHK", page_from: 2, page_to: 2, confidence: 0.9 }], 2);
    expect(docs[0]).toMatchObject({ pageFrom: 1, pageTo: 2 });
  });

  it("поля: без IBAN, числа и признаки — только правильного вида", () => {
    const [d] = run([
      {
        doc_type: "UB_KK",
        page_from: 1,
        page_to: 1,
        confidence: 0.9,
        insurer_name: "  AOK   Nordost ",
        employee_count: "5",
        betriebsnummer: "923 863 88",
        tax_types: ["USt", "KSt", "XYZ"],
        has_arrears: "no",
        iban: "DE00 1234",
      },
    ]);
    expect(d.fields).toEqual({ insurer_name: "AOK Nordost", employee_count: 5, betriebsnummer: "92386388", tax_types: ["USt", "KSt"] });
    expect(JSON.stringify(d)).not.toContain("DE00");
  });
});

describe("cleanDate — даты со справок", () => {
  it("настоящая дата — да; будущая дата выдачи, мусор, 31.02 — нет", () => {
    expect(cleanDate("2026-07-02", TODAY, "issued")).toBe("2026-07-02");
    expect(cleanDate("2026-10-01", TODAY, "issued")).toBeNull();
    expect(cleanDate("2026-02-31", TODAY, "issued")).toBeNull();
    expect(cleanDate("02.07.2026", TODAY, "issued")).toBeNull();
    expect(cleanDate("1949-12-31", TODAY, "issued")).toBeNull();
    // Бессрочная Gewerbeanmeldung 2009 года — настоящая дата, не ошибка чтения.
    expect(cleanDate("2009-03-01", TODAY, "issued")).toBe("2009-03-01");
  });
  it("«gültig bis» может быть в будущем", () => {
    expect(cleanDate("2027-01-16", TODAY, "until")).toBe("2027-01-16");
  });
});

describe("когда звать модель посильнее и как считать итог", () => {
  const doc = (over: Partial<Parameters<typeof recognitionBucket>[0]> = {}) => ({
    docType: "IHK",
    confidence: 0.95,
    issuedOn: "2026-09-01",
    validUntil: null,
    ...over,
  });
  it("UNKNOWN или уверенность ниже 0,8 — Sonnet", () => {
    expect(needsStrongerModel([{ ...run([{ doc_type: "IHK", page_from: 1, page_to: 1, confidence: 0.95 }])[0] }])).toBe(false);
    expect(needsStrongerModel(run([{ doc_type: "IHK", page_from: 1, page_to: 1, confidence: 0.7 }]))).toBe(true);
    expect(needsStrongerModel(run([{ doc_type: "NOPE", page_from: 1, page_to: 1, confidence: 0.99 }]))).toBe(true);
  });
  it("ок / проверить / не распознан", () => {
    expect(recognitionBucket(doc(), { validity_source: "issue_date" }, true)).toBe("ok");
    expect(recognitionBucket(doc({ issuedOn: null }), { validity_source: "issue_date" }, true)).toBe("check");
    expect(recognitionBucket(doc({ confidence: 0.6 }), { validity_source: "issue_date" }, true)).toBe("check");
    expect(recognitionBucket(doc(), { validity_source: "issue_date" }, false)).toBe("check");
    expect(recognitionBucket(doc({ validUntil: null }), { validity_source: "explicit_until" }, true)).toBe("check");
    expect(recognitionBucket(doc({ docType: UNKNOWN_TYPE }), undefined, true)).toBe("unknown");
    expect(recognitionBucket(doc({ docType: "OTHER" }), { validity_source: "on_change" }, true)).toBe("unknown");
  });
  it("GZR и справки касс — всегда «проверить»: их путают с закрытыми типами", () => {
    expect(recognitionBucket(doc({ docType: "GZR" }), { validity_source: "issue_date" }, true)).toBe("check");
    expect(recognitionBucket(doc({ docType: "UB_KK" }), { validity_source: "issue_date" }, true)).toBe("check");
  });
});

const ins = (code: string, name: string, aliases: string[] = [], extra: Partial<HealthInsurer> = {}): HealthInsurer => ({
  code,
  name,
  kind: "aok",
  aliases,
  active_to: null,
  merged_into: null,
  ...extra,
});
const INSURERS = [
  ins("AOK_NORDOST", "AOK Nordost – Die Gesundheitskasse", ["AOK Nordost", "AOK Berlin"]),
  ins("AOK_SACHSEN_ANHALT", "AOK Sachsen-Anhalt – Die Gesundheitskasse", ["AOK Sachsen-Anhalt"]),
  ins("KKH", "KKH Kaufmännische Krankenkasse", ["KKH"]),
  ins("TK", "Techniker Krankenkasse", ["TK", "Techniker"]),
  ins("IKK_GESUND_PLUS", "IKK gesund plus"),
  ins("IKK_BB", "IKK Brandenburg und Berlin", ["IKK BB"], { active_to: "2026-09-30", merged_into: "IKK_GESUND_PLUS" }),
  ins("PKV", "Private Krankenversicherung", ["privat"]),
];

describe("matchInsurerName — касса со справки", () => {
  it("название с хвостом и городом — по самому длинному псевдониму", () => {
    expect(matchInsurerName("AOK Nordost - Die Gesundheitskasse, Potsdam", INSURERS)).toBe("AOK_NORDOST");
    expect(matchInsurerName("AOK Sachsen-Anhalt", INSURERS)).toBe("AOK_SACHSEN_ANHALT");
    expect(matchInsurerName("Kaufmännische Krankenkasse – KKH", INSURERS)).toBe("KKH");
  });
  it("точное совпадение отличается от совпадения по вхождению", () => {
    expect(insurerMatchIsExact("AOK Nordost", "AOK_NORDOST", INSURERS)).toBe(true);
    expect(insurerMatchIsExact("AOK Nordost - Die Gesundheitskasse, Potsdam", "AOK_NORDOST", INSURERS)).toBe(false);
  });

  it("голое «AOK», пустое и частная страховка — не угадываем", () => {
    expect(matchInsurerName("AOK", INSURERS)).toBeNull();
    expect(matchInsurerName("", INSURERS)).toBeNull();
    expect(matchInsurerName("privat", INSURERS)).toBeNull();
  });
  it("слитая касса после последнего дня — преемник", () => {
    const map = new Map(INSURERS.map((h) => [h.code, h]));
    expect(successorInsurer("IKK_BB", map, "2026-09-30")).toBe("IKK_BB");
    expect(successorInsurer("IKK_BB", map, "2026-10-01")).toBe("IKK_GESUND_PLUS");
  });
});

describe("matchDirectorName — GF со справки", () => {
  const dirs = [
    { id: "a", full_name: "Max Mustermann" },
    { id: "b", full_name: "Anna Müller" },
  ];
  it("имя в другом порядке и с умляутом — находится", () => {
    expect(matchDirectorName("Mustermann, Max", dirs)).toBe("a");
    expect(matchDirectorName("MUELLER ANNA", dirs)).toBe("b");
  });
  it("незнакомое имя — null, а не ближайший", () => {
    expect(matchDirectorName("Max Muster", dirs)).toBeNull();
  });
});

describe("planChunks — пакет больше лимита запроса режется на куски", () => {
  const MB = 1024 * 1024;
  it("скан 20 × 1,2 МБ → куски до 12 МБ", () => {
    const chunks = planChunks(Array(20).fill(1.2 * MB), 12 * MB, 15);
    expect(chunks).toEqual([
      { from: 1, to: 10 },
      { from: 11, to: 20 },
    ]);
  });
  it("не больше 15 страниц в куске, даже если лёгкие", () => {
    expect(planChunks(Array(20).fill(0.1 * MB), 12 * MB, 15)).toEqual([
      { from: 1, to: 15 },
      { from: 16, to: 20 },
    ]);
  });
  it("одна тяжёлая страница — свой кусок, не зависаем", () => {
    expect(planChunks([20 * MB, 1 * MB], 12 * MB, 15)).toEqual([
      { from: 1, to: 1 },
      { from: 2, to: 2 },
    ]);
  });
});

describe("joinChunkSeam — стык кусков большого пакета", () => {
  const doc = (docType: string, pageFrom: number, pageTo: number, issuerName = ""): RecognizedDoc => ({
    docType,
    pageFrom,
    pageTo,
    issuerName,
    issuedOn: null,
    validUntil: null,
    gemeinde: null,
    confidence: 0.9,
    fields: {},
  });
  it("вторая половина «не распознан» на одну страницу прилипает к документу", () => {
    const out = joinChunkSeam([doc("GZR", 1, 3), doc("UB_KK", 9, 10, "AOK")], [doc("UNKNOWN", 11, 11), doc("GEWERBE", 12, 12)]);
    expect(out.map((d) => [d.docType, d.pageFrom, d.pageTo])).toEqual([
      ["GZR", 1, 3],
      ["UB_KK", 9, 11],
      ["GEWERBE", 12, 12],
    ]);
  });
  it("тот же тип от той же кассы — один документ, от другой — два", () => {
    expect(joinChunkSeam([doc("UB_KK", 9, 10, "AOK Nordost")], [doc("UB_KK", 11, 11, "AOK Nordost")])).toHaveLength(1);
    expect(joinChunkSeam([doc("UB_KK", 9, 10, "AOK Nordost")], [doc("UB_KK", 11, 11, "DAK-Gesundheit")])).toHaveLength(2);
  });
  it("первый кусок — просто список", () => {
    expect(joinChunkSeam([], [doc("GZR", 1, 2)])).toHaveLength(1);
  });
});

describe("normalizeRecognition — срок раньше выдачи", () => {
  it("«действует до» раньше даты выдачи отбрасывается", () => {
    const [d] = normalizeRecognition(
      { documents: [{ doc_type: "PQ_CERT", page_from: 1, page_to: 1, issued_on: "2025-10-23", valid_until: "2021-10-27", confidence: 0.95 }] },
      { pageCount: 1, typeCodes: new Set(["PQ_CERT"]), today: "2026-09-29" },
    );
    expect(d.issuedOn).toBe("2025-10-23");
    expect(d.validUntil).toBeNull();
  });
});

describe("splitAddressee — имя и адрес адресата порознь", () => {
  it("строка шапки в поле имени режется по первой запятой", () => {
    expect(splitAddressee("BRO LOGISTIK GmbH, Am Mostpfuhl 9, 12529 Schönefeld", undefined)).toEqual({
      name: "BRO LOGISTIK GmbH",
      address: "Am Mostpfuhl 9, 12529 Schönefeld",
    });
  });
  it("своё поле адреса не перетирается", () => {
    expect(splitAddressee("BRO GmbH, Weg 1, 12529 Schönefeld", "Am Mostpfuhl 9, 12529 Schönefeld").address).toBe("Am Mostpfuhl 9, 12529 Schönefeld");
  });
  it("имя без индекса и запятой — как есть", () => {
    expect(splitAddressee("Müller, Meier & Co. KG", undefined)).toEqual({ name: "Müller, Meier & Co. KG", address: undefined });
    expect(splitAddressee("BRO Logistik GmbH", "x")).toEqual({ name: "BRO Logistik GmbH", address: "x" });
  });
});

describe("matchGemeinde — община со справки к общине фирмы (QA 29.09, J3)", () => {
  const known = ["Schönefeld", "Königs Wusterhausen"];
  it("приставки и регистр не мешают", () => {
    expect(matchGemeinde("Stadt Schönefeld", known)).toEqual({ key: "Schönefeld", exact: true });
    expect(matchGemeinde("Steueramt der Gemeinde SCHOENEFELD", known)).toEqual({ key: "Schönefeld", exact: true });
    expect(matchGemeinde("Stadtverwaltung Königs Wusterhausen", known)).toEqual({ key: "Königs Wusterhausen", exact: true });
  });
  it("не узнали — как напечатано, но «проверить»", () => {
    expect(matchGemeinde("Stadt Cottbus", known)).toEqual({ key: "Stadt Cottbus", exact: false });
    expect(matchGemeinde("", known)).toEqual({ key: null, exact: false });
  });
});

describe("docTypeForCompany — справка в Steuersachen у ИП", () => {
  it("у Einzelunternehmen и e.K. справка «на представителя» становится справкой фирмы", () => {
    // 05.10, Sigma Spedition Inh.: справку на владельца ИИ отнёс к «gesetzlicher
    // Vertreter», а тот вид требует Geschäftsführer, которого у ИП нет.
    expect(docTypeForCompany("STEUER_FA_VERTRETER", "einzel")).toBe("STEUER_FA");
    expect(docTypeForCompany("STEUER_FA_VERTRETER", "ek")).toBe("STEUER_FA");
  });

  it("у юрлиц, товариществ и без формы — как распознал ИИ", () => {
    expect(docTypeForCompany("STEUER_FA_VERTRETER", "gmbh")).toBe("STEUER_FA_VERTRETER");
    expect(docTypeForCompany("STEUER_FA_VERTRETER", "gbr")).toBe("STEUER_FA_VERTRETER");
    expect(docTypeForCompany("STEUER_FA_VERTRETER", null)).toBe("STEUER_FA_VERTRETER");
    expect(docTypeForCompany("UB_KK", "einzel")).toBe("UB_KK");
  });

  it("isSoleProprietor — только Einzelunternehmen и e.K.", () => {
    expect(isSoleProprietor("einzel")).toBe(true);
    expect(isSoleProprietor("ek")).toBe(true);
    expect(isSoleProprietor("ohg")).toBe(false);
    expect(isSoleProprietor(undefined)).toBe(false);
  });
});
