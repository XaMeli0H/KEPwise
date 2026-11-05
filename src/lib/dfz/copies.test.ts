import { describe, expect, it } from "vitest";
import type { DfzEventKind, VehicleDfzEvent } from "@/types/database";
import { copiesAfter, currentCopies, lastDateForPair, lastOriginalDate, stateFromEvents } from "./copies";

let seq = 0;
function ev(
  kind: DfzEventKind,
  occurred_on: string,
  over: Partial<VehicleDfzEvent> = {},
): VehicleDfzEvent {
  seq += 1;
  return {
    id: `e${String(seq).padStart(3, "0")}`,
    organization_id: "org",
    vehicle_id: "veh",
    kind,
    employee_id: kind.startsWith("copy_") ? "emp1" : null,
    occurred_on,
    link_sent: false,
    relief_until: null,
    handover_id: null,
    parent_event_id: null,
    note: "",
    source: "human",
    recorded_by: null,
    created_at: `2026-11-01T10:00:${String(seq % 60).padStart(2, "0")}Z`,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    ...over,
  };
}
const VOID = { voided_at: "2026-11-04T00:00:00Z" };

describe("currentCopies", () => {
  it("issued -> pending", () => {
    const issued = ev("copy_issued", "2026-11-02", { link_sent: true, relief_until: "2026-11-09" });
    expect(currentCopies([issued])).toEqual([
      { employeeId: "emp1", status: "pending", since: "2026-11-02", linkSent: true, reliefUntil: "2026-11-09", issuedEventId: issued.id },
    ]);
  });
  it("issued + confirmed -> confirmed, since from issued", () => {
    const issued = ev("copy_issued", "2026-11-02");
    const c = currentCopies([issued, ev("copy_confirmed", "2026-11-03")]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ status: "confirmed", since: "2026-11-02", issuedEventId: issued.id });
  });
  it("only confirmed -> own date", () => {
    const conf = ev("copy_confirmed", "2026-11-03");
    expect(currentCopies([conf])[0]).toMatchObject({ status: "confirmed", since: "2026-11-03", issuedEventId: "" , linkSent: false, reliefUntil: null });
  });
  it("issued + revoked -> empty", () => {
    expect(currentCopies([ev("copy_issued", "2026-11-02"), ev("copy_revoked", "2026-11-03")])).toEqual([]);
  });
  it("voided issued -> empty", () => {
    expect(currentCopies([ev("copy_issued", "2026-11-02", VOID)])).toEqual([]);
  });
  it("voided invalidation parent and its system revoked children -> copy pending again", () => {
    const issued = ev("copy_issued", "2026-11-02");
    const parent = ev("invalidated", "2026-11-03", VOID);
    const child = ev("copy_revoked", "2026-11-03", { source: "system", parent_event_id: parent.id, ...VOID });
    const c = currentCopies([issued, parent, child]);
    expect(c).toHaveLength(1);
    expect(c[0].status).toBe("pending");
  });
  it("waived -> waived", () => {
    expect(currentCopies([ev("copy_waived", "2026-11-02")])[0].status).toBe("waived");
  });
  it("tracks pairs independently", () => {
    const r = currentCopies([
      ev("copy_issued", "2026-11-02"),
      ev("copy_issued", "2026-11-02", { employee_id: "emp2" }),
      ev("copy_revoked", "2026-11-03", { employee_id: "emp2" }),
    ]);
    expect(r.map((x) => x.employeeId)).toEqual(["emp1"]);
  });
  it("voided issued, its confirmed left live -> still on hand (why the SQL void cascades)", () => {
    // Одинокий copy_confirmed TS читает как копию на руках — так пишет «Уже в приложении»
    // с копиями (activateDfzMany). Поэтому отмена copy_issued в RPC 283 гасит и его
    // подтверждения той же пары; без каскада ошибочная выдача пережила бы отмену.
    const issued = ev("copy_issued", "2026-11-02", VOID);
    const conf = ev("copy_confirmed", "2026-11-03");
    expect(currentCopies([issued, conf])).toMatchObject([{ status: "confirmed", issuedEventId: "" }]);
    expect(currentCopies([issued, { ...conf, ...VOID }])).toEqual([]);
  });
  it("re-issue after revoke starts a new run", () => {
    const second = ev("copy_issued", "2026-11-05");
    const r = currentCopies([ev("copy_issued", "2026-11-01"), ev("copy_revoked", "2026-11-02"), second]);
    expect(r[0]).toMatchObject({ status: "pending", since: "2026-11-05", issuedEventId: second.id });
  });
});

