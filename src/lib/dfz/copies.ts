import type { DfzState, VehicleDfzEvent } from "@/types/database";

// Чистая логика журнала DFZ (283). Зеркало SQL dfz_recompute_state для оригинала и
// «последнее неотменённое copy_* по паре» для копий. Никакого I/O.

export type DfzCopyStatus = "pending" | "confirmed" | "waived";

export interface DfzCopy {
  employeeId: string;
  status: DfzCopyStatus;
  /** Дата copy_issued, начавшего текущий отрезок (у одинокого confirmed — его дата). */
  since: string;
  linkSent: boolean;
  reliefUntil: string | null;
  /** Id этого copy_issued ("" — если его нет). */
  issuedEventId: string;
}

const ORIGINAL_KINDS = ["qr_issued", "qr_discarded", "activated", "invalidated", "holder_phone_changed"];

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Неотменённые события в порядке occurred_on, created_at, id. */
function live(events: readonly VehicleDfzEvent[]): VehicleDfzEvent[] {
  return events
    .filter((e) => !e.voided_at)
    .sort((a, b) => cmp(a.occurred_on, b.occurred_on) || cmp(a.created_at, b.created_at) || cmp(a.id, b.id));
}

export function currentCopies(events: readonly VehicleDfzEvent[]): DfzCopy[] {
  const result = new Map<string, DfzCopy>();
  for (const e of live(events)) {
    if (!e.kind.startsWith("copy_") || !e.employee_id) continue;
    const emp = e.employee_id;
    const prev = result.get(emp);
    if (e.kind === "copy_issued") {
      result.set(emp, {
        employeeId: emp,
        status: "pending",
        since: e.occurred_on,
        linkSent: e.link_sent,
        reliefUntil: e.relief_until,
        issuedEventId: e.id,
      });
    } else if (e.kind === "copy_confirmed") {
      result.set(
        emp,
        prev && prev.issuedEventId
          ? { ...prev, status: "confirmed" }
          : { employeeId: emp, status: "confirmed", since: e.occurred_on, linkSent: false, reliefUntil: null, issuedEventId: "" },
      );
    } else if (e.kind === "copy_waived") {
      result.set(emp, {
        employeeId: emp,
        status: "waived",
        since: e.occurred_on,
        linkSent: false,
        reliefUntil: null,
        issuedEventId: "",
      });
    } else if (e.kind === "copy_revoked") {
      result.delete(emp);
    }
  }
  return [...result.values()];
}

export function stateFromEvents(events: readonly VehicleDfzEvent[]): {
  state: DfzState;
  qrIssuedOn: string | null;
  activatedOn: string | null;
  invalidatedOn: string | null;
} {
  let state: DfzState = "none";
  let qrIssuedOn: string | null = null;
  let activatedOn: string | null = null;
  let invalidatedOn: string | null = null;
  for (const e of live(events)) {
    if (e.kind === "qr_issued") {
      state = "qr_issued";
      qrIssuedOn = e.occurred_on;
    } else if (e.kind === "qr_discarded") {
      state = "none";
    } else if (e.kind === "activated") {
      state = "active";
      activatedOn = e.occurred_on;
    } else if (e.kind === "invalidated" || e.kind === "holder_phone_changed") {
      state = "invalid";
      invalidatedOn = e.occurred_on;
    }
  }
  return { state, qrIssuedOn, activatedOn, invalidatedOn };
}

/** Дата последнего неотменённого copy_* по сотруднику. */
export function lastDateForPair(events: readonly VehicleDfzEvent[], employeeId: string): string | null {
  const mine = live(events).filter((e) => e.kind.startsWith("copy_") && e.employee_id === employeeId);
  return mine.length ? mine[mine.length - 1].occurred_on : null;
}

/** Дата последнего неотменённого события оригинала. */
export function lastOriginalDate(events: readonly VehicleDfzEvent[]): string | null {
  const orig = live(events).filter((e) => ORIGINAL_KINDS.includes(e.kind));
  return orig.length ? orig[orig.length - 1].occurred_on : null;
}

/**
 * Дата последнего неотменённого события любого вида (оригинал и копии). Аннулирование
 * оригинала пишет системные copy_revoked той же датой: раньше последней выдачи копии —
 * и отзыв встал бы до выдачи, копия осталась бы «на руках» при недействительном оригинале.
 */
export function lastAnyDate(events: readonly VehicleDfzEvent[]): string | null {
  const all = live(events);
  return all.length ? all[all.length - 1].occurred_on : null;
}
