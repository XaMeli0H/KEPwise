// Ночная уборка копий передачи без строки: снимает ТОЛЬКО файлы с меткой
// `transfer-<uuid>-`, старше суток, на которые не ссылается ни одна строка;
// не прочитали ссылки — не удаляем ничего.
import { beforeEach, describe, expect, it, vi } from "vitest";

const COMP_A = "aaaaaaaa-0000-4000-8000-000000000001";
const COMP_B = "bbbbbbbb-0000-4000-8000-000000000002";
const DEPOT_B = "bbbbbbbb-0000-4000-8000-0000000000d2";
const FREMD = "ffffffff-0000-4000-8000-00000000000f";
const V_LIVE = "11111111-0000-4000-8000-000000000001"; // обычная машина, не передавалась
const V_GONE = "11111111-0000-4000-8000-000000000002"; // id без машины — оборванная передача
const V_RET = "11111111-0000-4000-8000-000000000003"; // карточка из журнала передач
const I_GONE = "22222222-0000-4000-8000-000000000002";
const I_RET = "22222222-0000-4000-8000-000000000003";
const KEY = "cccccccc-0000-4000-8000-000000000003";

const NOW = Date.parse("2026-10-08T03:00:00Z");
const OLD = "2026-10-06T01:00:00Z";
const FRESH = "2026-10-08T01:00:00Z";

type Obj = { name: string; id: string | null; created_at?: string };
let storage: Record<string, Obj[]> = {};
let listErrors = new Set<string>();
const listed: string[] = [];
const removed: string[][] = [];
let removeError: { message: string } | null = null;
let tables: Record<string, Record<string, unknown>[]> = {};
let tableErrors = new Set<string>();

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        list: async (path: string, opts?: { offset?: number }) => {
          listed.push(path);
          if (listErrors.has(path)) return { data: null, error: { message: "list failed" } };
          return { data: (opts?.offset ?? 0) > 0 ? [] : (storage[path] ?? []), error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(paths);
          if (removeError) return { data: null, error: removeError };
          return { data: paths.map((name) => ({ name })), error: null };
        },
      }),
    },
    from: (table: string) => {
      const filters: { col: string; vals: unknown[] }[] = [];
      let orExpr = "";
      const b = {
        select: () => b,
        order: () => b,
        range: () => b,
        in: (col: string, vals: unknown[]) => {
          filters.push({ col, vals });
          return b;
        },
        or: (expr: string) => {
          orExpr = expr;
          return b;
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (tableErrors.has(table)) return resolve({ data: null, error: { message: `${table} failed` } });
          let rows = tables[table] ?? [];
          for (const f of filters) rows = rows.filter((r) => f.vals.includes(r[f.col]));
          if (orExpr) {
            const ids = [...orExpr.matchAll(/[0-9a-f-]{36}/g)].map((m) => m[0]);
            rows = rows.filter((r) => ids.includes(r.id as string) || ids.includes(r.parent_id as string));
          }
          return resolve({ data: rows, error: null });
        },
      };
      return b;
    },
    rpc: async () => {
      throw new Error("sweep must not call RPCs");
    },
  }),
}));

const { sweepTransferOrphans } = await import("./orphans-sweep-server");

const folder = (name: string): Obj => ({ name, id: null });
const file = (name: string, created_at = OLD): Obj => ({ name, id: `obj-${name}`, created_at });
const copy = (tail: string, created_at = OLD) => file(`transfer-${KEY}-${tail}`, created_at);

