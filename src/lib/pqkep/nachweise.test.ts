import { describe, expect, it } from "vitest";
import {
  NACHWEIS_RULES,
  addMonthsClamped,
  isGueterkraftRequired,
  latestByTypeAndLabel,
  nachweisStatus,
  nachweisValidUntil,
} from "./nachweise";
import type { PqDocumentType } from "@/types/database";

const doc = (over: Partial<{ doc_type: PqDocumentType; issued_on: string; valid_until: string | null }>) => ({
  doc_type: "handelsregister" as PqDocumentType,
  issued_on: "2026-01-15",
  valid_until: null,
  ...over,
});

describe("addMonthsClamped", () => {
  it("обычный сдвиг", () => expect(addMonthsClamped("2026-01-15", 3)).toBe("2026-04-15"));
  it("клампит день на короткий месяц", () => expect(addMonthsClamped("2026-11-30", 3)).toBe("2027-02-28"));
  it("високосный февраль", () => expect(addMonthsClamped("2023-11-30", 3)).toBe("2024-02-29"));
  it("переход года", () => expect(addMonthsClamped("2026-10-01", 12)).toBe("2027-10-01"));
});

describe("nachweisValidUntil", () => {
  it("quarterly: issued + 3 месяца (Krankenkasse)", () => {
    expect(nachweisValidUntil(doc({ doc_type: "krankenkasse", issued_on: "2026-05-05" }))).toBe("2026-08-05");
  });
  it("yearly: issued + 12 месяцев", () => {
    expect(nachweisValidUntil(doc({ doc_type: "ihk", issued_on: "2026-02-03" }))).toBe("2027-02-03");
  });
  it("until_expiry: берёт valid_until", () => {
    expect(nachweisValidUntil(doc({ doc_type: "bg_verkehr", valid_until: "2026-12-31" }))).toBe("2026-12-31");
  });
  it("until_expiry без даты: null (бессрочно-неизвестно)", () => {
    expect(nachweisValidUntil(doc({ doc_type: "gueterkraft_lizenz", valid_until: null }))).toBeNull();
  });
  it("on_change: null", () => {
    expect(nachweisValidUntil(doc({ doc_type: "gewerbeanmeldung" }))).toBeNull();
  });
});

describe("nachweisStatus", () => {
  it("нет записи и не требуется → not_required", () => {
    expect(nachweisStatus(null, "2026-07-21", false)).toBe("not_required");
  });
  it("нет записи, требуется → missing", () => {
    expect(nachweisStatus(null, "2026-07-21", true)).toBe("missing");
  });
  it("свежая yearly → ok", () => {
    expect(nachweisStatus(doc({ doc_type: "ihk", issued_on: "2026-07-01" }), "2026-07-21", true)).toBe("ok");
  });
  it("krankenkasse за 10 дней до конца квартала → expiring (warn 14)", () => {
    // issued 2026-05-01 → до 2026-08-01; today 2026-07-22 → 10 дней
    expect(nachweisStatus(doc({ doc_type: "krankenkasse", issued_on: "2026-05-01" }), "2026-07-22", true)).toBe("expiring");
  });
  it("ihk за 10 дней до годовщины → expiring (warn 30)", () => {
    expect(nachweisStatus(doc({ doc_type: "ihk", issued_on: "2025-08-01" }), "2026-07-22", true)).toBe("expiring");
  });
  it("просроченная yearly → expired", () => {
    expect(nachweisStatus(doc({ doc_type: "finanzamt", issued_on: "2025-06-01" }), "2026-07-21", true)).toBe("expired");
  });
  it("on_change всегда ok при наличии записи", () => {
    expect(nachweisStatus(doc({ doc_type: "bnetza", issued_on: "2020-01-01" }), "2026-07-21", true)).toBe("ok");
  });
  it("until_expiry без даты ok", () => {
    expect(nachweisStatus(doc({ doc_type: "bg_verkehr", valid_until: null }), "2026-07-21", true)).toBe("ok");
  });
});

describe("isGueterkraftRequired", () => {
  it("true при N2 или N3", () => {
    expect(isGueterkraftRequired(["N1", "N2"])).toBe(true);
    expect(isGueterkraftRequired(["N3"])).toBe(true);
  });
  it("false для парка ≤3,5т", () => {
    expect(isGueterkraftRequired(["N1", "M1", "other"])).toBe(false);
    expect(isGueterkraftRequired([])).toBe(false);
  });
});

describe("latestByTypeAndLabel", () => {
  it("берёт первое вхождение на (doc_type, label) — вход уже отсортирован свежими первыми", () => {
    const docs = [
      { doc_type: "krankenkasse" as PqDocumentType, label: "AOK", issued_on: "2026-06-01" },
      { doc_type: "krankenkasse" as PqDocumentType, label: "AOK", issued_on: "2026-01-01" },
      { doc_type: "krankenkasse" as PqDocumentType, label: "TK", issued_on: "2026-05-01" },
      { doc_type: "ihk" as PqDocumentType, label: "", issued_on: "2026-03-01" },
    ];
    const latest = latestByTypeAndLabel(docs);
    expect(latest.size).toBe(3);
    expect(latest.get("krankenkasse:AOK")?.issued_on).toBe("2026-06-01");
    expect(latest.get("krankenkasse:TK")?.issued_on).toBe("2026-05-01");
    expect(latest.get("ihk:")?.issued_on).toBe("2026-03-01");
  });

  it("null и '' как label — один и тот же ключ", () => {
    const docs = [
      { doc_type: "finanzamt" as PqDocumentType, label: null, issued_on: "2026-07-01" },
      { doc_type: "finanzamt" as PqDocumentType, label: "", issued_on: "2025-01-01" },
    ];
    const latest = latestByTypeAndLabel(docs);
    expect(latest.size).toBe(1);
    expect(latest.get("finanzamt:")?.issued_on).toBe("2026-07-01");
  });
});

describe("NACHWEIS_RULES", () => {
  it("покрывает все 10 типов", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual(
      ["bg_verkehr", "bnetza", "eigenerklaerungen", "finanzamt", "gewerbeanmeldung",
       "gueterkraft_lizenz", "gzr", "handelsregister", "ihk", "krankenkasse"].sort(),
    );
  });
});
