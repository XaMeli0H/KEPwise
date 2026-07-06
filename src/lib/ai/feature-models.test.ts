import { describe, it, expect } from "vitest";
import { resolveFeatureModel } from "./feature-models";

describe("resolveFeatureModel", () => {
  it("сохранённая версия из белого списка важнее env и дефолта", () => {
    expect(resolveFeatureModel("damage", "claude-haiku-4-5", "claude-x")).toBe("claude-haiku-4-5");
  });
  it("мусор в хранилище игнорируется — env, затем дефолт функции", () => {
    expect(resolveFeatureModel("chat", "gpt-5", "claude-env")).toBe("claude-env");
    expect(resolveFeatureModel("complaint", null, undefined)).toBe("claude-haiku-4-5");
    expect(resolveFeatureModel("damage", null, undefined)).toBe("claude-opus-4-8");
  });
});
