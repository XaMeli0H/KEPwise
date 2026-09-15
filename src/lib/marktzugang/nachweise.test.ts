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
  // 14.09 владелец сократил лист с 32 позиций до 14: остальные его заказчикам
  // не требуются. Номера пересчитаны подряд — дыр быть не должно.
  it("покрывает все 14 позиций листа по порядку, номера 1–14 без дыр", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
    expect(MA_DOCUMENT_TYPES.map((dt) => NACHWEIS_RULES[dt].no)).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 1),
    );
  });
  it("1–6 нужны для договора и ad-hoc, 7–14 — только для договора", () => {
    for (const dt of MA_DOCUMENT_TYPES) {
      expect(NACHWEIS_RULES[dt].group).toBe(NACHWEIS_RULES[dt].no <= 6 ? "both" : "contract");
    }
  });
  it("срок вручную — у EU-лицензии и PQ", () => {
    expect([...UNTIL_EXPIRY_TYPES].sort()).toEqual(["eu_lizenz", "pq"]);
  });
  it("Unbedenklichkeit Finanzamt/Krankenkasse — раз в полгода", () => {
    expect(NACHWEIS_RULES.finanzamt_unbedenklichkeit.cycle).toBe("half_yearly");
    expect(NACHWEIS_RULES.krankenkasse_unbedenklichkeit.cycle).toBe("half_yearly");
  });
  it("название — номер листа плюс немецкое имя", () => {
    expect(nachweisTitle("gewerbeanmeldung")).toBe("2. Gewerbeanmeldung");
  });
  it("снятая позиция не роняет экран: показываем ключ вместо имени", () => {
    expect(nachweisTitle("sanktionsliste")).toBe("sanktionsliste");
  });
  it("названия и циклы, изменённые владельцем 14.09", () => {
    expect(NACHWEIS_RULES.bonitaet.title).toBe("Bonitätsauskunft");
    expect(NACHWEIS_RULES.finanzamt_unbedenklichkeit.title).toBe("Bescheinigung in Steuersachen");
    expect(NACHWEIS_RULES.handelsregister.cycle).toBe("half_yearly");
    expect(NACHWEIS_RULES.ubb_bg.cycle).toBe("half_yearly");
  });
});

describe("isDocRequired", () => {
  const base = { gueterkraftRequired: false, registrationStarted: false };
  it("EU-лицензия — только при тяжёлом парке", () => {
    expect(isDocRequired("eu_lizenz", base)).toBe(false);
    expect(isDocRequired("eu_lizenz", { ...base, gueterkraftRequired: true })).toBe(true);
  });
  it("BNetzA — после подачи заявления", () => {
    expect(isDocRequired("bnetza", base)).toBe(false);
    expect(isDocRequired("bnetza", { ...base, registrationStarted: true })).toBe(true);
  });
  it("остальные позиции лист требует всегда", () => {
    expect(isDocRequired("briefbogen", base)).toBe(true);
    expect(isDocRequired("ihk", base)).toBe(true);
  });
});

describe("nachweisValidUntil", () => {
  it("yearly = issued + 12 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "bonitaet", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2027-01-15");
  });
  it("half_yearly = issued + 6 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "finanzamt_unbedenklichkeit", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2026-07-15");
  });
  it("until_expiry берёт дату из документа", () => {
    expect(
      nachweisValidUntil({ doc_type: "eu_lizenz", issued_on: "2020-01-01", valid_until: "2030-06-01" }),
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
  const doc = { doc_type: "bonitaet" as const, issued_on: "2026-01-15", valid_until: null };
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
    const licence = { doc_type: "eu_lizenz" as const, issued_on: "2024-01-01", valid_until: null };
    expect(nachweisStatus(licence, "2026-08-30", true)).toBe("missing");
  });
  it("«gibts nicht» → not_required, даже если позиция обязательна", () => {
    const na = { doc_type: "ihk" as const, issued_on: "2026-08-01", valid_until: null, state: "not_applicable" as const };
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
      { id: "na", doc_type: "ihk" as const, state: "not_applicable" as const, issued_on: "2026-09-01", created_at: "2026-09-01T09:00:00+00:00" },
      { id: "doc", doc_type: "ihk" as const, state: "provided" as const, issued_on: "2026-08-15", created_at: "2026-09-08T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("ihk")?.id).toBe("doc");
  });
  it("отметка «Nicht zutreffend» после документа остаётся свежайшей", () => {
    const docs = [
      { id: "na", doc_type: "ihk" as const, state: "not_applicable" as const, issued_on: "2026-09-08", created_at: "2026-09-08T09:00:00+00:00" },
      { id: "doc", doc_type: "ihk" as const, state: "provided" as const, issued_on: "2026-08-15", created_at: "2026-09-01T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("ihk")?.id).toBe("na");
  });
  it("два документа: более ранняя дата выдачи не вытесняет свежую, даже если загружена позже", () => {
    const docs = [
      { id: "new", doc_type: "handelsregister" as const, state: "provided" as const, issued_on: "2026-09-01", created_at: "2026-09-01T09:00:00+00:00" },
      { id: "late-old", doc_type: "handelsregister" as const, state: "provided" as const, issued_on: "2026-01-01", created_at: "2026-09-10T09:00:00+00:00" },
    ];
    expect(latestByType(docs).get("handelsregister")?.id).toBe("new");
  });
});
