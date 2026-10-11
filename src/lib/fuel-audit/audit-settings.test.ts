// Настройки аудита: строка в базе появляется только при первом сохранении
// (решение 20), поэтому у большинства организаций её нет вовсе, а у ранних —
// она половинчатая. Цена ошибки здесь тихая: NaN в пороге не падает, он просто
// делает каждое сравнение ложным — и движок молчит на всём парке, выглядя
// исправным. Поэтому разбор проверяем на мусоре, а не только на пустоте.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_AUDIT_SETTINGS, THRESHOLD_FIELDS, parseAuditSettings, parseStartMonthInput, thresholdsChanged } from "./audit-settings";

describe("DEFAULT_AUDIT_SETTINGS", () => {
  it("совпадает с умолчаниями миграции 158 — иначе экран и база разойдутся", () => {
    // Умолчания живут в двух местах: в `default` колонок и здесь. Разойдутся —
    // человек увидит на экране настроек одно, а движок посчитает по другому.
    expect(DEFAULT_AUDIT_SETTINGS).toEqual({
      a1Hours: 6,
      a2TankPercent: 100,
      a3MinLiters: 15,
      a6From: "05:00",
      a6To: "19:00",
      workDays: [1, 2, 3, 4, 5, 6],
      plausibleMin: 5,
      plausibleMax: 35,
      normTolerancePercent: 15,
      pMinDays: 7,
      pMinKm: 200,
      kmTolerancePercent: 15,
      // Шесть: на 4–5 машинах граница выброса по Тьюки совпадает с самой прожорливой,
      // и порог «4» означал бы молча выключенное сравнение с группой.
      groupMinSize: 6,
      auditStartMonth: null,
      reconcileInvoices: true,
    });
  });

  it("рабочие дни — копия, а не общий массив", () => {
    // Умолчания раздаются всем организациям; общий массив означал бы, что
    // правка настроек одной фирмы молча меняет пороги у остальных в том же
    // процессе (один сервер Next держит их все).
    const a = parseAuditSettings(null);
    const b = parseAuditSettings(null);
    a.workDays.push(7);
    expect(b.workDays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(DEFAULT_AUDIT_SETTINGS.workDays).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("parseAuditSettings", () => {
  it("строки нет — полные умолчания", () => {
    expect(parseAuditSettings(null)).toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(parseAuditSettings(undefined)).toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(parseAuditSettings({})).toEqual(DEFAULT_AUDIT_SETTINGS);
  });

  it("читает строку базы в snake_case, включая числа строками", () => {
    // numeric из PostgREST приходит числом, но через jsonb и формы — строкой;
    // «15» и 15 обязаны дать один порог.
    const s = parseAuditSettings({
      a1_hours: 8,
      a2_tank_percent: "110",
      a3_min_liters: "12.5",
      a6_from: "04:30:00",
      a6_to: "21:00:00",
      work_days: [1, 2, 3, 4, 5],
      plausible_min: 6,
      plausible_max: 30,
      norm_tolerance_percent: 20,
      p_min_days: 10,
      p_min_km: 500,
      km_tolerance_percent: 25,
      group_min_size: 6,
    });
    expect(s.a1Hours).toBe(8);
    expect(s.a2TankPercent).toBe(110);
    expect(s.a3MinLiters).toBe(12.5);
    // Время из колонки `time` приходит с секундами — сравнение «HH:MM» их не ждёт.
    expect(s.a6From).toBe("04:30");
    expect(s.a6To).toBe("21:00");
    expect(s.workDays).toEqual([1, 2, 3, 4, 5]);
    expect(s.pMinKm).toBe(500);
  });

  it("мусор в поле не даёт NaN — берётся умолчание", () => {
    // NaN не падает: `liters < NaN` просто всегда false, и правило молчит на
    // всём парке при зелёных тестах.
    const s = parseAuditSettings({
      a1_hours: "шесть",
      a3_min_liters: null,
      plausible_max: Number.NaN,
      p_min_km: Infinity,
      group_min_size: -4,
      a2_tank_percent: 0,
    });
    expect(s.a1Hours).toBe(6);
    expect(s.a3MinLiters).toBe(15);
    expect(s.plausibleMax).toBe(35);
    expect(s.pMinKm).toBe(200);
    // Ноль там, где он бессмыслен, — тоже мусор: группы из −4 машин и бака в 0 % не бывает.
    expect(s.groupMinSize).toBe(6);
    expect(s.a2TankPercent).toBe(100);
  });

  it("ноль там, где он осмыслен, доживает до движка и не подменяется умолчанием", () => {
    // «Допуск 0 %» значит «ловить любой перерасход», «мелкий долив 0 л» — «не считать
    // доливы мелкими», «отрезок от 0» — «проверять правдоподобие на любом интервале».
    // База такие значения принимает, форма их показывает — и если бы разбор подменял их
    // умолчанием, человек видел бы в поле свой ноль, а правила считали бы по 15 %.
    // Настройка, которая молча не действует, хуже настройки, которой нет.
    const s = parseAuditSettings({
      a3_min_liters: 0,
      norm_tolerance_percent: 0,
      p_min_days: 0,
      p_min_km: 0,
      km_tolerance_percent: 0,
    });
    expect(s.a3MinLiters).toBe(0);
    expect(s.normTolerancePercent).toBe(0);
    expect(s.pMinDays).toBe(0);
    expect(s.pMinKm).toBe(0);
    expect(s.kmTolerancePercent).toBe(0);
  });

  it("отрицательные значения этих же порогов остаются мусором", () => {
    const s = parseAuditSettings({ norm_tolerance_percent: -5, p_min_days: -1, a3_min_liters: -0.5 });
    expect(s.normTolerancePercent).toBe(15);
    expect(s.pMinDays).toBe(7);
    expect(s.a3MinLiters).toBe(15);
  });

  it("испорченное время и рабочие дни заменяются умолчанием целиком", () => {
    const s = parseAuditSettings({
      a6_from: "25:99",
      a6_to: "",
      work_days: ["понедельник", 9, 0],
    });
    expect(s.a6From).toBe("05:00");
    expect(s.a6To).toBe("19:00");
    // Частично испорченный список не чиним по кусочкам: «вторник и суббота» из
    // мусора — это выдумка, а умолчание хотя бы известно человеку.
    expect(s.workDays).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("не строка вообще — умолчания, а не исключение", () => {
    // Пересчёт находок идёт фоном после импорта: исключение здесь оставило бы
    // организацию без аудита и без внятной причины.
    expect(parseAuditSettings("нет")).toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(parseAuditSettings(42)).toEqual(DEFAULT_AUDIT_SETTINGS);
    expect(parseAuditSettings([])).toEqual(DEFAULT_AUDIT_SETTINGS);
  });

  it("вес в рейтинге (колонка rule_weights) не читается: рейтинга на экране нет", () => {
    // Колонка в базе осталась, но ни движок, ни экран её не берут — в настройках её нет.
    expect(parseAuditSettings({ rule_weights: { hard: 9, soft: 9, info: 9 } })).toEqual(DEFAULT_AUDIT_SETTINGS);
  });
});

describe("начало аудита и «счета не сверяем»", () => {
  it("audit_start_month первым числом → месяц «ГГГГ-ММ»", () => {
    expect(parseAuditSettings({ audit_start_month: "2026-09-01" }).auditStartMonth).toBe("2026-09");
  });

  it("колонок нет — месяца нет, счета сверяем", () => {
    const s = parseAuditSettings({});
    expect(s.auditStartMonth).toBeNull();
    expect(s.reconcileInvoices).toBe(true);
  });

  it("мусор вместо месяца — null, а не выдуманная дата", () => {
    expect(parseAuditSettings({ audit_start_month: "вчера" }).auditStartMonth).toBeNull();
    expect(parseAuditSettings({ audit_start_month: "2026-13-01" }).auditStartMonth).toBeNull();
  });

  it("reconcile_invoices: false → false; не-булево → умолчание true", () => {
    expect(parseAuditSettings({ reconcile_invoices: false }).reconcileInvoices).toBe(false);
    expect(parseAuditSettings({ reconcile_invoices: "no" }).reconcileInvoices).toBe(true);
  });
});

describe("parseStartMonthInput", () => {
  it("пусто → null", () => expect(parseStartMonthInput("", "2026-10")).toEqual({ ok: true, value: null }));
  it("прошлый месяц → первое число", () =>
    expect(parseStartMonthInput("2026-09", "2026-10")).toEqual({ ok: true, value: "2026-09-01" }));
  it("текущий месяц допустим", () =>
    expect(parseStartMonthInput("2026-10", "2026-10")).toEqual({ ok: true, value: "2026-10-01" }));
  it("будущий месяц отвергается", () => expect(parseStartMonthInput("2026-11", "2026-10")).toEqual({ ok: false }));
  it("несуществующий месяц и мусор отвергаются", () => {
    expect(parseStartMonthInput("2026-13", "2026-10")).toEqual({ ok: false });
    expect(parseStartMonthInput("abc", "2026-10")).toEqual({ ok: false });
  });
});

describe("thresholdsChanged — менялись ли пороги правил", () => {
  const row = (extra: Record<string, unknown> = {}) => ({
    a1_hours: 6, a2_tank_percent: 100, a3_min_liters: 15, a6_from: "05:00:00", a6_to: "19:00:00",
    work_days: [1, 2, 3, 4, 5, 6], plausible_min: 5, plausible_max: 35, norm_tolerance_percent: 15,
    p_min_days: 7, p_min_km: 200, km_tolerance_percent: 15, group_min_size: 6,
    rule_weights: { hard: 3, soft: 1, info: 0 }, audit_start_month: "2026-09-01", reconcile_invoices: true,
    ...extra,
  });
  it("та же строка — нет", () => expect(thresholdsChanged(row(), row())).toBe(false));
  it("время из базы «05:00:00» и из формы «05:00», numeric строкой — одно и то же", () => {
    expect(thresholdsChanged(row(), row({ a6_from: "05:00", a6_to: "19:00", plausible_min: "5.00" }))).toBe(false);
  });
  it("рабочие дни в другом порядке, но тем же набором — нет", () => {
    expect(thresholdsChanged(row(), row({ work_days: [6, 5, 4, 3, 2, 1] }))).toBe(false);
  });
  it("одно число изменилось — да", () => {
    expect(thresholdsChanged(row(), row({ norm_tolerance_percent: 10 }))).toBe(true);
    expect(thresholdsChanged(row(), row({ a3_min_liters: 0 }))).toBe(true);
  });
  it("окно суток и рабочие дни — тоже пороги", () => {
    expect(thresholdsChanged(row(), row({ a6_to: "20:00" }))).toBe(true);
    expect(thresholdsChanged(row(), row({ work_days: [1, 2, 3, 4, 5] }))).toBe(true);
  });
  it("вес в рейтинге порогом НЕ считается: его правка не замораживает закрытые месяцы", () => {
    expect(thresholdsChanged(row(), row({ rule_weights: { hard: 3, soft: 2, info: 0 } }))).toBe(false);
    expect(thresholdsChanged(null, row({ rule_weights: { hard: 9, soft: 9, info: 9 } }))).toBe(false);
  });
  it("каждая колонка порога замечается", () => {
    for (const [key, value] of Object.entries({
      a1_hours: 8, a2_tank_percent: 110, a3_min_liters: 10, a6_from: "06:00", a6_to: "18:00",
      plausible_min: 6, plausible_max: 40, norm_tolerance_percent: 20, p_min_days: 5, p_min_km: 100,
      km_tolerance_percent: 20, group_min_size: 8,
    })) {
      expect(thresholdsChanged(row(), row({ [key]: value })), key).toBe(true);
    }
  });
  it("только месяц начала или «счета сверяем» — нет", () => {
    expect(thresholdsChanged(row(), row({ audit_start_month: "2026-08-01" }))).toBe(false);
    expect(thresholdsChanged(row(), row({ reconcile_invoices: false }))).toBe(false);
  });
  it("строки ещё не было, значения равны умолчаниям — нет", () => {
    expect(thresholdsChanged(null, row())).toBe(false);
    expect(row().a1_hours).toBe(DEFAULT_AUDIT_SETTINGS.a1Hours);
  });
  it("строки ещё не было, значение не по умолчанию — да", () => {
    expect(thresholdsChanged(null, row({ a1_hours: 8 }))).toBe(true);
  });
});

describe("пороги правил — один набор в коде и в триггере базы (260)", () => {
  const sql = readFileSync("supabase/migrations/20261011131500_260_fuel_audit_months.sql", "utf8");
  const from = sql.indexOf("create or replace function public.fuel_audit_settings_stamp_thresholds()");
  const body = sql.slice(from, sql.indexOf("$fn$;", from));
  const snake = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

  it("триггер сравнивает ровно тринадцать колонок — те же, что THRESHOLD_FIELDS", () => {
    expect(from).toBeGreaterThan(0);
    // `new.<колонка>` в теле триггера, кроме самой отметки; рабочие дни идут переменной.
    const columns = new Set([...body.matchAll(/\bnew\.([a-z0-9_]+)/g)].map((m) => m[1]).filter((c) => c !== "thresholds_changed_at"));
    expect(columns.size).toBe(13);
    expect([...columns].sort()).toEqual(THRESHOLD_FIELDS.map(snake).sort());
  });

  it("сравнение симметрично: каждая колонка стоит и со стороны old", () => {
    for (const field of THRESHOLD_FIELDS) {
      expect(body, field).toContain(`old.${snake(field)}`);
    }
  });

  it("вес в рейтинге порогом не считается ни там, ни там", () => {
    expect(body).not.toContain("rule_weights");
    expect(THRESHOLD_FIELDS).not.toContain("ruleWeights");
  });
});
