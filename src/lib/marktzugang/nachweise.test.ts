import { describe, expect, it } from "vitest";
import {
  NACHWEIS_RULES,
  UNTIL_EXPIRY_TYPES,
  addMonthsClamped,
  isDocRequired,
  latestByType,
  nachweisStatus,
  nachweisTitle,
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
  it("покрывает все 32 позиции листа в порядке бумаги, номера 1–32 без дыр", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
    expect(MA_DOCUMENT_TYPES.map((dt) => NACHWEIS_RULES[dt].no)).toEqual(
      Array.from({ length: 32 }, (_, i) => i + 1),
    );
  });
  it("1–14 нужны для договора и ad-hoc, 15–32 — только для договора", () => {
    for (const dt of MA_DOCUMENT_TYPES) {
      expect(NACHWEIS_RULES[dt].group).toBe(NACHWEIS_RULES[dt].no <= 14 ? "both" : "contract");
    }
  });
  it("срок вручную — у лицензий, страховок и PQ", () => {
    expect([...UNTIL_EXPIRY_TYPES].sort()).toEqual(
      ["betriebshaftpflicht", "eu_lizenz", "guekg_erlaubnis", "kfz_haftpflicht", "pq", "verkehrshaftpflicht"],
    );
  });
  it("Unbedenklichkeit Finanzamt/Krankenkasse — раз в полгода", () => {
    expect(NACHWEIS_RULES.finanzamt_unbedenklichkeit.cycle).toBe("half_yearly");
    expect(NACHWEIS_RULES.krankenkasse_unbedenklichkeit.cycle).toBe("half_yearly");
  });
  it("название — номер бумаги плюс немецкое имя", () => {
    expect(nachweisTitle("gewerbeanmeldung")).toBe("7. Gewerbeanmeldung");
  });
});

describe("isDocRequired", () => {
  const base = { gueterkraftRequired: false, registrationStarted: false };
  it("лицензии и BALM — только при тяжёлом парке", () => {
    expect(isDocRequired("guekg_erlaubnis", base)).toBe(false);
    expect(isDocRequired("guekg_erlaubnis", { ...base, gueterkraftRequired: true })).toBe(true);
    expect(isDocRequired("balm_kontrolle", { ...base, gueterkraftRequired: true })).toBe(true);
  });
  it("BNetzA-позиции — после подачи заявления", () => {
    expect(isDocRequired("bnetza", base)).toBe(false);
    expect(isDocRequired("bnetza_kontrolle", { ...base, registrationStarted: true })).toBe(true);
  });
  it("остальные позиции лист требует всегда", () => {
    expect(isDocRequired("briefbogen", base)).toBe(true);
    expect(isDocRequired("gefahrgut_beauftragter", base)).toBe(true);
  });
});

describe("nachweisValidUntil", () => {
  it("yearly = issued + 12 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "handelsregister", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2027-01-15");
  });
  it("half_yearly = issued + 6 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "finanzamt_unbedenklichkeit", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2026-07-15");
  });
  it("until_expiry берёт дату из документа", () => {
    expect(
      nachweisValidUntil({ doc_type: "guekg_erlaubnis", issued_on: "2020-01-01", valid_until: "2030-06-01" }),
    ).toBe("2030-06-01");
  });
  it("«gibts nicht» срока не имеет", () => {
    expect(
      nachweisValidUntil({ doc_type: "handelsregister", issued_on: "2026-01-15", valid_until: null, state: "not_applicable" }),
    ).toBeNull();
  });
  it("on_change срока не имеет", () => {
    expect(
      nachweisValidUntil({ doc_type: "gewerbeanmeldung", issued_on: "2020-01-01", valid_until: null }),
    ).toBeNull();
  });
});

describe("nachweisStatus", () => {
  const doc = { doc_type: "handelsregister" as const, issued_on: "2026-01-15", valid_until: null };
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
    const licence = { doc_type: "guekg_erlaubnis" as const, issued_on: "2024-01-01", valid_until: null };
    expect(nachweisStatus(licence, "2026-08-30", true)).toBe("missing");
  });
  it("«gibts nicht» → not_required, даже если позиция обязательна", () => {
    const na = { doc_type: "gefahrgut_beauftragter" as const, issued_on: "2026-08-01", valid_until: null, state: "not_applicable" as const };
    expect(nachweisStatus(na, "2026-08-30", true)).toBe("not_required");
  });
  it("on_change без даты остаётся ok — там null легитимен", () => {
    const onChange = { doc_type: "gewerbeanmeldung" as const, issued_on: "2020-01-01", valid_until: null };
    expect(nachweisStatus(onChange, "2026-08-30", true)).toBe("ok");
  });
});

describe("latestByType", () => {
  it("берёт первое вхождение типа — вход отсортирован issued_on desc", () => {
    const docs = [
      { id: "new", doc_type: "handelsregister" as const, created_at: "2026-02-01T10:00:00+00:00" },
      { id: "old", doc_type: "handelsregister" as const, created_at: "2026-01-01T10:00:00+00:00" },
      { id: "b", doc_type: "bnetza" as const, created_at: "2026-01-01T10:00:00+00:00" },
    ];
    const map = latestByType(docs);
    expect(map.get("handelsregister")?.id).toBe("new");
    expect(map.get("bnetza")?.id).toBe("b");
    expect(map.size).toBe(2);
  });
  it("документ, загруженный позже отметки «Nicht zutreffend», вытесняет её даже с более ранней датой выдачи", () => {
    // Отметка «нет» пишется с issued_on = день отметки и в сортировке по
    // issued_on стоит выше; бумага нашлась через неделю, но выдана раньше.
    const docs = [
      { id: "na", doc_type: "gefahrgut_beauftragter" as const, state: "not_applicable" as const, issued_on: "2026-09-01", created_at: "2026-09-01T09:00:00+00:00" },
      { id: "doc", doc_type: "gefahrgut_beauftragter" as const, state: "provided" as const, issued_on: "2026-08-15", created_at: "2026-09-08T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("gefahrgut_beauftragter")?.id).toBe("doc");
  });
  it("отметка «Nicht zutreffend» после документа остаётся свежайшей", () => {
    const docs = [
      { id: "na", doc_type: "gefahrgut_beauftragter" as const, state: "not_applicable" as const, issued_on: "2026-09-08", created_at: "2026-09-08T09:00:00+00:00" },
      { id: "doc", doc_type: "gefahrgut_beauftragter" as const, state: "provided" as const, issued_on: "2026-08-15", created_at: "2026-09-01T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("gefahrgut_beauftragter")?.id).toBe("na");
  });
  it("два документа: более ранняя дата выдачи не вытесняет свежую, даже если загружена позже", () => {
    const docs = [
      { id: "new", doc_type: "handelsregister" as const, state: "provided" as const, issued_on: "2026-09-01", created_at: "2026-09-01T09:00:00+00:00" },
      { id: "late-old", doc_type: "handelsregister" as const, state: "provided" as const, issued_on: "2026-01-01", created_at: "2026-09-10T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("handelsregister")?.id).toBe("new");
  });
});
