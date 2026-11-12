// Выгрузка передач машин: то же право, что у экрана; «Все локации» — отказ; читатель не
// «user» — отказ; недочитанный журнал — 500; лишнее для PDF — отказ; пустой период — файл.
import { beforeEach, describe, expect, it, vi } from "vitest";

let fleetRight = true;
let pickScope = false;
const beginReportExport = vi.fn();
const loadVehicleHandoverJournal = vi.fn();
const sendSheets = vi.fn(async (...args: unknown[]) => new Response(String(args.length), { status: 200 }));
let sessionNull = false;

vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () =>
    sessionNull
      ? null
      : {
          userId: "u1",
          profile: { locale: "de" },
          organization: { id: "org1", name: "Depot", timezone: "Europe/Berlin" },
          depots: [{ id: "org1" }, { id: "org2" }],
        },
  hasModuleAccess: () => fleetRight,
}));
vi.mock("@/lib/auth/scope", () => ({ isPickScope: () => pickScope }));
vi.mock("@/lib/reports/export-db-server", () => ({ beginReportExport: (...a: unknown[]) => beginReportExport(...a) }));
vi.mock("@/lib/fleet/handover-journal-server", () => ({ loadVehicleHandoverJournal: (...a: unknown[]) => loadVehicleHandoverJournal(...a) }));
vi.mock("@/lib/export/send", () => ({
  sendSheets: (o: unknown) => sendSheets(o),
  withEmptyNote: (sheet: { rows: unknown[][]; headers: string[] }, note: string) =>
    sheet.rows.length ? sheet : { ...sheet, rows: [[note, ...Array(sheet.headers.length - 1).fill(null)]] },
}));
vi.mock("@/lib/export/file-name", () => ({ fileCompanyLabel: () => "KEP" }));

const { GET } = await import("./route");
const req = (q = "format=xlsx&p=custom&from=2026-10-01&to=2026-10-31") => new Request(`http://x/api/fleet/handovers/export?${q}`);

const event = (i: number) => ({
  id: `e${i}`, kind: "issued" as const, day: "2026-10-05", at: "2026-10-05T08:00:00Z", vehicleId: "v1",
  employeeId: "emp1", odometerKm: 1000, reason: "reassignment" as const, reasonNote: "", note: "", recordedBy: "u1",
});
const journal = (n: number, over: Record<string, unknown> = {}) => ({
  events: Array.from({ length: n }, (_, i) => event(i)),
  vehicles: new Map([["v1", "B-AA 1"]]),
  employees: new Map([["emp1", "Anna"]]),
  authors: new Map([["u1", "Chef"]]),
  odometerFixes: new Map(),
  reported: new Set(),
  archived: new Set(),
  starts: new Map(),
  incomplete: false,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  fleetRight = true;
  pickScope = false;
  sessionNull = false;
  beginReportExport.mockResolvedValue({ ok: true, orgId: "org1", orgIds: ["org1"], db: {}, reader: "user" });
  loadVehicleHandoverJournal.mockResolvedValue(journal(2));
});

