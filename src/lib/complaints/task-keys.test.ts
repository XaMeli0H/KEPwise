import { describe, it, expect } from "vitest";
import { normalizeTaskNo, taskKey, parcelBase } from "./task-keys";

describe("task-keys", () => {
  it("taskKey игнорирует пробелы и регистр", () => expect(taskKey("TSK DE2000 0204344")).toBe(taskKey("tskde2000  0204344")));
  it("normalizeTaskNo", () => expect(normalizeTaskNo("  TSK  DE2000 0204344 ")).toBe("TSK DE2000 0204344"));
  it("parcelBase 12 цифр", () => expect(parcelBase("481529158714")).toBe("48152915871"));
  it("parcelBase с пробелами и не 12 цифр", () => {
    expect(parcelBase("4815 2915 8714")).toBe("48152915871");
    expect(parcelBase("ab 12")).toBe("ab12");
  });
});
