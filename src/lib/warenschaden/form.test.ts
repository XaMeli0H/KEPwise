import { describe, expect, it } from "vitest";
import {
  emptyClaimForm,
  formToInput,
  formToPatch,
  isoToLocalDate,
  linkNoticeKey,
  parseDecimal,
  sameFiles,
  splitDraftError,
  splitDraftOf,
  splitDraftToInput,
  splitPreview,
  type ClaimFormState,
} from "./form";

const filled = (p: Partial<ClaimFormState> = {}): ClaimFormState => ({
  ...emptyClaimForm("2026-10-18"),
  parcel: " 1234 5678 901 ",
  extras: ["", " 22233344455 "],
  amount: "74,99",
  clientClaimNo: " SN-1 ",
  letterDate: "2026-10-10",
  weight: "2.5",
  tourNo: " 6402 ",
  driverId: "drv-1",
  driverSource: "complaint",
  files: [
    { path: "org/warenschaden/a.pdf", kind: "uhb" },
    { path: "org/warenschaden/b.pdf", kind: "other" },
  ],
  ...p,
});

describe("parseDecimal", () => {
  it("пусто — null, запятая — точка, мусор — NaN", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("  ")).toBeNull();
    expect(parseDecimal("74,99")).toBe(74.99);
    expect(parseDecimal("abc")).toBeNaN();
  });
});

describe("formToInput", () => {
  it("пустая сумма и вес — null, а не 0", () => {
    const input = formToInput(filled({ amount: "", weight: "" }));
    expect(input.amountEur).toBeNull();
    expect(input.weightKg).toBeNull();
  });

  it("чистит посылки и тексты, собирает типы файлов", () => {
    const input = formToInput(filled());
    expect(input.parcelNumber).toBe("12345678901");
    expect(input.extraParcels).toEqual(["22233344455"]);
    expect(input.amountEur).toBe(74.99);
    expect(input.weightKg).toBe(2.5);
    expect(input.clientClaimNo).toBe("SN-1");
    expect(input.clientTourNo).toBe("6402");
    expect(input.letterDate).toBe("2026-10-10");
    expect(input.aplDate).toBeNull();
    expect(input.sourceFilePaths).toEqual(["org/warenschaden/a.pdf", "org/warenschaden/b.pdf"]);
    expect(input.sourceFileKinds).toEqual({ "org/warenschaden/a.pdf": "uhb", "org/warenschaden/b.pdf": "other" });
  });

  it("без водителя — источник тоже пуст", () => {
    const input = formToInput(filled({ driverId: "", driverSource: "manual" }));
    expect(input.driverId).toBeNull();
    expect(input.driverSource).toBeNull();
  });
});

describe("formToPatch", () => {
  it("правка: новые файлы — addSourceFiles, полный набор полей", () => {
    const patch = formToPatch("id-1", filled(), { paper: true, splitLocked: false });
    expect(patch.id).toBe("id-1");
    expect(patch.addSourceFiles).toEqual([
      { path: "org/warenschaden/a.pdf", kind: "uhb" },
      { path: "org/warenschaden/b.pdf", kind: "other" },
    ]);
    expect("sourceFilePaths" in patch).toBe(false);
    expect(patch.amountEur).toBe(74.99);
    expect(patch.driverId).toBe("drv-1");
  });

  it("ожидаемое без бумаги: поля бумаги, дата и крестик не уходят", () => {
    const patch = formToPatch("id-1", filled(), { paper: false, splitLocked: false });
    for (const k of ["receivedOn", "kind", "amountEur", "clientClaimNo", "letterDate", "weightKg", "addressee"]) {
      expect(k in patch).toBe(false);
    }
    expect(patch.parcelNumber).toBe("12345678901");
    expect(patch.driverId).toBe("drv-1");
  });

  it("«Потеряно» под замком: сумма и водитель не уходят", () => {
    const patch = formToPatch("id-1", filled(), { paper: true, splitLocked: true });
    expect("amountEur" in patch).toBe(false);
    expect("driverId" in patch).toBe(false);
    expect("driverSource" in patch).toBe(false);
    expect(patch.clientClaimNo).toBe("SN-1");
  });
});

