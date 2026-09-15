// Спайк-тест (задача 1 плана «Отчёты»): проверяет, что @react-pdf/renderer
// рендерит PDF на Node с кириллицей, диакритикой ro/tr/pl и немецкими умлаутами.
// Удаляется в задаче 12, заменяется настоящим тестом сборщика PDF.
import { describe, expect, it } from "vitest";
import path from "node:path";
import React from "react";
import { Document, Page, Text, Font, renderToBuffer } from "@react-pdf/renderer";

const FONT_DIR = path.join(process.cwd(), "src/lib/reports/render/fonts");

describe("spike: @react-pdf на Node", () => {
  it("рендерит русский, румынский, турецкий, польский и немецкий текст", async () => {
    Font.register({
      family: "Report",
      fonts: [
        { src: path.join(FONT_DIR, "NotoSans-Regular.ttf") },
        { src: path.join(FONT_DIR, "NotoSans-Bold.ttf"), fontWeight: 700 },
      ],
    });
    const doc = React.createElement(
      Document,
      null,
      React.createElement(
        Page,
        { size: "A4", style: { fontFamily: "Report", padding: 32 } },
        React.createElement(Text, null, "Досье машины · Fișa vehiculului ș ț ă î â · Araç dosyası ğ ş ı İ · Akta pojazdu ą ę ł ż ź · Fahrzeugakte ä ö ü ß"),
      ),
    );
    const buf = await renderToBuffer(doc);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(1000);
  });
});
