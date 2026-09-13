import { describe, expect, it } from "vitest";
import { errorResult, parseTrackBody, TRACK_LIMITS } from "./track-server";

const ev = (over: Record<string, unknown> = {}) => ({
  kind: "click",
  name: "Добавить сотрудника",
  path: "/employees",
  device: "desktop",
  ...over,
});

describe("parseTrackBody", () => {
  it("не объект — null; пустой объект — ничего", () => {
    expect(parseTrackBody("x")).toBeNull();
    expect(parseTrackBody([])).toBeNull();
    expect(parseTrackBody({})).toEqual({ presence: null, events: [] });
  });
  it("присутствие — путь и устройство; иное отбрасывается", () => {
    expect(parseTrackBody({ presence: { path: "/fleet", device: "phone" } })?.presence).toEqual({ path: "/fleet", device: "phone" });
    expect(parseTrackBody({ presence: { path: "/fleet", device: "tablet" } })?.presence).toBeNull();
    expect(parseTrackBody({ presence: { path: "x".repeat(200), device: "phone" } })?.presence).toBeNull();
  });
  it("события: невалидные пропускаются, meta всегда объект, сверх 50 — молча", () => {
    const events = [
      ev(),
      ev({ kind: "scroll" }),
      ev({ name: "" }),
      ev({ name: "n".repeat(TRACK_LIMITS.name + 1) }),
      ev({ device: "tv" }),
      ev({ meta: { result: "ok" } }),
      ev({ meta: { big: "x".repeat(600) } }),
      "junk",
    ];
    const parsed = parseTrackBody({ events })!;
    expect(parsed.events).toHaveLength(3);
    expect(parsed.events.map((e) => e.meta)).toEqual([{}, { result: "ok" }, {}]);
    const many = parseTrackBody({ events: Array.from({ length: 80 }, () => ev()) })!;
    expect(many.events).toHaveLength(TRACK_LIMITS.events);
  });
});

describe("errorResult", () => {
  it("код словаря сохраняется, сообщение базы сворачивается в db", () => {
    expect(errorResult("errCardNotAvailable")).toBe("error:errCardNotAvailable");
    expect(errorResult("notFound")).toBe("error:notFound");
    expect(errorResult('duplicate key value violates unique constraint "fuel_cards_number"')).toBe("error:db");
    expect(errorResult("Key (number)=(482941) already exists")).toBe("error:db");
    expect(errorResult(undefined)).toBe("error:db");
  });
});
