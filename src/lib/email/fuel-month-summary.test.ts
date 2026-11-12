// Письмо руководству об итоге закрытого месяца аудита топлива: тема и html (чистая сборка).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "@/lib/fuel-audit/month-summary";
import type { PersonLine } from "@/lib/fuel-audit/month-summary-screen";
import { reopenReasonText } from "@/lib/fuel-audit/month-text";
import { fuelMonthSummaryEmail, type FuelMonthMailInput, type ReopenCause } from "./fuel-month-summary";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function line(over: Partial<PersonLine> = {}): PersonLine {
  return {
    key: "emp:1", kind: "person", title: "Иван Петров", former: false, erased: false,
    cards: ["7001 1234"], plates: ["B-KW 21"], vehicleGone: false,
    violations: 3, liters: 120.5, netEur: 210.4, streak: 1, findingIds: ["f1"], link: "block", comments: ["не показывать в письме"],
    ...over,
  };
}

type Over = {
  locale?: Locale; violations?: number; estimateEur?: number | null; overLiters?: number; unpricedFills?: number;
  violationUnpricedFills?: number; overUnpricedFindings?: number;
  note?: string; people?: PersonLine[]; moreCount?: number; replaces?: FuelMonthMailInput["replaces"];
  companyName?: string; medianEstimated?: boolean; collected?: boolean; signedBy?: string | null;
  liveFills?: number; median?: number | null; noConsumption?: number;
};

