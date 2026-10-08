// Копии файлов передачи (237/238): служебный ключ кладёт копии под папку записи у
// получателя; упала любая копия — уже сделанные снимаются, ошибка уходит дальше.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const NEW_V = "cccccccc-0000-4000-8000-000000000003";
const KEY = "dddddddd-0000-4000-8000-000000000004";
const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const OLD_V = "eeeeeeee-0000-4000-8000-000000000005";

const copies: { bucket: string; from: string; to: string }[] = [];
const removes: { bucket: string; paths: string[] }[] = [];
let failCopyAt = -1;
let copyFailure: { message: string; statusCode?: string } = { message: "Internal Server Error", statusCode: "500" };
let removeError: { message: string } | null = null;
let removeShort = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        copy: async (from: string, to: string) => {
          const i = copies.length;
          copies.push({ bucket, from, to });
          if (i === failCopyAt) return { data: null, error: copyFailure };
          return { data: { path: to }, error: null };
        },
        remove: async (paths: string[]) => {
          removes.push({ bucket, paths });
          if (removeError) return { data: null, error: removeError };
          const done = removeShort ? paths.slice(1) : paths;
          return { data: done.map((name) => ({ name })), error: null };
        },
      }),
    },
  }),
}));

const { copyFilesForTransfer, removeCopies } = await import("./copy-files-server");

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { digest?: string }).digest ?? `plain:${(e as Error).message}`;
  }
}

beforeEach(() => {
  copies.length = 0;
  removes.length = 0;
  failCopyAt = -1;
  copyFailure = { message: "Internal Server Error", statusCode: "500" };
  removeError = null;
  removeShort = false;
});

const folder = `${ORG_B}/${NEW_V}/`;
const ORG_A2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const FREMD = "ffffffff-0000-4000-8000-00000000000f";
const vehicleSrc = { kind: "vehicle" as const, recordId: OLD_V, companyOrgIds: [ORG_A, ORG_A2] };
const docs = [
  { bucket: "documents", from: `${ORG_A}/${OLD_V}/1700000000-abcd1234-hu.pdf` },
  { bucket: "documents", from: `${ORG_A}/${OLD_V}/1700000001-abcd1235-warranty.pdf` },
];

describe("copyFilesForTransfer", () => {
  it("кладёт копии под папку получателя: путь начинается с организации получателя, имя с меткой", async () => {
    const r = await copyFilesForTransfer(docs, folder, KEY, vehicleSrc);
    expect(r.copied).toHaveLength(2);
    for (const c of r.copied) {
      expect(c.to.startsWith(`${ORG_B}/`)).toBe(true);
      expect(c.to.startsWith(folder)).toBe(true);
      expect(c.to.slice(folder.length)).toMatch(new RegExp(`^transfer-${KEY}-`));
      expect(c.to.slice(folder.length)).not.toContain("/");
    }
    expect(r.copied[0]).toEqual({ from: docs[0].from, to: `${folder}transfer-${KEY}-1700000000-abcd1234-hu.pdf` });
    expect(copies.map((c) => c.bucket)).toEqual(["documents", "documents"]);
    expect(removes).toEqual([]);
  });

  it("вторая копия упала — первая снята, ошибка проброшена", async () => {
    failCopyAt = 1;
    expect(await codeOf(copyFilesForTransfer(docs, folder, KEY, vehicleSrc))).toBe("lnkErr_copy_failed");
    expect(copies).toHaveLength(2);
    expect(removes).toEqual([{ bucket: "documents", paths: [copies[0].to] }]);
  });

  it("первая упала — снимать нечего, ошибка проброшена", async () => {
    failCopyAt = 0;
    expect(await codeOf(copyFilesForTransfer(docs, folder, KEY, vehicleSrc))).toBe("lnkErr_copy_failed");
    expect(removes).toEqual([]);
  });

  it("пустой список — ни одного вызова хранилища", async () => {
    expect(await copyFilesForTransfer([], folder, KEY, vehicleSrc)).toEqual({ copied: [] });
    expect(copies).toEqual([]);
  });

  it("папка не той формы (не <uuid>/<uuid>/ и не <uuid>/inventory/<uuid>/) — отказ до копирования", async () => {
    for (const bad of [`${ORG_B}/`, `${ORG_B}/${NEW_V}`, `${ORG_B}/sick-notes/${NEW_V}/`, `../${NEW_V}/`, `${ORG_B}/${NEW_V}/x/`]) {
      expect(await codeOf(copyFilesForTransfer(docs, bad, KEY, vehicleSrc)), bad).toBe("lnkErr_copy_failed");
    }
    expect(copies).toEqual([]);
  });

  it("папка вещи инвентаря допустима", async () => {
    const r = await copyFilesForTransfer(docs.slice(0, 1), `${ORG_B}/inventory/${NEW_V}/`, KEY, vehicleSrc);
    expect(r.copied[0].to.startsWith(`${ORG_B}/inventory/${NEW_V}/transfer-${KEY}-`)).toBe(true);
  });

  it("источник с переходом по папкам — отказ; «..» внутри имени — обычный файл", async () => {
    for (const bad of [`${ORG_A}/../x.pdf`, `/${ORG_A}/x.pdf`, `${ORG_A}//x.pdf`]) {
      expect(await codeOf(copyFilesForTransfer([{ bucket: "documents", from: bad }], folder, KEY, vehicleSrc)), bad).toBe(
        "lnkErr_source_path_invalid",
      );
    }
    expect(copies).toEqual([]);
    const r = await copyFilesForTransfer([{ bucket: "documents", from: `${ORG_A}/${OLD_V}/a..b.pdf` }], folder, KEY, vehicleSrc);
    expect(r.copied[0].to).toBe(`${folder}transfer-${KEY}-a.b.pdf`);
  });

  it("ключ попытки — только uuid", async () => {
    expect(await codeOf(copyFilesForTransfer(docs, folder, "../x", vehicleSrc))).toBe("lnkErr_copy_failed");
    expect(copies).toEqual([]);
  });
});

