import { describe, expect, it } from "vitest";
import {
  ACCIDENT_PHOTO_KINDS,
  ACCIDENT_PHOTO_KIND_DE,
  ACCIDENT_PHOTO_KIND_KEY,
  accidentPhotoBadge,
  accidentPhotoPrefix,
  isAccidentPhotoKind,
  isAccidentPhotoPath,
  photoCaption,
  pickReportPhotos,
  photoDeletable,
} from "./accident-photos";
import { openStepReason, photoStepDone, reportReadiness, signStepReason } from "./accident-signatures";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

const sig = (at: string) => ({ role: "driver" as const, signed_at: at, signature_path: "d.png", signer_name: "" });
const damageDone = { linkedActs: 1, noOwnDamage: false };
const damageOpen = { linkedActs: 0, noOwnDamage: false };

const noPhotos = (photos: number, mark = false) => ({ photos, noPhotos: mark });

describe("шаг «Фото» обязателен для бланка (решение владельца 26.09)", () => {
  it("ни одного снимка и нет отметки — шаг открыт", () => {
    expect(photoStepDone(noPhotos(0))).toBe(false);
    expect(photoStepDone(noPhotos(1))).toBe(true);
  });

  it("отметка «Фото нет» с причиной закрывает шаг без снимков", () => {
    expect(photoStepDone(noPhotos(0, true))).toBe(true);
    expect(reportReadiness([sig("2026-09-26T10:00:00Z")], damageDone, noPhotos(0, true)).ready).toBe(true);
  });

  it("снимок, добавленный после отметки, шаг не открывает", () => {
    expect(photoStepDone(noPhotos(2, true))).toBe(true);
  });

  it("без фото бланк не собирается, даже с подписью и закрытыми повреждениями", () => {
    expect(reportReadiness([sig("2026-09-26T10:00:00Z")], damageDone, noPhotos(0))).toEqual({
      ready: false,
      reasonKey: "accNeedPhotoStep",
      otherPartyMissing: true,
    });
  });

  it("причина бланка — по порядку потока: фото раньше повреждений, повреждения раньше подписи", () => {
    expect(openStepReason(damageOpen, noPhotos(0))).toBe("accNeedPhotoStep");
    expect(openStepReason(damageOpen, noPhotos(2))).toBe("accNeedDamageStep");
    expect(openStepReason(damageDone, noPhotos(2))).toBeNull();
    expect(reportReadiness([], damageDone, noPhotos(1)).reasonKey).toBe("accNeedDriverSignature");
  });

  it("подпись фото НЕ держат — только шаг «Повреждения»", () => {
    expect(signStepReason(damageDone)).toBeNull();
    expect(signStepReason(damageOpen)).toBe("accNeedDamageStep");
  });

  it("фото есть, повреждения закрыты, водитель подписал — собираем", () => {
    expect(reportReadiness([sig("2026-09-26T10:00:00Z")], damageDone, noPhotos(3)).ready).toBe(true);
  });

  it("без аргумента фото шаг не проверяется (старые вызовы)", () => {
    expect(openStepReason(damageDone)).toBeNull();
  });
});

describe("снимки в строке списка ДТП (QA 26.09, T6)", () => {
  const base = { photos: 0, noPhotos: false, voided: false, settled: false };
  it("снимки есть — число, в каком бы статусе ни было дело", () => {
    expect(accidentPhotoBadge({ ...base, photos: 2, settled: true })).toBe("count");
  });
  it("дело в работе без снимков — жёлтое «без фото»", () => {
    expect(accidentPhotoBadge(base)).toBe("missing");
  });
  it("отметка «Фото нет» — нейтральная метка, не предупреждение", () => {
    expect(accidentPhotoBadge({ ...base, noPhotos: true })).toBe("no_photos_mark");
    expect(accidentPhotoBadge({ ...base, noPhotos: true, settled: true })).toBe("no_photos_mark");
  });
  it("урегулированное и ошибочное дело не предупреждает навсегда", () => {
    expect(accidentPhotoBadge({ ...base, settled: true })).toBeNull();
    expect(accidentPhotoBadge({ ...base, voided: true })).toBeNull();
    expect(accidentPhotoBadge({ ...base, voided: true, noPhotos: true })).toBeNull();
  });
});

describe("удаление снимка", () => {
  it("снимок не вшит в бланк — удалять можно", () => {
    expect(photoDeletable(null)).toBe(true);
  });

  it("снимок вшит в собранный бланк — улика, не удаляется", () => {
    expect(photoDeletable("2026-09-26T11:00:00Z")).toBe(false);
  });
});

