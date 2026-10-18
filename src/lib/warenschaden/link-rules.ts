import type { ComplaintStatus, WarenschadenKind } from "@/types/database";

export type ComplaintHit = {
  id: string;
  organization_id: string;
  status: ComplaintStatus;
  occurred_on: string;
  driver_id: string | null;
  client_tour_no: string;
  delivered_at: string | null;
};

/** other_depot — жалоба по посылке есть, но в другом депо компании: привязать нельзя, подсказать. */
export type LinkTone = "green" | "green_open" | "yellow" | "red" | "other_depot";

export type LinkDecision = {
  complaintId: string | null;
  tone: LinkTone;
  noPriorComplaint: boolean;
  priorSignature: boolean;
  closeComplaintAsLost: boolean;
  reopenFromNoConsequence: boolean;
  commentOpenComplaint: boolean;
  others: string[];
  otherDepotOrgId: string | null;
};

const base: LinkDecision = {
  complaintId: null,
  tone: "red",
  noPriorComplaint: false,
  priorSignature: false,
  closeComplaintAsLost: false,
  reopenFromNoConsequence: false,
  commentOpenComplaint: false,
  others: [],
  otherDepotOrgId: null,
};

/** Свежая первой; при равных датах — по id, чтобы выбор не зависел от порядка выдачи. */
function latestFirst(a: ComplaintHit, b: ComplaintHit): number {
  if (a.occurred_on !== b.occurred_on) return a.occurred_on < b.occurred_on ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Что бумага Auftraggeber значит для жалоб по посылке. Решает жалоба своей организации;
 * чужое депо привязки не даёт, только подсказку.
 */
export function decideLink(hits: ComplaintHit[], kind: WarenschadenKind, currentOrgId: string): LinkDecision {
  const own = hits.filter((h) => h.organization_id === currentOrgId).sort(latestFirst);
  if (own.length === 0) {
    const foreign = [...hits].sort(latestFirst);
    if (foreign.length > 0) return { ...base, tone: "other_depot", otherDepotOrgId: foreign[0].organization_id };
    return { ...base, tone: "red", noPriorComplaint: true };
  }
  const [main, ...rest] = own;
  const d: LinkDecision = { ...base, complaintId: main.id, others: rest.map((h) => h.id) };
  switch (main.status) {
    case "open":
    case "waiting_client":
      return {
        ...d,
        tone: "green_open",
        closeComplaintAsLost: kind === "lost",
        commentOpenComplaint: kind !== "lost",
      };
    case "resolved":
      return kind === "lost" ? { ...d, tone: "yellow", priorSignature: true } : { ...d, tone: "green" };
    case "no_consequence":
      return { ...d, tone: "green", reopenFromNoConsequence: true };
    default:
      return { ...d, tone: "green" };
  }
}
