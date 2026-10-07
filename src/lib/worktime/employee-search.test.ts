import { describe, expect, it } from "vitest";
import { MAX_SEARCH_LENGTH, MAX_SEARCH_RESULTS, likePattern, mergeFound, type FoundEmployee } from "./employee-search";

describe("likePattern", () => {
  it("пусто — искать нечего", () => {
    expect(likePattern("")).toBeNull();
    expect(likePattern("   ")).toBeNull();
  });
  it("оборачивает в подстроку и сжимает пробелы", () => {
    expect(likePattern("  Frank   Ziegel ")).toBe("%Frank Ziegel%");
  });
  it("«%», «_» и «\\» — обычные символы", () => {
    expect(likePattern("A_1%")).toBe("%A\\_1\\%%");
    expect(likePattern("a\\b")).toBe("%a\\\\b%");
  });
  it("обрезает длинный запрос", () => {
    const p = likePattern("x".repeat(500)) as string;
    expect(p).toBe(`%${"x".repeat(MAX_SEARCH_LENGTH)}%`);
  });
});

const emp = (id: string, name: string, archived = false): FoundEmployee => ({ id, name, code: null, archived });

describe("mergeFound", () => {
  it("убирает повторы, сортирует по имени", () => {
    const r = mergeFound([emp("2", "Zeta"), emp("1", "Alfa")], [emp("1", "Alfa"), emp("3", "Beta", true)]);
    expect(r.map((e) => e.id)).toEqual(["1", "3", "2"]);
  });
  it("не больше предела", () => {
    const many = Array.from({ length: 30 }, (_, i) => emp(String(i), `N${String(i).padStart(2, "0")}`));
    expect(mergeFound(many)).toHaveLength(MAX_SEARCH_RESULTS);
  });
});
