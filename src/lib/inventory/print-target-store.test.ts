import { describe, expect, it } from "vitest";
import { defaultTarget, readStoredTarget, storageKey, writeStoredTarget } from "./print-target-store";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe("print-target-store", () => {
  it("ключ — по компании: у двух фирм разные", () => {
    expect(storageKey("a")).toBe("kepwise.inv.printTarget.a");
    expect(storageKey("a")).not.toBe(storageKey("b"));
  });

  it("профиль фирмы A не читается под фирмой B", () => {
    const s = memoryStorage();
    writeStoredTarget(s, "company-a", { kind: "tape", profileId: "p-a" });
    expect(readStoredTarget(s, "company-a")).toEqual({ kind: "tape", profileId: "p-a" });
    expect(readStoredTarget(s, "company-b")).toBeNull();
  });

  it("лист A4 сохраняется и читается", () => {
    const s = memoryStorage();
    writeStoredTarget(s, "c", { kind: "sheet", format: "48x25" });
    expect(readStoredTarget(s, "c")).toEqual({ kind: "sheet", format: "48x25" });
  });

  it("битый JSON и чужая форма → null", () => {
    const s = memoryStorage();
    s.map.set(storageKey("c"), "{not json");
    expect(readStoredTarget(s, "c")).toBeNull();
    s.map.set(storageKey("c"), JSON.stringify({ kind: "sheet", format: "99x99" }));
    expect(readStoredTarget(s, "c")).toBeNull();
    s.map.set(storageKey("c"), JSON.stringify({ kind: "tape", profileId: 5 }));
    expect(readStoredTarget(s, "c")).toBeNull();
    s.map.set(storageKey("c"), "null");
    expect(readStoredTarget(s, "c")).toBeNull();
  });

  it("хранилище, бросающее исключение (приватный режим Safari), — не ломает экран", () => {
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readStoredTarget(throwing, "c")).toBeNull();
    expect(() => writeStoredTarget(throwing, "c", { kind: "sheet", format: "70x37" })).not.toThrow();
  });

  it("defaultTarget: удалённый профиль → первый профиль", () => {
    expect(defaultTarget({ kind: "tape", profileId: "gone" }, [{ id: "p1" }])).toEqual({ kind: "tape", profileId: "p1" });
  });

  it("defaultTarget: ничего нет → A4 70×37", () => {
    expect(defaultTarget(null, [])).toEqual({ kind: "sheet", format: "70x37" });
  });

  it("defaultTarget: удалённый профиль и профилей нет → A4 70×37", () => {
    expect(defaultTarget({ kind: "tape", profileId: "gone" }, [])).toEqual({ kind: "sheet", format: "70x37" });
  });

  it("defaultTarget: сохранённый выбор, если он ещё годен", () => {
    expect(defaultTarget({ kind: "tape", profileId: "p2" }, [{ id: "p1" }, { id: "p2" }])).toEqual({
      kind: "tape",
      profileId: "p2",
    });
    expect(defaultTarget({ kind: "sheet", format: "48x25" }, [{ id: "p1" }])).toEqual({ kind: "sheet", format: "48x25" });
  });

  it("defaultTarget: без сохранённого — первый профиль", () => {
    expect(defaultTarget(null, [{ id: "p1" }, { id: "p2" }])).toEqual({ kind: "tape", profileId: "p1" });
  });
});
