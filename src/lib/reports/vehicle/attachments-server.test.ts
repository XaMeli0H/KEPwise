// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { AdminDb } from "./collect-server";
import type { ImageRequest } from "./context";
import type { DamageMarkRow } from "./data";
import { downscalePhoto } from "@/lib/reports/image-prep";
import { loadDossierImages } from "./attachments-server";
import { sketchMarks } from "./sketch-marks";

const ORG = "0a93e2c9-52a8-47aa-b731-2b27c07c59e2";
const OLD_ORG = "c18a8293-3cd9-4364-bc1e-6f2e4d4086b2";
const FOREIGN = "11111111-2222-3333-4444-555555555555";

const mark = (id: string, over: Partial<DamageMarkRow> = {}): DamageMarkRow => ({
  id, inspection_id: "i1", view: "rear", zone_id: "", label: "", severity: "medium", comment: null,
  photo_url: null, damage_type: "dent", mark_kind: "point", points: [{ x: 10, y: 10 }], ...over,
});

/** Поддельный Storage: sharp настоящий, подменена только сеть. */
function fakeDb(files: Record<string, Buffer | "error">) {
  let running = 0;
  const stats = { calls: [] as string[], peak: 0 };
  const db = {
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          stats.calls.push(`${bucket}:${path}`);
          running++;
          stats.peak = Math.max(stats.peak, running);
          await new Promise((r) => setTimeout(r, 1));
          running--;
          const f = files[`${bucket}:${path}`];
          if (!f || f === "error") return { data: null, error: { message: "not found" } };
          return { data: new Blob([new Uint8Array(f)]), error: null };
        },
      }),
    },
  };
  // Тесту нужен только storage.download — остальной клиент не участвует.
  return { db: db as unknown as AdminDb, stats };
}

const jpeg = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#777" } }).jpeg().toBuffer();
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: "#0000" } }).png().toBuffer();

afterEach(() => vi.restoreAllMocks());

describe("номера меток на эскизе", () => {
  it("номер — позиция в осмотре, а не внутри вида; мусор в points не роняет", () => {
    const marks = [mark("a", { view: "front" }), mark("b"), mark("c", { inspection_id: "i2" }), mark("d", { points: "junk", mark_kind: null, damage_type: "weird" })];
    const out = sketchMarks(marks, ["b", "d"]);
    expect(out.map((m) => m.num)).toEqual([2, 3]);
    expect(out[1].mark).toMatchObject({ view: "rear", markKind: "zone", damageType: null, points: null });
  });
  it("неизвестный вид метки пропускается", () => {
    expect(sketchMarks([mark("x", { view: "bottom" })], ["x"])).toEqual([]);
  });
});

