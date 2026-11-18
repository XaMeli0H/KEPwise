import { describe, expect, it } from "vitest";
import { IDS_PER_QUERY, chunkIds, pageByIds } from "./chunked";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id${i}`);

function reader(fail?: number) {
  const parts: string[][] = [];
  const read = async (part: string[]) => {
    parts.push(part);
    if (fail === parts.length) return { data: null, error: { message: "boom" } };
    return { data: part.map((id) => ({ id })), error: null };
  };
  return { read, parts };
}

describe("pageByIds", () => {
  it("0 id — запроса нет", async () => {
    const { read, parts } = reader();
    expect(await pageByIds([], read)).toEqual({ data: [], error: null });
    expect(parts).toHaveLength(0);
  });

  it.each([[1, [1]], [100, [100]], [101, [100, 1]], [250, [100, 100, 50]]])("%i id — порции %j", async (n, sizes) => {
    const { read, parts } = reader();
    const r = await pageByIds(ids(n), read);
    expect(parts.map((p) => p.length)).toEqual(sizes);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(IDS_PER_QUERY);
    expect(r.error).toBeNull();
    // Строки склеены в порядке порций, ни одна не потеряна и не задвоена.
    expect(r.data!.map((x) => (x as { id: string }).id)).toEqual(ids(n));
  });

  it("ошибка второй порции — ошибка всего чтения", async () => {
    const { read } = reader(2);
    expect(await pageByIds(ids(250), read)).toEqual({ data: null, error: { message: "boom" } });
  });

  it("chunkIds не меняет вход", () => {
    const src = ids(3);
    expect(chunkIds(src, 2)).toEqual([["id0", "id1"], ["id2"]]);
    expect(src).toHaveLength(3);
  });
});
