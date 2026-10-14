// Удаление файлов жалоб служебным ключом — только того, на что больше никто не ссылается
// (финальное ревью 14.10, п. 12): комментарий с путём чужого фото после отмены не должен
// стирать это фото. Проверка закрывается при любом сомнении: ошибка, неизвестные локации.
import { describe, expect, it, vi } from "vitest";
import { strictCompanyOrgIds, unreferencedComplaintPaths } from "./file-refs-server";

type Row = Record<string, unknown>;

/** Как PostgREST: фильтры, порядок и `range`, но не больше 1000 строк за запрос без ошибки. */
function fakeDb(tables: Record<string, Row[]>, failOn?: string) {
  const seen: { table: string; orgs?: unknown; from?: number }[] = [];
  const from = (table: string) => {
    const q: { orgs?: string[]; col?: string; vals?: string[]; from?: number; to?: number } = {};
    const self: Record<string, unknown> = {
      select: () => self,
      order: () => self,
      in: (_k: string, v: string[]) => ((q.orgs = v), self),
      overlaps: (col: string, v: string[]) => ((q.col = col), (q.vals = v), self),
      range: (a: number, b: number) => ((q.from = a), (q.to = b), self),
      then: (resolve: (v: unknown) => unknown) => {
        seen.push({ table, orgs: q.orgs, from: q.from });
        if (failOn === table) return resolve({ data: null, error: { message: "boom" } });
        const rows = (tables[table] ?? []).filter(
          (r) =>
            q.orgs!.includes(r.organization_id as string) &&
            ((r[q.col!] as string[]) ?? []).some((p) => q.vals!.includes(p)),
        );
        const start = q.from ?? 0;
        const end = Math.min(q.to ?? start + 999, start + 999);
        return resolve({ data: rows.slice(start, end + 1), error: null });
      },
    };
    return self;
  };
  return { db: { from } as never, seen };
}

const A = "nord/complaints/a.jpg";
const B = "nord/complaints/b.jpg";
const C = "nord/complaints/c.pdf";

describe("unreferencedComplaintPaths", () => {
  it("фото другой жалобы и файл комментария соседнего депо не удаляются", async () => {
    const { db, seen } = fakeDb({
      complaints: [{ organization_id: "nord", source_photo_paths: [A] }],
      complaint_comments: [{ organization_id: "sued", file_paths: [B] }],
    });
    expect(await unreferencedComplaintPaths(db, ["nord", "sued"], [A, B, C])).toEqual([C]);
    expect(seen.every((s) => JSON.stringify(s.orgs) === JSON.stringify(["nord", "sued"]))).toBe(true);
  });

  it("ссылка дальше первой тысячи строк всё равно найдена (чтение страницами)", async () => {
    const filler = Array.from({ length: 1500 }, () => ({ organization_id: "nord", source_photo_paths: [C] }));
    const { db, seen } = fakeDb({ complaints: [...filler, { organization_id: "nord", source_photo_paths: [A] }] });
    expect(await unreferencedComplaintPaths(db, ["nord"], [A, B, C])).toEqual([B]);
    expect(seen.filter((s) => s.table === "complaints").length).toBeGreaterThan(1);
  });

  it("ссылки чужой фирмы в расчёт не берутся (их пути и так вне папок компании)", async () => {
    const { db } = fakeDb({ complaints: [{ organization_id: "fremd", source_photo_paths: [A] }] });
    expect(await unreferencedComplaintPaths(db, ["nord"], [A])).toEqual([A]);
  });

  it("ошибка любого запроса — не удаляем ничего", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const table of ["complaints", "complaint_comments"]) {
      const { db } = fakeDb({}, table);
      expect(await unreferencedComplaintPaths(db, ["nord"], [A, C])).toEqual([]);
    }
    spy.mockRestore();
  });

  it("пустой вход или неизвестные локации — без запросов и без удаления", async () => {
    const { db, seen } = fakeDb({});
    expect(await unreferencedComplaintPaths(db, ["nord"], [])).toEqual([]);
    expect(await unreferencedComplaintPaths(db, [], [A])).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});

describe("strictCompanyOrgIds", () => {
  const rpcOf = (r: { data: unknown; error: unknown } | Error) => ({
    rpc: async () => {
      if (r instanceof Error) throw r;
      return r;
    },
  }) as never;

  it("локации компании по головной", async () => {
    expect(await strictCompanyOrgIds(rpcOf({ data: ["head", "nord"], error: null }), { id: "nord", parent_id: "head" })).toEqual([
      "head",
      "nord",
    ]);
  });

  it("сбой, пусто или список без своей организации — null (вызывающий ничего не удаляет)", async () => {
    const org = { id: "nord", parent_id: "head" };
    expect(await strictCompanyOrgIds(rpcOf({ data: null, error: { message: "x" } }), org)).toBeNull();
    expect(await strictCompanyOrgIds(rpcOf({ data: [], error: null }), org)).toBeNull();
    expect(await strictCompanyOrgIds(rpcOf({ data: ["other"], error: null }), org)).toBeNull();
    expect(await strictCompanyOrgIds(rpcOf(new Error("down")), org)).toBeNull();
  });
});
