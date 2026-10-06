// Уборка файла прямой загрузки: убирает ТОЛЬКО свой незакреплённый объект.
// Сторож против превращения действия в «удалить любой файл бакета».
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-1111-1111-111111111111";
const VEH = "22222222-2222-2222-2222-222222222222";

let canEdit = true;
let ownRow: unknown = { id: VEH };
let refRows: unknown[] = [];
const removed: string[][] = [];

vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ organization: { id: ORG }, membership: {} }),
  hasOrgContext: () => true,
  hasModuleEditRight: () => canEdit,
}));

function builder(result: () => unknown) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "limit"]) b[m] = () => b;
  b.maybeSingle = async () => ({ data: result(), error: null });
  b.then = (resolve: (r: unknown) => unknown) => resolve({ data: refRows, error: null });
  return b;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => builder(() => ownRow) }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => builder(() => null),
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { data: paths, error: null };
        },
      }),
    },
  }),
}));

import { discardDirectUpload } from "./uploads";

const path = `${ORG}/${VEH}/1759000000000-ab12cd34-scan.pdf`;

beforeEach(() => {
  canEdit = true;
  ownRow = { id: VEH };
  refRows = [];
  removed.length = 0;
});

describe("discardDirectUpload", () => {
  it("свой незакреплённый скан машины — убирается", async () => {
    expect(await discardDirectUpload({ target: "vehicle_document", entityId: VEH, path })).toEqual({ ok: true });
    expect(removed).toEqual([[path]]);
  });

  it("без права на модуль — ничего не трогает", async () => {
    canEdit = false;
    expect((await discardDirectUpload({ target: "vehicle_document", entityId: VEH, path })).ok).toBe(false);
    expect(removed).toEqual([]);
  });

  it("файл, на который ссылается строка, не удаляется никогда", async () => {
    refRows = [{ id: "doc1" }];
    expect((await discardDirectUpload({ target: "vehicle_document", entityId: VEH, path })).ok).toBe(false);
    expect(removed).toEqual([]);
  });

  it("id не uuid — папка чужого модуля (`<org>/briefings/…`) не открывается", async () => {
    const briefing = `${ORG}/briefings/1759-material.pdf`;
    expect((await discardDirectUpload({ target: "vehicle_document", entityId: "briefings", path: briefing })).ok).toBe(
      false,
    );
    expect(removed).toEqual([]);
  });

  it("чужая машина или чужая организация — отказ", async () => {
    ownRow = null;
    expect((await discardDirectUpload({ target: "vehicle_document", entityId: VEH, path })).ok).toBe(false);
    ownRow = { id: VEH };
    const foreign = `33333333-3333-3333-3333-333333333333/${VEH}/a.pdf`;
    expect((await discardDirectUpload({ target: "vehicle_document", entityId: VEH, path: foreign })).ok).toBe(false);
    expect(removed).toEqual([]);
  });

  it("документ Marktzugang — только папка pq/ своей организации", async () => {
    const pq = `${ORG}/pq/1759-ab-scan.pdf`;
    expect((await discardDirectUpload({ target: "ma_document", path: pq })).ok).toBe(true);
    expect((await discardDirectUpload({ target: "ma_document", path: `${ORG}/insurance/x/a.pdf` })).ok).toBe(false);
  });

  it("файл вещи «Инвентаря» — только папка inventory/<вещь>/ своей организации", async () => {
    const own = `${ORG}/inventory/${VEH}/1759-ab-photo.jpg`;
    expect((await discardDirectUpload({ target: "inventory_file", entityId: VEH, path: own })).ok).toBe(true);
    expect(
      (await discardDirectUpload({ target: "inventory_file", entityId: VEH, path: `${ORG}/inventory/x/a.jpg` })).ok,
    ).toBe(false);
    refRows = [{ id: VEH }];
    expect((await discardDirectUpload({ target: "inventory_file", entityId: VEH, path: own })).ok).toBe(false);
  });

  it("неизвестная цель — отказ", async () => {
    // @ts-expect-error — проверяем защиту от подделанного вызова
    expect((await discardDirectUpload({ target: "anything", entityId: VEH, path })).ok).toBe(false);
  });
});

describe("уборка своей загрузки при «только чтение» (стык 27.09)", () => {
  it("право — без биллинг-гейта: hasModuleEditRight, не canEditModule", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/actions/uploads.ts", "utf8");
    expect(src).not.toMatch(/canEditModule\(/);
    expect(src).toMatch(/hasModuleEditRight\(s, "fleet"\)/);
  });
});
