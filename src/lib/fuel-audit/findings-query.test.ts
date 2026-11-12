// Сторож экрана аудита: название правила вместо кода, фраза с числами из `details`,
// порядок списка и группы экрана месяца.
//
// Главное, что здесь проверяется, — обещание решений 24 и 35: человек не видит «A1».
// Поэтому тест идёт от КОДОВ ДВИЖКА (rules.ts): появилось правило — у него обязано быть
// название и фраза в шести локалях, иначе на экране встанет ключ вместо текста.
import { describe, expect, it } from "vitest";
import { messages, LOCALES } from "@/lib/i18n/messages";
import {
  cardHandoverHref,
  findingText,
  isSetupFinding,
  parseKind,
  secondLine,
  ruleNameKey,
  RULE_NAME_KEYS,
  sortFindings,
  sortForMonth,
  splitForMonth,
  type FindingRow,
} from "./findings-query";
import { monthSummary, type MonthInput } from "./month";
import type { RuleCode } from "./rules";

/** Все коды движка — список из rules.ts, дословно. */
const RULES: RuleCode[] = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11", "P", "N", "K"];

/** Формат без локали: тест смотрит на состав фразы, а не на запятые в числах. */
const fmt = {
  num: (v: number, digits = 0) => v.toFixed(digits),
  date: (iso: string) => iso,
  dateTime: (iso: string) => iso,
  label: (key: string) => `[${key}]`,
};

function row(over: Partial<FindingRow> = {}): FindingRow {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    rule: "A1",
    severity: "soft",
    subject_kind: "transaction",
    transaction_id: null,
    vehicle_id: null,
    card_id: null,
    period_from: "2026-09-01",
    period_to: "2026-09-15",
    details: {},
    status: "open",
    note: "",
    status_by: null,
    status_at: null,
    first_seen_at: "2026-09-16T08:00:00Z",
    last_seen_at: "2026-09-16T08:00:00Z",
    resolved_gone: false,
    ...over,
  };
}

