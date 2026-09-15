import { describe, expect, it } from "vitest";
import { TERMINATION_TYPES } from "@/types/database";
import { TERMINATION_KEY, isTerminationType } from "./termination";

describe("termination", () => {
  it("у каждого основания есть ключ словаря", () => {
    for (const k of TERMINATION_TYPES) expect(TERMINATION_KEY[k]).toMatch(/^termination/);
  });

  it("принимает только три основания — пустое, чужое и не-строку отбрасывает", () => {
    expect(isTerminationType("employer")).toBe(true);
    expect(isTerminationType("mutual_agreement")).toBe(true);
    expect(isTerminationType("")).toBe(false);
    expect(isTerminationType("fired")).toBe(false);
    expect(isTerminationType(null)).toBe(false);
  });
});
