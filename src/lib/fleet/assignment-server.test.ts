import { describe, expect, it } from "vitest";
import { releasedAtFor } from "./assignment-server";

// Расхождение часов: строка открывается моментом БД (now() триггера 150), а
// закрываем её часами сервера. Если сервер отстал, released_at не должен
// оказаться раньше assigned_at — иначе страж update (150) отклонит закрытие
// (`released_at must not precede assigned_at`), и syncVehicleAssignment вставит
// вторую открытую строку поверх незакрытой.
describe("releasedAtFor", () => {
  it("берёт серверные часы, когда они позже начала строки", () => {
    const assignedAt = new Date("2026-09-01T00:00:00.000Z").toISOString();
    const now = new Date("2026-09-15T12:00:00.000Z");
    expect(releasedAtFor(assignedAt, now)).toBe(now.toISOString());
  });

  it("не уходит раньше assigned_at, если серверные часы отстали", () => {
    const assignedAt = new Date("2026-09-15T12:00:00.500Z").toISOString();
    const now = new Date("2026-09-15T12:00:00.000Z"); // сервер на полсекунды позади БД
    expect(releasedAtFor(assignedAt, now)).toBe(assignedAt);
  });

  it("момент в момент — тоже не раньше", () => {
    const assignedAt = new Date("2026-09-15T12:00:00.000Z").toISOString();
    expect(releasedAtFor(assignedAt, new Date(assignedAt))).toBe(assignedAt);
  });
});
