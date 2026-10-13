// @vitest-environment node
// Фото только подписи с бумаги (13.10): путь, рамка, проверка «это вырезка, а
// не лист», подготовка к печати и место в документе — клетка, а не приложение.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { planAnnexes } from "./annex-server";
import { clampFrame, frameAspect } from "./image-shrink";
import { isPaperSignaturePath, isSheetScanPath, paperSourcePath } from "./paper-scan";
import { checkPaperSignature, preparePaperSignature } from "./paper-signature-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#d9d2c0" } }).jpeg().toBuffer();

describe("путь фото подписи", () => {
  const sig = `${ORG}/briefing/${B}/paper-sig-${P}-1760000000000.jpg`;

  it("отличается от старого скана на одного и от общего листа", () => {
    expect(isPaperSignaturePath(sig)).toBe(true);
    expect(isPaperSignaturePath(`${ORG}/briefing/${B}/paper-${P}-1760000000000.jpg`)).toBe(false);
    expect(isPaperSignaturePath(`${ORG}/briefing/${B}/sheet/liste.pdf`)).toBe(false);
    expect(isPaperSignaturePath(`${ORG}/briefing/${B}/${P}.png`)).toBe(false);
    expect(isPaperSignaturePath(null)).toBe(false);
    expect(isSheetScanPath(sig)).toBe(false);
  });

  it("исходный кадр лежит рядом под тем же именем", () => {
    expect(paperSourcePath(sig)).toBe(`${ORG}/briefing/${B}/paper-src-${P}-1760000000000.jpg`);
    expect(paperSourcePath(sig.replace(".jpg", ".png"))).toBe(`${ORG}/briefing/${B}/paper-src-${P}-1760000000000.jpg`);
  });
});

describe("рамка обрезки", () => {
  const RANGE = { min: 0.5, max: 5 };

  it("остаётся внутри кадра", () => {
    const f = clampFrame({ x: 0.9, y: 0.99, w: 0.5, h: 0.2 }, 3 / 4, RANGE);
    expect(f.x).toBeCloseTo(0.5);
    expect(f.y).toBeCloseTo(0.8);
  });

  it("высокая подпись: рамка может быть вдвое уже своей высоты, но не столбиком", () => {
    // Портретный снимок 3:4, рамка 10 % × 40 %: в пикселях это 0,19 — столбик.
    const f = clampFrame({ x: 0.4, y: 0.3, w: 0.1, h: 0.4 }, 3 / 4, RANGE, "h");
    expect(f.h).toBeCloseTo(0.4);
    expect(frameAspect(f, 3 / 4)).toBeCloseTo(0.5);
  });

  it("слишком плоская рамка подрастает по высоте, ширина — как выставил человек", () => {
    const f = clampFrame({ x: 0, y: 0, w: 0.8, h: 0.04 }, 3 / 4, RANGE, "w");
    expect(f.w).toBeCloseTo(0.8);
    expect(frameAspect(f, 3 / 4)).toBeCloseTo(5);
  });
});

describe("сервер не верит клиенту", () => {
  const signed = (width: number, height: number) =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#d9d2c0"/><path d="M${width * 0.1} ${height * 0.7} C ${width * 0.3} ${height * 0.1}, ${width * 0.5} ${height * 0.9}, ${width * 0.9} ${height * 0.3}" fill="none" stroke="#1b2f8a" stroke-width="${height / 25}"/></svg>`,
      ),
    )
      .jpeg()
      .toBuffer();

  it("вырезка с росчерком — подпись, широкая и высокая; исходный снимок, столбик и полоска — нет", async () => {
    expect(await checkPaperSignature(await signed(900, 300))).toBe("ok");
    expect(await checkPaperSignature(await signed(480, 900))).toBe("ok");
    expect(await checkPaperSignature(await signed(1240, 1754))).toBe("not_signature");
    expect(await checkPaperSignature(await signed(400, 900))).toBe("not_signature");
    expect(await checkPaperSignature(await signed(900, 150))).toBe("not_signature");
    expect(await checkPaperSignature(await signed(90, 30))).toBe("not_signature");
    expect(await checkPaperSignature(Buffer.from("не картинка"))).toBe("not_signature");
  });

  it("пустая бумага в рамке подписью не считается", async () => {
    expect(await checkPaperSignature(await jpeg(900, 300))).toBe("empty");
  });

  it("для печати — PNG не шире 420 px, файл-источник не меняется", async () => {
    const src = await jpeg(900, 300);
    const copy = Buffer.from(src);
    const out = await preparePaperSignature(src);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(420);
    expect(meta.height).toBe(140);
    expect(src.equals(copy)).toBe(true);
  });
});

describe("приложения", () => {
  const row = (id: string, path: string) => ({ id, status: "paper" as const, signature_path: path, employee_name: id });

  it("фото подписи приложения не получает; старый скан на одного — получает, как раньше", () => {
    const plan = planAnnexes(
      [
        row("a", `${ORG}/briefing/${B}/paper-sig-a-1.jpg`),
        row("b", `${ORG}/briefing/${B}/paper-b-1.jpg`),
        row("c", `${ORG}/briefing/${B}/sheet/liste.pdf`),
      ] as never[],
      [],
      (path) => path,
    );
    expect(plan.items.map((i) => i.path)).toEqual([
      `${ORG}/briefing/${B}/paper-b-1.jpg`,
      `${ORG}/briefing/${B}/sheet/liste.pdf`,
    ]);
    expect(plan.byParticipant.has("a")).toBe(false);
    expect(plan.byParticipant.get("b")).toBe(1);
  });
});

describe("бумага в документе — белая", () => {
  it("желтоватый фон уходит в белый, чернила остаются тёмными и синими", async () => {
    const src = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="100%" height="100%" fill="#e6dfc8"/><rect x="200" y="140" width="400" height="14" fill="#1b2f8a"/></svg>`,
      ),
    )
      .jpeg()
      .toBuffer();
    const { data, info } = await sharp(await preparePaperSignature(src)).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(Math.min(...px(14, 14))).toBeGreaterThan(245);
    const [r, , b] = px(186, 69);
    expect(r).toBeLessThan(90);
    expect(b).toBeGreaterThan(r + 40);
  });
});