describe("stateFromEvents", () => {
  const none = { state: "none", qrIssuedOn: null, activatedOn: null, invalidatedOn: null };
  it("empty -> none", () => expect(stateFromEvents([])).toEqual(none));
  it("qr_issued", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01")])).toEqual({ ...none, state: "qr_issued", qrIssuedOn: "2026-11-01" }));
  it("+ activated -> active", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01"), ev("activated", "2026-11-02")])).toEqual({
      ...none, state: "active", qrIssuedOn: "2026-11-01", activatedOn: "2026-11-02",
    }));
  it("+ invalidated -> invalid", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01"), ev("activated", "2026-11-02"), ev("invalidated", "2026-11-03")])).toEqual({
      state: "invalid", qrIssuedOn: "2026-11-01", activatedOn: "2026-11-02", invalidatedOn: "2026-11-03",
    }));
  it("voided invalidated -> active", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01"), ev("activated", "2026-11-02"), ev("invalidated", "2026-11-03", VOID)]).state).toBe("active"));
  it("qr_discarded -> none", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01"), ev("qr_discarded", "2026-11-02")]).state).toBe("none"));
  it("holder_phone_changed -> invalid", () =>
    expect(stateFromEvents([ev("activated", "2026-11-02"), ev("holder_phone_changed", "2026-11-03")])).toMatchObject({
      state: "invalid", invalidatedOn: "2026-11-03",
    }));
  it("keeps earlier dates: qr -> activated -> qr again", () =>
    expect(stateFromEvents([ev("qr_issued", "2026-11-01"), ev("activated", "2026-11-02"), ev("qr_issued", "2026-11-04")])).toEqual({
      state: "qr_issued", qrIssuedOn: "2026-11-04", activatedOn: "2026-11-02", invalidatedOn: null,
    }));
  it("ignores copy events and sorts by date", () =>
    expect(stateFromEvents([ev("activated", "2026-11-02"), ev("copy_issued", "2026-11-03"), ev("qr_issued", "2026-11-01")]).state).toBe("active"));
});

describe("last dates", () => {
  const events = [
    ev("qr_issued", "2026-11-01"),
    ev("activated", "2026-11-02"),
    ev("copy_issued", "2026-11-03"),
    ev("copy_confirmed", "2026-11-04", { voided_at: "2026-11-05T00:00:00Z" }),
    ev("copy_issued", "2026-11-03", { employee_id: "emp2" }),
  ];
  it("lastDateForPair", () => {
    expect(lastDateForPair(events, "emp1")).toBe("2026-11-03");
    expect(lastDateForPair(events, "nobody")).toBeNull();
  });
  it("lastOriginalDate", () => {
    expect(lastOriginalDate(events)).toBe("2026-11-02");
    expect(lastOriginalDate([])).toBeNull();
  });
});

describe("copiesAfter", () => {
  it("копия на руках после активации — true; до неё или отозвана — false", () => {
    const qr = ev("qr_issued", "2026-11-01");
    const act = ev("activated", "2026-11-02");
    const issued = ev("copy_issued", "2026-11-03");
    expect(copiesAfter([qr, act, issued], act.id)).toBe(true);
    expect(copiesAfter([qr, act, issued], qr.id)).toBe(true);
    expect(copiesAfter([qr, act, issued, ev("copy_revoked", "2026-11-04")], act.id)).toBe(false);
    expect(copiesAfter([qr, act, ev("copy_waived", "2026-11-03")], act.id)).toBe(false);
    expect(copiesAfter([qr, act], act.id)).toBe(false);
  });
  it("одинокий copy_confirmed тоже копия; отменённые не считаются", () => {
    const act = ev("activated", "2026-11-02");
    expect(copiesAfter([act, ev("copy_confirmed", "2026-11-02")], act.id)).toBe(true);
    expect(copiesAfter([act, ev("copy_issued", "2026-11-03", VOID)], act.id)).toBe(false);
  });
  it("копия старше события (прежний цикл) — не мешает", () => {
    const act1 = ev("activated", "2026-11-01");
    const issued = ev("copy_issued", "2026-11-02");
    const act2 = ev("activated", "2026-11-03");
    expect(copiesAfter([act1, issued, act2], act2.id)).toBe(false);
  });
});
