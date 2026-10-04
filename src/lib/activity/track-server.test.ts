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
    expect(parseTrackBody({})).toEqual({ presence: null, events: [], perf: [] });
  });
  it("присутствие — путь и устройство; иное отбрасывается", () => {
    expect(parseTrackBody({ presence: { path: "/fleet", device: "phone" } })?.presence).toEqual({ path: "/fleet", device: "phone", leaving: false });
    // Отметка ухода (219): только настоящее true, строка "true" — не уход.
    expect(parseTrackBody({ presence: { path: "/fleet", device: "phone", leaving: true } })?.presence?.leaving).toBe(true);
    expect(parseTrackBody({ presence: { path: "/fleet", device: "phone", leaving: "true" } })?.presence?.leaving).toBe(false);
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

describe("parseTrackBody: perf", () => {
  it("принимает до 10 замеров, отбрасывает мусор и отрицательные", () => {
    const body = parseTrackBody({
      perf: [
        { path: "/fleet", device: "phone", ttfb_ms: 120.4, lcp_ms: 800, nav_ms: 950 },
        { path: "/fleet", device: "desktop", nav_ms: -1 },
        { path: "/fleet", device: "desktop", ttfb_ms: "fast", nav_ms: 300 },
        { path: "/fleet", device: "tv", nav_ms: 300 },
      ],
    });
    expect(body?.perf).toEqual([
      { path: "/fleet", device: "phone", ttfb_ms: 120, lcp_ms: 800, nav_ms: 950 },
      { path: "/fleet", device: "desktop", ttfb_ms: null, lcp_ms: null, nav_ms: 300 },
    ]);
  });
  it("без perf — пустой список", () => {
    expect(parseTrackBody({})?.perf).toEqual([]);
  });
});
