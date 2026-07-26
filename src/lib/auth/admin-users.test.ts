import { describe, it, expect } from "vitest";
import { hasExactEmail } from "./admin-users";

describe("hasExactEmail", () => {
  it("находит точное совпадение", () => {
    expect(hasExactEmail([{ email: "bob@x.com" }], "bob@x.com")).toBe(true);
  });

  it("не зависит от регистра и пробелов", () => {
    expect(hasExactEmail([{ email: "Bob@X.com" }], " bob@x.com ")).toBe(true);
    expect(hasExactEmail([{ email: " bob@x.com " }], "BOB@X.COM")).toBe(true);
  });

  it("подстрочные соседи не считаются занятыми", () => {
    // GoTrue-фильтр ищет по подстроке — сюда прилетают лишние адреса.
    const users = [{ email: "bobby@x.com" }, { email: "bob@x.com.br" }, { email: "rob@x.com" }];
    expect(hasExactEmail(users, "bob@x.com")).toBe(false);
  });

  it("пустой список и пустой email → не занято", () => {
    expect(hasExactEmail([], "bob@x.com")).toBe(false);
    expect(hasExactEmail([{ email: "bob@x.com" }], "  ")).toBe(false);
  });

  it("пользователи без email не ломают сравнение", () => {
    expect(hasExactEmail([{ email: null }, { email: undefined }], "bob@x.com")).toBe(false);
  });
});
