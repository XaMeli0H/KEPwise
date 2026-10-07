// PNG наклейки для приложения Brother: размер в точках × 8, QR читается, каждый модуль —
// чистый квадрат в целых точках принтера (иначе приложение снова размажет его по точкам).
import { describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import sharp from "sharp";
import { encode } from "uqr";
import { PTOUCH_MODELS, type PtouchModelKey, type TapeMm } from "./ptouch-models";
import { itemShortUrl } from "./qr";
import { tapeLayout } from "./tape-layout";
import { PX_PER_DOT, renderTapePng, tapePngFileName, tapePngLayout } from "./tape-png";

const ITEM = { inventory_number: "INV-00001", qr_code: "7KM2QX9A" };

async function raw(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function lengthDots(model: PtouchModelKey, tape: TapeMm): number {
  const g = tapeLayout(model, tape, [{ number: ITEM.inventory_number }])!;
  return Math.round(g.pageWidthPt / (72 / PTOUCH_MODELS[model].dpi));
}

describe("renderTapePng", () => {
  it("P750W / 12 мм: длина наклейки × 70 точек полосы, по 8 пикселей на точку", async () => {
    const png = await renderTapePng({ item: ITEM, model: "PT-P750W", tape: 12 });
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(lengthDots("PT-P750W", 12) * 8);
    expect(meta.height).toBe(70 * 8);
    // Плотность: 180 dpi × 8 — у картинки реальный размер наклейки.
    expect(meta.density).toBe(1440);
  });

  it.each([
    ["PT-P750W", 12],
    ["PT-P750W", 24],
    ["PT-P900W", 12],
    ["PT-P900W", 36],
  ] as const)("%s / %s мм: QR из картинки читается как короткая ссылка вещи", async (model, tape) => {
    const png = await renderTapePng({ item: ITEM, model, tape });
    // Читаем в точках принтера (÷ 8, ближайший пиксель) — так, как её напечатает приложение;
    // заодно картинка 36 мм не держит jsQR секундами под нагрузкой полного прогона.
    const meta = await sharp(png).metadata();
    const dots = await sharp(png)
      .resize(meta.width! / PX_PER_DOT, meta.height! / PX_PER_DOT, { kernel: "nearest" })
      .png()
      .toBuffer();
    const { data, width, height } = await raw(dots);
    const code = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height);
    expect(code?.data).toBe(itemShortUrl(ITEM.qr_code));
  }, 20_000);

  it("каждый модуль — чистый чёрный или белый квадрат 16 × 16 ровно по матрице", async () => {
    const opts = { item: ITEM, model: "PT-P750W", tape: 12 } as const;
    const layout = tapePngLayout(opts);
    expect(layout.qr.moduleDots).toBe(2);
    const px = layout.qr.moduleDots * PX_PER_DOT;
    expect(px).toBe(16);
    const g = tapeLayout("PT-P750W", 12, [{ number: ITEM.inventory_number }])!;
    const matrix = encode(itemShortUrl(ITEM.qr_code), {
      ecc: "M",
      boostEcc: true,
      minVersion: g.qr.version,
      maxVersion: g.qr.version,
      border: 0,
    });
    const { data, width, channels } = await raw(await renderTapePng(opts));
    let bad = 0;
    for (let my = 0; my < matrix.size; my++) {
      for (let mx = 0; mx < matrix.size; mx++) {
        const want = matrix.data[my][mx] ? 0 : 255;
        const x0 = (layout.qr.x + mx * layout.qr.moduleDots) * PX_PER_DOT;
        const y0 = (layout.qr.y + my * layout.qr.moduleDots) * PX_PER_DOT;
        for (let y = y0; y < y0 + px; y++) {
          for (let x = x0; x < x0 + px; x++) {
            const i = (y * width + x) * channels;
            if (data[i] !== want || data[i + 1] !== want || data[i + 2] !== want) bad++;
          }
        }
      }
    }
    expect(bad).toBe(0);
  });

  it("квадрат QR — в пределах полосы и в целых точках; тихая зона 4 модуля белая", async () => {
    const opts = { item: ITEM, model: "PT-P750W", tape: 12 } as const;
    const layout = tapePngLayout(opts);
    const side = layout.qr.modules * layout.qr.moduleDots;
    expect(Number.isInteger(layout.qr.x) && Number.isInteger(layout.qr.y)).toBe(true);
    expect(layout.qr.y).toBeGreaterThanOrEqual(0);
    expect(layout.qr.y + side).toBeLessThanOrEqual(layout.heightDots);
    expect(layout.qr.x).toBeGreaterThanOrEqual(4 * layout.qr.moduleDots);
    const { data, width, channels } = await raw(await renderTapePng(opts));
    // Полоса слева от QR (тихая зона) — без единой чёрной точки.
    for (let y = 0; y < layout.heightDots * PX_PER_DOT; y++) {
      for (let x = 0; x < layout.qr.x * PX_PER_DOT; x++) expect(data[(y * width + x) * channels]).toBe(255);
    }
  });

  it("номер напечатан: справа от QR есть чёрные пиксели, и только чистые 0/255", async () => {
    const opts = { item: ITEM, model: "PT-P750W", tape: 24 } as const;
    const layout = tapePngLayout(opts);
    const { data, width, height, channels } = await raw(await renderTapePng(opts));
    const textFrom = (layout.qr.x + layout.qr.modules * layout.qr.moduleDots) * PX_PER_DOT;
    let ink = 0;
    let grey = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = data[(y * width + x) * channels];
        if (v !== 0 && v !== 255) grey++;
        if (x > textFrom && v === 0) ink++;
      }
    }
    expect(grey).toBe(0);
    expect(ink).toBeGreaterThan(1000);
  });

  it("SVG — только контуры: ни <text>, ни имени шрифта (на Vercel системных шрифтов нет)", () => {
    const { svg } = tapePngLayout({ item: ITEM, model: "PT-P750W", tape: 24 });
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("font-family");
    expect(svg).toContain('shape-rendering="crispEdges"');
  });

  it("лента без места под QR — ActionError invLblErrTapeNoQr", () => {
    expect(() => tapePngLayout({ item: ITEM, model: "PT-P750W", tape: 6 })).toThrow("invLblErrTapeNoQr");
  });

  // Перенесено из проверки PDF ленты (pdftotext -bbox), когда PDF ленты убрали (07.10):
  // контуры настоящего шрифта у широких букв не заходят за поле 2 мм у конца наклейки и
  // за печатную полосу — по чёрным пикселям самой картинки.
  it.each([
    ["LAGER-MÜNCHEN-W", 24],
    ["LAGER-MÜNCHEN-W", 9],
    ["MWM-WAWA", 24],
    ["MWM-WAWA", 9],
  ] as const)("широкие буквы «%s» на %s мм не заходят за поле у конца наклейки", async (number, tape) => {
    const opts = { item: { inventory_number: number, qr_code: "ABCDEFGH" }, model: "PT-P750W", tape } as const;
    const layout = tapePngLayout(opts);
    const { data, width, height, channels } = await raw(await renderTapePng(opts));
    expect(width).toBe(layout.widthDots * PX_PER_DOT);
    const textFrom = (layout.qr.x + layout.qr.modules * layout.qr.moduleDots) * PX_PER_DOT;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = textFrom; x < width; x++) {
        if (data[(y * width + x) * channels] !== 0) continue;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    expect(right, "номер напечатан").toBeGreaterThan(textFrom);
    // Поле у конца — 2 мм; полпикселя запаса на сглаживание контура до порога.
    const endMarginPx = (2 / 25.4) * PTOUCH_MODELS["PT-P750W"].dpi * PX_PER_DOT;
    expect(right + 1).toBeLessThanOrEqual(width - endMarginPx + 0.5);
    // Текст не срезан краем полосы (иначе буквы ушли бы за печатную область).
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(height - 1);
  }, 20_000);

  it("ссылка не помещается в QR годной ленты (длинный NEXT_PUBLIC_SITE_URL) — сбой с причиной, а не «лента не годится»", async () => {
    vi.resetModules();
    vi.doMock("@/lib/site", () => ({ siteUrl: "https://kepwise-preview-branch-very-long-name.vercel.app" }));
    try {
      const { tapePngLayout: layout } = await import("./tape-png");
      const { ActionError } = await import("@/lib/actions/action-error");
      let err: unknown = null;
      try {
        layout({ item: ITEM, model: "PT-P750W", tape: 24 });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ActionError);
      expect((err as Error).message).toMatch(/NEXT_PUBLIC_SITE_URL/);
      expect((err as Error).message).toMatch(/PT-P750W 24 mm/);
      // Лента без места под QR при том же длинном адресе — по-прежнему код «лента не годится».
      expect(() => layout({ item: ITEM, model: "PT-P750W", tape: 6 })).toThrow("invLblErrTapeNoQr");
    } finally {
      vi.doUnmock("@/lib/site");
      vi.resetModules();
    }
  });
});

describe("tapePngFileName", () => {
  it("номер и ширина ленты видны в имени", () => {
    expect(tapePngFileName("INV-00001", 12)).toBe("INV-00001 · 12 mm.png");
    expect(tapePngFileName("A/B:7", 24)).toBe("A-B7 · 24 mm.png");
    expect(tapePngFileName("  ", 9)).toBe("KEPwise · 9 mm.png");
  });
});
