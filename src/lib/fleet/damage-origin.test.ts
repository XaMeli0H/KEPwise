import { describe, expect, it } from "vitest";
import { carriedFromName, damageNeedsCompletion } from "./damage-origin";

// Связанные фирмы (237): у получателя открытые отметки машины приезжают снимком —
// `vehicle_damage_inspections.origin = 'transfer'`, status 'submitted', подписей нет и
// не будет. Это не «лёгкий» осмотр мастера замены, ждущий дозаполнения.
describe("damageNeedsCompletion", () => {
  it("осмотр без подписи проверяющего — ждёт дозаполнения", () => {
    expect(damageNeedsCompletion({ origin: "inspection", signatures: [{ role: "driver" }] })).toBe(true);
  });
  it("с подписью проверяющего — готов", () => {
    expect(damageNeedsCompletion({ origin: "inspection", signatures: [{ role: "inspector" }] })).toBe(false);
  });
  it("снимок передачи без подписей — НЕ ждёт дозаполнения", () => {
    expect(damageNeedsCompletion({ origin: "transfer", signatures: [] })).toBe(false);
  });
  it("строка без колонки origin (старый выбор полей) — как осмотр", () => {
    expect(damageNeedsCompletion({ signatures: [] })).toBe(true);
  });
});

describe("carriedFromName", () => {
  const rows = [
    { transferred_at: "2026-10-07T09:00:00.150+00:00", source_name: "Alpha GmbH" },
    { transferred_at: "2026-10-20T08:00:00Z", source_name: "Gamma GmbH" },
  ];
  it("снимок пишется раньше строки журнала на миллисекунды (тот же вызов) — фирма-отправитель", () => {
    // Живой случай 08.10: снимок 23:38:08.921, строка журнала 23:38:08.949.
    expect(carriedFromName("2026-10-07T09:00:00.120+00:00", rows)).toBe("Alpha GmbH");
  });
  it("вторая передача в ту же фирму — берётся ближайшая к снимку", () => {
    expect(carriedFromName("2026-10-20T07:59:59.990Z", rows)).toBe("Gamma GmbH");
  });
  it("журнал не виден (нет права «Автопарк») или пуст — имени нет", () => {
    expect(carriedFromName("2026-10-07T09:00:00Z", [])).toBeNull();
    expect(carriedFromName(null, rows)).toBeNull();
  });
  it("несколько передач и ни одной рядом со снимком — имени нет, а не чужое", () => {
    expect(carriedFromName("2026-10-12T00:00:00Z", rows)).toBeNull();
  });
  it("передача одна — её фирма, как бы далеко ни разошлось время", () => {
    expect(carriedFromName("2026-12-31T00:00:00Z", [rows[0]])).toBe("Alpha GmbH");
    expect(carriedFromName(null, [rows[0]])).toBe("Alpha GmbH");
  });
});
