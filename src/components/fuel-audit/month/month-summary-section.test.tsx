// Блок «Итог месяца» на странице месяца: сбой чтения не роняет страницу, а даёт одну строку.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const actorNames = vi.fn();
vi.mock("@/lib/fuel-audit/month-server", () => ({ actorNames }));
const loadSummaryScreen = vi.fn();
vi.mock("@/lib/fuel-audit/month-summary-server", () => ({ loadSummaryScreen }));
vi.mock("./summary-note-action", () => ({ SummaryNoteAction: () => null }));
vi.mock("./summary-mail-resend", () => ({ SummaryMailResend: () => null }));

const { MonthSummarySection } = await import("./month-summary-section");
const { MonthSummary, SummaryNote } = await import("./month-summary");
const { SummaryMailResend } = await import("./summary-mail-resend");
const { t } = await import("@/lib/i18n/messages");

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
};
const VIEW = {
  month: "2026-10", status: "closed",
  input: { events: [{ id: "e1", kind: "closed", actor_id: "u1", created_at: "2026-11-02T10:00:00Z", reason: "", reason_code: "manual", details: { summary: SUMMARY, actor_name: "Stamped" } }] },
};
const props = () => ({
  session: { organization: { id: "org" } } as never, view: VIEW as never, locale: "ru" as const, tz: "Europe/Berlin",
  canEdit: true, steps: { binding: 2, findings: 4 }, findings: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  actorNames.mockResolvedValue(new Map());
  loadSummaryScreen.mockImplementation(async (_s: unknown, _v: unknown, src: { summary: unknown; stamp: object }) => ({ summary: src.summary, ...src.stamp }));
});

describe("MonthSummarySection", () => {
  it("модель прочиталась — блок; подпись — имя из события, если в команде его нет", async () => {
    const el = (await MonthSummarySection(props())) as ReactElement<{ model: { signedBy: string | null } }>;
    expect(isValidElement(el) && el.type).toBe(MonthSummary);
    expect(el.props.model.signedBy).toBe("Stamped");
    // Обе загрузки стартуют одной волной: имя закрывшего не ждёт модель и наоборот.
    expect(actorNames).toHaveBeenCalledTimes(1);
    expect(loadSummaryScreen).toHaveBeenCalledTimes(1);
  });

  it("строка «Письмо владельцам» — только с canResendMail и только под блоком итога", async () => {
    const without = (await MonthSummarySection(props())) as ReactElement;
    expect(without.type).toBe(MonthSummary);
    const el = (await MonthSummarySection({ ...props(), canResendMail: true })) as ReactElement<{ children: ReactElement[] }>;
    const [block, row] = el.props.children;
    expect(block.type).toBe(MonthSummary);
    expect((row.props as { children: ReactElement }).children.type).toBe(SummaryMailResend);
    expect(((row.props as { children: ReactElement }).children.props as { month: string }).month).toBe("2026-10");
    // Нет итога (открыт снова) — строки нет, как бы ни было право.
    const reopened = { ...VIEW, status: "reopened", input: { events: [...VIEW.input.events, { id: "e2", kind: "reopened", actor_id: "u1", created_at: "2026-11-03T10:00:00Z", reason: "x", reason_code: "manual", details: {} }] } };
    const note = (await MonthSummarySection({ ...props(), view: reopened as never, canResendMail: true })) as ReactElement;
    expect(note.type).toBe(SummaryNote);
  });

  it("модель не прочиталась — одна нейтральная строка вместо блока и строка в логе", async () => {
    loadSummaryScreen.mockRejectedValue(new Error("db down"));
    const el = (await MonthSummarySection(props())) as ReactElement<{ children: string }>;
    expect(el.type).toBe(SummaryNote);
    expect(el.props.children).toBe(t("ru", "fuelSumLoadFailed"));
    expect(console.error).toHaveBeenCalledWith("[fuel-month] summary block:", "2026-10", "db down");
  });

  it("имена не прочитались — та же строка, страница не падает", async () => {
    actorNames.mockRejectedValue(new Error("names"));
    const el = (await MonthSummarySection(props())) as ReactElement<{ children: string }>;
    expect(el.type).toBe(SummaryNote);
    expect(el.props.children).toBe(t("ru", "fuelSumLoadFailed"));
  });
});
