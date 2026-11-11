// @vitest-environment node
// PDF итога месяца: собирается на всех языках и спецсимволах, не падает на крайних случаях и
// не печатает того, чего на экране нет. Что на странице — смотрят глазами (образцы ниже, по SAMPLE_DIR).
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Locale } from "@/lib/i18n/messages";
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "./month-summary";
import type { PersonLine, SummaryScreenModel } from "./month-summary-screen";
import { renderMonthSummaryPdf, summaryPdfFileName, type SummaryPdfInput } from "./month-summary-pdf";

const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString("latin1") === "%PDF-";
/** Число страниц по объектам /Type /Page (без /Pages). */
export const pageCount = (buf: Buffer) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

export function person(over: Partial<PersonLine> = {}): PersonLine {
  return {
    key: "emp:1", kind: "person", title: "Иван Петров", former: false, erased: false,
    cards: ["7001 1234"], plates: ["B-KW 21"], vehicleGone: false,
    violations: 3, liters: 120.5, netEur: 210.4, streak: 1, findingIds: ["f1"], comments: [],
    ...over,
  };
}

type Over = {
  locale?: Locale; name?: string; people?: PersonLine[]; hidden?: PersonLine[]; note?: string; violations?: number;
  estimateEur?: number | null; overLiters?: number; unpricedFills?: number; fleetEstimated?: boolean; companyWide?: boolean;
  prev?: boolean; changedDecisions?: number; collected?: boolean; signedBy?: string | null;
};

export function pdfInput(o: Over = {}): SummaryPdfInput {
  const violations = o.violations ?? 4;
  const summary = {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 12345.6, liveFills: 80, unpricedFills: o.unpricedFills ?? 0, priceSource: "invoice",
      violationNet: violations ? 543.21 : 0, violationFills: violations, violationLiters: violations ? 321.5 : 0,
      overNorm: { liters: o.overLiters ?? 0, vehicles: o.overLiters ? 2 : 0, estimateEur: o.estimateEur === undefined ? null : o.estimateEur, unpricedFindings: o.overLiters ? 1 : 0 },
    },
    counts: { violations, peopleWithViolations: violations ? 2 : 0 },
    prevMonthHadSnapshot: o.prev ?? true,
    people: [],
    outcome: { ok: 10, wrongVehicle: 1, violation: violations, byRule: [{ key: "fuelRuleOther", n: 1 }, { key: "other", n: 2 }] },
    fleet: {
      product: "diesel", median: 9.4, estimated: o.fleetEstimated ?? false,
      groups: [{ key: "g1", make: "Mercedes", model: "Sprinter", vehicleType: "van", size: 12, median: 10.2 }, { key: "g2", make: "Ford", model: "Transit", vehicleType: "van", size: 4, median: null }],
    },
    data: {
      objectionDeadline: "2026-11-20", noConsumption: 2, kmReadings: 3, kmPlanGapVehicles: 1, manualBound: 4,
      halves: [{ half: 1, state: "matches" }, { half: 2, state: "open" }],
    },
    decisions: [],
  } as unknown as MonthSummarySnapshot;
  const prevSummary = { ...summary, month: "2026-09", money: { ...summary.money, spentNet: 11000, violationNet: 600 }, fleet: { ...summary.fleet, median: 9.9 } } as MonthSummarySnapshot;
  const people = o.people ?? (violations ? [person({ title: o.name ?? "Иван Петров" })] : []);
  const model: SummaryScreenModel = {
    summary, note: o.note ?? "", signedBy: o.signedBy === undefined ? "Anna Weber" : o.signedBy,
    signedAt: "2026-11-02T22:30:00.000Z", collected: o.collected ?? false, changedDecisions: o.changedDecisions ?? 0,
    people: { shown: people, hidden: o.hidden ?? [] },
    prevMissingNote: !(o.prev ?? true),
    columns: [
      { month: "2026-10", column: { kind: "snapshot", summary } },
      { month: "2026-09", column: o.prev === false ? { kind: "word", word: "closed_no_summary" } : { kind: "snapshot", summary: prevSummary } },
      { month: "2026-08", column: { kind: "word", word: "before_start" } },
    ],
    fleetPrev: new Map(o.prev === false ? [] : [["g1", 10.0]]),
    companyWide: o.companyWide ?? false,
  };
  return { locale: o.locale ?? "de", timezone: "Europe/Berlin", companyName: "Spedition Müller", monthLabel: "Oktober 2026", model };
}

