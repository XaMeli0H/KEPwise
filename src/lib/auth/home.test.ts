import { describe, expect, it } from "vitest";
import { homePathFor } from "./home";

describe("homePathFor", () => {
  it("автопарк — в первую очередь", () => {
    expect(homePathFor((m) => ["fleet", "fuel"].includes(m))).toBe("/fleet");
  });
  it("только топливо — в карты, не в автопарк", () => {
    expect(homePathFor((m) => m === "fuel")).toBe("/cards");
  });
  it("только мастерская — в мастерскую", () => {
    expect(homePathFor((m) => m === "maintenance")).toBe("/workshop");
  });
  it("без модулей — в инструменты, никогда не в /fleet и не в /login", () => {
    expect(homePathFor(() => false)).toBe("/tools");
  });
});
