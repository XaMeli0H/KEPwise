import { describe, expect, it } from "vitest";
import { collapseSystemRepeats, isSystemEvent } from "./month-journal";

type Ev = Parameters<typeof collapseSystemRepeats>[0][number] & { id: string };

const ev = (id: string, at: string, over: Partial<Ev> = {}): Ev => ({
  id, kind: "reopened", actor_id: null, reason_code: "new_hard_findings", created_at: at, ...over,
});

describe("журнал месяца: одинаковые системные события подряд", () => {
  it("два системных «открыт снова» с одной причиной подряд — одна строка, первая", () => {
    const rows = collapseSystemRepeats([ev("b", "2026-10-06T10:00:01Z"), ev("a", "2026-10-06T10:00:00Z")]);
    expect(rows.map((e) => e.id)).toEqual(["a"]);
  });

  it("разные причины не схлопываются", () => {
    const rows = collapseSystemRepeats([
      ev("a", "2026-10-06T10:00:00Z"),
      ev("b", "2026-10-06T11:00:00Z", { reason_code: "odometer_missing" }),
    ]);
    expect(rows.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("между ними было закрытие — это уже другая новость", () => {
    const rows = collapseSystemRepeats([
      ev("a", "2026-10-06T10:00:00Z"),
      ev("c", "2026-10-07T10:00:00Z", { kind: "closed", actor_id: "u1", reason_code: "manual" }),
      ev("b", "2026-10-08T10:00:00Z"),
    ]);
    expect(rows.map((e) => e.id)).toEqual(["a", "c", "b"]);
  });

  it("события людей не схлопываются, даже одинаковые", () => {
    const human = { actor_id: "u1", reason_code: "manual" };
    const rows = collapseSystemRepeats([ev("a", "2026-10-06T10:00:00Z", human), ev("b", "2026-10-06T11:00:00Z", human)]);
    expect(rows.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("ручное событие без автора (аккаунт удалён) — не системное", () => {
    expect(isSystemEvent({ kind: "reopened", actor_id: null, reason_code: "manual" })).toBe(false);
    expect(isSystemEvent({ kind: "closed", actor_id: null, reason_code: "manual" })).toBe(false);
    expect(isSystemEvent({ kind: "reopened", actor_id: null, reason_code: "new_invoice" })).toBe(true);
  });
});
