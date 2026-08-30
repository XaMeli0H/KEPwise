import { describe, expect, it } from "vitest";
import {
  MA_DOC_NAME_KEY,
  NACHWEIS_RULES,
  addMonthsClamped,
  latestByType,
  nachweisStatus,
  nachweisValidUntil,
} from "./nachweise";
import { MA_DOCUMENT_TYPES } from "@/types/database";

describe("addMonthsClamped", () => {
  it("клампит день к последнему дню месяца", () => {
    expect(addMonthsClamped("2025-11-30", 3)).toBe("2026-02-28");
    expect(addMonthsClamped("2024-11-30", 3)).toBe("2025-02-28");
  });
  it("переносит через год", () => {
    expect(addMonthsClamped("2026-08-30", 12)).toBe("2027-08-30");
  });
  it("клампит на високосный февраль", () => {
    expect(addMonthsClamped("2023-11-30", 3)).toBe("2024-02-29");
  });
});

describe("NACHWEIS_RULES", () => {
  it("покрывает все девять типов", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
    expect(Object.keys(MA_DOC_NAME_KEY).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
  });
  it("Zuverlässigkeitsnachweis живёт ровно 12 месяцев — § 6 Abs. 4 S. 2", () => {
    expect(NACHWEIS_RULES.zuverlaessigkeitsnachweis.cycle).toBe("yearly");
  });
  it("Führungszeugnis обновляется каждые 3 месяца", () => {
    expect(NACHWEIS_RULES.fuehrungszeugnis.cycle).toBe("quarterly");
  });
});

describe("nachweisValidUntil", () => {
  it("yearly = issued + 12 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "finanzamt", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2027-01-15");
  });
  it("until_expiry берёт дату из документа", () => {
    expect(
      nachweisValidUntil({ doc_type: "gueterkraft_lizenz", issued_on: "2020-01-01", valid_until: "2030-06-01" }),
    ).toBe("2030-06-01");
  });
  it("on_change срока не имеет", () => {
    expect(
      nachweisValidUntil({ doc_type: "gewerbeanmeldung", issued_on: "2020-01-01", valid_until: null }),
    ).toBeNull();
  });
});

describe("nachweisStatus", () => {
  const doc = { doc_type: "finanzamt" as const, issued_on: "2026-01-15", valid_until: null };
  it("не требуется → not_required, даже если документа нет", () => {
    expect(nachweisStatus(null, "2026-08-30", false)).toBe("not_required");
  });
  it("нет документа и он нужен → missing", () => {
    expect(nachweisStatus(null, "2026-08-30", true)).toBe("missing");
  });
  it("действует → ok", () => {
    expect(nachweisStatus(doc, "2026-08-30", true)).toBe("ok");
  });
  it("за 30 дней до конца → expiring", () => {
    expect(nachweisStatus(doc, "2027-01-01", true)).toBe("expiring");
  });
  it("после конца → expired", () => {
    expect(nachweisStatus(doc, "2027-02-01", true)).toBe("expired");
  });
  it("until_expiry без valid_until → missing, не ok (данные недозаполнены, а не «срока нет»)", () => {
    const licence = { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: null };
    expect(nachweisStatus(licence, "2026-08-30", true)).toBe("missing");
  });
  it("on_change без даты остаётся ok — там null легитимен", () => {
    const onChange = { doc_type: "gewerbeanmeldung" as const, issued_on: "2020-01-01", valid_until: null };
    expect(nachweisStatus(onChange, "2026-08-30", true)).toBe("ok");
  });
});

describe("latestByType", () => {
  it("берёт первое вхождение типа — вход отсортирован issued_on desc", () => {
    const docs = [
      { id: "new", doc_type: "finanzamt" as const },
      { id: "old", doc_type: "finanzamt" as const },
      { id: "b", doc_type: "bnetza" as const },
    ];
    const map = latestByType(docs);
    expect(map.get("finanzamt")?.id).toBe("new");
    expect(map.get("bnetza")?.id).toBe("b");
    expect(map.size).toBe(2);
  });
});
