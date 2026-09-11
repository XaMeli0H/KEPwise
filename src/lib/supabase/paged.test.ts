import { describe, expect, it } from "vitest";
import { PAGE_SIZE, readAll } from "./paged";

const page = (from: number, to: number, total: number) =>
  Array.from({ length: Math.max(0, Math.min(to, total - 1) - from + 1) }, (_, i) => from + i);

describe("readAll — растущая таблица читается целиком", () => {
  it("собирает больше тысячи строк, а не первую страницу", async () => {
    // Ровно та ловушка: PostgREST молча обрезает на 1000. Здесь 1290 —
    // столько отпусков было в проверке 11.09.
    const total = 1290;
    const calls: number[] = [];
    const { data, error } = await readAll<number>(async (from, to) => {
      calls.push(from);
      return { data: page(from, to, total), error: null };
    });
    expect(error).toBeNull();
    expect(data).toHaveLength(total);
    expect(calls).toEqual([0, PAGE_SIZE, PAGE_SIZE * 2]);
  });

  it("останавливается на короткой странице без лишнего запроса", async () => {
    let calls = 0;
    const { data } = await readAll<number>(async (from, to) => {
      calls += 1;
      return { data: page(from, to, 7), error: null };
    });
    expect(data).toHaveLength(7);
    expect(calls).toBe(1);
  });

  it("ошибку не глотает — отдаёт вместе с тем, что успел прочитать", async () => {
    const { data, error } = await readAll<number>(async (from, to) =>
      from === 0 ? { data: page(from, to, PAGE_SIZE), error: null } : { data: null, error: { message: "boom" } },
    );
    expect(error?.message).toBe("boom");
    expect(data).toHaveLength(PAGE_SIZE);
  });
});
