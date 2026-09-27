// Серверная проверка скана листа (200): объект, который браузер положил в бакет
// сам, привязывается к подписям только после сверки пути, размера, типа и
// первых байтов. Неподходящий — удаляется, но только если на него никто не
// ссылается (BS1). Сервисный ключ — заглушка.
import { beforeEach, describe, expect, it, vi } from "vitest";

const removed: string[][] = [];
let info: { size: number; contentType?: string } | null = { size: 3_000_000, contentType: "application/pdf" };
let head: number[] = [0x25, 0x50, 0x44, 0x46];
/** Пути, на которые «ссылается» строка ведомости или подпись проводившего. */
let referenced = new Set<string>();
let refsFail = false;

function refQuery() {
  let path = "";
  const q = {
    select: () => q,
    eq: (col: string, v: string) => {
      if (col === "signature_path" || col === "instructor_signature_path") path = v;
      return q;
    },
    limit: async () =>
      refsFail ? { data: null, error: { message: "down" } } : { data: referenced.has(path) ? [{ id: "x" }] : [], error: null },
  };
  return q;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => refQuery(),
    storage: {
      from: () => ({
        info: async () => (info ? { data: info, error: null } : { data: null, error: { message: "not found" } }),
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        },
        download: async () => ({ data: new Blob([new Uint8Array([...head, 0x20, 0x20])]), error: null }),
      }),
    },
  }),
}));

const { verifySheetScan, briefingSheetFolder, removeSignatureIfUnreferenced, signatureReferenced } = await import(
  "./sheet-scan-server"
);

const ORG = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const folder = briefingSheetFolder(ORG, B);

beforeEach(() => {
  removed.length = 0;
  info = { size: 3_000_000, contentType: "application/pdf" };
  head = [0x25, 0x50, 0x44, 0x46];
  referenced = new Set();
  refsFail = false;
});

describe("verifySheetScan", () => {
  it("PDF на 3 МБ в папке своей ведомости — принят (2 МБ здесь не действуют)", async () => {
    await expect(verifySheetScan(`${folder}1727-abcd-scan.pdf`, folder)).resolves.toBeUndefined();
    expect(removed).toEqual([]);
  });

  it("чужая папка — отказ без обращения к бакету", async () => {
    await expect(
      verifySheetScan(`${ORG}/briefing/33333333-3333-3333-3333-333333333333/sheet/x.pdf`, folder),
    ).rejects.toMatchObject({ digest: "Forbidden" });
    await expect(verifySheetScan(`${folder}../paper-p1.pdf`, folder)).rejects.toMatchObject({ digest: "Forbidden" });
    expect(removed).toEqual([]);
  });

  it("объекта нет — «загрузка не долетела», ничего не удаляем", async () => {
    info = null;
    await expect(verifySheetScan(`${folder}x.pdf`, folder)).rejects.toMatchObject({ digest: "errUploadFailed" });
    expect(removed).toEqual([]);
  });

  it("больше 15 МБ — отказ и объект убран", async () => {
    info = { size: 16 * 1024 * 1024, contentType: "application/pdf" };
    await expect(verifySheetScan(`${folder}big.pdf`, folder)).rejects.toMatchObject({
      digest: "briefingSheetTooLarge",
    });
    expect(removed).toEqual([[`${folder}big.pdf`]]);
  });

  it("внутри не PDF/JPEG/PNG (подделанный «scan.pdf») — отказ и объект убран", async () => {
    head = [0x50, 0x4b, 0x03, 0x04];
    await expect(verifySheetScan(`${folder}scan.pdf`, folder)).rejects.toMatchObject({
      digest: "briefingSignatureInvalid",
    });
    expect(removed).toEqual([[`${folder}scan.pdf`]]);
  });

  it("BS4: тип, записанный хранилищем, не наш (text/html) — отказ и объект убран", async () => {
    info = { size: 1000, contentType: "text/html" };
    await expect(verifySheetScan(`${folder}x.pdf`, folder)).rejects.toMatchObject({
      digest: "briefingSignatureInvalid",
    });
    expect(removed).toEqual([[`${folder}x.pdf`]]);
  });

  it("BS4: байты и объявленный тип расходятся (PDF под именем картинки) — отказ", async () => {
    info = { size: 1000, contentType: "image/jpeg" };
    await expect(verifySheetScan(`${folder}x.jpg`, folder)).rejects.toMatchObject({
      digest: "briefingSignatureInvalid",
    });
  });

  it("JPEG и PNG тоже годятся", async () => {
    head = [0xff, 0xd8, 0xff, 0xe0];
    info = { size: 1000, contentType: "image/jpeg" };
    await expect(verifySheetScan(`${folder}a.jpg`, folder)).resolves.toBeUndefined();
    head = [0x89, 0x50, 0x4e, 0x47];
    info = { size: 1000, contentType: "image/png" };
    await expect(verifySheetScan(`${folder}a.png`, folder)).resolves.toBeUndefined();
  });

  it("BS1: неподходящий, но УЖЕ приложенный лист (на него ссылаются подписи) — отказ, файл цел", async () => {
    referenced.add(`${folder}old.pdf`);
    info = { size: 16 * 1024 * 1024, contentType: "application/pdf" };
    await expect(verifySheetScan(`${folder}old.pdf`, folder)).rejects.toMatchObject({
      digest: "briefingSheetTooLarge",
    });
    expect(removed).toEqual([]);
  });
});

describe("removeSignatureIfUnreferenced (BS1, BS3)", () => {
  it("на объект никто не ссылается — убирается", async () => {
    await removeSignatureIfUnreferenced(ORG, `${folder}x.pdf`);
    expect(removed).toEqual([[`${folder}x.pdf`]]);
  });
  it("ссылается подпись — не трогаем никогда", async () => {
    referenced.add(`${folder}x.pdf`);
    await removeSignatureIfUnreferenced(ORG, `${folder}x.pdf`);
    expect(removed).toEqual([]);
    expect(await signatureReferenced(ORG, `${folder}x.pdf`)).toBe(true);
  });
  it("проверить не удалось — не трогаем (лучше сирота, чем потерянная улика)", async () => {
    refsFail = true;
    await removeSignatureIfUnreferenced(ORG, `${folder}x.pdf`);
    expect(removed).toEqual([]);
    expect(await signatureReferenced(ORG, `${folder}x.pdf`)).toBeNull();
  });
});
