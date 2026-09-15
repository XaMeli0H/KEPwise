// @vitest-environment node
// Рендеры отчёта: PDF собирается на 6 языках и переносит длинную таблицу на страницы;
// все символы документа есть в шрифте (иначе в PDF — квадраты); Excel — лист сводки и
// по листу на раздел, внутренний помечен, числа — числами.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { renderPdf } from "./pdf";
import { renderXlsx } from "./xlsx";
import type { ImageMap, ReportDocument } from "@/lib/reports/document";
import { LOCALES, t } from "@/lib/i18n/messages";

function doc(locale: ReportDocument["locale"], title: string): ReportDocument {
  return {
    locale, title, subject: "Sprinter · B-KEP 1016", period: "2021 – 2026", generatedAt: "15.09.2026", company: "GLS Pilot",
    summary: { tiles: [{ label: "Km", value: "99 200" }], facts: [{ label: "VIN", value: "WDB906" }], factsAsOf: "Stand 15.09.2026" },
    summaryTitle: "Überblick", factsTitle: "Fahrzeug", contentsTitle: "Inhalt", internalMark: "INTERN", internalShort: "intern",
    timelineColumns: ["Datum", "Art", "Beschreibung"], photoUnavailable: "Foto nicht verfügbar", pageLabel: "Seite {n} von {total}",
    sections: [
      { id: "repairs", title: "Reparaturen", internal: true, personal: false, blocks: [
        { kind: "table", columns: ["Datum", "Arbeit", "Summe"], rows: Array.from({ length: 80 }, (_, i) => ["01.05.2026", `Arbeit ${i}`, 100 + i]), numeric: [false, false, true] },
      ] },
      { id: "fuel", title: "Kraftstoff", internal: true, personal: false, blocks: [{ kind: "empty", reason: "not_recorded", text: "In KEPwise nicht erfasst" }] },
    ],
  };
}

/** Типы exceljs ждут свой Buffer, Node 24 отдаёт Buffer<ArrayBufferLike> — байты те же. */
const asExcelBuffer = (b: Buffer) => b as unknown as ExcelJS.Buffer;

const pageCount = (buf: Buffer) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

