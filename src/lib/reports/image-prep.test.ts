// @vitest-environment node
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { downscalePhoto, isCompanyStoragePath, mapLimit, MAX_PHOTO_BYTES, MAX_PHOTOS, pickPhotos, signaturePng, svgForRaster, svgToPng, takePhotosWithinBudget } from "./image-prep";
import { renderSketchSvg } from "@/lib/report/sketch-svg";
import type { DamageMark } from "@/types/vehicle-inspection";

const ORG_A = "0a93e2c9-52a8-47aa-b731-2b27c07c59e2";
const ORG_B = "c18a8293-3cd9-4364-bc1e-6f2e4d4086b2";

describe("подготовка картинок", () => {
  it("фото 4000×3000 уменьшается до 1200 по длинной стороне, JPEG", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#888" } }).jpeg().toBuffer();
    const out = await downscalePhoto(big);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(1200);
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(900);
  });
  it("портретное фото ограничивается по высоте", async () => {
    const tall = await sharp({ create: { width: 1500, height: 3000, channels: 3, background: "#888" } }).png().toBuffer();
    const meta = await sharp(await downscalePhoto(tall)).metadata();
    expect(meta.height).toBe(1200);
    expect(meta.width).toBe(600);
  });
  it("маленькое фото не растягивается, но становится JPEG", async () => {
    const small = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#888" } }).png().toBuffer();
    const meta = await sharp(await downscalePhoto(small)).metadata();
    expect(meta.width).toBe(640);
    expect(meta.format).toBe("jpeg");
  });
  it("не картинка — исключение (загрузчик переведёт в failed)", async () => {
    await expect(downscalePhoto(Buffer.from("not an image"))).rejects.toThrow();
  });
  it("подпись нормализуется в PNG, мусор — исключение", async () => {
    // Подпись с бумаги приходит JPEG, с экрана — PNG; оба выходят PNG.
    const base = sharp({ create: { width: 300, height: 100, channels: 3, background: "#fff" } });
    expect((await sharp(await signaturePng(await base.clone().jpeg().toBuffer())).metadata()).format).toBe("png");
    // Иной формат — отказ ещё до sharp (raster-bytes.ts): наш загрузчик его не кладёт,
    // а лишний разборщик на файле от человека — лишняя поверхность атаки.
    await expect(signaturePng(await base.clone().tiff().toBuffer())).rejects.toThrow("unsupported image bytes");
    await expect(signaturePng(Buffer.from("junk"))).rejects.toThrow();
  });
  it("SVG эскиза превращается в PNG заданной ширины", async () => {
    const png = await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#fff"/></svg>', 800);
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(800);
    // Пропорция сохраняется; растеризация при density может дать ±1 px.
    expect(Math.abs(meta.height! - 400)).toBeLessThanOrEqual(1);
  });
});

describe("номера меток на эскизе без системных шрифтов (IS1)", () => {
  const mark = (x: number, y: number): DamageMark => ({ view: "left", zoneId: "z", label: "", markKind: "point", damageType: "scratch", points: [{ x, y }] });
  const marks = [
    { mark: mark(120, 60), num: 1 },
    { mark: mark(260, 60), num: 2 },
    { mark: mark(400, 60), num: 3 },
  ];

  it("в sharp уходит SVG без <text>: номера — контуры глифов", () => {
    const svg = renderSketchSvg("left", marks);
    expect(svg).toContain("<text"); // HTML-акт осмотра свои надписи сохраняет
    const raster = svgForRaster(svg);
    expect(raster).not.toMatch(/<text\b/);
    // Три кружка — три группы белых контуров («1», «2», «3» — по одному глифу).
    expect(raster.match(/<g fill="#fff"><path d="M/g)).toHaveLength(3);
    // Остальная разметка не тронута.
    expect(raster.replace(/<g fill="#fff">.*?<\/g>/g, "")).toBe(svg.replace(/<text\b[^>]*>[^<]*<\/text>/g, ""));
  });

  it("по центру кружка: text-anchor middle и central сохраняются", () => {
    const raster = svgForRaster('<svg xmlns="http://www.w3.org/2000/svg"><text x="100" y="50" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="12">1</text></svg>');
    const m = raster.match(/translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+) (-[\d.]+)\)/);
    expect(m).not.toBeNull();
    const [, tx, ty, sx, sy] = m!.map(Number);
    // NotoSans-Bold: advance «1» = 572, capHeight = 714 при 1000 единиц на em.
    expect(tx).toBeCloseTo(100 - (572 * 0.012) / 2, 2);
    expect(ty).toBeCloseTo(50 + (714 * 0.012) / 2, 2);
    expect(sx).toBeCloseTo(0.012, 3);
    expect(sy).toBeCloseTo(-0.012, 3);
  });

  it("PNG получается, и внутри цветного кружка есть белая цифра", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#e11d48"/>' +
      '<text x="50" y="50" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="48" font-weight="700">1</text></svg>';
    const png = await svgToPng(svg, 200);
    expect((await sharp(png).metadata()).format).toBe("png");
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Центральная область 40×40 px: белые пиксели есть — цифра нарисована.
    let white = 0;
    for (let y = 80; y < 120; y++) {
      for (let x = 80; x < 120; x++) {
        const i = (y * info.width + x) * info.channels;
        if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) white++;
      }
    }
    expect(white).toBeGreaterThan(100);
  });
});

