// @vitest-environment node
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { downscalePhoto, isCompanyStoragePath, mapLimit, MAX_PHOTOS, pickPhotos, signaturePng, svgToPng } from "./image-prep";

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
    const webp = await sharp({ create: { width: 300, height: 100, channels: 4, background: "#0000" } }).webp().toBuffer();
    expect((await sharp(await signaturePng(webp)).metadata()).format).toBe("png");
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
