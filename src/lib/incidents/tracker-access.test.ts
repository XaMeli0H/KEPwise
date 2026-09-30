import { describe, expect, it } from "vitest";
import { trackerButtonVisible, type TrackerAccessFacts } from "./tracker-access";

const ok: TrackerAccessFacts = { allowed: true, flag: true, connection: { provider: "kepgeo", enabled: true } };

describe("кнопка «Взять место из KEPgeo» (F8)", () => {
  it("право, флаг и живое подключение — кнопка есть (форма «Новое ДТП», машина ещё не выбрана)", () => {
    expect(trackerButtonVisible(ok)).toBe(true);
  });
  it("нет права или флага — нет кнопки", () => {
    expect(trackerButtonVisible({ ...ok, allowed: false })).toBe(false);
    expect(trackerButtonVisible({ ...ok, flag: false })).toBe(false);
  });
  it("подключение на паузе, чужой провайдер или его нет — нет кнопки (действие ответило бы «не подключено»)", () => {
    expect(trackerButtonVisible({ ...ok, connection: { provider: "kepgeo", enabled: false } })).toBe(false);
    expect(trackerButtonVisible({ ...ok, connection: { provider: "geotab", enabled: true } })).toBe(false);
    expect(trackerButtonVisible({ ...ok, connection: null })).toBe(false);
  });
  it("на карточке ДТП — только если у машины есть точка трекера", () => {
    expect(trackerButtonVisible({ ...ok, vehicleHasPosition: true })).toBe(true);
    expect(trackerButtonVisible({ ...ok, vehicleHasPosition: false })).toBe(false);
  });
});
