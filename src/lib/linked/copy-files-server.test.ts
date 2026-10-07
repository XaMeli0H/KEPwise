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
let removeError: { message: string } | null = null;
let removeShort = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        copy: async (from: string, to: string) => {
          const i = copies.length;
          copies.push({ bucket, from, to });
          if (i === failCopyAt) return { data: null, error: { message: "Object not found" } };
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
  removeError = null;
  removeShort = false;
});

const folder = `${ORG_B}/${NEW_V}/`;
const docs = [
  { bucket: "documents", from: `${ORG_A}/${OLD_V}/1700000000-abcd1234-hu.pdf` },
  { bucket: "documents", from: `${ORG_A}/${OLD_V}/1700000001-abcd1235-warranty.pdf` },
];

describe("copyFilesForTransfer", () => {
  it("кладёт копии под папку получателя: путь начинается с организации получателя, имя с меткой", async () => {
    const r = await copyFilesForTransfer(docs, folder, KEY);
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
    expect(await codeOf(copyFilesForTransfer(docs, folder, KEY))).toBe("lnkErr_copy_failed");
    expect(copies).toHaveLength(2);
    expect(removes).toEqual([{ bucket: "documents", paths: [copies[0].to] }]);
  });

  it("первая упала — снимать нечего, ошибка проброшена", async () => {
    failCopyAt = 0;
    expect(await codeOf(copyFilesForTransfer(docs, folder, KEY))).toBe("lnkErr_copy_failed");
    expect(removes).toEqual([]);
  });

  it("пустой список — ни одного вызова хранилища", async () => {
    expect(await copyFilesForTransfer([], folder, KEY)).toEqual({ copied: [] });
    expect(copies).toEqual([]);
  });

  it("папка не той формы (не <uuid>/<uuid>/ и не <uuid>/inventory/<uuid>/) — отказ до копирования", async () => {
    for (const bad of [`${ORG_B}/`, `${ORG_B}/${NEW_V}`, `${ORG_B}/sick-notes/${NEW_V}/`, `../${NEW_V}/`, `${ORG_B}/${NEW_V}/x/`]) {
      expect(await codeOf(copyFilesForTransfer(docs, bad, KEY)), bad).toBe("lnkErr_copy_failed");
    }
    expect(copies).toEqual([]);
  });

  it("папка вещи инвентаря допустима", async () => {
    const r = await copyFilesForTransfer(docs.slice(0, 1), `${ORG_B}/inventory/${NEW_V}/`, KEY);
    expect(r.copied[0].to.startsWith(`${ORG_B}/inventory/${NEW_V}/transfer-${KEY}-`)).toBe(true);
  });

  it("источник с переходом по папкам — отказ; «..» внутри имени — обычный файл", async () => {
    for (const bad of [`${ORG_A}/../x.pdf`, `/${ORG_A}/x.pdf`, `${ORG_A}//x.pdf`]) {
      expect(await codeOf(copyFilesForTransfer([{ bucket: "documents", from: bad }], folder, KEY)), bad).toBe("lnkErr_copy_failed");
    }
    expect(copies).toEqual([]);
    const r = await copyFilesForTransfer([{ bucket: "documents", from: `${ORG_A}/${OLD_V}/a..b.pdf` }], folder, KEY);
    expect(r.copied[0].to).toBe(`${folder}transfer-${KEY}-a.b.pdf`);
  });

  it("ключ попытки — только uuid", async () => {
    expect(await codeOf(copyFilesForTransfer(docs, folder, "../x"))).toBe("lnkErr_copy_failed");
    expect(copies).toEqual([]);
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
