import { describe, expect, it } from "vitest";
import { isPromptTooLongError } from "./client";

describe("isPromptTooLongError", () => {
  it("узнаёт 400 prompt is too long и ничего больше", () => {
    expect(isPromptTooLongError(Object.assign(new Error('400 {"type":"error","error":{"message":"prompt is too long: 276478 tokens > 200000 maximum"}}'), { status: 400 }))).toBe(true);
    expect(isPromptTooLongError(Object.assign(new Error("prompt is too long"), { status: 500 }))).toBe(false);
    expect(isPromptTooLongError(new Error("credit balance is too low"))).toBe(false);
    expect(isPromptTooLongError(null)).toBe(false);
  });

  it("узнаёт формулировку Bedrock", () => {
    expect(isPromptTooLongError(Object.assign(new Error("400 Input is too long for requested model."), { status: 400 }))).toBe(true);
  });
});
