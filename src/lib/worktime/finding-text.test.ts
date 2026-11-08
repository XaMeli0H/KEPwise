import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import type { Finding, FindingCode } from "./checks";
import { FINDING_KEYS, findingMessage, formatCents, formatIsoDate, shortDay, sortFindings } from "./finding-text";

// Каждый вариант каждого кода из checks.ts / view.ts — с параметрами, как их
// выдают проверки. Новый код в FindingCode без строки здесь уронит тест «все коды».
const SAMPLES: Finding[] = [
  { code: "D-CODE", severity: "E", date: "2026-09-04", params: { code: "U" } },
  { code: "D-10H", severity: "E", date: "2026-09-05", params: { netMinutes: 630 } },
  { code: "D-SUNDAY", severity: "W", date: "2026-09-13", params: { kind: "sunday" } },
  { code: "D-SUNDAY", severity: "W", date: "2026-10-03", params: { kind: "holiday" } },
  { code: "D-EMPTY", severity: "W", date: "2026-09-09" },
  { code: "D-WE", severity: "W", date: "2026-09-10" },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "vacation" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "sick" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "unpaid" } },
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "other" } },
  { code: "D-ABS", severity: "W", date: "2026-09-12", params: { reason: "code_without_record", code: "K" } },
  { code: "D-OUT", severity: "W", date: "2026-09-14" },
  { code: "M-MILO", severity: "E", params: { basis: "gross", shortfallCents: 12345, wageCents: 1282 } },
  { code: "M-MILO", severity: "E", params: { basis: "monthly", shortfallCents: 500, wageCents: 1282 } },
  { code: "M-MILO", severity: "E", params: { basis: "hourly", shortfallCents: null, rateCents: 1200, wageCents: 1282 } },
  { code: "M-AVG6", severity: "E", params: { months: 6, avgMinutes: 512, limitMinutes: 480 } },
  { code: "M-AVG6", severity: "I", params: { months: 3, avgMinutes: 500, limitMinutes: 480 } },
  { code: "M-MINIJOB", severity: "W", params: { earningsCents: 61000, limitCents: 55600 } },
  { code: "M-PAYDATE", severity: "W", params: { paidOn: "2026-11-05", deadline: "2026-10-30" } },
  { code: "M-TYPE", severity: "I" },
  // В конец: тесты выше ссылаются на SAMPLES по индексу.
  { code: "D-ABS", severity: "W", date: "2026-09-11", params: { reason: "work_on_absence", kind: "parental" } },
];

const LOCALES = Object.keys(messages) as (keyof typeof messages)[];

describe("findingMessage", () => {
  it("покрыт каждый код FindingCode", () => {
    const codes = Object.keys(FINDING_KEYS) as FindingCode[];
    expect(new Set(SAMPLES.map((s) => s.code))).toEqual(new Set(codes));
  });

  it("каждый ключ каждого кода есть во всех 6 языках", () => {
    const missing: string[] = [];
    for (const keys of Object.values(FINDING_KEYS)) {
      for (const key of keys) for (const l of LOCALES) if (!(key in messages[l])) missing.push(`${l}:${key}`);
    }
    expect(missing).toEqual([]);
  });

  it("выдаёт только ключи своего кода, и все {плейсхолдеры} заполнены", () => {
    for (const f of SAMPLES) {
      const m = findingMessage(f, "de");
      expect(FINDING_KEYS[f.code]).toContain(m.key);
      for (const l of LOCALES) {
        const text = interpolate((messages[l] as Record<string, string>)[m.key], m.params);
        expect(text, `${l}:${m.key}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("каждый ключ FINDING_KEYS реально выдаётся каким-то вариантом", () => {
    const used = new Set(SAMPLES.map((f) => findingMessage(f, "de").key));
    for (const keys of Object.values(FINDING_KEYS)) for (const k of keys) expect(used, k).toContain(k);
  });

  it("минуты — h:mm, деньги — евро, даты — дд.мм.гггг", () => {
    expect(findingMessage(SAMPLES[1], "de").params).toEqual({ net: "10:30" });
    const gross = findingMessage(SAMPLES[12], "de");
    expect(gross.key).toBe("wtFindingMMiloGross");
    expect(gross.params.amount).toMatch(/^123,45\s€$/);
    expect(gross.params.wage).toMatch(/^12,82\s€$/);
    const rate = findingMessage(SAMPLES[14], "de");
    expect(rate.key).toBe("wtFindingMMiloRate");
    expect(rate.params.rate).toMatch(/^12,00\s€$/);
    expect(findingMessage(SAMPLES[18], "de").params).toEqual({ paidOn: "05.11.2026", deadline: "30.10.2026" });
    expect(findingMessage(SAMPLES[16], "de")).toEqual({ key: "wtFindingMAvg6Forecast", params: { avg: "8:20", n: 3 } });
  });

  it("D-ABS с кодом без записи в KEPwise называет код", () => {
    expect(findingMessage(SAMPLES[10], "ru")).toEqual({ key: "wtFindingDAbsCode", params: { code: "K" } });
  });
});

describe("форматы", () => {
  it("formatCents: null — прочерк", () => {
    expect(formatCents(null, "de")).toBe("—");
    expect(formatCents(1282, "en")).toBe("€12.82");
  });
  it("formatIsoDate и shortDay не сдвигают день поясом", () => {
    expect(formatIsoDate("2026-03-29", "de")).toBe("29.03.2026");
    expect(shortDay("2026-03-29")).toBe("29.03.");
  });
});

describe("sortFindings", () => {
  it("E, потом W, потом I; внутри — по дате", () => {
    const sorted = sortFindings([
      { code: "M-AVG6", severity: "I", date: "2026-09-01" },
      { code: "D-EMPTY", severity: "W", date: "2026-09-05" },
      { code: "D-10H", severity: "E", date: "2026-09-09" },
      { code: "D-WE", severity: "W", date: "2026-09-02" },
    ]);
    expect(sorted.map((f) => `${f.severity}${f.date?.slice(8)}`)).toEqual(["E09", "W02", "W05", "I01"]);
  });
});
