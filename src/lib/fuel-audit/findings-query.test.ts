// Сторож экрана аудита: название правила вместо кода, фраза с числами из `details`,
// порядок списка, вкладки и рейтинг.
//
// Главное, что здесь проверяется, — обещание решений 24 и 35: человек не видит «A1».
// Поэтому тест идёт от КОДОВ ДВИЖКА (rules.ts): появилось правило — у него обязано быть
// название и фраза в шести локалях, иначе на экране встанет ключ вместо текста.
import { describe, expect, it } from "vitest";
import { messages, LOCALES } from "@/lib/i18n/messages";
import {
  auditHref,
  auditKpi,
  buildRating,
  cardHandoverHref,
  findingText,
  isSetupFinding,
  matchesTab,
  parseKind,
  parseTab,
  repeatKey,
  ruleNameKey,
  RULE_NAME_KEYS,
  sortFindings,
  type FindingRow,
} from "./findings-query";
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
};

describe("название правила вместо кода", () => {
  it("у каждого кода движка есть своё название", () => {
    const keys = RULES.map((rule) => ruleNameKey({ rule }));
    expect(keys.every((k) => k !== "auditRuleOther"), `без названия: ${RULES.filter((r) => ruleNameKey({ rule: r }) === "auditRuleOther").join(", ")}`).toBe(true);
    // Правила не должны делить одно название: фильтр по виду отклонения слил бы их в один чип.
    expect(new Set(keys).size).toBe(RULES.length);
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

describe("вкладки и фильтр", () => {
  it("настроечные находки не попадают в общий список", () => {
    const setup = row({ severity: "info", details: { reason: "no_price" } });
    expect(isSetupFinding(setup)).toBe(true);
    expect(matchesTab(setup, "open")).toBe(false);
    expect(matchesTab(setup, "setup")).toBe(true);
  });

  it("ушедшая находка живёт только на своей вкладке", () => {
    const gone = row({ resolved_gone: true, status: "checked" });
    expect(matchesTab(gone, "checked")).toBe(false);
    expect(matchesTab(gone, "gone")).toBe(true);
  });

  it("чужая вкладка и чужой фильтр из адреса не ломают экран", () => {
    expect(parseTab("сломано")).toBe("open");
    expect(parseKind("A1")).toBeNull();
    expect(parseKind("auditRuleTwoInRow")).toBe("auditRuleTwoInRow");
  });

  it("адрес несёт период, вкладку и фильтр", () => {
    const period = { from: "2026-09-01", to: "2026-09-15", preset: "invoice_1_15" as const };
    expect(auditHref(period)).toBe("/fuel/audit?preset=invoice_1_15&anchor=2026-09-01");
    expect(auditHref(period, "setup", "auditRuleNoTank")).toContain("tab=setup&kind=auditRuleNoTank");
  });
});

describe("порядок и счётчики", () => {
  it("важные сверху, внутри — свежие", () => {
    const rows = [
      row({ id: "a", severity: "soft", period_to: "2026-09-15" }),
      row({ id: "b", severity: "hard", period_to: "2026-09-01" }),
      row({ id: "c", severity: "hard", period_to: "2026-09-10" }),
      row({ id: "d", severity: "info", period_to: "2026-09-20" }),
    ];
    expect(sortFindings(rows).map((r) => r.id)).toEqual(["c", "b", "a", "d"]);
  });

  it("новых считает без настроечных и без ушедших", () => {
    const kpi = auditKpi([
      row({ id: "1", severity: "hard" }),
      row({ id: "2", severity: "soft", status: "checked" }),
      row({ id: "3", severity: "info" }),
      row({ id: "4", severity: "hard", resolved_gone: true }),
    ]);
    expect(kpi).toEqual({ fresh: 1, hard: 1, reviewed: 1, setup: 1, gone: 1 });
  });
});

describe("рейтинг за период", () => {
  const weights = { hard: 3, soft: 1, info: 0 };

  it("считает вес открытых и проверенных, объяснённые не считает", () => {
    const rating = buildRating(
      [
        row({ id: "1", rule: "A2", severity: "hard", vehicle_id: "v1" }),
        row({ id: "2", rule: "N", severity: "soft", vehicle_id: "v1", status: "checked" }),
        row({ id: "3", rule: "A2", severity: "hard", vehicle_id: "v2", status: "explained" }),
      ],
      weights,
      new Set<string>(),
    );
    expect(rating.vehicles).toEqual([{ id: "v1", score: 4, hard: 1 }]);
  });

  it("повтор того же правила в прошлом периоде добавляет балл", () => {
    const rating = buildRating(
      [row({ id: "1", rule: "A2", severity: "hard", vehicle_id: "v1" })],
      weights,
      new Set([repeatKey("veh", "v1", "A2")]),
    );
    expect(rating.vehicles[0].score).toBe(4);
  });

  it("ушедшие находки в рейтинг не идут", () => {
    const rating = buildRating([row({ id: "1", severity: "hard", card_id: "c1", resolved_gone: true })], weights, new Set());
    expect(rating.cards).toEqual([]);
  });
});