/** Находки-образцы с теми же `details`, что кладёт движок. */
const SAMPLES: Record<string, { severity: string; details: Record<string, string | number> }> = {
  A1: {
    severity: "soft",
    details: { hoursSince: 2.5, thresholdHours: 6, liters: 40, product: "diesel", previousAt: "2026-09-20T17:16", previousLiters: 55 },
  },
  A2: { severity: "hard", details: { liters: 90, capacity: 80, limit: 80, product: "diesel", date: "2026-09-20" } },
  "A2:no_tank": { severity: "info", details: { reason: "no_tank", products: "diesel, adblue", transactions: 12 } },
  A3: { severity: "soft", details: { liters: 4, threshold: 15, product: "diesel", date: "2026-09-20" } },
  A4: { severity: "soft", details: { date: "2026-09-20", weekday: 7, liters: 50, time: "09:10" } },
  A5: { severity: "soft", details: { date: "2026-10-03", holiday: "germanUnity", liters: 50, time: "09:10" } },
  A6: { severity: "soft", details: { time: "23:40", from: "05:00", to: "19:00", date: "2026-09-20", liters: 50 } },
  A7: { severity: "hard", details: { reason: "status", status: "in_maintenance", date: "2026-09-20", time: "09:10", liters: 50 } },
  "A7:handover": {
    severity: "hard",
    details: { reason: "handover", actSubmittedAt: "2026-09-20T07:00:00Z", windowHours: 2, date: "2026-09-20", time: "09:10", liters: 50 },
  },
  A8: { severity: "hard", details: { date: "2026-09-20", liters: 120, capacity: 80, product: "diesel", count: 3, card: "7008 4412" } },
  A9: { severity: "hard", details: { count: 7, reasons: "no_card, no_holder", card: "7008 4412", liters: 310 } },
  A10: { severity: "info", details: { reason: "no_price", product: "diesel", date: "2026-09-20", liters: 50 } },
  P: {
    severity: "hard",
    details: { reason: "corridor", from: "2026-08-31T21:59:00Z", to: "2026-09-30T21:59:00Z", km: 2400, days: 30, intervals: 3, consumption: 41.2, product: "diesel", min: 5, max: 35 },
  },
  "P:not_growing": {
    severity: "hard",
    details: { reason: "not_growing", from: "2026-08-31T21:59:00Z", to: "2026-09-30T21:59:00Z", km: 0, days: 30, intervals: 1, min: 5, max: 35 },
  },
  N: {
    severity: "soft",
    details: { product: "diesel", consumption: 12.4, norm: 7, tolerancePercent: 15, liters: 297.6, km: 2400, theoretical: 168, limit: 193.2, overLiters: 129.6, estimated: 0 },
  },
  A11: {
    severity: "soft",
    details: { reason: "group", product: "diesel", consumption: 14.2, bound: 12.5, median: 10.5, count: 6, estimated: 0 },
  },
  "A11:lastYear": {
    severity: "soft",
    details: { reason: "lastYear", product: "diesel", consumption: 13, lastYear: 10, limit: 12, factor: 1.2, minSize: 4, groupSize: 3, estimated: 0 },
  },
  K: {
    severity: "soft",
    details: {
      km: 1700, expectedKm: 1380, percent: 23, tolerancePercent: 15, limit: 1587,
      days: 10, skipped: 1, holidays: 1, drivers: 2, byDriver: "emp-1:6:780;emp-2:4:600",
    },
  },
  // Месячная находка до 11.11: даты показаний есть, источников и рабочих дней ещё нет.
  "K:monthOld": {
    severity: "soft",
    details: {
      km: 3300, expectedKm: 2640, percent: 25, tolerancePercent: 15, limit: 3036, days: 22, skipped: 0, holidays: 0, drivers: 1,
      byDriver: "emp-1:22:2640", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10000, toKm: 13300,
    },
  },
  "K:month": {
    severity: "soft",
    details: {
      km: 3300, expectedKm: 2640, percent: 25, tolerancePercent: 15, limit: 3036, days: 22, skipped: 0, holidays: 0, drivers: 1,
      byDriver: "emp-1:22:2640", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10000, toKm: 13300,
      fromSource: "handover", toSource: "manual", workdays: 22,
    },
  },
  "K:plan_gaps": {
    severity: "soft",
    details: {
      reason: "plan_gaps", km: 2400, expectedKm: 960, percent: 150, tolerancePercent: 15, limit: 1104, days: 8, skipped: 0, holidays: 0,
      drivers: 1, byDriver: "emp-1:8:960", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10000, toKm: 12400,
      fromSource: "manual", toSource: "repair", workdays: 22,
    },
  },
  "K:readings": {
    severity: "soft",
    details: {
      reason: "readings", km: 14683, expectedKm: 5096, percent: 188, tolerancePercent: 7, limit: 5452.72, days: 26, skipped: 0, holidays: 0,
      drivers: 1, byDriver: "emp-1:26:5096", fromDay: "2026-09-27", toDay: "2026-11-02", fromKm: 227000, toKm: 241683,
      fromSource: "handover", toSource: "manual", workdays: 26,
    },
  },
};

describe("название правила вместо кода", () => {
  it("у каждого кода движка есть своё название", () => {
    const keys = RULES.map((rule) => ruleNameKey({ rule }));
    expect(keys.every((k) => k !== "auditRuleOther"), `без названия: ${RULES.filter((r) => ruleNameKey({ rule: r }) === "auditRuleOther").join(", ")}`).toBe(true);
    // Правила не должны делить одно название: фильтр по виду отклонения слил бы их в один чип.
    expect(new Set(keys).size).toBe(RULES.length);
  });

  it("три вида находки о пробеге названы по-разному, и ни один — настроечным пробелом", () => {
    const names = [undefined, "plan_gaps", "readings"].map((reason) => ruleNameKey({ rule: "K", details: reason ? { reason } : {} }));
    expect(new Set(names).size).toBe(3);
    expect(names).not.toContain("auditRuleOther");
    // Находка, записанная до 11.11 (без `reason`), остаётся «перепробегом».
    expect(ruleNameKey({ rule: "K", details: null })).toBe("auditRuleOverKm");
  });

  it("настроечный вариант правила назван отдельно от отклонения", () => {
    expect(ruleNameKey({ rule: "A2" })).not.toBe(ruleNameKey({ rule: "A2", details: { reason: "no_tank" } }));
  });

  it("неизвестное правило не печатает свой код", () => {
    expect(ruleNameKey({ rule: "X99" })).toBe("auditRuleOther");
  });

  it("ни одно название не содержит кода правила", () => {
    for (const locale of LOCALES) {
      for (const key of RULE_NAME_KEYS) {
        const text = messages[locale][key];
        expect(text, `${locale}: нет ключа ${key}`).toBeTruthy();
        expect(/\b(A\d{1,2}|P|N)\b/.test(text), `${locale}/${key}: в названии виден код правила — «${text}»`).toBe(false);
      }
    }
  });
});

