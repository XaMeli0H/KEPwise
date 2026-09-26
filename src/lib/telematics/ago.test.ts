import { describe, expect, it } from "vitest";
import { agoParts } from "./ago";

const NOW = new Date("2026-09-25T10:00:00Z");

describe("давность «обновлено …»", () => {
  it("до десяти секунд — «только что», секунды до минуты, минуты до часа, дальше часы", () => {
    expect(agoParts("2026-09-25T09:59:55Z", NOW)).toEqual({ key: "kgAgoJustNow", n: 0 });
    expect(agoParts("2026-09-25T09:59:20Z", NOW)).toEqual({ key: "kgAgoSec", n: 40 });
    expect(agoParts("2026-09-25T09:37:00Z", NOW)).toEqual({ key: "kgAgoMin", n: 23 });
    expect(agoParts("2026-09-25T06:00:00Z", NOW)).toEqual({ key: "kgAgoHours", n: 4 });
  });

  it("нет времени или мусор — null, экран покажет состояние словами", () => {
    expect(agoParts(null, NOW)).toBeNull();
    expect(agoParts("вчера", NOW)).toBeNull();
  });

  it("время из будущего (часы разошлись) — «только что», не отрицательные секунды", () => {
    expect(agoParts("2026-09-25T10:05:00Z", NOW)).toEqual({ key: "kgAgoJustNow", n: 0 });
  });
});
