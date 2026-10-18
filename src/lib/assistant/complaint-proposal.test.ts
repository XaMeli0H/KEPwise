// Жалобы в ассистенте (финальное ревью 14.10, пп. 4, 5, 9): водитель и люди — через функции
// базы для claims (258), а не таблицы employees/tours; фото бумаги отдаёт в запись все поля
// (как пакетный экран); смена статуса находит жалобу по основе посылки, неоднозначность — отказ.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
const readTables: string[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      readTables.push(table);
      const filters: [string, string, unknown][] = [];
      const self: Record<string, unknown> = {};
      for (const m of ["select", "order", "range", "limit"]) self[m] = () => self;
      self.eq = (k: string, v: unknown) => (filters.push(["eq", k, v]), self);
      self.in = (k: string, v: unknown) => (filters.push(["in", k, v]), self);
      const rows = () =>
        (tables[table] ?? []).filter((r) =>
          filters.every(([op, k, v]) => (op === "eq" ? r[k] === v : (v as unknown[]).includes(r[k]))),
        );
      self.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
      self.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
      return self;
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async () => "head", fuelCompanyOrgIds: async () => ["head"] }));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));

const people = vi.hoisted(() => ({
  getComplaintPeople: vi.fn(),
  getComplaintPeopleNames: vi.fn(),
  resolveDriverServer: vi.fn(),
  getComplaintTours: vi.fn(),
}));
vi.mock("@/lib/complaints/people-server", () => people);

import { buildComplaintPhotoProposal, buildProposal } from "./execute";

const ORG = "org-1";
const TZ = "Europe/Berlin";
const chat = (input: Row) => buildProposal("propose_add_complaint", input, ORG, "ru", "2026-10-14", TZ);
const value = (p: { fields: { label: string; value: string }[] }, label: string) =>
  p.fields.find((f) => f.label === label)?.value;

beforeEach(() => {
  tables = {};
  readTables.length = 0;
  people.getComplaintPeople.mockReset().mockResolvedValue([
    { id: "e1", full_name: "Dora Driver", is_active: true, worked_on_date: true },
    { id: "e2", full_name: "Fritz Früher", is_active: false, worked_on_date: null },
  ]);
  people.getComplaintPeopleNames.mockReset().mockResolvedValue(new Map());
  people.resolveDriverServer.mockReset().mockResolvedValue({
    driverId: null,
    source: null,
    needsCheck: false,
    candidates: [],
    together: false,
  });
});

const BASE = { parcelNumber: "481529158714", occurredOn: "2026-10-10", kind: "damage", description: "Karton nass", value: 12 };

describe("propose_add_complaint (чат)", () => {
  it("водитель, названный человеком, — из людей для жалоб, источник «вручную»; employees не читаются", async () => {
    const r = await chat({ ...BASE, driver: "dora" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload).toMatchObject({ driverId: "e1", driverSource: "manual" });
    expect(readTables).not.toContain("employees");
    expect(readTables).not.toContain("tours");
    expect(people.resolveDriverServer).not.toHaveBeenCalled();
  });

  it("водитель не назван — определение по туру, источник и «проверить» из определения; тур без «(новый)»", async () => {
    people.resolveDriverServer.mockResolvedValue({
      driverId: "e2",
      source: "regular_current",
      needsCheck: true,
      candidates: [{ employeeId: "e2", fullName: "Fritz Früher", reason: "regular_current", absent: false, inactive: true }],
      together: false,
    });
    const r = await chat({ ...BASE, tourNumber: "6500" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(people.resolveDriverServer).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ receivedOn: "2026-10-10", tourNumbers: ["6500"], deliveredAt: null }),
      TZ,
    );
    expect(r.proposal.payload).toMatchObject({ driverId: "e2", driverSource: "regular_current", clientTourNo: "6500" });
    expect(r.proposal.payload.driverSource).not.toBe("manual");
    const tour = r.proposal.fields.find((f) => f.value.startsWith("6500"));
    expect(tour?.value).toBe("6500");
    expect(r.proposal.fields.some((f) => f.value.includes("Fritz Früher") && f.value.includes("проверить"))).toBe(true);
  });
});

