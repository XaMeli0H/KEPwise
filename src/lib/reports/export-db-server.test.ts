// Порядок общего входа выгрузок: гард → журнал → читатель. Отказ гарда не пишет
// журнал; незаписанный журнал не отдаёт клиента чтения (fail-closed, спек § 9).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const chooseExportReader = vi.fn();
const recordReportExport = vi.fn();
const trackAction = vi.fn();
const userDb = { kind: "user-db" };
const serviceDb = { kind: "service-db" };

vi.mock("@/lib/auth/report-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/report-access")>()),
  chooseExportReader: (...a: unknown[]) => chooseExportReader(...a),
}));
vi.mock("@/lib/reports/audit-server", () => ({ recordReportExport: (...a: unknown[]) => recordReportExport(...a) }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: (...a: unknown[]) => trackAction(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userDb }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => serviceDb }));

const { beginReportExport, REPORT_AUDIT_FAILED } = await import("./export-db-server");

const session = {
  userId: "u1",
  profile: { locale: "ru" },
  organization: { id: "org-1", name: "Firma" },
  isPlatformAdmin: false,
  scope: { all: false, eligible: false },
} as unknown as SessionContext;

const opts = { module: "fuel", report: "fuel_export", details: { format: "xlsx" } };

beforeEach(() => {
  chooseExportReader.mockReset();
  recordReportExport.mockReset();
  trackAction.mockReset();
});

describe("beginReportExport", () => {
  it("гард отказал — 403, журнал не пишется, статистика тоже", async () => {
    chooseExportReader.mockReturnValue("forbidden");
    const r = await beginReportExport(session, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(recordReportExport).not.toHaveBeenCalled();
    expect(trackAction).not.toHaveBeenCalled();
  });

  it("журнал не записался — 503 с кодом, клиента чтения нет", async () => {
    chooseExportReader.mockReturnValue("service");
    recordReportExport.mockResolvedValue(false);
    const r = await beginReportExport(session, opts);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty("db");
    expect(r).not.toHaveProperty("reader");
    if (!r.ok) {
      expect(r.response.status).toBe(503);
      expect(r.response.headers.get("x-error-code")).toBe(REPORT_AUDIT_FAILED);
      expect(await r.response.text()).not.toBe(REPORT_AUDIT_FAILED); // текст словами, не код
    }
    expect(trackAction).not.toHaveBeenCalled();
  });

  it("наблюдатель без сессии поддержки — 403 с причиной rptSupportOnly, журнал не пишется (/qa 02.10)", async () => {
    const observer = { ...session, isPlatformAdmin: true, observerMode: true, supportMode: false } as SessionContext;
    const r = await beginReportExport(observer, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect(r.response.headers.get("x-error-code")).toBe("rptSupportOnly");
    }
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("сессия без организации — 403 до гарда", async () => {
    const r = await beginReportExport({ ...session, organization: null } as SessionContext, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(chooseExportReader).not.toHaveBeenCalled();
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("журнал записан — читатель отдан после записи, с организацией гарда", async () => {
    const order: string[] = [];
    chooseExportReader.mockImplementation(() => (order.push("guard"), "service"));
    recordReportExport.mockImplementation(async () => (order.push("audit"), true));
    trackAction.mockImplementation(async () => void order.push("track"));
    const r = await beginReportExport(session, opts);
    expect(r).toEqual({ ok: true, orgId: "org-1", db: serviceDb, reader: "service" });
    expect(order).toEqual(["guard", "audit", "track"]);
    expect(recordReportExport).toHaveBeenCalledWith(session, {
      organizationId: "org-1",
      entityType: "organization",
      entityId: "org-1",
      report: "fuel_export",
      details: { reader: "service", locale: "ru", format: "xlsx" },
    });
    expect(trackAction).toHaveBeenCalledWith(session, "reportExported", "ok");
  });

  it("право модуля — обычный клиент (RLS)", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const r = await beginReportExport(session, opts);
    expect(r).toEqual({ ok: true, orgId: "org-1", db: userDb, reader: "user" });
  });
});
