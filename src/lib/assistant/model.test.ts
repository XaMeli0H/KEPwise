import { describe, it, expect } from "vitest";
import { resolveAssistantModel } from "./model";

describe("resolveAssistantModel", () => {
  it("уровень аккаунта важнее env", () => {
    expect(resolveAssistantModel("haiku", "claude-opus-4-8")).toBe("claude-haiku-4-5");
    expect(resolveAssistantModel("opus", undefined)).toBe("claude-opus-4-8");
  });
  it("без уровня — env, без env — Sonnet", () => {
    expect(resolveAssistantModel(null, "claude-x")).toBe("claude-x");
    expect(resolveAssistantModel(undefined, undefined)).toBe("claude-sonnet-5");
    expect(resolveAssistantModel(null, "")).toBe("claude-sonnet-5");
  });
});
