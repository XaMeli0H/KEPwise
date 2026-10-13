// Документы покупки оборудования (256): путь — только в папке своего предмета своей фирмы,
// файл со строкой не стирается.
import { beforeEach, describe, expect, it, vi } from "vitest";

const EQUIP = "66666666-6666-4666-8666-666666666666";
const OTHER = "77777777-7777-4777-8777-777777777777";
const FILE = "88888888-8888-4888-8888-888888888888";
const COMPANY = "11111111-1111-4111-8111-111111111111";
const FOLDER = `${COMPANY}/workshop/equipment/${EQUIP}/`;

const inserts: { table: string; row: Record<string, unknown> }[] = [];
const removed: string[] = [];
const signed: string[] = [];
let found: Record<string, unknown> | null = { id: EQUIP };
let insertError: { message: string; code?: string } | null = null;
let usedRows: { id: string }[] = [];
let editRight = true;

function db() {
  return {
    from(table: string) {
      let inserting = false;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        limit: async () => ({ data: usedRows, error: null }),
        maybeSingle: async () => ({ data: found, error: null }),
        insert: (row: Record<string, unknown>) => {
          inserting = true;
          inserts.push({ table, row });
          return b;
        },
      };
      (b as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: inserting ? insertError : null });
      return b;
    },
    storage: {
      from: () => ({
        info: async () => ({ data: { size: 1000, contentType: "application/pdf" }, error: null }),
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
        createSignedUrl: async (path: string) => {
          signed.push(path);
          return { data: { signedUrl: `https://files.test/${path}` } };
        },
      }),
    },
  };
}

const session = { userId: "u1", organization: { id: COMPANY, timezone: "Europe/Berlin" } };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session, hasOrgContext: () => true }));
vi.mock("@/lib/workshop/require-server", () => ({
  requireWorkshopEdit: async () => session,
  requireWorkshopAccess: async () => session,
  hasWorkshopEditRight: async () => editRight,
  workshopCompanyId: () => COMPANY,
}));

import { addEquipmentFile, discardEquipmentUpload, equipmentFileUrl } from "./workshop-equipment-files";

beforeEach(() => {
  inserts.length = 0;
  removed.length = 0;
  signed.length = 0;
  found = { id: EQUIP };
  insertError = null;
  usedRows = [];
  editRight = true;
});

describe("addEquipmentFile", () => {
  it("файл из папки предмета записывается строкой своей фирмы", async () => {
    await expect(addEquipmentFile({ equipmentId: EQUIP, path: `${FOLDER}1-a.pdf`, fileName: "Rechnung.pdf" })).resolves.toEqual({ ok: true });
    expect(inserts[0]).toMatchObject({
      table: "workshop_equipment_files",
      row: { company_id: COMPANY, equipment_id: EQUIP, file_path: `${FOLDER}1-a.pdf`, file_name: "Rechnung.pdf", recorded_by: "u1" },
    });
  });

  it("путь из папки другого предмета, вложенный или с «..» — отказ до записи", async () => {
    for (const path of [`${COMPANY}/workshop/equipment/${OTHER}/a.pdf`, `${FOLDER}x/a.pdf`, `${FOLDER}..`, `${COMPANY}/inventory/${EQUIP}/a.pdf`]) {
      await expect(addEquipmentFile({ equipmentId: EQUIP, path, fileName: "a.pdf" })).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(inserts).toEqual([]);
  });

  it("предмета нет в фирме — «не найдено», ничего не пишется", async () => {
    found = null;
    await expect(addEquipmentFile({ equipmentId: EQUIP, path: `${FOLDER}a.pdf`, fileName: "a.pdf" })).resolves.toEqual({ ok: false, error: "notFound" });
    expect(inserts).toEqual([]);
  });

  it("ответ вставки потерялся, а строка записалась — объект НЕ убирается (журнал не правится)", async () => {
    insertError = { message: "fetch failed" };
    usedRows = [{ id: FILE }];
    const r = await addEquipmentFile({ equipmentId: EQUIP, path: `${FOLDER}a.pdf`, fileName: "a.pdf" });
    expect(r.ok).toBe(false);
    expect(removed).toEqual([]);
  });

  it("запись отказала — загруженный объект убирается; занятый путь (23505) не трогается", async () => {
    insertError = { message: "permission denied", code: "42501" };
    const r = await addEquipmentFile({ equipmentId: EQUIP, path: `${FOLDER}a.pdf`, fileName: "a.pdf" });
    expect(r.ok).toBe(false);
    expect(removed).toEqual([`${FOLDER}a.pdf`]);
    removed.length = 0;
    insertError = { message: "duplicate key value violates unique constraint", code: "23505" };
    await addEquipmentFile({ equipmentId: EQUIP, path: `${FOLDER}a.pdf`, fileName: "a.pdf" });
    expect(removed).toEqual([]);
  });

  it("не uuid в equipmentId — not_found", async () => {
    await expect(addEquipmentFile({ equipmentId: "abc", path: `${FOLDER}a.pdf`, fileName: "a" })).rejects.toMatchObject({ digest: "not_found" });
  });
});

describe("discardEquipmentUpload", () => {
  it("несохранённая загрузка убирается", async () => {
    await expect(discardEquipmentUpload({ equipmentId: EQUIP, path: `${FOLDER}a.pdf` })).resolves.toEqual({ ok: true });
    expect(removed).toEqual([`${FOLDER}a.pdf`]);
  });
  it("файл, на который ссылается строка, не трогается никогда", async () => {
    usedRows = [{ id: FILE }];
    await expect(discardEquipmentUpload({ equipmentId: EQUIP, path: `${FOLDER}a.pdf` })).resolves.toEqual({ ok: false });
    expect(removed).toEqual([]);
  });
  it("чужая папка и человек без права — тихий отказ", async () => {
    await expect(discardEquipmentUpload({ equipmentId: EQUIP, path: `${COMPANY}/workshop/equipment/${OTHER}/a.pdf` })).resolves.toEqual({ ok: false });
    editRight = false;
    await expect(discardEquipmentUpload({ equipmentId: EQUIP, path: `${FOLDER}a.pdf` })).resolves.toEqual({ ok: false });
    expect(removed).toEqual([]);
  });
});

describe("equipmentFileUrl", () => {
  it("ссылка — только на путь из строки, лежащий в папке её предмета", async () => {
    found = { equipment_id: EQUIP, file_path: `${FOLDER}a.pdf`, file_name: "Rechnung.pdf" };
    await expect(equipmentFileUrl(FILE)).resolves.toEqual({ url: `https://files.test/${FOLDER}a.pdf`, name: "Rechnung.pdf" });
    found = { equipment_id: EQUIP, file_path: `${COMPANY}/inventory/${EQUIP}/a.pdf`, file_name: "x" };
    await expect(equipmentFileUrl(FILE)).resolves.toEqual({ url: null, name: "" });
    found = null;
    await expect(equipmentFileUrl(FILE)).resolves.toEqual({ url: null, name: "" });
    expect(signed).toEqual([`${FOLDER}a.pdf`]);
  });
});