describe("GET /api/fleet/handovers/export", () => {
  it("без сессии — 401", async () => {
    sessionNull = true;
    expect((await GET(req())).status).toBe(401);
  });

  it("без права «Автопарк» — 403, журнал выгрузки не пишется, читать нечего", async () => {
    fleetRight = false;
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(beginReportExport).not.toHaveBeenCalled();
    expect(loadVehicleHandoverJournal).not.toHaveBeenCalled();
  });

  it("«Все локации»: отказ с кодом «выбери локацию», файла нет", async () => {
    pickScope = true;
    const res = await GET(req());
    expect(res.status).toBe(409);
    expect(res.headers.get("x-error-code")).toBe("vhExpPickLocation");
    expect(loadVehicleHandoverJournal).not.toHaveBeenCalled();
    expect(sendSheets).not.toHaveBeenCalled();
  });

  it("читатель — сервисный ключ: 403, акты не читаются", async () => {
    beginReportExport.mockResolvedValue({ ok: true, orgId: "org1", orgIds: ["org1"], db: {}, reader: "service" });
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(loadVehicleHandoverJournal).not.toHaveBeenCalled();
    expect(sendSheets).not.toHaveBeenCalled();
  });

  it("отказ журнала выгрузки (503 и т. п.) отдаётся как есть", async () => {
    beginReportExport.mockResolvedValue({ ok: false, response: new Response("x", { status: 503 }) });
    expect((await GET(req())).status).toBe(503);
    expect(loadVehicleHandoverJournal).not.toHaveBeenCalled();
  });

  it("журнал не прочитался (null) или прочитан не целиком — 500 со своим текстом, файла нет", async () => {
    loadVehicleHandoverJournal.mockResolvedValue(null);
    let res = await GET(req());
    expect(res.status).toBe(500);
    expect(res.headers.get("x-error-code")).toBe("vhExpBuildFailed");
    loadVehicleHandoverJournal.mockResolvedValue(journal(2, { incomplete: true }));
    res = await GET(req());
    expect(res.status).toBe(500);
    expect(sendSheets).not.toHaveBeenCalled();
  });

  it("PDF больше 1 500 строк — отказ с кодом, 1 500 проходят, Excel того же размера выдаётся", async () => {
    loadVehicleHandoverJournal.mockResolvedValue(journal(1500));
    expect((await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"))).status).toBe(200);
    sendSheets.mockClear();
    loadVehicleHandoverJournal.mockResolvedValue(journal(1501));
    const pdf = await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"));
    expect(pdf.status).toBe(413);
    expect(pdf.headers.get("x-error-code")).toBe("vhExpTooMany");
    expect(sendSheets).not.toHaveBeenCalled();
    const xlsx = await GET(req());
    expect(xlsx.status).toBe(200);
    expect(sendSheets).toHaveBeenCalledTimes(1);
  });

  it("обычный запрос: читает как человек, с держателем на начало, период — из адреса; журнал пишет формат и даты", async () => {
    const res = await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31&locale=ru"));
    expect(res.status).toBe(200);
    expect(beginReportExport.mock.calls[0][1]).toMatchObject({
      module: "fleet",
      report: "fleet_handovers_export",
      details: { format: "pdf", from: "2026-10-01", to: "2026-10-31", documentLocale: "ru" },
    });
    expect(loadVehicleHandoverJournal.mock.calls[0][0]).toMatchObject({
      orgId: "org1",
      orgIds: ["org1", "org2"],
      period: { from: "2026-10-01", to: "2026-10-31" },
      withStart: true,
    });
    const sent = sendSheets.mock.calls[0][0] as { format: string; locale: string; pdfSheets: { groups: unknown[] }[]; file: { period: unknown } };
    expect(sent.format).toBe("pdf");
    expect(sent.locale).toBe("ru");
    expect(sent.pdfSheets[0].groups).toHaveLength(1);
    expect(sent.file.period).toEqual({ from: "2026-10-01", to: "2026-10-31", preset: "custom" });
  });

  it("пустой период: файл с одной строкой «передач не было», в PDF без блоков", async () => {
    loadVehicleHandoverJournal.mockResolvedValue(journal(0));
    const res = await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"));
    expect(res.status).toBe(200);
    const sent = sendSheets.mock.calls[0][0] as {
      sheets: { rows: unknown[][] }[];
      pdfSheets: { groups?: unknown[]; rows: unknown[][] }[];
    };
    expect(sent.pdfSheets[0].groups).toBeUndefined();
    expect(sent.pdfSheets[0].rows[0][0]).toBe("In diesem Zeitraum gab es keine Fahrzeugübergaben.");
    expect(sent.sheets).toHaveLength(1);
    expect(sent.sheets[0].rows[0][0]).toBe("In diesem Zeitraum gab es keine Fahrzeugübergaben.");
  });

  it("есть машины без передач: второй лист PDF и третий лист Excel; нет — ни того ни другого", async () => {
    const idle = [{ vehicleId: "z1", plate: "A-AA 1", archived: false, employeeId: null }];
    loadVehicleHandoverJournal.mockResolvedValue(journal(2, { idle }));
    await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"));
    await GET(req());
    type Sent = { sheets: { sheetName: string; rows: unknown[][] }[]; pdfSheets: { sheetName: string; rows: unknown[][] }[] };
    const [pdf, xlsx] = sendSheets.mock.calls.map((c) => c[0] as Sent);
    expect(pdf.pdfSheets.map((x) => x.sheetName)).toEqual(["Übergaben im Zeitraum", "Ohne Übergabe im Zeitraum"]);
    expect(pdf.pdfSheets[1].rows).toEqual([["A-AA 1", "Depot"]]);
    expect(xlsx.sheets).toHaveLength(3);
    expect(xlsx.sheets[2].sheetName).toBe("Ohne Übergabe im Zeitraum");
    sendSheets.mockClear();
    loadVehicleHandoverJournal.mockResolvedValue(journal(2));
    await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"));
    await GET(req());
    const [pdf2, xlsx2] = sendSheets.mock.calls.map((c) => c[0] as Sent);
    expect(pdf2.pdfSheets).toHaveLength(1);
    expect(xlsx2.sheets).toHaveLength(2);
  });

  it("пустой период со списком машин: строка «передач не было» в первом листе и список остаётся", async () => {
    loadVehicleHandoverJournal.mockResolvedValue(journal(0, { idle: [{ vehicleId: "z1", plate: "A-AA 1", archived: false, employeeId: null }] }));
    await GET(req("format=pdf&p=custom&from=2026-10-01&to=2026-10-31"));
    const sent = sendSheets.mock.calls[0][0] as { pdfSheets: { rows: unknown[][] }[] };
    expect(sent.pdfSheets).toHaveLength(2);
    expect(sent.pdfSheets[0].rows[0][0]).toBe("In diesem Zeitraum gab es keine Fahrzeugübergaben.");
  });
});
