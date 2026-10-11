// src/lib/demo/fake-admin.ts — двойник служебного клиента для тестов засева.
//
// Засев демо-фирмы (`seedDemoCompany`) идёт в память: вставки копятся по таблицам,
// `update(...).eq(col, x)` применяется к накопленному, всё остальное отвечает пустым
// успехом. `batches` — что ушло одним вызовом `insert`: PostgREST строит пакетный
// INSERT по объединению ключей и подставляет NULL там, где у строки ключа нет, —
// проверить это можно только по самим пачкам. Только для тестов.

export type SeedRow = Record<string, unknown>;

/** Фейковый клиент: копит вставки по таблицам, применяет update(...).eq("id", x). */
export function fakeAdmin() {
  const tables = new Map<string, SeedRow[]>();
  const batches = new Map<string, SeedRow[][]>();
  const rows = (t: string) => tables.get(t) ?? (tables.set(t, []), tables.get(t)!);
  const from = (table: string) => {
    let update: SeedRow | null = null;
    const eqs: Array<[string, unknown]> = [];
    const b: Record<string | symbol, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              if (update) {
                for (const r of rows(table)) if (eqs.every(([c, v]) => r[c] === v)) Object.assign(r, update);
              }
              return Promise.resolve({ data: [], error: null }).then(res, rej);
            };
          }
          if (prop === "insert" || prop === "upsert") {
            return (data: SeedRow | SeedRow[]) => {
              const batch = (Array.isArray(data) ? data : [data]).map((r) => ({ ...r }));
              rows(table).push(...batch);
              batches.set(table, [...(batches.get(table) ?? []), batch]);
              return b;
            };
          }
          if (prop === "update") {
            return (patch: SeedRow) => {
              update = patch;
              return b;
            };
          }
          if (prop === "eq") {
            return (c: string, v: unknown) => {
              eqs.push([c, v]);
              return b;
            };
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const storage = { from: () => ({ upload: async () => ({ data: {}, error: null }) }) };
  return { admin: { from, storage, rpc: async () => ({ data: null, error: null }) }, tables, batches };
}