describe("linkNoticeKey", () => {
  it("каждый тон — свой текст", () => {
    expect(linkNoticeKey({ tone: "red", closeComplaintAsLost: false })).toBe("uhbNoPriorHint");
    expect(linkNoticeKey({ tone: "green_open", closeComplaintAsLost: true })).toBe("uhbLinkOpenWillClose");
    expect(linkNoticeKey({ tone: "green_open", closeComplaintAsLost: false })).toBe("uhbLinkOpenComment");
    expect(linkNoticeKey({ tone: "yellow", closeComplaintAsLost: false })).toBe("uhbPriorSignatureHint");
    expect(linkNoticeKey({ tone: "green", closeComplaintAsLost: false })).toBe("uhbLinkFound");
    expect(linkNoticeKey({ tone: "other_depot", closeComplaintAsLost: false })).toBe("uhbLinkOtherDepot");
  });
});

describe("isoToLocalDate", () => {
  it("день в поясе фирмы, а не в UTC", () => {
    // 22:30 UTC 17.10 — уже 18.10 в Берлине (летнее время, +2).
    expect(isoToLocalDate("2026-10-17T22:30:00.000Z", "Europe/Berlin")).toBe("2026-10-18");
    expect(isoToLocalDate(null, "Europe/Berlin")).toBe("");
    expect(isoToLocalDate("мусор", "Europe/Berlin")).toBe("");
  });
});

describe("доли в форме", () => {
  const draft = { preset: "half" as const, companyEur: "", faultLevel: "" as const, comment: " ok " };

  it("итог водителя на лету: 50/50 от 74,99 — остаток водителю", () => {
    expect(splitPreview(74.99, draft)).toEqual({ companyEur: 37.5, driverEur: 37.49 });
    expect(splitPreview(74.99, { ...draft, preset: "custom", companyEur: "20" })).toEqual({
      companyEur: 20,
      driverEur: 54.99,
    });
  });

  it("без суммы или с кривой «другой суммой» — итога нет", () => {
    expect(splitPreview(null, draft)).toBeNull();
    expect(splitPreview(74.99, { ...draft, preset: "custom", companyEur: "" })).toBeNull();
    expect(splitPreview(74.99, { ...draft, preset: "custom", companyEur: "100" })).toBeNull();
  });

  it("ошибки — теми же кодами, что у сервера", () => {
    const opts = { faultRequired: true, hasDriver: true };
    expect(splitDraftError(null, draft, opts)).toBe("warenschaden_amount_required");
    expect(splitDraftError(74.99, draft, opts)).toBe("warenschaden_fault_required");
    expect(splitDraftError(74.99, { ...draft, faultLevel: "light" }, opts)).toBeNull();
    expect(splitDraftError(74.99, draft, { ...opts, faultRequired: false })).toBeNull();
    expect(splitDraftError(74.99, draft, { faultRequired: true, hasDriver: false })).toBe("warenschaden_no_driver_share");
    expect(splitDraftError(74.99, { ...draft, preset: "company" }, { faultRequired: true, hasDriver: false })).toBeNull();
  });

  it("вход действия: пустая степень вины — null, «другая сумма» — число", () => {
    expect(splitDraftToInput({ ...draft, preset: "custom", companyEur: "20,5" }, ["p"])).toEqual({
      preset: "custom",
      companyEur: 20.5,
      faultLevel: null,
      comment: "ok",
      filePaths: ["p"],
    });
    expect(splitDraftToInput(draft, []).companyEur).toBeUndefined();
  });
});

describe("splitDraftOf", () => {
  const c = { company_eur: 74.99, driver_eur: 0, fault_level: null, split_comment: "x" };
  it("сохранённые доли → пресет", () => {
    expect(splitDraftOf(c, 74.99)).toMatchObject({ preset: "company", comment: "x", faultLevel: "" });
    expect(splitDraftOf({ ...c, company_eur: 0, driver_eur: 74.99, fault_level: "gross" }, 74.99)).toMatchObject({
      preset: "driver",
      faultLevel: "gross",
    });
    expect(splitDraftOf({ ...c, company_eur: 20, driver_eur: 54.99 }, 74.99)).toMatchObject({
      preset: "custom",
      companyEur: "20",
    });
    expect(splitDraftOf({ ...c, company_eur: null }, 74.99).preset).toBe("company");
  });
});

describe("sameFiles", () => {
  it("новая обёртка с теми же файлами — тот же выбор; другой файл или порядок — нет", () => {
    const a = { name: "a" };
    const b = { name: "b" };
    const picked = [{ file: a, kind: "uhb" }, { file: b, kind: "other" }];
    const retyped = picked.map((p, i) => (i === 0 ? { ...p, kind: "rve" } : p));
    expect(sameFiles(picked.map((p) => p.file), retyped.map((p) => p.file))).toBe(true);
    expect(sameFiles([a, b], [b, a])).toBe(false);
    expect(sameFiles([a], [a, b])).toBe(false);
  });
});
