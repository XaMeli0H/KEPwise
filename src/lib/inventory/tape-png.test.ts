// PNG наклейки для приложения Brother: размер в точках × 2, QR читается, каждый модуль —
// чистый квадрат в целых точках принтера (иначе приложение снова размажет его по точкам).
// Лента из нескольких наклеек: ширины и промежутки сходятся, каждый QR читается, в
// промежутке — только пунктир разреза.
import { describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import sharp from "sharp";
import { encode } from "uqr";
import { PTOUCH_MODELS, type PtouchModelKey, type TapeMm } from "./ptouch-models";
import { itemShortUrl } from "./qr";
import { tapeLayout } from "./tape-layout";
import {
  PX_PER_DOT,
  TAPE_STRIP_MAX,
  renderTapePng,
  renderTapeStripPng,
  tapePngFileName,
  tapePngLayout,
  tapeStripFileName,
  tapeStripLayout,
} from "./tape-png";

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
  it("P750W / 12 мм: длина наклейки × 70 точек полосы, по 2 пикселя на точку", async () => {
    // Живая проверка 07.10: 8 пикселей на точку приложение Brother пересчитывало (QR
    // расплывался), 1 — хуже, 2 — чётко.
    expect(PX_PER_DOT).toBe(2);
    const png = await renderTapePng({ item: ITEM, model: "PT-P750W", tape: 12 });
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(lengthDots("PT-P750W", 12) * 2);
    expect(meta.height).toBe(70 * 2);
    // Плотность: 180 dpi × 2 — у картинки реальный размер наклейки.
    expect(meta.density).toBe(360);
  });

  it.each([
    ["PT-P750W", 12],
    ["PT-P750W", 24],
    ["PT-P900W", 12],
    ["PT-P900W", 36],
  ] as const)("%s / %s мм: QR из картинки читается как короткая ссылка вещи", async (model, tape) => {
    const png = await renderTapePng({ item: ITEM, model, tape });
    // Читаем в точках принтера (÷ 2, ближайший пиксель) — так, как её напечатает приложение.
    const meta = await sharp(png).metadata();
    const dots = await sharp(png)
      .resize(meta.width! / PX_PER_DOT, meta.height! / PX_PER_DOT, { kernel: "nearest" })
      .png()
      .toBuffer();
    const { data, width, height } = await raw(dots);
    const code = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height);
    expect(code?.data).toBe(itemShortUrl(ITEM.qr_code));
  }, 20_000);

  it("каждый модуль — чистый чёрный или белый квадрат 4 × 4 ровно по матрице", async () => {
    const opts = { item: ITEM, model: "PT-P750W", tape: 12 } as const;
    const layout = tapePngLayout(opts);
    expect(layout.qr.moduleDots).toBe(2);
    const px = layout.qr.moduleDots * PX_PER_DOT;
    expect(px).toBe(4);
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

// Коды из алфавита коротких ссылок (без 0/1/I/O), разные у каждой вещи.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const stripItems = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    inventory_number: `INV-${String(i + 1).padStart(5, "0")}`,
    qr_code: Array.from({ length: 8 }, (_, k) => ALPHABET[(i * 7 + k * 5 + 3) % ALPHABET.length]).join(""),
  }));

/** QR одной наклейки ленты: вырезаем её, сводим к точкам принтера (ближайший пиксель) и читаем. */
async function decodeLabel(png: Buffer, xDots: number, widthDots: number, heightDots: number): Promise<string | null> {
  const dots = await sharp(png)
    .extract({ left: xDots * PX_PER_DOT, top: 0, width: widthDots * PX_PER_DOT, height: heightDots * PX_PER_DOT })
    .resize(widthDots, heightDots, { kernel: "nearest" })
    .png()
    .toBuffer();
  const { data, width, height } = await raw(dots);
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height)?.data ?? null;
}

