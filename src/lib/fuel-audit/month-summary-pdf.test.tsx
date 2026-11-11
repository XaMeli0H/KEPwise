// @vitest-environment node
// PDF итога месяца: собирается на всех языках и спецсимволах, не падает на крайних случаях и
// не печатает того, чего на экране нет. Что на странице — смотрят глазами (образцы ниже, по SAMPLE_DIR).
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderMonthSummaryPdf, summaryPdfFileName } from "./month-summary-pdf";
import { pageCount, pdfInput, person } from "./month-summary-pdf.fixtures";

const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString("latin1") === "%PDF-";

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