describe("загрузка вложений досье", () => {
  it("эскиз, фото, подпись; фото уменьшено; чужой путь не качается", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, stats } = fakeDb({
      [`damage-photos:${ORG}/damage-marks/p.jpg`]: await jpeg(3000, 2000),
      [`signatures:${OLD_ORG}/h1/driver_to.png`]: await png(300, 100),
    });
    const requests: ImageRequest[] = [
      { kind: "sketch", key: "sketch:i1:rear", view: "rear", markIds: ["m1"] },
      { kind: "photo", bucket: "damage-photos", key: "photo:m1", path: `${ORG}/damage-marks/p.jpg` },
      { kind: "signature", bucket: "signatures", key: "hsig:s1", path: `${OLD_ORG}/h1/driver_to.png` },
      { kind: "photo", bucket: "damage-photos", key: "hphoto:x", path: `${FOREIGN}/h/1.jpg` },
      { kind: "photo", bucket: "damage-photos", key: "hphoto:y", path: `${ORG}/../${FOREIGN}/1.jpg` },
    ];
    const res = await loadDossierImages(db, [ORG, OLD_ORG], requests, [mark("m1")]);

    expect(Object.keys(res.images).sort()).toEqual(["hsig:s1", "photo:m1", "sketch:i1:rear"]);
    expect(res.failed).toEqual(["hphoto:x", "hphoto:y"]);
    expect(res.failedPhotos).toEqual(["hphoto:x", "hphoto:y"]);
    expect(stats.calls.some((c) => c.includes(FOREIGN))).toBe(false);
    expect(res).toMatchObject({ shownPhotos: 3, totalPhotos: 3 });

    const photo = await sharp(res.images["photo:m1"].data).metadata();
    expect([res.images["photo:m1"].mime, photo.format, photo.width, photo.height]).toEqual(["image/jpeg", "jpeg", 1200, 800]);
    const sketch = await sharp(res.images["sketch:i1:rear"].data).metadata();
    expect([res.images["sketch:i1:rear"].mime, sketch.format, sketch.width]).toEqual(["image/png", "png", 900]);
    expect((await sharp(res.images["hsig:s1"].data).metadata()).format).toBe("png");
  });

  it("ошибка загрузки и не-картинка — в failed, без исключения, порядок как у запросов", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeDb({
      [`damage-photos:${ORG}/a.jpg`]: "error",
      [`damage-photos:${ORG}/b.jpg`]: Buffer.from("<html>not an image</html>"),
      [`signatures:${ORG}/c.png`]: Buffer.from("junk"),
    });
    const res = await loadDossierImages(db, [ORG], [
      { kind: "photo", bucket: "damage-photos", key: "photo:a", path: `${ORG}/a.jpg` },
      { kind: "photo", bucket: "damage-photos", key: "photo:b", path: `${ORG}/b.jpg` },
      { kind: "signature", bucket: "signatures", key: "sig:c", path: `${ORG}/c.png` },
      { kind: "sketch", key: "sketch:i1:bottom", view: "bottom", markIds: ["m1"] },
    ], [mark("m1")]);
    expect(res.images).toEqual({});
    expect(res.failed).toEqual(["photo:a", "photo:b", "sig:c", "sketch:i1:bottom"]);
    expect(res.failedPhotos).toEqual(["photo:a", "photo:b"]);
    expect(res).toMatchObject({ shownPhotos: 2, totalPhotos: 2 });
  });

  it("лимит 200 по всем фото вместе: лишние не качаются, параллельно не больше 6", async () => {
    const one = await jpeg(10, 10);
    const files: Record<string, Buffer> = {};
    const requests: ImageRequest[] = [];
    for (let i = 0; i < 130; i++) {
      files[`damage-photos:${ORG}/d${i}.jpg`] = one;
      requests.push({ kind: "photo", bucket: "damage-photos", key: `photo:${i}`, path: `${ORG}/d${i}.jpg` });
    }
    requests.push({ kind: "signature", bucket: "signatures", key: "sig:1", path: `${ORG}/s.png` });
    files[`signatures:${ORG}/s.png`] = await png(20, 10);
    for (let i = 0; i < 90; i++) {
      files[`damage-photos:${ORG}/h${i}.jpg`] = one;
      requests.push({ kind: "photo", bucket: "damage-photos", key: `hphoto:${i}`, path: `${ORG}/h${i}.jpg` });
    }
    const { db, stats } = fakeDb(files);
    const res = await loadDossierImages(db, [ORG], requests, []);
    expect(res).toMatchObject({ shownPhotos: 200, totalPhotos: 220, failed: [], failedPhotos: [] });
    expect(Object.keys(res.images)).toHaveLength(201);
    expect(res.images["hphoto:69"]).toBeDefined();
    expect(res.images["hphoto:70"]).toBeUndefined();
    expect(stats.calls).toHaveLength(201);
    expect(stats.peak).toBeLessThanOrEqual(6);
    expect(stats.peak).toBeGreaterThan(1);
  });

  it("бюджет байтов (FR1): фото по порядку, пока уменьшенные JPEG укладываются; дальше — «не показаны», без загрузки", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const one = await jpeg(1600, 1200);
    const size = (await downscalePhoto(one)).length;
    const files: Record<string, Buffer | "error"> = {};
    const requests: ImageRequest[] = [{ kind: "sketch", key: "sketch:i1:rear", view: "rear", markIds: [] }];
    for (let i = 0; i < 20; i++) {
      files[`damage-photos:${ORG}/p${i}.jpg`] = i === 1 ? "error" : one;
      requests.push({ kind: "photo", bucket: "damage-photos", key: `photo:${i}`, path: `${ORG}/p${i}.jpg` });
    }
    const { db, stats } = fakeDb(files);
    // Бюджет на 2,5 фото: p0 входит, p1 не скачалось (слот занят, байтов нет), p2 входит,
    // p3 перешагнул бы бюджет — с него и дальше фото в досье нет.
    const res = await loadDossierImages(db, [ORG], requests, [], { photoBytes: Math.floor(size * 2.5) });
    expect(Object.keys(res.images).sort()).toEqual(["photo:0", "photo:2", "sketch:i1:rear"]);
    expect(res).toMatchObject({ shownPhotos: 3, totalPhotos: 20, failed: ["photo:1"], failedPhotos: ["photo:1"] });
    // Качается только первая пачка (6 фото), следующие — нет.
    expect(stats.calls.filter((c) => c.startsWith("damage-photos:"))).toHaveLength(6);
    expect(stats.peak).toBeLessThanOrEqual(6);

    // Детерминированно: тот же вход — тот же набор.
    const again = await loadDossierImages(fakeDb(files).db, [ORG], requests, [], { photoBytes: Math.floor(size * 2.5) });
    expect(Object.keys(again.images).sort()).toEqual(Object.keys(res.images).sort());
  });

  it("бюджет по умолчанию — 35 MB: обычное досье его не касается", async () => {
    const one = await jpeg(10, 10);
    const { db } = fakeDb({ [`damage-photos:${ORG}/a.jpg`]: one, [`damage-photos:${ORG}/b.jpg`]: one });
    const res = await loadDossierImages(db, [ORG], [
      { kind: "photo", bucket: "damage-photos", key: "photo:a", path: `${ORG}/a.jpg` },
      { kind: "photo", bucket: "damage-photos", key: "photo:b", path: `${ORG}/b.jpg` },
    ], []);
    expect(res).toMatchObject({ shownPhotos: 2, totalPhotos: 2, failed: [] });
  });
});
