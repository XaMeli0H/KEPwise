import { describe, expect, it } from "vitest";
import { trackerButtonLabel } from "./tracker-button-label";
import { formatShortDateTime, formatTime } from "@/lib/i18n/datetime";

const t = () => "{km} km · {time}";
const NOW = Date.parse("2026-10-18T12:00:00Z");

describe("trackerButtonLabel", () => {
  it("свежее — только время", () => {
    const at = "2026-10-18T11:30:00Z";
    expect(trackerButtonLabel(t, { km: 1234, at }, "Europe/Berlin", "de", NOW)).toBe(`1.234 km · ${formatTime(at, "Europe/Berlin", "de")}`);
  });
  it("устаревшее — дата и время", () => {
    const at = "2026-10-16T09:00:00Z";
    const label = trackerButtonLabel(t, { km: 1234, at }, "Europe/Berlin", "de", NOW);
    expect(label).toBe(`1.234 km · ${formatShortDateTime(at, "Europe/Berlin", "de")}`);
    expect(label).not.toBe(`1.234 km · ${formatTime(at, "Europe/Berlin", "de")}`);
  });
});