export function input(o: Over = {}): FuelMonthMailInput {
  const violations = o.violations ?? 4;
  const summary: MonthSummarySnapshot = {
    v: SUMMARY_VERSION,
    month: "2026-10",
    money: {
      spentNet: 12345.6, liveFills: o.liveFills ?? 80, unpricedFills: o.unpricedFills ?? 0, priceSource: "invoice",
      violationNet: violations ? 543.21 : 0, violationFills: violations, violationLiters: violations ? 321.5 : 0,
      violationUnpricedFills: o.violationUnpricedFills ?? 0,
      overNorm: { liters: o.overLiters ?? 0, vehicles: o.overLiters ? 2 : 0, estimateEur: o.estimateEur === undefined ? null : o.estimateEur, unpricedFindings: o.overUnpricedFindings ?? 0 },
    },
    counts: { violations, peopleWithViolations: violations ? 2 : 0 },
    prevMonthHadSnapshot: true,
    people: [],
    outcome: { ok: 10, wrongVehicle: 1, violation: violations, byRule: [] },
    fleet: { product: "diesel", median: o.median === undefined ? 9.4 : o.median, estimated: o.medianEstimated ?? false, groups: [] },
    data: { objectionDeadline: null, noConsumption: o.noConsumption ?? 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
  } as unknown as MonthSummarySnapshot;
  return {
    locale: o.locale ?? "de",
    timezone: "Europe/Berlin",
    companyName: o.companyName ?? "Spedition Müller",
    monthLabel: "Oktober 2026",
    model: {
      summary, note: o.note ?? "", signedBy: o.signedBy === undefined ? "Anna Weber" : o.signedBy,
      signedAt: "2026-11-02T22:30:00.000Z", collected: o.collected ?? false,
    },
    people: o.people ?? (violations ? [line()] : []),
    moreCount: o.moreCount ?? 0,
    url: "https://kepwise.de/fuel/audit/2026-10",
    replaces: o.replaces ?? null,
  };
}

const html = (o?: Over) => fuelMonthSummaryEmail(input(o)).html;
const cell = (h: string, name: string) => h.match(new RegExp(`<td data-row="${name}"[^>]*>([\\s\\S]*?)</tr></table></td>`))?.[1] ?? "";
const row = (h: string, name: string) => h.match(new RegExp(`<div data-row="${name}"[^>]*>([\\s\\S]*?)</div>`))?.[1] ?? "";

describe("fuelMonthSummaryEmail", () => {
  it("имена и примечание экранируются, переводы строк сохраняются", () => {
    const { html: h } = fuelMonthSummaryEmail(input({
      note: "<b>x</b> & \"y\"\nвторая строка",
      people: [line({ title: "O'Neil <script>alert(1)</script>", plates: ["<i>B</i>"] })],
      companyName: "A&B <GmbH>",
    }));
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<i>B</i>");
    expect(h).toContain("O&#39;Neil &lt;script&gt;");
    expect(h).toContain("&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;<br>вторая строка");
    expect(h).toContain("A&amp;B &lt;GmbH&gt;");
  });

  it("нарушений нет — словами, без нулей и без блока людей", () => {
    const { html: h } = fuelMonthSummaryEmail(input({ violations: 0, people: [] }));
    expect(h).toContain(t("de", "fuelSumMailNoViolations"));
    expect(h).not.toContain(t("de", "fuelSumMailTalkTo"));
    expect(h).not.toContain(t("de", "fuelSumViol"));
    expect(h).not.toMatch(/>\s*0([,.]0+)?\s*(€|<)/);
    expect(h).not.toContain("0,00");
  });

  it("месяц без заправок: одна строка вместо денег, фразы «нарушений нет» и людей", () => {
    for (const L of ["de", "ru", "pl"] as const) {
      const h = html({ locale: L, liveFills: 0, violations: 0, people: [] });
      expect(h).toContain(esc(t(L, "fuelSumNoFills")));
      expect(h).not.toContain(t(L, "fuelSumMailNoViolations"));
      expect(h).not.toContain(t(L, "fuelSumSpent"));
      expect(h).not.toContain(t(L, "fuelSumViol"));
      expect(h).not.toContain(t(L, "fuelSumMailTalkTo"));
      expect(h).not.toContain("0,00");
    }
    // С заправками строки нет.
    expect(html({ violations: 0, people: [] })).not.toContain(esc(t("de", "fuelSumNoFills")));
  });

  it("расход парка без медианы: строка вместо одинокого прочерка", () => {
    const withN = row(html({ median: null, noConsumption: 3 }), "fleet");
    expect(withN).toContain(esc(tFormat("de", "fuelSumNoConsumption", { n: "3" })));
    expect(withN).not.toContain(">—<");
    const zero = row(html({ median: null, noConsumption: 0 }), "fleet");
    expect(zero).toContain(esc(t("de", "fuelSumFleetNoData")));
    expect(zero).not.toContain(">—<");
    // Медиана есть — число, а не строка.
    expect(row(html(), "fleet")).not.toContain(esc(t("de", "fuelSumFleetNoData")));
  });

  it("блок без имени: заголовок из единой функции, три разных случая различимы", () => {
    const erased = html({ people: [line({ key: "emp:x", title: null, erased: true, cards: [], plates: [] })] });
    expect(erased).toContain(esc(t("de", "fuelSumErasedPerson")));
    expect(erased).not.toContain(esc(t("de", "fuelBlockUnassigned")));
    const card = html({ people: [line({ key: "card:c", kind: "card", title: null, cards: [], plates: [] })] });
    expect(card).toContain(esc(t("de", "fuelSumCardUnknown")));
    expect(card).not.toMatch(new RegExp(`${t("de", "fcNumber")}:\\s*<`));
  });

  it("пять имён и «ещё 3»; при moreCount 0 строки нет", () => {
    const five = ["Аня", "Борис", "Вера", "Глеб", "Дина"].map((n, i) => line({ key: `emp:${i}`, title: n }));
    const h = html({ people: five, moreCount: 3 });
    for (const n of ["Аня", "Борис", "Вера", "Глеб", "Дина"]) expect(h).toContain(n);
    expect(h).toContain(tFormat("de", "fuelSumMailMore", { n: "3" }));
    expect(html({ people: five, moreCount: 0 })).not.toContain(tFormat("de", "fuelSumMailMore", { n: "0" }));
    expect(html({ people: five, moreCount: 0 })).not.toContain(tFormat("de", "fuelSumMailMore", { n: "" }).trim());
  });

  const reopenEv = (o: Partial<ReopenCause> = {}): ReopenCause =>
    ({ kind: "reopened", reason: "", reason_code: "manual", details: {}, created_at: "2026-11-09T12:00:00Z", ...o });
  const REP = { spentNet: 1000, violations: 4, signedAt: "2026-11-09T10:00:00Z" };

  it("повторное закрытие: тема, абзац о замене, было → стало", () => {
    const r = fuelMonthSummaryEmail(input({ replaces: { ...REP, reopen: reopenEv({ reason: "новый счёт <b>" }) } }));
    expect(r.subject).toContain(t("de", "fuelSumMailUpdatedPrefix"));
    expect(r.html).toContain(tFormat("de", "fuelSumMailReplaces", { date: "09.11.2026" }));
    expect(r.html).toContain(tFormat("de", "fuelSumMailReplacesWas", { label: t("de", "fuelSumSpent"), was: "1.000,00 €", now: "12.345,60 €" }));
    expect(r.html).toContain(tFormat("de", "fuelSumMailReplacesWas", { label: t("de", "fuelSumRowCount"), was: "4", now: "4" }));
    expect(fuelMonthSummaryEmail(input()).subject).not.toContain(t("de", "fuelSumMailUpdatedPrefix"));
  });

  it("причина ручного открытия — текст человека, экранированный", () => {
    const h = fuelMonthSummaryEmail(input({ replaces: { ...REP, reopen: reopenEv({ reason: "новый счёт <b>" }) } })).html;
    expect(h).toContain(esc(tFormat("de", "fuelSumMailReason", { reason: "новый счёт <b>" })));
  });

  it("системное открытие без текста — причина словами по коду, на языке получателя", () => {
    const sys = reopenEv({ reason: "", reason_code: "new_hard_findings", details: { count: 3 } });
    for (const L of ["de", "ru", "tr"] as const) {
      const cause = reopenReasonText(L, sys);
      expect(cause.trim()).not.toBe("");
      expect(cause).toContain("3");
      const h = fuelMonthSummaryEmail(input({ locale: L, replaces: { ...REP, reopen: sys } })).html;
      expect(h).toContain(esc(tFormat(L, "fuelSumMailReason", { reason: cause })));
    }
    const inv = reopenEv({ reason_code: "new_invoice", details: { doc_no: "R-17" } });
    expect(fuelMonthSummaryEmail(input({ replaces: { ...REP, reopen: inv } })).html).toContain("R-17");
  });

  it("открытия в журнале нет — строки о причине нет", () => {
    const h = fuelMonthSummaryEmail(input({ replaces: { ...REP, reopen: null } })).html;
    expect(h).toContain(tFormat("de", "fuelSumMailReplaces", { date: "09.11.2026" }));
    const prefix = tFormat("de", "fuelSumMailReason", { reason: "" }).trim();
    expect(h).not.toContain(esc(prefix));
  });

  it("оценка перерасхода: с «≈» и суммой; без цены — прочерк и нигде нет «≈»", () => {
    const withEst = row(html({ estimateEur: 18.75, overLiters: 20 }), "over");
    expect(withEst).toContain("≈ 18,75 €");
    const none = html({ estimateEur: null, overLiters: 0 });
    expect(none).not.toContain("≈");
    expect(row(none, "over")).toContain("—");
    expect(row(none, "over")).not.toContain("€");
  });

  it("оценка не складывается с точной суммой нарушений: две отдельные строки", () => {
    const h = html({ estimateEur: 18.75, overLiters: 20 });
    expect(row(h, "viol")).toContain("543,21 €");
    expect(row(h, "viol")).not.toContain("≈");
    expect(h).not.toContain("561,96");
  });

  it("цена без заправок: «без цены» рядом с «Потрачено»; нет таких — нет строки", () => {
    expect(row(html({ unpricedFills: 3 }), "spent")).toContain(tFormat("de", "fuelSumUnpriced", { n: "3" }));
    expect(html({ unpricedFills: 0 })).not.toContain(tFormat("de", "fuelSumUnpriced", { n: "0" }));
  });

  it("заправки нарушений без цены: «из них без цены: N» под суммой; нет таких — строки нет", () => {
    expect(row(html({ violationUnpricedFills: 2 }), "viol")).toContain(tFormat("de", "fuelSumViolUnpriced", { n: "2" }));
    expect(html({ violationUnpricedFills: 0 })).not.toContain(tFormat("de", "fuelSumViolUnpriced", { n: "0" }));
  });

  it("оценка перерасхода: находки без цены в неё не вошли — та же оговорка, что на экране", () => {
    const h = html({ estimateEur: 18.75, overLiters: 20, overUnpricedFindings: 1 });
    expect(row(h, "over")).toContain(tFormat("de", "fuelSumOverUnpriced", { n: "1" }));
    expect(html({ estimateEur: 18.75, overLiters: 20 })).not.toContain(tFormat("de", "fuelSumOverUnpriced", { n: "0" }));
  });

  it("метки человека: серия, «не работает», стёртое имя → карты и госномера; комментарии не в письме", () => {
    const h = html({ people: [
      line({ key: "a", title: "Мария", streak: 3, former: true }),
      line({ key: "b", title: null, erased: true, cards: ["7001 9999"], plates: ["HH-AB 12"] }),
    ] });
    expect(h).toContain(tFormat("de", "fuelSumStreak", { n: "3" }));
    expect(h).toContain(t("de", "fuelSumFormer"));
    expect(h).toContain("7001 9999 · HH-AB 12");
    expect(h).not.toContain("не показывать в письме");
  });

  it("серия 1 без метки; кнопка — ссылка, подпись закрытия и пояснение", () => {
    const h = html({ people: [line({ streak: 1 })] });
    expect(h).not.toContain(tFormat("de", "fuelSumStreak", { n: "1" }));
    expect(h).toContain('href="https://kepwise.de/fuel/audit/2026-10"');
    expect(h).toContain(t("de", "fuelSumMailOpen"));
    expect(h).toContain(t("de", "fuelSumMailValid"));
    expect(h).toContain(tFormat("de", "fuelSumClosedBy", { who: "Anna Weber", date: "02.11.2026, 23:30" }));
  });

  it("язык получателя: тема и подписи разные на ru и de; месяц и фирма в теме", () => {
    const ru = fuelMonthSummaryEmail(input({ locale: "ru" }));
    const de = fuelMonthSummaryEmail(input({ locale: "de" }));
    expect(ru.subject).not.toBe(de.subject);
    expect(ru.subject).toContain("Spedition Müller");
    expect(ru.subject).toContain("Oktober 2026");
    expect(ru.html).toContain(t("ru", "fuelSumMailOpen"));
  });

  it("расход парка — одна подпись, без «Расход парка: Медиана расхода парка»", () => {
    for (const L of ["de", "ru"] as const) {
      const fleet = row(fuelMonthSummaryEmail(input({ locale: L })).html, "fleet");
      expect(fleet).toContain(t(L, "fuelSumRowMedian"));
      expect(fleet).not.toContain(`${t(L, "fuelSumFleetTitle")}:`);
    }
  });

  it("узкий экран: одна колонка, без таблиц шире экрана, кнопка не на data-атрибутах", () => {
    const h = html();
    expect(h).toContain("max-width:560px");
    expect(h).not.toMatch(/width:\s*[6-9]\d\dpx/);
  });

  it("шапка: название продукта, раздел и месяц; для обновлённого итога — своя подпись", () => {
    for (const L of ["de", "ru", "pl"] as const) {
      const h = html({ locale: L });
      expect(cell(h, "brand")).toContain("KEPwise");
      expect(cell(h, "brand")).toContain(esc(t(L, "fileNameFuelAudit")));
      expect(cell(h, "header")).toContain("Oktober 2026");
      expect(cell(h, "header")).toContain(esc(t(L, "fuelSumTitle")));
    }
    const upd = html({ replaces: { spentNet: 1, violations: 1, signedAt: "2026-11-09T10:00:00Z", reopen: null } });
    expect(cell(upd, "header")).toContain(esc(t("de", "fuelSumMailUpdatedPrefix")));
    expect(cell(upd, "header")).not.toContain(esc(t("de", "fuelSumTitle")));
  });

  it("три цифры — три плитки в одном контейнере; без нарушений плитка одна и фраза словами", () => {
    const h = html({ estimateEur: 18.75, overLiters: 20 });
    const tiles = h.match(/<div data-row="tiles"[\s\S]*?<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]--><\/div>/)?.[0] ?? "";
    expect(tiles).not.toBe("");
    for (const name of ["spent", "viol", "over"]) expect(tiles).toContain(`data-row="${name}"`);
    expect(tiles.match(/data-row="(spent|viol|over)"/g)).toHaveLength(3);
    // Каждая плитка несёт приём «Fab Four» (разметка, а не проверка раскладки): треть как min-width, calc-ширина, 100% как потолок.
    for (const name of ["spent", "viol", "over"]) {
      const tag = h.match(new RegExp(`<div data-row="${name}" style="([^"]*)"`))?.[1] ?? "";
      expect(tag).toMatch(/min-width:\d+px/);
      expect(tag).toContain("max-width:100%");
      expect(tag).toMatch(/width:calc\(\(\d+px - 100%\) \* \d+\)/);
    }
    // Цифры не переносятся внутри плитки.
    expect(row(h, "spent")).toContain("white-space:nowrap");
    // Без нарушений и перерасхода — только «Потрачено»; фраза стоит вне плиток.
    const clean = html({ violations: 0, people: [] });
    expect(clean).toContain('data-row="spent"');
    expect(clean).not.toContain('data-row="viol"');
    expect(clean).not.toContain('data-row="over"');
    expect(clean).toContain('data-row="noviol"');
  });

  it("значок серии: у серии 3 есть, у серии 1 нет; «не работает» — приглушённым текстом, не значком", () => {
    expect(html({ people: [line({ streak: 3 })] })).toContain('data-row="streak"');
    expect(html({ people: [line({ streak: 1 })] })).not.toContain('data-row="streak"');
    const former = html({ people: [line({ former: true, streak: 1 })] });
    expect(former).toContain(esc(t("de", "fuelSumFormer")));
    expect(former).not.toContain('data-row="streak"');
  });

  it("месяц без заправок и без нарушений: плиток и блока людей нет", () => {
    const noFills = html({ liveFills: 0, violations: 0, people: [] });
    expect(noFills).not.toContain('data-row="tiles"');
    expect(noFills).not.toContain('data-row="person"');
    expect(noFills).toContain('data-row="nofills"');
    const noViol = html({ violations: 0, people: [] });
    expect(noViol).not.toContain('data-row="person"');
  });

  it("письмо без картинок, svg, стилевых блоков и внешних ресурсов; единственный адрес — кнопка", () => {
    const h = html({ note: "x", estimateEur: 18.75, overLiters: 20, people: [line({ streak: 3 })] });
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<svg");
    expect(h).not.toContain("<style");
    expect(h).not.toMatch(/url\(/);
    expect(h.match(/https?:\/\//g)).toHaveLength(1);
    expect(h).toContain('href="https://kepwise.de/fuel/audit/2026-10"');
    // Ghost-таблица для Outlook есть.
    expect(h).toContain("<!--[if mso]>");
  });

  it("немецкое письмо без сырых ключей словаря", () => {
    const h = html({ note: "x", estimateEur: 18.75, overLiters: 20, people: [line({ streak: 3, former: true })], moreCount: 2,
      replaces: { spentNet: 1, violations: 1, signedAt: "2026-11-09T10:00:00Z", reopen: null } });
    expect(h).not.toMatch(/fuel[A-Z][A-Za-z]+/);
  });

  // Три случая письма: PDF не приложен, приложен без блоков 8–9, приложен полный — сервер сводит их
  // к одному флагу `fullReport` (только третий случай), см. month-summary-mail-server.test.ts.
  it("строка о полном отчёте — только при fullReport, одна, в самом низу после оговорки о моменте, на языке письма", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const text = esc(t(locale, "fuelSumMailFullReport"));
      expect(fuelMonthSummaryEmail({ ...input({ locale }) }).html).not.toContain(text);
      expect(fuelMonthSummaryEmail({ ...input({ locale }), fullReport: false }).html).not.toContain(text);
      const h = fuelMonthSummaryEmail({ ...input({ locale }), fullReport: true }).html;
      expect(h.split(text)).toHaveLength(2);
      expect(h.indexOf(text)).toBeGreaterThan(h.indexOf(esc(t(locale, "fuelSumMailValid"))));
      expect(h).toContain('data-row="fullreport"');
    }
    // Остальное письмо от строки не меняется.
    const without = fuelMonthSummaryEmail(input({ locale: "ru" }));
    const withIt = fuelMonthSummaryEmail({ ...input({ locale: "ru" }), fullReport: true });
    expect(withIt.subject).toBe(without.subject);
    expect(withIt.html.replace(/<div data-row="fullreport">.*?<\/div>/, "")).toBe(without.html);
  });
});

// Образцы для глаз: SAMPLE_DIR=… npx vitest run src/lib/email/fuel-month-summary.test.ts
describe.skipIf(!process.env.SAMPLE_DIR)("образцы письма", () => {
  it("пишет ru с тремя людьми и de без нарушений", () => {
    const dir = process.env.SAMPLE_DIR as string;
    const ru = fuelMonthSummaryEmail({
      ...input({
        locale: "ru", note: "Проверьте Мюллера до пятницы.\nСчёт Hoyer пришёл позже.", estimateEur: 18.75, overLiters: 20, unpricedFills: 2,
        people: [line({ streak: 3 }), line({ key: "b", title: null, erased: true, cards: ["7001 9999"], plates: ["HH-AB 12"], violations: 1, liters: 30, netEur: 55 }), line({ key: "c", title: "Мария Шмидт", former: true, violations: 2, liters: 60, netEur: 90 })],
        moreCount: 2,
      }),
      monthLabel: "Октябрь 2026",
      replaces: {
        spentNet: 11000, violations: 5, signedAt: "2026-11-09T10:00:00Z",
        reopen: { kind: "reopened", reason: "", reason_code: "new_invoice", details: { doc_no: "R-2026-117" }, created_at: "2026-11-09T12:00:00Z" },
      },
    });
    const de = fuelMonthSummaryEmail(input({ locale: "de", violations: 0 }));
    mkdirSync(dirname(`${dir}/x`), { recursive: true });
    writeFileSync(`${dir}/mail-sample-ru.html`, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${ru.subject}</title>${ru.html}`);
    writeFileSync(`${dir}/mail-sample-de.html`, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${de.subject}</title>${de.html}`);
    expect(ru.html.length).toBeGreaterThan(100);
  });
});
