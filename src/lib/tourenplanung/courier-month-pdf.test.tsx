// @vitest-environment node
// PDF месячного листа собирается и в крайних случаях: без единого курьера (строка-объяснение
// вместо таблицы) и с именем, которое не влезает в колонку. Что на странице — смотрят глазами
// (рендер в `.context/` перед выпуском); здесь — что сборка не падает и отдаёт PDF.
import { describe, expect, it } from "vitest";
import type { CourierMonth } from "./courier-month";
import { buildCourierMonthPdf } from "./courier-month-pdf";

const days = [
  { date: "2026-09-01", workday: true },
  { date: "2026-09-02", workday: true },
  { date: "2026-09-05", workday: false },
];
const base = { title: "Kuriere FLEX · September 2026", company: "Firma", location: "Köln", stand: "11.10.2026 14:30" };
const sheet = (over: Partial<CourierMonth>): CourierMonth => ({ days, rows: [], legend: [], unfilled: 0, trackingFrom: "2026-09-01", details: [], ...over });
const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString("latin1") === "%PDF-";

describe("buildCourierMonthPdf", () => {
  it("курьеров нет, учёт не начат, две пометки — файл собирается", async () => {
    const buf = await buildCourierMonthPdf({ ...base, sheet: sheet({ trackingFrom: null }), notes: ["Erste Zeile.", "Zweite Zeile."] });
    expect(isPdf(buf)).toBe(true);
  }, 60000);

  it("имя в две строки и слово длиннее колонки — файл собирается", async () => {
    const cells = days.map((d) => ({ date: d.date, kind: "blank" as const, code: "", note: false }));
    const rows = ["Alexandru-Constantin Munteanu", "Donaudampfschifffahrtsgesellschaftskapitän"].map((name, i) => ({ employee_id: `e${i}`, name, cells, unfilled: 0 }));
    expect(isPdf(await buildCourierMonthPdf({ ...base, sheet: sheet({ rows, trackingFrom: "2026-09-02" }) }))).toBe(true);
  }, 60000);
});