describe("PDF", () => {
  for (const [locale, title] of [["ru", "Досье машины"], ["ro", "Fișa vehiculului ș ț"], ["tr", "Araç dosyası ğ ş ı"], ["pl", "Akta pojazdu ą ł ż"], ["de", "Fahrzeugakte ä ß"], ["en", "Vehicle file"]] as const) {
    it(`собирается на ${locale}, длинная таблица переносится на страницы`, async () => {
      const buf = await renderPdf(doc(locale, title), {});
      expect(buf.subarray(0, 4).toString()).toBe("%PDF");
      expect(pageCount(buf)).toBeGreaterThan(1);
    });
  }

  it("все виды блоков, отсутствующая картинка — плашка, а не падение", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const images: ImageMap = { "sketch:i1:rear": { mime: "image/png", data: png } };
    const d = doc("de", "Fahrzeugakte");
    d.sections.push({ id: "damage", title: "Schäden", internal: false, personal: true, blocks: [
      { kind: "kv", rows: [{ label: "Datum", value: "01.06.2026" }] },
      { kind: "table", title: "Markierungen", columns: ["Nr.", "Ansicht"], rows: [["1", "hinten"], ["2", null]] },
      { kind: "images", title: "Foto", images: [{ key: "sketch:i1:rear", caption: "hinten" }, { key: "photo:fehlt" }] },
      { kind: "note", text: "Stand heute" },
      { kind: "timeline", items: [
        { date: "01.06.2026", kindLabel: "Schaden", tone: "alert", text: "selbst verschuldet", images: [{ key: "sketch:i1:rear" }, { key: "photo:fehlt" }], signature: { key: "sig:fehlt" }, hash: "ab".repeat(32) },
        { date: "02.06.2026", kindLabel: "Reparatur", tone: "repair", text: "" },
        { date: "03.06.2026", kindLabel: "Kilometerstand", tone: "default", text: "84 000 km" },
      ] },
    ] });
    const buf = await renderPdf(d, images);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("повторный рендер в том же процессе не ломается (шрифты регистрируются один раз)", async () => {
    const a = await renderPdf(doc("de", "Fahrzeugakte"), {});
    const b = await renderPdf(doc("de", "Fahrzeugakte"), {});
    expect(pageCount(a)).toBe(pageCount(b));
  });
});

describe("шрифт покрывает всё, что печатают отчёты", () => {
  it("ни одного символа без глифа: подписи rpt* во всех языках и знаки из кода построителей", async () => {
    // fontkit — движок шрифтов самого react-pdf; своих типов у него нет, нужен один метод.
    const fontkit = createRequire(import.meta.url)("fontkit") as { openSync: (p: string) => unknown };
    const dir = path.join(process.cwd(), "src/lib/reports/render/fonts");
    const open = (f: string) => fontkit.openSync(path.join(dir, f)) as { hasGlyphForCodePoint: (c: number) => boolean };
    const symbols = open("NotoSansSymbols-Regular.ttf");
    // Глиф берётся из Noto Sans, иначе — из запасного Noto Sans Symbols (стек fontFamily).
    const stacks = [open("NotoSans-Regular.ttf"), open("NotoSans-Bold.ttf")].map((main) => (cp: number) => main.hasGlyphForCodePoint(cp) || symbols.hasGlyphForCodePoint(cp));
    const { messages } = await import("@/lib/i18n/messages");
    // Знаки-литералы построителей («→» в передачах, «№», «·»): код без комментариев.
    const vehicleDir = path.join(process.cwd(), "src/lib/reports/vehicle");
    const literals = readdirSync(vehicleDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "fixtures.ts")
      .map((f) => readFileSync(path.join(vehicleDir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1"))
      .join("");
    const missing = new Set<string>();
    for (const locale of LOCALES) {
      const text = Object.keys(messages[locale]).filter((k) => k.startsWith("rpt")).map((k) => t(locale, k)).join("") + literals;
      for (const ch of text) {
        const cp = ch.codePointAt(0)!;
        if (cp < 0x20) continue;
        for (const has of stacks) if (!has(cp)) missing.add(`${locale}:${ch} U+${cp.toString(16)}`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe("Excel", () => {
  it("лист «Сводка» и по листу на раздел, внутренний помечен", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(asExcelBuffer(await renderXlsx(doc("de", "Fahrzeugakte"))));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Überblick", "Reparaturen (intern)", "Kraftstoff (intern)"]);
    expect(wb.getWorksheet("Reparaturen (intern)")!.getCell("A1").value).toBe("INTERN");
    expect(typeof wb.getWorksheet("Reparaturen (intern)")!.getRow(3).getCell(3).value).toBe("number");
  });

  it("имя листа — не длиннее 31 символа и без запрещённых знаков, дубли различаются", async () => {
    const d = doc("de", "Fahrzeugakte");
    d.sections = [
      { id: "a", title: "Sehr/langer: Abschnitt [mit] * Fragezeichen? und mehr", internal: false, personal: false, blocks: [] },
      { id: "b", title: "Sehr/langer: Abschnitt [mit] * Fragezeichen? und mehr", internal: false, personal: false, blocks: [] },
    ];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(asExcelBuffer(await renderXlsx(d)));
    const names = wb.worksheets.map((w) => w.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect(n.length).toBeLessThanOrEqual(31);
      expect(n).not.toMatch(/[\\/?*[\]:]/);
    }
  });

  it("хронология — шапка из документа", async () => {
    const d = doc("ru", "Досье");
    d.timelineColumns = ["Дата", "Тип", "Описание"];
    d.sections = [{ id: "timeline", title: "Хроника", internal: false, personal: false, blocks: [{ kind: "timeline", items: [{ date: "01.06.2026", kindLabel: "Осмотр", tone: "alert", text: "текст" }] }] }];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(asExcelBuffer(await renderXlsx(d)));
    const ws = wb.worksheets[1];
    expect(ws.getRow(2).values).toEqual([undefined, "Дата", "Тип", "Описание"]);
    expect(ws.getRow(3).values).toEqual([undefined, "01.06.2026", "Осмотр", "текст"]);
  });
});