describe("снимки в Unfallbericht", () => {
  const p = (n: number) => ({ id: `p${n}`, created_at: new Date(Date.UTC(2026, 8, 26, 10, n)).toISOString() });

  it("берёт первые по времени и называет число не вошедших", () => {
    const photos = Array.from({ length: 30 }, (_, i) => p(29 - i)); // вперемешку по времени
    const { picked, omitted } = pickReportPhotos(photos, 24);
    expect(picked).toHaveLength(24);
    expect(picked[0].id).toBe("p0");
    expect(picked[23].id).toBe("p23");
    expect(omitted).toBe(6);
  });

  it("меньше потолка — все, ничего не пропало", () => {
    expect(pickReportPhotos([p(1), p(2)], 24)).toEqual({ picked: [p(1), p(2)], omitted: 0 });
  });

  it("снимков нет — пустое приложение, а не ошибка", () => {
    expect(pickReportPhotos([], 24)).toEqual({ picked: [], omitted: 0 });
  });
});

describe("виды и путь", () => {
  it("у каждого вида есть ключ экрана и немецкая подпись бланка", () => {
    for (const k of ACCIDENT_PHOTO_KINDS) {
      expect(ACCIDENT_PHOTO_KIND_KEY[k]).toBeTruthy();
      expect(ACCIDENT_PHOTO_KIND_DE[k]).toBeTruthy();
    }
    expect(isAccidentPhotoKind("scene")).toBe(true);
    expect(isAccidentPhotoKind("selfie")).toBe(false);
    expect(isAccidentPhotoKind(null)).toBe(false);
  });

  it("папка снимков отделена от PDF бланка: путь бланка снимком не прикинется", () => {
    const prefix = accidentPhotoPrefix("org", "acc");
    expect(isOwnedObjectPath("org/incidents/accidents/acc/photos/1-a.jpg", prefix)).toBe(true);
    expect(isOwnedObjectPath("org/incidents/accidents/acc/Unfallbericht_2026.pdf", prefix)).toBe(false);
    expect(isOwnedObjectPath("org/incidents/accidents/other/photos/1-a.jpg", prefix)).toBe(false);
  });

  it("путь снимка — только папка этого ДТП, с любой локацией компании впереди", () => {
    const acc = "11111111-1111-1111-1111-111111111111";
    const org = "22222222-2222-2222-2222-222222222222";
    const old = "33333333-3333-3333-3333-333333333333";
    expect(isAccidentPhotoPath(`${org}/incidents/accidents/${acc}/photos/1-a.jpg`, acc)).toBe(true);
    // После переезда машины файл остаётся под префиксом старого депо.
    expect(isAccidentPhotoPath(`${old}/incidents/accidents/${acc}/photos/1-a.jpg`, acc)).toBe(true);
    expect(isAccidentPhotoPath(`${org}/incidents/accidents/${acc}/Unfallbericht.pdf`, acc)).toBe(false);
    expect(isAccidentPhotoPath(`${org}/employee-docs/${acc}/photos/1-a.jpg`, acc)).toBe(false);
    expect(isAccidentPhotoPath(`${org}/incidents/accidents/${org}/photos/1-a.jpg`, acc)).toBe(false);
    expect(isAccidentPhotoPath(`${org}/incidents/accidents/${acc}/photos/..`, acc)).toBe(false);
    expect(isAccidentPhotoPath(`${org}/incidents/accidents/${acc}/photos/a/b.jpg`, acc)).toBe(false);
  });
});

describe("подпись снимка в бланке", () => {
  it("время из EXIF — «aufgenommen», в поясе фирмы", () => {
    expect(
      photoCaption({ kind: "other_vehicle", taken_at: "2026-09-26T06:41:00Z", created_at: "2026-09-27T07:10:00Z" }, "Europe/Berlin"),
    ).toBe("Fahrzeug B · aufgenommen 26.09.2026, 08:41");
  });

  it("без EXIF — честно «hochgeladen», время загрузки не выдаём за съёмку", () => {
    const c = photoCaption({ kind: null, taken_at: null, created_at: "2026-09-27T07:10:00Z" }, "Europe/Berlin");
    expect(c.startsWith("hochgeladen ")).toBe(true);
    expect(c).not.toContain("aufgenommen");
  });
});