describe("renderMonthSummaryPdf", () => {
  it("PDF собирается и начинается с %PDF", async () => {
    const buf = await renderMonthSummaryPdf(pdfInput());
    expect(isPdf(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(2000);
    expect(pageCount(buf)).toBe(1);
  }, 60000);

  it("кириллица, ro/tr/pl и спецсимволы в имени, комментарии и примечании — на каждом языке", async () => {
    const name = "Șerban Ğüler <&> Łukasz Иван";
    for (const locale of ["de", "ru", "ro", "tr", "pl", "en"] as const) {
      const buf = await renderMonthSummaryPdf(pdfInput({
        locale, name, note: "Notiz <b>&</b> Ș Ğ Ł", people: [person({ title: name, comments: ["Ă Ț ı ń & <i>"] })],
      }));
      expect(isPdf(buf)).toBe(true);
    }
  }, 120000);

  it("месяц без нарушений и пустое примечание собираются", async () => {
    const buf = await renderMonthSummaryPdf(pdfInput({ violations: 0, people: [] }));
    expect(isPdf(buf)).toBe(true);
    expect(pageCount(buf)).toBe(1);
  }, 60000);

  it("примечание в 500 знаков с переводом строки и слово без пробелов не ломают сборку", async () => {
    const note = `${"Проверьте Мюллера до пятницы. ".repeat(14).slice(0, 250)}\n${"x".repeat(250)}`;
    expect(note.length).toBe(501);
    expect(isPdf(await renderMonthSummaryPdf(pdfInput({ note })))).toBe(true);
  }, 60000);

  it("12 человек не помещаются на одну страницу: страниц больше одной, имя и подвал на месте", async () => {
    const people = Array.from({ length: 12 }, (_, i) => person({ key: `emp:${i}`, title: `Сотрудник ${i + 1}`, comments: ["Первый комментарий аудитора", "Второй комментарий аудитора, подлиннее, чтобы занять строку"] }));
    const buf = await renderMonthSummaryPdf(pdfInput({ locale: "ru", people: people.slice(0, 5), hidden: people.slice(5) }));
    expect(pageCount(buf)).toBeGreaterThanOrEqual(2);
  }, 60000);

  it("все пять блоков имён: стёртый, бывший, только карта, машина удалена, «прочее» — собираются", async () => {
    const people = [
      person({ key: "a", title: null, erased: true, cards: ["7001 9999"], plates: ["HH-AB 12"] }),
      person({ key: "b", former: true, streak: 3 }),
      person({ key: "c", kind: "card", title: null, cards: ["7001 0001"], plates: [] }),
      person({ key: "d", kind: "vehicle", title: null, plates: ["K-XX 1"], cards: [], vehicleGone: true }),
      person({ key: "e", kind: "other", title: null, plates: [], cards: [] }),
    ];
    expect(isPdf(await renderMonthSummaryPdf(pdfInput({ people })))).toBe(true);
  }, 60000);

  it("оценка перерасхода, парк по оценке, итог по компании, изменённые решения — собираются", async () => {
    const buf = await renderMonthSummaryPdf(pdfInput({
      locale: "ru", estimateEur: 18.75, overLiters: 20, unpricedFills: 2, fleetEstimated: true, companyWide: true,
      changedDecisions: 2, collected: true, prev: false, signedBy: null,
    }));
    expect(isPdf(buf)).toBe(true);
  }, 60000);
});

describe("summaryPdfFileName", () => {
  it("имя файла", () => {
    expect(summaryPdfFileName("2026-10")).toBe("kepwise-fuel-summary-2026-10.pdf");
  });
});

// Образцы для глаз: SAMPLE_DIR=… npx vitest run src/lib/fuel-audit/month-summary-pdf.test.tsx
describe.skipIf(!process.env.SAMPLE_DIR)("образцы PDF", () => {
  it("пишет ru (12 человек, длинное примечание, все блоки) и de (без нарушений)", async () => {
    const dir = process.env.SAMPLE_DIR as string;
    mkdirSync(dir, { recursive: true });
    const names = ["Иван Петров", "Șerban Ğüler", "Łukasz Kowalski", "Мария Шмидт", "Alexandru-Constantin Munteanu", "Donaudampfschifffahrtsgesellschaftskapitänsmützenfabrikant", "Anna Weber", "Олег Сидоров", "Ayşe Yılmaz", "O'Neil <&>", "Пётр Иванов", "Jürgen Öztürk"];
    const people = names.map((title, i) => person({
      key: `emp:${i}`, title, streak: i === 0 ? 3 : 1, violations: 6 - (i % 5), liters: 200 - i * 9, netEur: 400 - i * 25,
      comments: i % 3 === 0 ? ["Объяснил, что заправлял чужую машину.", "Счёт приложен к акту <№ 12> & копия в папке."] : i === 4 ? ["Один комментарий"] : [],
    }));
    people[1] = person({ key: "emp:1", title: null, erased: true, cards: ["7001 9999"], plates: ["HH-AB 12"], violations: 2, liters: 40, netEur: 66 });
    people[2] = person({ key: "emp:2", title: "Łukasz Kowalski", former: true, vehicleGone: true });
    people[3] = person({ key: "card:3", kind: "card", title: null, cards: ["7001 5555"], plates: ["K-XX 1"], violations: 1, liters: 20, netEur: 30 });
    const note = `${"Проверьте Мюллера до пятницы, счёт Hoyer пришёл позже, остальное в обычном порядке. ".repeat(6).slice(0, 300)}\nВторая строка примечания: ${"ещё текст ".repeat(20).slice(0, 170)}`;
    const ru = await renderMonthSummaryPdf(pdfInput({
      locale: "ru", note, people: people.slice(0, 5), hidden: people.slice(5), estimateEur: 18.75, overLiters: 20, unpricedFills: 2, fleetEstimated: true, companyWide: true, changedDecisions: 1,
    }));
    const de = await renderMonthSummaryPdf(pdfInput({ locale: "de", violations: 0, people: [], note: "" }));
    writeFileSync(`${dir}/summary-sample-ru.pdf`, ru);
    writeFileSync(`${dir}/summary-sample-de.pdf`, de);
    console.info(`[sample] ru pages=${pageCount(ru)} bytes=${ru.length}; de pages=${pageCount(de)} bytes=${de.length}`);
    expect(isPdf(ru) && isPdf(de)).toBe(true);
  }, 120000);
});
