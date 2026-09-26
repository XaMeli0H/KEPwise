import { describe, expect, it } from "vitest";
import { whenLabel } from "./when";

const TZ = "Europe/Berlin";

describe("подпись момента на карте", () => {
  it("сегодня — только время", () => {
    expect(whenLabel("2026-09-25T12:20:00Z", new Date("2026-09-25T15:00:00Z"), TZ, "ru")).toBe("14:20");
  });

  it("вчера вечером — с днём недели, а не «22:40» как будто сегодня", () => {
    // пт 24.09 22:40 Берлин = 20:40Z; смотрят в субботу утром
    const s = whenLabel("2026-09-24T20:40:00Z", new Date("2026-09-25T07:00:00Z"), TZ, "ru");
    expect(s).toMatch(/22:40/);
    expect(s).toMatch(/чт/i);
  });

  it("полночь по Берлину, а не по UTC: 23:30 UTC — это уже завтра в Берлине", () => {
    // 25.09 23:30Z = 26.09 01:30 Берлин; смотрят 26.09 в 08:00 Берлина — «сегодня»
    expect(whenLabel("2026-09-25T23:30:00Z", new Date("2026-09-26T06:00:00Z"), TZ, "de")).toBe("01:30");
  });

  it("старше недели — дата и время", () => {
    const s = whenLabel("2026-09-10T12:20:00Z", new Date("2026-09-25T15:00:00Z"), TZ, "de");
    expect(s).toMatch(/10\.09/);
    expect(s).toMatch(/14:20/);
  });

  it("нет времени — пусто", () => {
    expect(whenLabel(null, new Date(), TZ, "ru")).toBe("");
  });
});