describe("copyFilesForTransfer: источник привязан к передаваемой записи", () => {
  const one = (from: string, bucket = "documents") => [{ bucket, from }];

  it("путь под организацией другой фирмы — отказ до первой копии", async () => {
    expect(await codeOf(copyFilesForTransfer(one(`${FREMD}/${OLD_V}/x.pdf`), folder, KEY, vehicleSrc))).toBe(
      "lnkErr_source_path_invalid",
    );
    expect(copies).toEqual([]);
  });

  it("файл другой машины своей же фирмы — отказ", async () => {
    expect(await codeOf(copyFilesForTransfer(one(`${ORG_A}/${NEW_V}/x.pdf`), folder, KEY, vehicleSrc))).toBe(
      "lnkErr_source_path_invalid",
    );
    expect(copies).toEqual([]);
  });

  it("скан больничного или файл во вложенной папке — отказ, даже если первым идёт годный", async () => {
    const mixed = [
      { bucket: "documents", from: `${ORG_A}/${OLD_V}/hu.pdf` },
      { bucket: "documents", from: `${ORG_A}/sick-notes/${OLD_V}/scan.pdf` },
    ];
    expect(await codeOf(copyFilesForTransfer(mixed, folder, KEY, vehicleSrc))).toBe("lnkErr_source_path_invalid");
    expect(await codeOf(copyFilesForTransfer(one(`${ORG_A}/${OLD_V}/sub/x.pdf`), folder, KEY, vehicleSrc))).toBe(
      "lnkErr_source_path_invalid",
    );
    expect(copies).toEqual([]);
  });

  it("другой бакет — отказ", async () => {
    expect(await codeOf(copyFilesForTransfer(one(`${ORG_A}/${OLD_V}/x.jpg`, "vehicle-photos"), folder, KEY, vehicleSrc))).toBe(
      "lnkErr_source_path_invalid",
    );
    expect(copies).toEqual([]);
  });

  it("файл машины под другой локацией той же фирмы (после переезда) — годится", async () => {
    const r = await copyFilesForTransfer(one(`${ORG_A2}/${OLD_V}/x.pdf`), folder, KEY, vehicleSrc);
    expect(r.copied).toHaveLength(1);
  });

  it("вещь: правило «Инвентаря» для этой вещи под локациями фирмы", async () => {
    const ITEM = "99999999-0000-4000-8000-000000000009";
    const itemSrc = { kind: "inventory_item" as const, recordId: ITEM, companyOrgIds: [ORG_A, ORG_A2] };
    const target = `${ORG_B}/inventory/${NEW_V}/`;
    expect((await copyFilesForTransfer(one(`${ORG_A2}/inventory/${ITEM}/p.jpg`), target, KEY, itemSrc)).copied).toHaveLength(1);
    for (const bad of [`${ORG_A}/inventory/${OLD_V}/p.jpg`, `${FREMD}/inventory/${ITEM}/p.jpg`, `${ORG_A}/${ITEM}/p.jpg`]) {
      expect(await codeOf(copyFilesForTransfer(one(bad), target, KEY, itemSrc)), bad).toBe("lnkErr_source_path_invalid");
    }
  });

  it("исходного файла нет в хранилище — свой код с видом документа, сделанные копии сняты", async () => {
    failCopyAt = 1;
    copyFailure = { message: "Object not found", statusCode: "404" };
    const labelled = docs.map((d, i) => ({ ...d, label: i === 0 ? "tuv_hu" : "warranty" }));
    expect(await codeOf(copyFilesForTransfer(labelled, folder, KEY, vehicleSrc))).toBe("lnkErr_source_file_missing:warranty");
    expect(removes).toEqual([{ bucket: "documents", paths: [copies[0].to] }]);
  });

  it("исходного файла нет, а подписи нет — код без значения", async () => {
    failCopyAt = 0;
    copyFailure = { message: "Object not found" };
    expect(await codeOf(copyFilesForTransfer(docs, folder, KEY, vehicleSrc))).toBe("lnkErr_source_file_missing");
  });
});

describe("removeCopies", () => {
  it("снимает переданные пути в бакете документов", async () => {
    await removeCopies(["a", "b"]);
    expect(removes).toEqual([{ bucket: "documents", paths: ["a", "b"] }]);
  });

  it("пустой список — без вызова", async () => {
    await removeCopies([]);
    expect(removes).toEqual([]);
  });

  it("ошибка хранилища не молчит", async () => {
    removeError = { message: "boom" };
    expect(await codeOf(removeCopies(["a"]))).toBe("lnkErr_copy_cleanup_failed");
  });

  it("снято меньше, чем просили, — тоже ошибка", async () => {
    removeShort = true;
    expect(await codeOf(removeCopies(["a", "b"]))).toBe("lnkErr_copy_cleanup_failed");
  });
});