describe("buildComplaintPhotoProposal (фото бумаги в чате)", () => {
  const extraction = {
    parcelNumber: "481529158714",
    clientTaskNo: "TSK DE2000 0204344",
    clientTaskStatus: "Offen",
    carrierCategory: "Zustellung",
    carrierReason: "Paket an falscher Adresse zugestellt",
    dueAt: "2026-10-16T12:00",
    deliveredAt: "2026-10-08T14:30",
    deliveredInfo: "Garage",
    deliveryAddress: "Hauptstr. 1",
    tourNumber: "6500",
    clientVehicleNo: "6501",
    driver: "N/A",
    clientFlags: { warning: true },
    infoRaw: "Kunde sagt …",
    handwrittenNote: "bitte prüfen",
    taskEvents: [{ at: "07.10.2026 08:53" }],
    parcelEvents: [{ at: "08.10.2026 14:30" }],
    description: "Paket nicht erhalten",
  };

  it("в запись уходят все поля бумаги — те же, что у пакетного экрана", async () => {
    // «Получено» — сегодня по часам фирмы; без закреплённых часов тест краснел с полуночи
    // следующего дня после написания (15.10).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-14T10:00:00Z"));
    const r = await buildComplaintPhotoProposal(extraction, ORG, "ru", TZ).finally(() => vi.useRealTimers());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload).toMatchObject({
      parcelNumber: "481529158714",
      clientTaskNo: "TSK DE2000 0204344",
      clientTaskStatus: "Offen",
      carrierCategory: "Zustellung",
      carrierReason: "Paket an falscher Adresse zugestellt",
      documentDueAt: "2026-10-16T12:00",
      deliveredAt: "2026-10-08T14:30",
      deliveredInfo: "Garage",
      deliveryAddress: "Hauptstr. 1",
      clientTourNo: "6500",
      clientVehicleNo: "6501",
      clientDriverName: "N/A",
      clientFlags: { warning: true },
      infoRaw: "Kunde sagt …",
      handwrittenNote: "bitte prüfen",
      taskEvents: [{ at: "07.10.2026 08:53" }],
      parcelEvents: [{ at: "08.10.2026 14:30" }],
      kind: "wrong_delivery",
    });
    // Водителя ищем по дню доставки и обоим номерам GLS; имя с бумаги — только подсказка.
    expect(people.resolveDriverServer).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({
        deliveredAt: "2026-10-08T12:30:00.000Z",
        receivedOn: "2026-10-14",
        tourNumbers: ["6500", "6501"],
        clientName: "N/A",
      }),
      TZ,
    );
  });

  it("та же задача заказчика уже есть — предупреждение и ссылка ещё до записи", async () => {
    tables.complaints = [{ id: "c-old", organization_id: ORG, client_task_key: "TSKDE20000204344" }];
    const r = await buildComplaintPhotoProposal(extraction, ORG, "ru", TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.link).toEqual({ href: "/complaints/c-old", label: expect.any(String) });
    expect(value(r.proposal, "Внимание") ?? r.proposal.fields.map((f) => f.value).join("|")).toContain("Эта задача уже есть");
  });
});

describe("propose_update_complaint_status: поиск жалобы", () => {
  const status = (parcelNumber: string) =>
    buildProposal("propose_update_complaint_status", { parcelNumber, status: "waiting_client" }, ORG, "ru");

  it("по основе посылки: из двух берётся незакрытая, номер задачи в карточке", async () => {
    tables.complaints = [
      { id: "old", organization_id: ORG, parcel_base: "48152915871", parcel_number: "48152915871", status: "resolved", occurred_on: "2026-09-01", client_task_no: null },
      { id: "new", organization_id: ORG, parcel_base: "48152915871", parcel_number: "481529158714", status: "open", occurred_on: "2026-10-01", client_task_no: "TSK 1" },
    ];
    const r = await status("48152915871 4");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload.id).toBe("new");
    expect(r.proposal.fields.some((f) => f.value === "TSK 1")).toBe(true);
  });

  it("старый синоним waiting_gls исполняется как waiting_client, а не invalid_payload", async () => {
    tables.complaints = [{ id: "c1", organization_id: ORG, parcel_base: "555", parcel_number: "555", status: "open", occurred_on: "2026-10-01", client_task_no: null }];
    const r = await buildProposal("propose_update_complaint_status", { parcelNumber: "555", status: "waiting_gls" }, ORG, "ru");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.payload.id).toBe("c1");
    expect(r.proposal.payload.action).toBe("answered");
    expect(JSON.stringify(r.proposal)).not.toContain("waiting_gls");
  });

  it("находит по дополнительной посылке", async () => {
    tables.complaints = [{ id: "c1", organization_id: ORG, parcel_base: "111", parcel_number: "111", status: "open", occurred_on: "2026-10-01", client_task_no: null }];
    tables.complaint_parcels = [{ complaint_id: "c1", organization_id: ORG, parcel_base: "222" }];
    const r = await status("222");
    expect(r.ok && r.proposal.payload.id).toBe("c1");
  });

  it("две незакрытые — неоднозначно, а не первая попавшаяся", async () => {
    tables.complaints = [
      { id: "a", organization_id: ORG, parcel_base: "333", parcel_number: "333", status: "open", occurred_on: "2026-10-01", client_task_no: "TSK A" },
      { id: "b", organization_id: ORG, parcel_base: "333", parcel_number: "333", status: "open", occurred_on: "2026-10-02", client_task_no: "TSK B" },
    ];
    const r = await status("333");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/^complaint_ambiguous: .*TSK A.*TSK B/);
  });
});
