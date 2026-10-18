// Warenschaden в ассистенте (Task 13): чтение списка через getWarenschadenList, предложение
// записи бумаги — тот же addWarenschaden через карточку; автопроверка — previewWarenschadenLink.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      const self: Record<string, unknown> = {};
      for (const m of ["select", "order", "range", "limit"]) self[m] = () => self;
      self.eq = (k: string, v: unknown) => (filters.push([k, v]), self);
      const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
      self.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
      self.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
      return self;
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async () => "head", fuelCompanyOrgIds: async () => ["head"] }));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));

const ws = vi.hoisted(() => ({ previewWarenschadenLink: vi.fn(), getWarenschadenList: vi.fn() }));
vi.mock("@/lib/actions/warenschaden", () => ({ previewWarenschadenLink: ws.previewWarenschadenLink }));
vi.mock("@/lib/warenschaden/query", () => ({ getWarenschadenList: ws.getWarenschadenList }));

import { buildProposal, executeReadTool } from "./execute";
import { filterTools, TOOLS } from "./tools";

const ORG = "org-1";
const TZ = "Europe/Berlin";
const chat = (input: Row) => buildProposal("propose_add_warenschaden", input, ORG, "ru", "2026-10-18", TZ);

const link = (over: Row = {}) => ({
  complaintId: null,
  tone: "red",
  noPriorComplaint: true,
  priorSignature: false,
  closeComplaintAsLost: false,
  reopenFromNoConsequence: false,
  commentOpenComplaint: false,
  others: [],
  otherDepotOrgId: null,
  otherDepotName: null,
  complaint: null,
  ...over,
});

beforeEach(() => {
  tables = {};
  ws.previewWarenschadenLink.mockReset().mockResolvedValue(link());
  ws.getWarenschadenList.mockReset().mockResolvedValue([]);
});

describe("каталог: Warenschaden требует claims", () => {
  it("чтение — по просмотру claims, запись — только по «изменять»", () => {
    const view = filterTools(TOOLS, { claims: "view" }, false).map((t) => t.name);
    expect(view).toContain("list_warenschaden");
    expect(view).not.toContain("propose_add_warenschaden");
    expect(filterTools(TOOLS, { claims: "edit" }, false).map((t) => t.name)).toContain("propose_add_warenschaden");
    const other = filterTools(TOOLS, { fleet: "edit", hr: "edit" }, false).map((t) => t.name);
    expect(other).not.toContain("list_warenschaden");
    expect(other).not.toContain("propose_add_warenschaden");
  });
});

describe("propose_add_warenschaden", () => {
  it("без номера посылки — отказ без автопроверки", async () => {
    const r = await chat({ amountEur: 10 });
    expect(r).toEqual({ ok: false, error: "parcel_required" });
    expect(ws.previewWarenschadenLink).not.toHaveBeenCalled();
  });

  it("по умолчанию: крестик lost, поступила сегодня; payload — вход addWarenschaden", async () => {
    const r = await chat({ parcelNumber: " 9220 9146 503 ", amountEur: 419.75, clientClaimNo: "DE0000551299" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.action).toBe("add_warenschaden");
    expect(r.proposal.payload).toEqual({
      parcelNumber: "92209146503",
      receivedOn: "2026-10-18",
      kind: "lost",
      amountEur: 419.75,
      clientClaimNo: "DE0000551299",
    });
    expect(ws.previewWarenschadenLink).toHaveBeenCalledWith({ parcelNumbers: ["92209146503"], kind: "lost" });
    // Красное «без жалобы» видно в карточке до записи.
    expect(r.proposal.fields.some((f) => f.value.includes("Жалобы по этой посылке не было"))).toBe(true);
  });

  it("жалоба в другом депо — отказ до карточки (сохранить там нельзя)", async () => {
    ws.previewWarenschadenLink.mockResolvedValue(link({ tone: "other_depot", otherDepotOrgId: "o2", otherDepotName: "Erfurt" }));
    const r = await chat({ parcelNumber: "92209146503" });
    expect(r).toEqual({ ok: false, error: "warenschaden_other_depot: Erfurt" });
  });

  it("гард записи отказал (read-only подписка) — отказ инструмента, а не исключение", async () => {
    ws.previewWarenschadenLink.mockRejectedValue(new Error("subscription_read_only"));
    const r = await chat({ parcelNumber: "92209146503" });
    expect(r).toEqual({ ok: false, error: "subscription_read_only" });
  });

  it("дата поступления из будущего — отказ", async () => {
    const r = await chat({ parcelNumber: "92209146503", receivedOn: "2026-10-19" });
    expect(r.ok).toBe(false);
  });

  it("та же Schaden-Nr. уже заведена — предупреждение и ссылка на неё", async () => {
    tables.warenschaden_claims = [{ id: "w1", organization_id: ORG, client_claim_key: "DE0000551299" }];
    const r = await chat({ parcelNumber: "92209146503", clientClaimNo: "de 0000551299", kind: "damaged" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.link?.href).toBe("/warenschaden/w1");
    expect(r.proposal.payload.kind).toBe("damaged");
  });

  it("найденная жалоба — ссылка на неё и водитель из неё", async () => {
    ws.previewWarenschadenLink.mockResolvedValue(
      link({
        tone: "green",
        complaintId: "c1",
        noPriorComplaint: false,
        complaint: { id: "c1", status: "lost", occurred_on: "2026-09-01", driver_id: "e1", driverName: "Dora Driver", client_tour_no: "6500", delivered_at: null },
      }),
    );
    const r = await chat({ parcelNumber: "92209146503" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.link?.href).toBe("/complaints/c1");
    expect(r.proposal.fields.some((f) => f.value === "Dora Driver")).toBe(true);
  });
});

describe("list_warenschaden", () => {
  it("читает getWarenschadenList строго; открытые сверху; доли только у потерянного", async () => {
    ws.getWarenschadenList.mockResolvedValue([
      {
        parcel_number: "1", client_claim_no: "DE1", status: "lost", kind: "lost", amount_eur: 100, received_on: "2026-10-01",
        search_due_at: "2026-10-06T21:59:59Z", search: { tone: "none" }, driverName: "Dora", no_prior_complaint: false,
        prior_signature: false, company_eur: 50, driver_eur: 50, fault_level: "light",
      },
      {
        parcel_number: "2", client_claim_no: null, status: "open", kind: "lost", amount_eur: 20, received_on: "2026-10-10",
        search_due_at: "2026-10-15T21:59:59Z", search: { tone: "overdue", daysOverdue: 3 }, driverName: "", no_prior_complaint: true,
        prior_signature: false, company_eur: null, driver_eur: null, fault_level: null,
      },
    ]);
    const r = await executeReadTool("list_warenschaden", {}, ORG);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ws.getWarenschadenList).toHaveBeenCalledWith(ORG, expect.objectContaining({ strict: true }));
    const [b, a] = r.json as Row[];
    expect(a).toMatchObject({ parcel: "1", status: "lost", companyEur: 50, driverEur: 50, fault: "light", searchDue: "2026-10-06" });
    expect(b).toMatchObject({ parcel: "2", overdue: true, driver: null, noPriorComplaint: true });
    expect(b).not.toHaveProperty("companyEur");
  });
});
