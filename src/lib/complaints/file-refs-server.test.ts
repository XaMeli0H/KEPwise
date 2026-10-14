// Удаление файлов жалоб служебным ключом — только того, на что больше никто не ссылается
// (финальное ревью 14.10, п. 12): комментарий с путём чужого фото после отмены не должен
// стирать это фото.
import { describe, expect, it, vi } from "vitest";
import { unreferencedComplaintPaths } from "./file-refs-server";

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>, failOn?: string) {
  const seen: { table: string; orgs?: unknown }[] = [];
  const from = (table: string) => {
    const q: { orgs?: string[]; col?: string; vals?: string[] } = {};
    const self: Record<string, unknown> = {
      select: () => self,
      limit: () => self,
      in: (_k: string, v: string[]) => ((q.orgs = v), self),
      overlaps: (col: string, v: string[]) => ((q.col = col), (q.vals = v), self),
      then: (resolve: (v: unknown) => unknown) => {
        seen.push({ table, orgs: q.orgs });
        if (failOn === table) return resolve({ data: null, error: { message: "boom" } });
        const rows = (tables[table] ?? []).filter(
          (r) =>
            q.orgs!.includes(r.organization_id as string) &&
            ((r[q.col!] as string[]) ?? []).some((p) => q.vals!.includes(p)),
        );
        return resolve({ data: rows, error: null });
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
  it("фото другой жалобы и файл другого комментария не удаляются", async () => {
    const { db, seen } = fakeDb({
      complaints: [{ organization_id: "nord", source_photo_paths: [A] }],
      complaint_comments: [{ organization_id: "sued", file_paths: [B] }],
    });
    expect(await unreferencedComplaintPaths(db, ["nord", "sued"], [A, B, C])).toEqual([C]);
    expect(seen.every((s) => JSON.stringify(s.orgs) === JSON.stringify(["nord", "sued"]))).toBe(true);
  });

  it("ссылки чужой фирмы в расчёт не берутся (их пути и так вне папок компании)", async () => {
    const { db } = fakeDb({ complaints: [{ organization_id: "fremd", source_photo_paths: [A] }] });
    expect(await unreferencedComplaintPaths(db, ["nord"], [A])).toEqual([A]);
  });

  it("ошибка проверки — не удаляем ничего", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeDb({}, "complaint_comments");
    expect(await unreferencedComplaintPaths(db, ["nord"], [A, C])).toEqual([]);
    spy.mockRestore();
  });

  it("пустой вход — без запросов", async () => {
    const { db, seen } = fakeDb({});
    expect(await unreferencedComplaintPaths(db, ["nord"], [])).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});
