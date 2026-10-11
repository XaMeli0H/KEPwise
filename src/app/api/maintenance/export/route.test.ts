// Выгрузка ремонтов: гард, данные и журнал — один охват (фирма). Нет права — 403 и ни одной
// записи «выгружено»; журнал фирмы, а не активного депо; ошибка чтения — 500, не пустой файл.
import { beforeEach, describe, expect, it, vi } from "vitest";

const recordReportExport = vi.fn();
const getCompanyRepairs = vi.fn();
const workshopPageRights = vi.fn();
const sendSheets = vi.fn(async () => new Response("file", { status: 200 }));

vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "de" },
    organization: { id: "depot-1", name: "Depot", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
  }),
  hasOrgContext: () => true,
}));
let reportsRight = false;
const reportOrgIdsForUser = vi.fn();
const readRepairsForOrgs = vi.fn();
vi.mock("@/lib/auth/report-access", () => ({ isObserverWithoutSupport: () => false, canExportReports: () => reportsRight }));
vi.mock("@/lib/auth/report-access-server", () => ({ reportOrgIdsForUser: (...a: unknown[]) => reportOrgIdsForUser(...a) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
vi.mock("@/lib/reports/repairs-export-server", () => ({ readRepairsForOrgs: (...a: unknown[]) => readRepairsForOrgs(...a) }));
vi.mock("@/lib/workshop/require-server", () => ({ workshopPageRights: (...a: unknown[]) => workshopPageRights(...a) }));
vi.mock("@/lib/maintenance/query", () => ({ getCompanyRepairs: (...a: unknown[]) => getCompanyRepairs(...a) }));
vi.mock("@/lib/reports/audit-server", () => ({ recordReportExport: (...a: unknown[]) => recordReportExport(...a) }));
vi.mock("@/lib/reports/export-db-server", () => ({ REPORT_AUDIT_FAILED: "errReportAuditFailed" }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/export/send", () => ({
  sendSheets: (...a: unknown[]) => sendSheets(...(a as [])),
  withEmptyNote: (x: unknown) => x,
}));
vi.mock("@/lib/export/file-name", () => ({ fileCompanyLabel: () => "KEP" }));

const { GET } = await import("./route");
const req = () => new Request("http://x/api/maintenance/export?format=xlsx");

beforeEach(() => {
  vi.clearAllMocks();
  reportsRight = false;
  recordReportExport.mockResolvedValue(true);
  readRepairsForOrgs.mockResolvedValue([]);
  getCompanyRepairs.mockResolvedValue([]);
});

describe("GET /api/maintenance/export", () => {
  it("под депо: читает и журналирует ФИРМУ, активная локация — в деталях", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: true, edit: false });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(getCompanyRepairs).toHaveBeenCalledWith("head-1");
    expect(getCompanyRepairs).toHaveBeenCalledWith("head-1", { stage: "cancelled" });
    expect(recordReportExport).toHaveBeenCalledTimes(1);
    expect(recordReportExport.mock.calls[0][1]).toMatchObject({
      organizationId: "head-1",
      entityId: "head-1",
      report: "maintenance_export",
      details: { scope: "company", activeOrganizationId: "depot-1", format: "xlsx" },
    });
  });

  it("основание «мастерская» записано в журнал, чтение сервисным читателем не идёт", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: true, edit: false });
    reportsRight = true; // оба права: приоритет у мастерской
    await GET(req());
    expect(readRepairsForOrgs).not.toHaveBeenCalled();
    expect(recordReportExport.mock.calls[0][1].details).toMatchObject({ basis: "workshop", reader: "user" });
  });

  it("только «Отчёты»: 200, ремонты — только по его организациям, журнал по каждой, основание reports", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: false, edit: false });
    reportsRight = true;
    reportOrgIdsForUser.mockResolvedValue(["depot-1", "depot-2"]);
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(getCompanyRepairs).not.toHaveBeenCalled();
    expect(readRepairsForOrgs).toHaveBeenCalledWith({ admin: true }, ["depot-1", "depot-2"]);
    const events = recordReportExport.mock.calls[0][1];
    expect(events.map((e: { organizationId: string }) => e.organizationId)).toEqual(["depot-1", "depot-2"]);
    expect(events[0].details).toMatchObject({
      basis: "reports", scope: "organizations", organizationIds: ["depot-1", "depot-2"], reader: "service",
    });
  });

  it("«Отчёты» без единой организации в охвате: 403 с кодом, записи нет", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: false, edit: false });
    reportsRight = true;
    reportOrgIdsForUser.mockResolvedValue([]);
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("rptErrNoRight");
    expect(readRepairsForOrgs).not.toHaveBeenCalled();
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("ни того ни другого: 403 с кодом, чтения нет, записи «выгружено» нет", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: false, edit: false });
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("rptErrNoRepairsRight");
    expect(readRepairsForOrgs).not.toHaveBeenCalled();
    expect(getCompanyRepairs).not.toHaveBeenCalled();
    expect(recordReportExport).not.toHaveBeenCalled();
    expect(sendSheets).not.toHaveBeenCalled();
  });

  it("ошибка чтения: 500 и без записи, а не пустой файл", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: true, edit: false });
    getCompanyRepairs.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req());
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(recordReportExport).not.toHaveBeenCalled();
    expect(sendSheets).not.toHaveBeenCalled();
  });

  it("журнал не записан: 503, файла нет", async () => {
    workshopPageRights.mockResolvedValue({ companyId: "head-1", view: true, edit: false });
    recordReportExport.mockResolvedValue(false);
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect(sendSheets).not.toHaveBeenCalled();
  });
});
