// @vitest-environment node
// Сквозная сборка PDF ленты: страница на вещь, все страницы одного размера — по раскладке;
// текст настоящим шрифтом не заходит за поле у конца наклейки (проверка через pdftotext -bbox,
// если poppler установлен; без него эта проверка пропускается).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { TapeMm } from "./ptouch-models";
import { tapeLayout } from "./tape-layout";
import { renderTapeLabels, type TapeItem } from "./tape-pdf";

const MM = 72 / 25.4;
const items: TapeItem[] = [
  { id: "1", inventory_number: "INV-00001", name: "Bohrmaschine Makita mit Koffer", qr_code: "ABCDEFGH" },
  { id: "2", inventory_number: "BÜRO-ABTEILUNG-2024-0042-ÄÖÜ-LANGE-NUMM", name: "Bürostuhl ergonomisch", qr_code: "23456789" },
];

function hasPdftotext(): boolean {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Слова PDF с рамками по страницам: pdftotext -bbox, координаты в пунктах. */
function wordBoxes(pdf: Buffer): { width: number; height: number; words: { text: string; xMax: number; yMax: number }[] }[] {
  const dir = mkdtempSync(path.join(tmpdir(), "tape-pdf-"));
  try {
    const file = path.join(dir, "t.pdf");
    writeFileSync(file, pdf);
    const html = execFileSync("pdftotext", ["-bbox", file, "-"], { encoding: "utf8" });
    return Array.from(html.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)).map((p) => ({
      width: Number(p[1]),
      height: Number(p[2]),
      words: Array.from(p[3].matchAll(/<word xMin="[\d.]+" yMin="[\d.]+" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)).map(
        (w) => ({ xMax: Number(w[1]), yMax: Number(w[2]), text: w[3] }),
      ),
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("renderTapeLabels", () => {
  it("P750W, 24 мм: страница на вещь, размер — длина пачки × ширина ленты", async () => {
    const g = tapeLayout("PT-P750W", 24, items.map((i) => ({ number: i.inventory_number, name: i.name })), true)!;
    const pdf = await PDFDocument.load(
      await renderTapeLabels({ items, model: "PT-P750W", tape: 24, showName: true, company: "ACME" }),
    );
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      const { width, height } = page.getSize();
      expect(width).toBeCloseTo(g.pageWidthPt, 1);
      expect(height).toBeCloseTo(24 * MM, 1);
    }
    expect(pdf.getSubject()).toBe("Brother PT-P750W, 24 mm — Drucken in 100 %, ohne Drehung");
  }, 30000);

  it.skipIf(!hasPdftotext())("широкие буквы не заходят за поле у конца наклейки (pdftotext -bbox)", async () => {
    const wide: TapeItem[] = [
      { id: "a", inventory_number: "LAGER-MÜNCHEN-W", name: "Werkzeugwagen", qr_code: "ABCDEFGH" },
      { id: "b", inventory_number: "MWM-WAWA", name: "Mähmaschine", qr_code: "23456789" },
    ];
    for (const tape of [24, 9] as TapeMm[]) {
      for (const showName of [false, true]) {
        const pages = wordBoxes(await renderTapeLabels({ items: wide, model: "PT-P750W", tape, showName, company: "ACME" }));
        expect(pages).toHaveLength(2);
        for (const [i, page] of pages.entries()) {
          expect(page.words.map((w) => w.text).join("")).toContain(wide[i].inventory_number.replace(/-/g, "").slice(0, 3));
          for (const w of page.words) {
            expect(w.xMax, `${tape} мм «${w.text}»`).toBeLessThanOrEqual(page.width - 2 * MM + 0.5);
            expect(w.yMax, `${tape} мм «${w.text}»`).toBeLessThanOrEqual(page.height + 0.5);
          }
        }
      }
    }
  }, 30000);

  it("лента без места под QR — отказ с кодом", async () => {
    await expect(renderTapeLabels({ items, model: "PT-P750W", tape: 6, showName: false, company: "ACME" })).rejects.toThrow(
      "invLblErrTapeNoQr",
    );
  });

  it("QR на 12 мм — версия 4 (33 модуля), на 24 мм — версия 2 (25): та же, что в раскладке", async () => {
    vi.resetModules();
    const sizes: number[] = [];
    vi.doMock("./qr", async (orig) => {
      const real = await orig<typeof import("./qr")>();
      return {
        ...real,
        qrPath: (text: string, opts?: { version?: number }) => {
          const qr = real.qrPath(text, opts);
          sizes.push(qr.size);
          return qr;
        },
      };
    });
    try {
      const { renderTapeLabels: render } = await import("./tape-pdf");
      await render({ items, model: "PT-P750W", tape: 12, showName: false, company: "ACME" });
      expect(sizes).toEqual([33, 33]);
      sizes.length = 0;
      await render({ items, model: "PT-P750W", tape: 24, showName: false, company: "ACME" });
      expect(sizes).toEqual([25, 25]);
    } finally {
      vi.doUnmock("./qr");
      vi.resetModules();
    }
  }, 30000);

  it("ссылка не помещается в QR годной ленты (длинный NEXT_PUBLIC_SITE_URL) — сбой сборки с причиной, а не «лента не годится»", async () => {
    vi.resetModules();
    vi.doMock("@/lib/site", () => ({ siteUrl: "https://kepwise-preview-branch-very-long-name.vercel.app" }));
    try {
      const { renderTapeLabels: render } = await import("./tape-pdf");
      const { ActionError } = await import("@/lib/actions/action-error");
      const err = await render({ items, model: "PT-P750W", tape: 24, showName: false, company: "ACME" }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ActionError);
      expect((err as Error).message).toMatch(/NEXT_PUBLIC_SITE_URL/);
      expect((err as Error).message).toMatch(/PT-P750W 24 mm/);
      // Лента без места под QR при том же длинном адресе — по-прежнему код «лента не годится».
      await expect(render({ items, model: "PT-P750W", tape: 6, showName: false, company: "ACME" })).rejects.toThrow(
        "invLblErrTapeNoQr",
      );
    } finally {
      vi.doUnmock("@/lib/site");
      vi.resetModules();
    }
  }, 30000);
});
