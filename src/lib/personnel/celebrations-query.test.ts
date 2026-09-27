import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

// Ночной аудит 27.09, INFRA L7: оболочка на каждом переходе читала всех
// действующих сотрудников ради плашки именинников, а после 1000 строк PostgREST
// молча обрезал выборку. Теперь база отдаёт только сегодняшних.
describe("оболочка: именинники дня — из базы, а не всем списком", () => {
  const layout = readFileSync("src/app/(app)/layout.tsx", "utf8");

  it("layout не читает таблицу employees напрямую", () => {
    expect(layout).not.toMatch(/\.from\("employees"\)/);
  });

  it("layout зовёт celebrations_today с организацией и днём в её поясе", () => {
    expect(layout).toMatch(/rpc\("celebrations_today",\s*\{\s*p_org: session\.organization\.id,\s*p_today: orgToday\s*\}\)/);
  });

  it("функция в миграции — правами вызывающего и закрыта от anon", () => {
    const dir = "supabase/migrations";
    const file = readdirSync(dir).find((f) => readFileSync(`${dir}/${f}`, "utf8").includes("function public.celebrations_today"));
    expect(file).toBeDefined();
    const sql = readFileSync(`${dir}/${file}`, "utf8");
    expect(sql).toMatch(/security invoker/);
    expect(sql).toMatch(/revoke all on function public\.celebrations_today\(uuid, date\) from public, anon/);
    expect(sql).toMatch(/archived_at is null/);
  });
});