describe("фраза находки", () => {
  it.each(Object.entries(SAMPLES))("%s собирается из details", (name, sample) => {
    const rule = name.split(":")[0];
    const text = findingText({ rule, severity: sample.severity, details: sample.details }, fmt);
    expect(text.key).not.toBe("auditTextOther");
    // Плейсхолдеры шаблона и переданные значения обязаны совпадать: незаполненный
    // «{liters}» доезжает до экрана молча.
    const template = messages.de[text.key];
    expect(template, `нет ключа ${text.key}`).toBeTruthy();
    const holes = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    expect(holes.filter((h) => !(h in text.values)), `${text.key}: нечем заполнить`).toEqual([]);
  });

  it("вторая строка тоже заполнена целиком — у каждой находки, где она есть", () => {
    for (const [name, sample] of Object.entries(SAMPLES)) {
      const text = findingText({ rule: name.split(":")[0], severity: sample.severity, details: sample.details }, fmt);
      if (!text.extra) continue;
      const template = messages.de[text.extra.key];
      expect(template, `нет ключа ${text.extra.key}`).toBeTruthy();
      const holes = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(holes.filter((h) => !(h in text.extra!.values)), `${name} / ${text.extra.key}: нечем заполнить`).toEqual([]);
    }
  });

  it("пробег: карточка называет источники показаний и рабочие дни отрезка", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:month"].details }, fmt);
    expect(text.key).toBe("auditTextOverKm");
    expect(text.extra?.key).toBe("auditTextKmSpanSources");
    expect(text.extra?.values).toMatchObject({ fromSource: "[rptSourceHandover]", toSource: "[rptSourceManual]", workdays: "22", days: "22" });
  });

  it("пробег: находка, записанная до 11.11, читается прежней строкой", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:monthOld"].details }, fmt);
    expect(text.extra?.key).toBe("auditTextOverKmSpan");
  });

  it("пробег: «план неполный» говорит, на сколько рабочих дней плана нет", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:plan_gaps"].details }, fmt);
    expect(text.key).toBe("auditTextKmPlanGaps");
    expect(text.values).toMatchObject({ days: "8", workdays: "22", missing: "14" });
    expect(text.extra?.values.toSource).toBe("[odoSourceRepair]");
  });

  it("пробег: «проверь показания» не называет процент перепробега", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:readings"].details }, fmt);
    expect(text.key).toBe("auditTextKmReadings");
    expect("percent" in text.values).toBe(false);
  });

  it("перерасход называет процент, посчитанный из чисел находки", () => {
    const text = findingText({ rule: "N", severity: "soft", details: SAMPLES.N.details }, fmt);
    // 297,6 л против 168 л по норме — это ровно +77 %, как в примере спека.
    expect(text.values.percent).toBe("77");
    expect(text.extra?.key).toBe("auditTextOverNormDetail");
  });

  it("оценочный расход показывается со знаком «примерно»", () => {
    const text = findingText({ rule: "N", severity: "soft", details: { ...SAMPLES.N.details, estimated: 1 } }, fmt);
    expect(text.values.consumption.startsWith("≈")).toBe(true);
  });

  it("мусор одометра называет число остальных отрезков", () => {
    const text = findingText({ rule: "P", severity: "hard", details: SAMPLES.P.details }, fmt);
    expect(text.extra).toEqual({ key: "auditTextMoreIntervals", values: { n: "2" } });
  });

  it("единственный отрезок второй строки не добавляет", () => {
    const text = findingText({ rule: "P", severity: "hard", details: SAMPLES["P:not_growing"].details }, fmt);
    expect(text.extra).toBeUndefined();
  });

  it("праздник называется по имени, а не ключом", () => {
    const text = findingText({ rule: "A5", severity: "soft", details: SAMPLES.A5.details }, fmt);
    expect(text.values.holiday).toBe("[holidayGermanUnity]");
  });

  it("причины непривязанных заправок переводятся, а не выводятся кодом", () => {
    const text = findingText({ rule: "A9", severity: "hard", details: SAMPLES.A9.details }, fmt);
    expect(text.values.reasons).toBe("[fuelResolutionNoCard], [fuelResolutionNoHolder]");
  });

  it("время предыдущей заправки берётся как есть, без сдвига пояса", () => {
    const text = findingText({ rule: "A1", severity: "soft", details: SAMPLES.A1.details }, fmt);
    expect(text.values.prev).toBe("2026-09-20 17:16");
  });

  it("все ключи фраз есть во всех шести локалях", () => {
    const keys = new Set<string>();
    for (const [name, sample] of Object.entries(SAMPLES)) {
      const text = findingText({ rule: name.split(":")[0], severity: sample.severity, details: sample.details }, fmt);
      keys.add(text.key);
      if (text.extra) keys.add(text.extra.key);
    }
    keys.add("auditTextOther");
    const missing: string[] = [];
    for (const locale of LOCALES) {
      for (const key of keys) if (!messages[locale][key]) missing.push(`${locale}: ${key}`);
    }
    expect(missing, `нет переводов:\n${missing.join("\n")}`).toEqual([]);
  });
});

