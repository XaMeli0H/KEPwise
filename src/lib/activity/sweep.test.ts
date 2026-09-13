import { describe, expect, it } from "vitest";
import { retentionCutoffs } from "./sweep";

describe("retentionCutoffs", () => {
  it("события — 90 дней, присутствие — 30", () => {
    const now = new Date("2026-09-13T03:00:00Z");
    expect(retentionCutoffs(now)).toEqual({
      events: "2026-06-15T03:00:00.000Z",
      presence: "2026-08-14T03:00:00.000Z",
    });
  });
});