describe("renderTapeStripPng", () => {
  it("размер — сумма длин наклеек и промежутков по 2 мм; длина у каждой своя", async () => {
    const items = [...stripItems(3), { inventory_number: "LAGER-MÜNCHEN-W", qr_code: "ABCDEFGH" }];
    const opts = { items, model: "PT-P750W", tape: 12 } as const;
    const layout = tapeStripLayout(opts);
    const gap = Math.round((2 / 25.4) * 180);
    const widths = items.map((item) => tapePngLayout({ item, model: "PT-P750W", tape: 12 }).widthDots);
    expect(layout.labels.map((l) => l.layout.widthDots)).toEqual(widths);
    expect(layout.gaps).toHaveLength(items.length - 1);
    expect(layout.gaps.every((g) => g.width === gap)).toBe(true);
    expect(layout.widthDots).toBe(widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1));
    expect(layout.heightDots).toBe(70);
    const meta = await sharp(await renderTapeStripPng(opts)).metadata();
    expect(meta.width).toBe(layout.widthDots * PX_PER_DOT);
    expect(meta.height).toBe(70 * PX_PER_DOT);
    expect(meta.density).toBe(360);
  });

  it.each([
    ["PT-P750W", 12],
    ["PT-P900W", 24],
  ] as const)("%s / %s мм: 10 наклеек — каждый QR читается, порядок как в запросе", async (model, tape) => {
    const items = stripItems(TAPE_STRIP_MAX);
    const layout = tapeStripLayout({ items, model, tape });
    const png = await renderTapeStripPng({ items, model, tape });
    for (const [i, label] of layout.labels.entries()) {
      expect(await decodeLabel(png, label.x, label.layout.widthDots, layout.heightDots)).toBe(itemShortUrl(items[i].qr_code));
    }
  }, 30_000);

  it("в промежутке — только пунктир разреза в одну точку посередине, штрих и пропуск ≈ 0,5 мм", async () => {
    const opts = { items: stripItems(3), model: "PT-P750W", tape: 12 } as const;
    const layout = tapeStripLayout(opts);
    expect(layout.dash).toEqual({ on: 4, off: 4 });
    const { data, width, channels } = await raw(await renderTapeStripPng(opts));
    let wrong = 0;
    let ink = 0;
    for (const g of layout.gaps) {
      expect(g.cutX).toBe(g.x + Math.floor(g.width / 2));
      for (let y = 0; y < layout.heightDots * PX_PER_DOT; y++) {
        const dotY = Math.floor(y / PX_PER_DOT);
        const dashOn = dotY % (layout.dash.on + layout.dash.off) < layout.dash.on;
        for (let x = g.x * PX_PER_DOT; x < (g.x + g.width) * PX_PER_DOT; x++) {
          const onCut = Math.floor(x / PX_PER_DOT) === g.cutX;
          const want = onCut && dashOn ? 0 : 255;
          const v = data[(y * width + x) * channels];
          if (v !== want) wrong++;
          if (v === 0) ink++;
        }
      }
    }
    expect(wrong).toBe(0);
    expect(ink).toBeGreaterThan(0);
  });

  it("одна вещь — та же картинка, что одиночная наклейка", () => {
    const one = tapeStripLayout({ items: [ITEM], model: "PT-P750W", tape: 12 });
    const single = tapePngLayout({ item: ITEM, model: "PT-P750W", tape: 12 });
    expect(one.gaps).toEqual([]);
    expect(one.widthDots).toBe(single.widthDots);
    expect(one.labels[0].layout.qr).toEqual(single.qr);
  });

  it(`пусто или больше ${TAPE_STRIP_MAX} — отказ`, () => {
    expect(() => tapeStripLayout({ items: [], model: "PT-P750W", tape: 12 })).toThrow();
    expect(() => tapeStripLayout({ items: stripItems(TAPE_STRIP_MAX + 1), model: "PT-P750W", tape: 12 })).toThrow();
  });

  it("лента без места под QR — ActionError invLblErrTapeNoQr", () => {
    expect(() => tapeStripLayout({ items: stripItems(2), model: "PT-P750W", tape: 6 })).toThrow("invLblErrTapeNoQr");
  });
});

describe("tapeStripFileName", () => {
  it("первый и последний номер и ширина ленты; одна — как у одиночной", () => {
    expect(tapeStripFileName(["INV-00001", "INV-00002", "INV-00010"], 12)).toBe("INV-00001 … INV-00010 · 12 mm.png");
    expect(tapeStripFileName(["A/B", "C:D"], 24)).toBe("A-B … CD · 24 mm.png");
    expect(tapeStripFileName(["INV-00007"], 9)).toBe("INV-00007 · 9 mm.png");
  });
});

describe("tapePngFileName", () => {
  it("номер и ширина ленты видны в имени", () => {
    expect(tapePngFileName("INV-00001", 12)).toBe("INV-00001 · 12 mm.png");
    expect(tapePngFileName("A/B:7", 24)).toBe("A-B7 · 24 mm.png");
    expect(tapePngFileName("  ", 9)).toBe("KEPwise · 9 mm.png");
  });
});
