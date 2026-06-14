import { describe, expect, it } from "vitest";
import { sickLeaveStats } from "./sick-leave";

const TODAY = "2026-06-14";

describe("sickLeaveStats", () => {
  it("is empty for no leaves", () => {
    expect(sickLeaveStats([], TODAY)).toEqual({
      episodes: 0, totalDays: 0, currentlyOff: false,
    });
  });
  it("counts inclusive days of closed leaves", () => {
    // 2026-06-01..2026-06-03 = 3 days inclusive
    const stats = sickLeaveStats([{ starts_on: "2026-06-01", ends_on: "2026-06-03" }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 3, currentlyOff: false });
  });
  it("treats an open leave as running until today and flags currentlyOff", () => {
    // 2026-06-12..(open) → counted to TODAY 2026-06-14 = 3 days inclusive
    const stats = sickLeaveStats([{ starts_on: "2026-06-12", ends_on: null }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 3, currentlyOff: true });
  });
  it("sums multiple episodes", () => {
    const stats = sickLeaveStats(
      [
        { starts_on: "2026-05-01", ends_on: "2026-05-02" }, // 2
        { starts_on: "2026-06-10", ends_on: "2026-06-14" }, // 5, includes today
      ],
      TODAY,
    );
    expect(stats.episodes).toBe(2);
    expect(stats.totalDays).toBe(7);
    expect(stats.currentlyOff).toBe(true);
  });
  it("counts a future-dated leave's span but is not currently off", () => {
    // Forward range entirely after today: 3 inclusive days, but not active now.
    const stats = sickLeaveStats([{ starts_on: "2026-06-20", ends_on: "2026-06-22" }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 3, currentlyOff: false });
  });
  it("clamps an inverted range (start after end) to zero days", () => {
    // Defensive: bad data where starts_on > ends_on must not produce negative days.
    const stats = sickLeaveStats([{ starts_on: "2026-06-22", ends_on: "2026-06-20" }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 0, currentlyOff: false });
  });
});
