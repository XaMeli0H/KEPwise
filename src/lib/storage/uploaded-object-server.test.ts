// Сверка пути, который прислал браузер после прямой загрузки: папка своей
// сущности, объект на месте, тип и размер — те, что кладёт наш загрузчик.
import { beforeEach, describe, expect, it, vi } from "vitest";

let info: { data: unknown; error: unknown } = { data: null, error: null };
const removed: string[][] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        info: async () => info,
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { data: paths, error: null };
        },
      }),
    },
  }),
}));

import { assertUploadedObject, cleanFileName } from "./uploaded-object-server";

const ORG = "11111111-1111-1111-1111-111111111111";
const VEH = "22222222-2222-2222-2222-222222222222";
const prefix = `${ORG}/${VEH}/`;
const path = `${prefix}1759000000000-ab12cd34-scan.pdf`;

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
};

beforeEach(() => {
  info = { data: { size: 6 * 1024 * 1024, contentType: "application/pdf" }, error: null };
  removed.length = 0;
});

describe("assertUploadedObject", () => {
  it("свой PDF 6 МБ в папке машины — принят, ничего не удалено", async () => {
    expect(await codeOf(assertUploadedObject(path, prefix))).toBe("ok");
    expect(removed).toEqual([]);
  });

  it("путь чужой организации, чужой машины или вложенный — отказ без обращения к бакету", async () => {
    for (const bad of [
      `33333333-3333-3333-3333-333333333333/${VEH}/a.pdf`,
      `${ORG}/44444444-4444-4444-4444-444444444444/a.pdf`,
      `${prefix}sub/a.pdf`,
      `${prefix}../a.pdf`,
      `${ORG}/employee-docs/${VEH}/a.pdf`,
    ]) {
      expect(await codeOf(assertUploadedObject(bad, prefix))).toBe("Forbidden");
    }
    expect(removed).toEqual([]);
  });

  it("объекта нет — «не сохранилось, попробуй ещё раз»", async () => {
    info = { data: null, error: { message: "not found", statusCode: "404" } };
    expect(await codeOf(assertUploadedObject(path, prefix))).toBe("errUploadFailed");
  });

  it("не JPEG и не PDF (загрузка мимо нашего загрузчика) — объект убирается", async () => {
    info = { data: { size: 100, contentType: "text/html" }, error: null };
    expect(await codeOf(assertUploadedObject(path, prefix))).toBe("docFileUnsupported");
    expect(removed).toEqual([[path]]);
  });

  it("больше потолка — объект убирается, отказ «слишком большой»", async () => {
    info = { data: { size: 16 * 1024 * 1024, contentType: "application/pdf" }, error: null };
    expect(await codeOf(assertUploadedObject(path, prefix))).toBe("file_too_large");
    expect(removed).toEqual([[path]]);
  });

  it("поле «только фото» не принимает PDF", async () => {
    expect(await codeOf(assertUploadedObject(path, prefix, { accept: "image" }))).toBe("docFileUnsupported");
  });
});

describe("cleanFileName", () => {
  it("оставляет человеческое имя, убирает слэши и управляющие знаки", () => {
    expect(cleanFileName("Führerschein.pdf")).toBe("Führerschein.pdf");
    expect(cleanFileName("a/b\\c\u0000.pdf")).toBe("a_b_c_.pdf");
    expect(cleanFileName(null)).toBe("");
  });
});