describe("путь в хранилище — граница компании", () => {
  it("путь под префиксом любой локации компании — можно", () => {
    expect(isCompanyStoragePath(`${ORG_A}/damage-marks/x.jpg`, [ORG_A])).toBe(true);
    // Переезд: строки в новой локации, файл под старым префиксом.
    expect(isCompanyStoragePath(`${ORG_B}/h1/driver_to.png`, [ORG_A, ORG_B])).toBe(true);
  });
  it("чужая организация и похожий префикс — нельзя", () => {
    expect(isCompanyStoragePath(`${ORG_B}/x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}x/x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/`, [ORG_A])).toBe(false);
  });
  it("обход каталога, ведущий слэш, обратный слэш, URL — нельзя", () => {
    expect(isCompanyStoragePath(`${ORG_A}/../${ORG_B}/x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/a/..`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`/${ORG_A}/x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/a\\..\\x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}//x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/a\u0000.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/a\n.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/a%2e%2e/x.jpg`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`${ORG_A}/x.jpg?download`, [ORG_A])).toBe(false);
    expect(isCompanyStoragePath(`https://x.supabase.co/storage/v1/object/${ORG_A}/x.jpg`, [ORG_A])).toBe(false);
  });
  it("пустой список локаций и пустые id ничего не разрешают", () => {
    expect(isCompanyStoragePath(`${ORG_A}/x.jpg`, [])).toBe(false);
    expect(isCompanyStoragePath(`/x.jpg`, [""])).toBe(false);
    expect(isCompanyStoragePath(`x/y.jpg`, [""])).toBe(false);
  });
});

describe("лимит фото", () => {
  const photo = (i: number, prefix = "photo") => ({ kind: "photo" as const, bucket: "damage-photos" as const, key: `${prefix}:${i}`, path: `${ORG_A}/${i}.jpg` });
  it("считает фото повреждений и передач вместе, по порядку запросов; эскизы и подписи не считает", () => {
    const requests = [
      { kind: "sketch" as const, key: "sketch:i:rear", view: "rear", markIds: ["m"] },
      ...Array.from({ length: 150 }, (_, i) => photo(i)),
      { kind: "signature" as const, bucket: "signatures" as const, key: "sig:1", path: `${ORG_A}/s.png` },
      ...Array.from({ length: 100 }, (_, i) => photo(i, "hphoto")),
    ];
    const { allowed, total } = pickPhotos(requests);
    expect(total).toBe(250);
    expect(allowed.size).toBe(MAX_PHOTOS);
    expect(allowed.has("photo:149")).toBe(true);
    expect(allowed.has("hphoto:49")).toBe(true);
    expect(allowed.has("hphoto:50")).toBe(false);
    expect(allowed.has("sig:1")).toBe(false);
  });
});

describe("ограниченная параллельность", () => {
  it("не больше limit задач одновременно, результаты в порядке входа", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit(Array.from({ length: 20 }, (_, i) => i), 6, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, (20 - n) % 5));
      running--;
      return n * 2;
    });
    expect(peak).toBe(6);
    expect(out).toEqual(Array.from({ length: 20 }, (_, i) => ({ ok: true, value: i * 2 })));
  });
  it("отказ одной задачи не рвёт остальные и не бросает", async () => {
    const boom = new Error("boom");
    const out = await mapLimit([1, 2, 3, 4], 2, async (n) => {
      if (n === 2) throw boom;
      return n;
    });
    expect(out).toEqual([{ ok: true, value: 1 }, { ok: false, error: boom }, { ok: true, value: 3 }, { ok: true, value: 4 }]);
  });
  it("пустой вход — пустой результат", async () => {
    expect(await mapLimit([], 6, async (x: number) => x)).toEqual([]);
  });
});

describe("бюджет байтов фото (FR1)", () => {
  const img = (n: number) => ({ data: Buffer.alloc(n) });
  it("35 MB", () => {
    expect(MAX_PHOTO_BYTES).toBe(35 * 1024 * 1024);
  });
  it("берёт по порядку, пока сумма ≤ бюджета; перешагнувшее и всё после — не берётся, следующие пачки не качаются", async () => {
    const calls: number[] = [];
    const sizes = [10, 10, 10, 10, 10, 10];
    const out = await takePhotosWithinBudget(sizes.map((_, i) => i), 2, 25, async (i) => (calls.push(i), img(sizes[i])));
    expect(out.taken.map((t) => t.item)).toEqual([0, 1]);
    expect(out).toMatchObject({ bytes: 20, overBudget: true });
    expect(calls.sort()).toEqual([0, 1, 2, 3]);
  });
  it("ровно в бюджет — входит", async () => {
    const out = await takePhotosWithinBudget([0, 1, 2], 3, 30, async () => img(10));
    expect(out).toMatchObject({ bytes: 30, overBudget: false });
    expect(out.taken).toHaveLength(3);
  });
  it("мелкое позднее фото не «перепрыгивает» крупное раннее", async () => {
    const sizes = [10, 30, 1];
    const out = await takePhotosWithinBudget([0, 1, 2], 3, 25, async (i) => img(sizes[i]));
    expect(out.taken.map((t) => t.item)).toEqual([0]);
  });
  it("отказ и null — в taken без байтов; порядок не зависит от задержек", async () => {
    const delays = [5, 0, 3, 1];
    const out = await takePhotosWithinBudget([0, 1, 2, 3], 4, 100, async (i) => {
      await new Promise((r) => setTimeout(r, delays[i]));
      if (i === 1) throw new Error("boom");
      return i === 2 ? null : img(10);
    });
    expect(out.taken.map((t) => [t.item, t.image ? t.image.data.length : null])).toEqual([[0, 10], [1, null], [2, null], [3, 10]]);
    expect(out.bytes).toBe(20);
  });
  it("пустой вход", async () => {
    expect(await takePhotosWithinBudget([], 6, 10, async () => img(1))).toEqual({ taken: [], bytes: 0, overBudget: false });
  });
});
