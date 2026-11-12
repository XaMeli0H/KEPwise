// Письмо владельцам об итоге месяца — по поведению: кто получает, на каком языке, что уходит при
// сбоях PDF и почты, и что в демо писем нет совсем. Базу, почту, PDF и модель экрана подменяем.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: { message: string } | null };
const db = {
  members: { data: [], error: null } as Result,
  profiles: { data: [], error: null } as Result,
  org: { data: { name: "Spedition Müller", timezone: "Europe/Berlin" }, error: null } as Result,
  from: vi.fn(),
  orders: [] as unknown[][],
};

/** Цепочка PostgREST: любые фильтры возвращают её же, ожидание — ответ таблицы. */
function chain(result: () => Result) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "limit"]) c[m] = () => c;
  c.order = (...a: unknown[]) => { db.orders.push(a); return c; };
  c.maybeSingle = () => Promise.resolve(result());
  c.then = (ok: (r: Result) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, fail);
  return c;
}

const createAdminClient = vi.fn(() => ({
  from: (table: string) => {
    db.from(table);
    if (table === "organization_members") return chain(() => db.members);
    if (table === "profiles") return chain(() => db.profiles);
    if (table === "organizations") return chain(() => db.org);
    throw new Error(`unexpected table ${table}`);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));

const emailsByUserIds = vi.fn();
vi.mock("@/lib/auth/user-emails", () => ({ emailsByUserIds }));

const sendEmail = vi.fn();
vi.mock("@/lib/email/send", () => ({ sendEmail }));

const loadSummaryScreen = vi.fn();
vi.mock("./month-summary-server", () => ({ loadSummaryScreen }));

const renderMonthSummaryPdf = vi.fn();
vi.mock("./month-summary-pdf", () => ({ renderMonthSummaryPdf, summaryPdfFileName: (m: string) => `summary-${m}.pdf` }));

const actorNames = vi.fn();
vi.mock("./month-server", () => ({ actorNames }));

// Полный отчёт (блоки 8–9 PDF): находки месяца читаются один раз, данные отчёта — отдельным чтением.
const getFindings = vi.fn();
vi.mock("./findings-query", () => ({ getFindings }));
const loadSummaryReportInput = vi.fn();
vi.mock("./month-summary-report-server", () => ({ loadSummaryReportInput }));
const REPORT_INPUT = {
  findings: [], owners: new Map(), names: new Map(), events: [],
  directory: { employees: new Map(), plates: new Map(), cards: new Map() },
};

const { notifyOwners, sendSummaryMail } = await import("./month-summary-mail-server");
const { t } = await import("@/lib/i18n/messages");
const { REPORT_WAIT_MS } = await import("./month-summary-mail");

const ORG = "00000000-0000-4000-8000-000000000001";
const session = (o: { demo?: boolean; fullName?: string } = {}) => ({
  userId: "closer",
  email: "auditor@example.com",
  organization: { id: ORG, name: "Müller", timezone: "Europe/Berlin", is_demo: o.demo ?? false },
  company: { id: ORG, name: "Spedition Müller" },
  profile: { full_name: o.fullName ?? "Anna Weber" },
}) as never;

const SUMMARY = {
  v: 1, month: "2026-10",
  money: {
    spentNet: 1000, liveFills: 10, unpricedFills: 0, priceSource: "invoice", violationNet: 0, violationFills: 0,
    violationLiters: 0, violationUnpricedFills: 0, overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
  },
  counts: { violations: 0, peopleWithViolations: 0 },
  prevMonthHadSnapshot: false, people: [], outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
  fleet: { product: "diesel", median: null, estimated: false, groups: [] },
  data: { objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
  decisions: [],
} as never;
const VIEW = { month: "2026-10", input: { events: [] } } as never;
const CTX = { note: "", signedAt: "2026-11-02T22:30:00.000Z", collected: false };

const owner = (id: string) => ({ user_id: id, is_owner: true, is_active: true });

function modelOf(stamp: { signedBy: string | null; signedAt: string; note: string; collected: boolean }) {
  return { summary: SUMMARY, ...stamp, changedDecisions: 0, people: { shown: [], hidden: [] }, prevMissingNote: true, columns: [], fleetPrev: new Map(), companyWide: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.orders = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.members = { data: [owner("o1"), owner("o2")], error: null };
  db.profiles = { data: [{ id: "o1", locale: "de" }, { id: "o2", locale: "ru" }], error: null };
  db.org = { data: { name: "Spedition Müller", timezone: "Europe/Berlin" }, error: null };
  emailsByUserIds.mockResolvedValue(new Map([["o1", { email: "o1@example.com" }], ["o2", { email: "o2@example.com" }]]));
  sendEmail.mockResolvedValue(true);
  actorNames.mockResolvedValue(new Map());
  // Как настоящий загрузчик: ждёт общий промис находок в своей волне.
  loadSummaryScreen.mockImplementation(async (_s: unknown, _v: unknown, src: { stamp: Parameters<typeof modelOf>[0] }, findings?: Promise<unknown>) => {
    await findings;
    return modelOf(src.stamp);
  });
  renderMonthSummaryPdf.mockResolvedValue(Buffer.from("%PDF-1.4 test"));
  getFindings.mockResolvedValue([]);
  loadSummaryReportInput.mockResolvedValue(REPORT_INPUT);
});

describe("notifyOwners", () => {
  it("демо: skipped, ничего не читает, PDF не собирает и ничего не шлёт", async () => {
    await expect(notifyOwners(session({ demo: true }), VIEW, SUMMARY, CTX)).resolves.toBe("skipped");
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(emailsByUserIds).not.toHaveBeenCalled();
    expect(loadSummaryScreen).not.toHaveBeenCalled();
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("нет активных владельцев — skipped, писем нет", async () => {
    db.members = { data: [], error: null };
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("skipped");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
  });

  it("у владельцев нет адреса — skipped, PDF не собирается", async () => {
    emailsByUserIds.mockResolvedValue(new Map([["o1", { email: "  " }]]));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("skipped");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
  });

  it("два владельца с разными языками — два письма, у каждого свой язык и ОДИН адресат", async () => {
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(sendEmail).toHaveBeenCalledTimes(2);
    const byTo = new Map(sendEmail.mock.calls.map((c) => [c[0], c]));
    expect([...byTo.keys()].sort()).toEqual(["o1@example.com", "o2@example.com"]);
    for (const c of sendEmail.mock.calls) expect(typeof c[0]).toBe("string");
    expect(byTo.get("o1@example.com")?.[2]).toContain(t("de", "fuelSumMailOpen"));
    expect(byTo.get("o2@example.com")?.[2]).toContain(t("ru", "fuelSumMailOpen"));
    expect(byTo.get("o1@example.com")?.[2]).not.toContain(t("ru", "fuelSumMailOpen"));
    // PDF — один файл на всех, приложен к каждому письму.
    expect(renderMonthSummaryPdf).toHaveBeenCalledTimes(1);
    for (const c of sendEmail.mock.calls) expect(c[3]).toEqual([expect.objectContaining({ filename: "summary-2026-10.pdf" })]);
  });

  it("почта отказала всем — failed", async () => {
    sendEmail.mockResolvedValue(false);
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("failed");
    // Исход рассылки — строкой в журнале: что, какой месяц, сколько писем из скольких, что с PDF.
    expect(console.error).toHaveBeenCalledWith("[fuel-month] summary mail:", "failed", "2026-10", "писем 0 из 2", expect.any(String));
  });

  it("одно ушло, другое нет (или бросило) — sent", async () => {
    sendEmail.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("smtp down"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(console.error).toHaveBeenCalledWith(expect.any(String), "owner", expect.any(String), "smtp down");
    expect(console.info).toHaveBeenCalledWith("[fuel-month] summary mail:", "sent", "2026-10", "писем 1 из 2", expect.any(String));
  });

  it("удачная рассылка тоже оставляет строку в журнале (12.11: по журналу нельзя было сказать, ушло ли письмо)", async () => {
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(console.info).toHaveBeenCalledWith("[fuel-month] summary mail:", "sent", "2026-10", "писем 2 из 2", "PDF полный");
  });

  it("строка исхода называет, что с PDF: без замечаний и без PDF вовсе", async () => {
    loadSummaryReportInput.mockRejectedValue(new Error("journal read failed"));
    await notifyOwners(session(), VIEW, SUMMARY, CTX);
    expect(console.info).toHaveBeenCalledWith("[fuel-month] summary mail:", "sent", "2026-10", "писем 2 из 2", "PDF без замечаний");
    renderMonthSummaryPdf.mockRejectedValue(new Error("font missing"));
    await notifyOwners(session(), VIEW, SUMMARY, CTX);
    expect(console.info).toHaveBeenCalledWith("[fuel-month] summary mail:", "sent", "2026-10", "писем 2 из 2", "без PDF");
  });

  it("PDF не собрался — письма уходят без вложения", async () => {
    renderMonthSummaryPdf.mockRejectedValue(new Error("font missing"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(sendEmail).toHaveBeenCalledTimes(2);
    for (const c of sendEmail.mock.calls) expect(c[3]).toBeUndefined();
  });

  it("модель экрана не прочиталась — промис отклоняется (действие превращает это в failed)", async () => {
    loadSummaryScreen.mockRejectedValue(new Error("read failed"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).rejects.toThrow("read failed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("подпись: имя из команды; нет — имя, поставленное базой в событие; нет — имя профиля", async () => {
    actorNames.mockResolvedValue(new Map([["closer", "Team Name"]]));
    await notifyOwners(session(), VIEW, SUMMARY, { ...CTX, eventDetails: { actor_name: "Stamped Name" } });
    expect(loadSummaryScreen.mock.calls[0][2].stamp.signedBy).toBe("Team Name");

    actorNames.mockResolvedValue(new Map());
    await notifyOwners(session(), VIEW, SUMMARY, { ...CTX, eventDetails: { actor_name: "Stamped Name" } });
    expect(loadSummaryScreen.mock.calls[1][2].stamp.signedBy).toBe("Stamped Name");

    await notifyOwners(session({ fullName: "Profile Name" }), VIEW, SUMMARY, CTX);
    expect(loadSummaryScreen.mock.calls[2][2].stamp.signedBy).toBe("Profile Name");
    // Момент подписи — тот, что передало действие (created_at записанной строки).
    expect(loadSummaryScreen.mock.calls[2][2].stamp.signedAt).toBe(CTX.signedAt);
  });

  it("полный отчёт прочитан и PDF собран: в PDF блоки 8–9, в каждом письме строка о полном отчёте на языке владельца", async () => {
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    // Находки читаются один раз — и для итога, и для отчёта.
    expect(getFindings).toHaveBeenCalledTimes(1);
    await expect(loadSummaryScreen.mock.calls[0][3]).resolves.toEqual([]);
    expect(loadSummaryReportInput.mock.calls[0][2]).toEqual([]);
    expect(renderMonthSummaryPdf.mock.calls[0][0].report).toEqual(expect.objectContaining({ printed: 0, journal: [] }));
    const byTo = new Map(sendEmail.mock.calls.map((c) => [c[0], c]));
    expect(byTo.get("o1@example.com")?.[2]).toContain(t("de", "fuelSumMailFullReport"));
    expect(byTo.get("o2@example.com")?.[2]).toContain(t("ru", "fuelSumMailFullReport"));
  });

  it("замечания или журнал не прочитались: PDF без блоков 8–9 (report: null) уходит, строки о полном отчёте нет", async () => {
    loadSummaryReportInput.mockRejectedValue(new Error("journal read failed"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(renderMonthSummaryPdf.mock.calls[0][0].report).toBeNull();
    for (const c of sendEmail.mock.calls) {
      expect(c[3]).toEqual([expect.objectContaining({ filename: "summary-2026-10.pdf" })]);
      expect(c[2]).not.toContain(t("de", "fuelSumMailFullReport"));
      expect(c[2]).not.toContain(t("ru", "fuelSumMailFullReport"));
    }
    expect(console.error).toHaveBeenCalledWith("[fuel-month] summary report:", "journal read failed");
  });

  it("отчёт прочитан, но PDF не собрался: письма без вложения и без строки о полном отчёте", async () => {
    renderMonthSummaryPdf.mockRejectedValue(new Error("font missing"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    for (const c of sendEmail.mock.calls) {
      expect(c[3]).toBeUndefined();
      expect(c[2]).not.toContain(t("de", "fuelSumMailFullReport"));
      expect(c[2]).not.toContain(t("ru", "fuelSumMailFullReport"));
    }
  });

  it("находки месяца не прочитались — промис отклоняется, как при сбое модели экрана", async () => {
    getFindings.mockRejectedValue(new Error("findings failed"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).rejects.toThrow("findings failed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("полный PDF не собрался, итог без блоков 8–9 собрался: вложение есть, строки о полном отчёте нет", async () => {
    renderMonthSummaryPdf.mockRejectedValueOnce(new Error("layout")).mockResolvedValueOnce(Buffer.from("%PDF-1.4 short"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(renderMonthSummaryPdf).toHaveBeenCalledTimes(2);
    expect(renderMonthSummaryPdf.mock.calls[0][0].report).not.toBeNull();
    expect(renderMonthSummaryPdf.mock.calls[1][0].report).toBeNull();
    for (const c of sendEmail.mock.calls) {
      expect(c[3]).toEqual([expect.objectContaining({ filename: "summary-2026-10.pdf", content: Buffer.from("%PDF-1.4 short").toString("base64") })]);
      expect(c[2]).not.toContain(t("de", "fuelSumMailFullReport"));
      expect(c[2]).not.toContain(t("ru", "fuelSumMailFullReport"));
    }
  });

  it("обе сборки PDF не удались: письма без вложения; полный — одна попытка, короткий — одна", async () => {
    renderMonthSummaryPdf.mockRejectedValue(new Error("font missing"));
    await expect(notifyOwners(session(), VIEW, SUMMARY, CTX)).resolves.toBe("sent");
    expect(renderMonthSummaryPdf).toHaveBeenCalledTimes(2);
    for (const c of sendEmail.mock.calls) expect(c[3]).toBeUndefined();
  });

  it("полный отчёт читается дольше своего срока: письмо не ждёт его, PDF без блоков 8–9, строки нет", async () => {
    vi.useFakeTimers();
    try {
      loadSummaryReportInput.mockReturnValue(new Promise(() => {}));
      const done = notifyOwners(session(), VIEW, SUMMARY, CTX);
      await vi.advanceTimersByTimeAsync(REPORT_WAIT_MS + 10);
      await expect(done).resolves.toBe("sent");
      expect(renderMonthSummaryPdf.mock.calls[0][0].report).toBeNull();
      for (const c of sendEmail.mock.calls) expect(c[2]).not.toContain(t("de", "fuelSumMailFullReport"));
      expect(console.error).toHaveBeenCalledWith("[fuel-month] summary report: timeout", "2026-10");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sendSummaryMail — повторная отправка", () => {
  const RESEND = {
    ...CTX, eventDetails: { actor_name: "Stamped Name" }, signer: { actorId: "closer-2" },
    eventsBefore: [], asOf: "2026-11-12T09:00:00.000Z", fullReportRequired: true,
  };

  it("без необязательных полей — как notifyOwners; возвращает число ушедших и общее", async () => {
    sendEmail.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(sendSummaryMail(session(), VIEW, SUMMARY, CTX)).resolves.toEqual({ outcome: "sent", delivered: 1, total: 2 });
    db.members = { data: [], error: null };
    await expect(sendSummaryMail(session(), VIEW, SUMMARY, CTX)).resolves.toEqual({ outcome: "skipped", delivered: 0, total: 0 });
  });

  it("владельцы читаются по порядку: дата добавления, затем user_id", async () => {
    await sendSummaryMail(session(), VIEW, SUMMARY, CTX);
    expect(db.orders).toEqual([["created_at"], ["user_id"]]);
  });

  it("подписывает закрывший: имя по его id, запасного имени нажавшего нет", async () => {
    actorNames.mockResolvedValue(new Map([["closer-2", "Closer Name"]]));
    await sendSummaryMail(session({ fullName: "Presser" }), VIEW, SUMMARY, RESEND);
    expect(actorNames).toHaveBeenCalledWith(ORG, ["closer-2"]);
    expect(loadSummaryScreen.mock.calls[0][2].stamp.signedBy).toBe("Closer Name");

    actorNames.mockResolvedValue(new Map());
    await sendSummaryMail(session({ fullName: "Presser" }), VIEW, SUMMARY, RESEND);
    expect(loadSummaryScreen.mock.calls[1][2].stamp.signedBy).toBe("Stamped Name");

    await sendSummaryMail(session({ fullName: "Presser" }), VIEW, SUMMARY, { ...RESEND, eventDetails: {}, signer: { actorId: null } });
    expect(actorNames).toHaveBeenLastCalledWith(ORG, []);
    expect(loadSummaryScreen.mock.calls[2][2].stamp.signedBy).toBeNull();
  });

  it("вид письма — по событиям ДО закрытия, момент решений — asOf в PDF", async () => {
    const view = { month: "2026-10", input: { events: [{ kind: "closed", created_at: "2026-11-02T10:00:00Z", reason: "", reason_code: "manual", details: { summary: SUMMARY } }] } } as never;
    await sendSummaryMail(session(), view, SUMMARY, RESEND);
    // Журнал вида содержит прежнее закрытие, но «до закрытия» пусто — это первое письмо, не «Итог обновлён».
    for (const c of sendEmail.mock.calls) expect(c[1]).not.toContain(t(c[0] === "o1@example.com" ? "de" : "ru", "fuelSumMailUpdatedPrefix"));
    // Для сравнения: с журналом вида (без `eventsBefore`) то же письмо назвало бы себя обновлением.
    sendEmail.mockClear();
    await sendSummaryMail(session(), view, SUMMARY, { ...RESEND, eventsBefore: undefined });
    expect(sendEmail.mock.calls[0][1]).toContain(t("de", "fuelSumMailUpdatedPrefix"));
    expect(renderMonthSummaryPdf.mock.calls[0][0].asOf).toBe("2026-11-12T09:00:00.000Z");
  });

  it("полный отчёт обязателен: ждёт его без короткого срока", async () => {
    vi.useFakeTimers();
    try {
      let release: (v: unknown) => void = () => {};
      loadSummaryReportInput.mockReturnValue(new Promise((r) => { release = r; }));
      const done = sendSummaryMail(session(), VIEW, SUMMARY, RESEND);
      await vi.advanceTimersByTimeAsync(REPORT_WAIT_MS + 1000);
      expect(sendEmail).not.toHaveBeenCalled();
      release(REPORT_INPUT);
      await expect(done).resolves.toMatchObject({ outcome: "sent", delivered: 2, total: 2 });
      expect(renderMonthSummaryPdf.mock.calls[0][0].report).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("отчёт не прочитался — исключение, письма нет", async () => {
    loadSummaryReportInput.mockRejectedValue(new Error("journal read failed"));
    await expect(sendSummaryMail(session(), VIEW, SUMMARY, RESEND)).rejects.toThrow("full report unavailable");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("полный PDF не собрался — исключение, короткого PDF и писем нет", async () => {
    renderMonthSummaryPdf.mockRejectedValue(new Error("layout"));
    await expect(sendSummaryMail(session(), VIEW, SUMMARY, RESEND)).rejects.toThrow("layout");
    expect(renderMonthSummaryPdf).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