beforeEach(() => {
  listed.length = 0;
  removed.length = 0;
  removeError = null;
  listErrors = new Set();
  tableErrors = new Set();
  tables = {
    company_links: [{ id: "l1", company_a: COMP_A, company_b: COMP_B }],
    organizations: [
      { id: COMP_A, parent_id: null },
      { id: COMP_B, parent_id: null },
      { id: DEPOT_B, parent_id: COMP_B },
      { id: FREMD, parent_id: null },
    ],
    company_transfers: [
      { id: "t1", kind: "vehicle", source_id: V_RET, target_id: "x" },
      { id: "t2", kind: "inventory_item", source_id: I_RET, target_id: "y" },
    ],
    vehicles: [{ id: V_LIVE }, { id: V_RET }],
    inventory_items: [{ id: I_RET, photo_path: null, receipt_path: null }],
    vehicle_documents: [],
    inventory_events: [],
  };
  storage = {
    [COMP_B]: [folder(V_LIVE), folder(V_GONE), folder(V_RET), folder("inventory"), folder("sick-notes"), file("root.pdf")],
    [`${COMP_B}/${V_LIVE}`]: [copy("never-scanned.pdf")],
    [`${COMP_B}/${V_GONE}`]: [copy("orphan.pdf"), copy("fresh.pdf", FRESH), file("1700-abcd1234-user.pdf")],
    [`${COMP_B}/${V_RET}`]: [copy("referenced.pdf"), copy("left.pdf")],
    [`${COMP_B}/inventory`]: [folder(I_GONE), folder(I_RET)],
    [`${COMP_B}/inventory/${I_GONE}`]: [copy("photo.jpg")],
    [`${COMP_B}/inventory/${I_RET}`]: [copy("receipt-in-row.pdf"), copy("receipt-in-event.pdf"), copy("stray.jpg")],
  };
  tables.vehicle_documents = [{ id: "d1", file_path: `${COMP_B}/${V_RET}/transfer-${KEY}-referenced.pdf` }];
  tables.inventory_items[0].receipt_path = `${COMP_B}/inventory/${I_RET}/transfer-${KEY}-receipt-in-row.pdf`;
  tables.inventory_events = [
    {
      id: "e1",
      item_id: I_RET,
      changes: { receipt_path: { from: `${COMP_B}/inventory/${I_RET}/transfer-${KEY}-receipt-in-event.pdf`, to: "z" } },
    },
  ];
});

describe("sweepTransferOrphans", () => {
  it("снимает только брошенные копии с меткой, старше суток и без ссылок", async () => {
    const r = await sweepTransferOrphans(NOW);
    expect(r.errors).toBe(0);
    const gone = removed.flat().sort();
    expect(gone).toEqual(
      [
        `${COMP_B}/${V_GONE}/transfer-${KEY}-orphan.pdf`,
        `${COMP_B}/${V_RET}/transfer-${KEY}-left.pdf`,
        `${COMP_B}/inventory/${I_GONE}/transfer-${KEY}-photo.jpg`,
        `${COMP_B}/inventory/${I_RET}/transfer-${KEY}-stray.jpg`,
      ].sort(),
    );
    expect(r.removed).toBe(4);
  });

  it("папки обычных машин и чужих фирм не обходит", async () => {
    await sweepTransferOrphans(NOW);
    expect(listed).not.toContain(`${COMP_B}/${V_LIVE}`);
    expect(listed.some((p) => p.startsWith(FREMD))).toBe(false);
    expect(listed).toContain(DEPOT_B);
  });

  it("связок нет — ничего не обходит", async () => {
    tables.company_links = [];
    const r = await sweepTransferOrphans(NOW);
    expect(r).toEqual({ orgs: 0, removed: 0, errors: 0 });
    expect(listed).toEqual([]);
  });

  it("не прочитались ссылки документов машин — не удаляет ничего", async () => {
    tableErrors.add("vehicle_documents");
    const r = await sweepTransferOrphans(NOW);
    expect(removed).toEqual([]);
    expect(r.errors).toBeGreaterThan(0);
  });

  it("не прочитался журнал вещей — не удаляет ничего", async () => {
    tableErrors.add("inventory_events");
    const r = await sweepTransferOrphans(NOW);
    expect(removed).toEqual([]);
    expect(r.errors).toBeGreaterThan(0);
  });

  it("не прочитался журнал передач — не удаляет ничего", async () => {
    tableErrors.add("company_transfers");
    const r = await sweepTransferOrphans(NOW);
    expect(removed).toEqual([]);
    expect(r.errors).toBeGreaterThan(0);
  });

  it("сбой списка папки — счётчик ошибок, остальное убирается", async () => {
    listErrors.add(`${COMP_B}/${V_GONE}`);
    const r = await sweepTransferOrphans(NOW);
    expect(r.errors).toBe(1);
    expect(removed.flat()).not.toContain(`${COMP_B}/${V_GONE}/transfer-${KEY}-orphan.pdf`);
    expect(removed.flat()).toContain(`${COMP_B}/${V_RET}/transfer-${KEY}-left.pdf`);
  });

  it("хранилище отказало в удалении — ошибка, а не «убрано»", async () => {
    removeError = { message: "boom" };
    const r = await sweepTransferOrphans(NOW);
    expect(r.removed).toBe(0);
    expect(r.errors).toBeGreaterThan(0);
  });
});
