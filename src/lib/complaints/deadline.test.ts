import { describe, it, expect } from "vitest";
import { computeDueAt, deadlineState } from "./deadline";

const empty = new Map<string, unknown>();
const now = new Date("2026-09-10T10:00:00Z");
const base = { status: "open" as const, kind: "not_received" as const, due_legacy: false };

describe("computeDueAt", () => {
  it("3 р.д., конец дня по Берлину", () => {
    const r = computeDueAt({ receivedOn: "2026-09-07", kind: "not_received" }, empty, "Europe/Berlin");
    expect(r).toEqual({ dueAt: "2026-09-10T21:59:59.000Z", fromDocument: false });
  });
  it("зимой +01:00", () => {
    const r = computeDueAt({ receivedOn: "2026-12-07", kind: "other" }, empty, "Europe/Berlin");
    expect(r.dueAt).toBe("2026-12-10T22:59:59.000Z");
  });
  it("срок из документа", () => {
    const r = computeDueAt({ receivedOn: "2026-09-07", kind: "not_received", documentDueAt: "2026-09-10T08:53:52+02:00" }, empty, "Europe/Berlin");
    expect(r).toEqual({ dueAt: "2026-09-10T08:53:52+02:00", fromDocument: true });
  });
  it("information без срока", () => {
    expect(computeDueAt({ receivedOn: "2026-09-07", kind: "information" }, empty, "Europe/Berlin")).toEqual({ dueAt: null, fromDocument: false });
  });
});

describe("deadlineState", () => {
  it("information -> none", () => expect(deadlineState({ ...base, kind: "information", due_at: null }, now, "2026-09-10", empty).tone).toBe("none"));
  it("legacy", () => expect(deadlineState({ ...base, due_at: null, due_legacy: true }, now, "2026-09-10", empty).tone).toBe("legacy"));
  it("uncomputed", () => expect(deadlineState({ ...base, due_at: null }, now, "2026-09-10", empty).tone).toBe("uncomputed"));
  it("сегодня", () => expect(deadlineState({ ...base, due_at: "2026-09-10T21:59:59Z" }, now, "2026-09-10", empty).tone).toBe("today"));
  it("вчера", () => expect(deadlineState({ ...base, due_at: "2026-09-09T21:59:59Z" }, now, "2026-09-10", empty)).toEqual({ tone: "overdue", daysOverdue: 1 }));
  it("впереди", () => expect(deadlineState({ ...base, due_at: "2026-09-14T21:59:59Z" }, now, "2026-09-10", empty)).toEqual({ tone: "ok", workdaysLeft: 2 }));
  it("waiting_client с прошедшим сроком -> none", () =>
    expect(deadlineState({ ...base, status: "waiting_client", due_at: "2026-09-01T21:59:59Z" }, now, "2026-09-10", empty).tone).toBe("none"));
});
