import { describe, it, expect } from "vitest";
import { resolveAssistantModel, isAllowedAiModel } from "./model";

describe("resolveAssistantModel", () => {
  it("уровень маппится на актуальную модель уровня", () => {
    expect(resolveAssistantModel("haiku", "claude-opus-4-8")).toBe("claude-haiku-4-5");
    expect(resolveAssistantModel("opus", undefined)).toBe("claude-opus-4-8");
  });
  it("конкретная версия из белого списка проходит как есть", () => {
    expect(resolveAssistantModel("claude-opus-4-7", undefined)).toBe("claude-opus-4-7");
    expect(resolveAssistantModel("claude-sonnet-4-6", "x")).toBe("claude-sonnet-4-6");
  });
  it("мусор/пусто — env, затем Sonnet", () => {
    expect(resolveAssistantModel("gpt-5", "claude-x")).toBe("claude-x");
    expect(resolveAssistantModel(null, undefined)).toBe("claude-sonnet-5");
  });
});

describe("isAllowedAiModel", () => {
  it("уровни и версии валидны, прочее — нет", () => {
    expect(isAllowedAiModel("sonnet")).toBe(true);
    expect(isAllowedAiModel("claude-opus-4-6")).toBe(true);
    expect(isAllowedAiModel("gpt-4o")).toBe(false);
  });
});