describe("ссылка на журнал передач карты", () => {
  it("у находки с картой ведёт на карточку этой карты", () => {
    const finding = row({ rule: "A9", card_id: "card-1" });
    expect(cardHandoverHref(finding)).toBe("/cards/registry/card-1");
  });

  it("у находки без карты (машина за период) ссылки нет", () => {
    const finding = row({ rule: "N", vehicle_id: "veh-1", card_id: null });
    expect(cardHandoverHref(finding)).toBeNull();
  });
});

describe("настройка и фильтр", () => {
  it("настроечная находка отличается по важности", () => {
    expect(isSetupFinding(row({ severity: "info", details: { reason: "no_price" } }))).toBe(true);
    expect(isSetupFinding(row({ severity: "soft" }))).toBe(false);
  });

  it("чужой фильтр из адреса не ломает экран", () => {
    expect(parseKind("A1")).toBeNull();
    expect(parseKind("auditRuleTwoInRow")).toBe("auditRuleTwoInRow");
  });
});

describe("порядок общего списка", () => {
  it("важные сверху, внутри — свежие", () => {
    const rows = [
      row({ id: "a", severity: "soft", period_to: "2026-09-15" }),
      row({ id: "b", severity: "hard", period_to: "2026-09-01" }),
      row({ id: "c", severity: "hard", period_to: "2026-09-10" }),
      row({ id: "d", severity: "info", period_to: "2026-09-20" }),
    ];
    expect(sortFindings(rows).map((r) => r.id)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("порядок находок на экране месяца", () => {
  const ids = (rows: FindingRow[]) => sortForMonth(rows).map((f) => f.id);

  it("жёсткая с 20 л стоит выше мягкой с 500 л", () => {
    expect(ids([
      row({ id: "soft", severity: "soft", details: { liters: 500 } }),
      row({ id: "hard", severity: "hard", details: { liters: 20 } }),
    ])).toEqual(["hard", "soft"]);
  });

  it("среди жёстких 90 л выше 20 л", () => {
    expect(ids([
      row({ id: "h20", severity: "hard", details: { liters: 20 } }),
      row({ id: "h90", severity: "hard", details: { liters: "90" } }),
    ])).toEqual(["h90", "h20"]);
  });

  it("жёсткая без литров — после жёстких с литрами, но выше мягких", () => {
    expect(ids([
      row({ id: "soft", severity: "soft", details: { liters: 500 } }),
      row({ id: "none", severity: "hard", details: {} }),
      row({ id: "h20", severity: "hard", details: { liters: 20 } }),
    ])).toEqual(["h20", "none", "soft"]);
  });

  it("равные литры не прыгают между обновлениями: решает id", () => {
    expect(ids([
      row({ id: "b", severity: "soft", details: { liters: 10 } }),
      row({ id: "a", severity: "soft", details: { liters: 10 } }),
    ])).toEqual(["a", "b"]);
  });
});

describe("группы находок на экране месяца", () => {
  const closedAt = "2026-10-05T10:00:00Z";

  it("привязка, открытые, с решением, настройка и ушедшие расходятся по своим группам", () => {
    const g = splitForMonth([
      row({ id: "a9", rule: "A9", severity: "hard" }),
      row({ id: "a9-done", rule: "A9", severity: "hard", status: "violation" }),
      row({ id: "open", severity: "hard" }),
      row({ id: "old", status: "checked" }),
      row({ id: "info", rule: "A10", severity: "info" }),
      row({ id: "gone", resolved_gone: true }),
    ], null);
    expect(g.binding.map((f) => f.id)).toEqual(["a9"]);
    expect(g.bindingDecided.map((f) => f.id)).toEqual(["a9-done"]);
    expect(g.open.map((f) => f.id)).toEqual(["open"]);
    // Старое «проверено» — это решение «в порядке», а не открытая находка.
    expect(g.decided.map((f) => f.id)).toEqual(["old"]);
    expect(g.setup.map((f) => f.id)).toEqual(["info"]);
    expect(g.gone.map((f) => f.id)).toEqual(["gone"]);
    expect(g.late).toEqual([]);
  });

  it("мягкая, открытая системой после закрытия, — отдельной группой; жёсткая остаётся в открытых", () => {
    const g = splitForMonth([
      row({ id: "late", severity: "soft", first_seen_at: "2026-10-06T08:00:00Z" }),
      row({ id: "hard", severity: "hard", first_seen_at: "2026-10-06T08:00:00Z" }),
      row({ id: "before", severity: "soft", first_seen_at: "2026-10-01T08:00:00Z" }),
      // Решение вернул человек после закрытия: это его действие, а не новая находка системы.
      row({ id: "returned", severity: "soft", status_by: "u1", status_at: "2026-10-07T08:00:00Z" }),
    ], closedAt);
    expect(g.late.map((f) => f.id)).toEqual(["late"]);
    expect(g.open.map((f) => f.id).sort()).toEqual(["before", "hard", "returned"]);
  });

  it("месяц не закрывали — группы «после закрытия» нет", () => {
    expect(splitForMonth([row({ severity: "soft", first_seen_at: "2026-10-06T08:00:00Z" })], null).late).toEqual([]);
  });
});

describe("экран и счётчик делят находки одинаково", () => {
  const closedAt = "2026-10-05T10:00:00Z";
  const rows = [
    row({ id: "a9", rule: "A9", severity: "hard" }),
    row({ id: "a9-done", rule: "A9", severity: "hard", status: "ok" }),
    row({ id: "hard", severity: "hard" }),
    row({ id: "hard-late", severity: "hard", first_seen_at: "2026-10-06T08:00:00Z" }),
    row({ id: "soft", severity: "soft", first_seen_at: "2026-10-01T08:00:00Z" }),
    row({ id: "soft-late", severity: "soft", first_seen_at: "2026-10-06T08:00:00Z" }),
    row({ id: "soft-lapsed", severity: "soft", first_seen_at: "2026-09-20T08:00:00Z", status_at: "2026-10-06T09:00:00Z" }),
    row({ id: "soft-returned", severity: "soft", status_by: "u1", status_at: "2026-10-07T08:00:00Z" }),
    row({ id: "old-verdict", severity: "soft", status: "explained" }),
    row({ id: "info", rule: "A10", severity: "info" }),
    row({ id: "gone", severity: "hard", resolved_gone: true }),
  ];
  const input = (closed: boolean): MonthInput => ({
    month: "2026-09", today: "2026-10-11", auditStart: "2026-09", reconcile: false,
    events: closed
      ? [{
          id: "e1", organization_id: "o", month: "2026-09-01", kind: "closed", half: null, vehicle_id: null,
          reason_code: "manual", reason: "", details: {}, actor_id: "u1", created_at: closedAt,
        } as MonthInput["events"][number]]
      : [],
    halves: [
      { half: 1, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null },
      { half: 2, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null },
    ],
    txCount: 10,
    findings: rows,
    vehicles: [],
  });

  it.each([[false], [true]])("месяц закрывали: %s — «Привязка», «Находки» и «после закрытия» совпадают со счётчиком", (closed) => {
    const summary = monthSummary(input(closed));
    const groups = splitForMonth(rows, closed ? closedAt : null);
    expect(groups.binding.length).toBe(summary.step2);
    expect(groups.open.length).toBe(summary.step4);
    expect(groups.late.length).toBe(summary.lateSoft);
  });

  it("после закрытия в счётчике остаются жёсткие и то, что вернул человек", () => {
    expect(splitForMonth(rows, closedAt).late.map((f) => f.id).sort()).toEqual(["soft-lapsed", "soft-late"]);
  });
});

describe("пробег: дни по норме без тура (286)", () => {
  const withFlex = { ...SAMPLES["K:month"].details, flexDays: 11, flexNorm: 200 };

  it("карточка называет число дней и норму", () => {
    const text = findingText({ rule: "K", severity: "soft", details: withFlex }, fmt);
    expect(text.flex).toEqual({ key: "auditTextKmFlexDays", values: { days: "11", norm: "200" } });
  });
  it("и у «план неполный», и у «проверь показания»", () => {
    for (const sample of ["K:plan_gaps", "K:readings"]) {
      const text = findingText({ rule: "K", severity: "soft", details: { ...SAMPLES[sample].details, flexDays: 3, flexNorm: 180 } }, fmt);
      expect(text.flex?.values).toEqual({ days: "3", norm: "180" });
    }
  });
  it("без дней по норме — строки нет", () => {
    expect(findingText({ rule: "K", severity: "soft", details: SAMPLES["K:month"].details }, fmt).flex).toBeUndefined();
    expect(findingText({ rule: "K", severity: "soft", details: { ...SAMPLES["K:month"].details, flexDays: 0, flexNorm: 200 } }, fmt).flex).toBeUndefined();
  });
  it("мусор в details не даёт строку: берём только конечные положительные числа", () => {
    for (const bad of [{ flexDays: -2, flexNorm: 200 }, { flexDays: 5, flexNorm: 0 }, { flexDays: "abc", flexNorm: 200 }, { flexDays: 5 }, { flexNorm: 200 }] as Record<string, string | number>[]) {
      const text = findingText({ rule: "K", severity: "soft", details: { ...SAMPLES["K:month"].details, ...bad } }, fmt);
      expect(text.flex, JSON.stringify(bad)).toBeUndefined();
    }
  });
  it("вторая строка: «где меняют» — только тому, кто откроет «Туры»", () => {
    const text = findingText({ rule: "K", severity: "soft", details: withFlex }, fmt);
    expect(secondLine(text, { canEditFlexNorm: true }).map((p) => p.key)).toEqual(["auditTextKmSpanSources", "auditTextKmFlexDays", "auditKmFlexWhere"]);
    expect(secondLine(text, { canEditFlexNorm: false }).map((p) => p.key)).toEqual(["auditTextKmSpanSources", "auditTextKmFlexDays"]);
    // Ссылка на «Туры» локации машины: своя локация — без названия, чужая — с названием.
    const own = secondLine(text, { canEditFlexNorm: true, flexWhere: { href: "/daily/tours#flex-norm-row", place: null } });
    expect(own[2]).toEqual({ key: "auditKmFlexWhere", values: {}, link: { href: "/daily/tours#flex-norm-row" } });
    const other = secondLine(text, { canEditFlexNorm: true, flexWhere: { href: "/locations/open?org=d&to=x", place: "Depot Süd" } });
    expect(other[2]).toEqual({ key: "auditKmFlexWhereAt", values: { name: "Depot Süd" }, link: { href: "/locations/open?org=d&to=x" } });
    // Локация, куда хода нет: слова с названием, без ссылки.
    const closed = secondLine(text, { canEditFlexNorm: true, flexWhere: { href: null, place: "Depot Süd" } });
    expect(closed[2]).toEqual({ key: "auditKmFlexWhereAt", values: { name: "Depot Süd" } });
    // Без права менять норму ссылки нет, какой бы адрес ни дали.
    expect(secondLine(text, { canEditFlexNorm: false, flexWhere: { href: "/daily/tours", place: null } })).toHaveLength(2);
  });
  it("без дней по норме «где меняют» не пишется никому", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:month"].details }, fmt);
    expect(secondLine(text, { canEditFlexNorm: true }).map((p) => p.key)).toEqual(["auditTextKmSpanSources"]);
    expect(secondLine({ key: "x", values: {} }, { canEditFlexNorm: true })).toEqual([]);
  });
  it("слова фразы читаются при 1, 2 и 5 днях во всех языках: число не стоит перед существительным", () => {
    for (const locale of LOCALES) {
      for (const key of ["auditTextKmFlexDays", "auditKmFlexWhere"]) {
        expect(messages[locale][key], `${locale}/${key}`).toBeTruthy();
      }
      expect(messages[locale].auditTextKmFlexDays).toMatch(/\{days\}\s*×\s*\{norm\}/);
    }
  });
});
