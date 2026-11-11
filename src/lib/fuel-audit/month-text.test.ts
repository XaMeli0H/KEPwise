import { describe, expect, it } from "vitest";
import { closedEventText, lightJournalEvents, reopenReasonText, reopenedBefore, sortMonths, statusLabelKey, monthLabel } from "./month-text";
import { t, tFormat } from "@/lib/i18n/messages";
import type { MonthStatusKind } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

const v = (month: string, status: MonthStatusKind) => ({ month, status });
const ev = (over: Partial<FuelAuditMonthEvent>): FuelAuditMonthEvent => ({
  id: "e", organization_id: "o", month: "2026-07-01", kind: "reopened", half: null, vehicle_id: null,
  reason_code: "manual", reason: "", details: {}, actor_id: null, created_at: "2026-09-12T10:00:00Z", ...over,
});

describe("sortMonths", () => {
  it("действия выше идущего месяца, проверенные ниже, внутри групп новые выше", () => {
    const out = sortMonths([
      v("2026-08", "closed"), v("2026-10", "running"), v("2026-05", "in_work"),
      v("2026-07", "reopened"), v("2026-06", "closed"), v("2026-09", "ready"), v("2026-04", "waiting_invoice"),
    ]);
    expect(out.map((x) => x.month)).toEqual([
      "2026-09", "2026-07", "2026-05", "2026-04", "2026-10", "2026-08", "2026-06",
    ]);
  });
});

describe("reopenReasonText", () => {
  it("новый счёт называет номер документа", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "new_invoice", details: { doc_no: "RE-123" } }))).toContain("RE-123");
  });
  it("ручная причина — текст человека", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "manual", reason: "ошиблись в сумме" }))).toBe("ошиблись в сумме");
  });
  it("без события — общий текст", () => {
    expect(reopenReasonText("ru", null)).toBe(t("ru", "fuelReopenGeneric"));
  });
  it("у каждого системного кода свой текст, и он переведён", () => {
    const keys: Record<string, string> = {
      new_statement: "fuelReopenNewStatement", file_rolled_back: "fuelReopenFileRolledBack",
      invoice_total_changed: "fuelReopenInvoiceChanged", odometer_missing: "fuelReopenOdometer",
    };
    for (const [code, key] of Object.entries(keys)) {
      expect(reopenReasonText("ru", ev({ reason_code: code })), code).toBe(t("ru", key));
      expect(t("ru", key), key).not.toBe(key);
    }
  });
  it("новый счёт без номера — текст без номера", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "new_invoice" }))).toBe(t("ru", "fuelReopenNewInvoicePlain"));
  });
  it("общий системный код leftovers и неизвестный код — «появились новые данные»", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "leftovers", details: { count: 1 } }))).toBe(t("ru", "fuelReopenGeneric"));
    expect(reopenReasonText("ru", ev({ reason_code: "что-то новое" }))).toBe(t("ru", "fuelReopenGeneric"));
  });
  it("возврат решения: с причиной человека и без неё; ручное открытие без причины — общий текст", () => {
    expect(reopenReasonText("ru", ev({ reason_code: "verdict_returned", reason: "не та машина" })))
      .toBe(`${t("ru", "fuelReopenVerdictReturned")}: не та машина`);
    expect(reopenReasonText("ru", ev({ reason_code: "verdict_returned" }))).toBe(t("ru", "fuelReopenVerdictReturned"));
    expect(reopenReasonText("ru", ev({ reason_code: "manual" }))).toBe(t("ru", "fuelReopenGeneric"));
  });
  it("число жёстких находок попадает в текст", () => {
    expect(reopenReasonText("de", ev({ reason_code: "new_hard_findings", details: { count: 3 } }))).toContain("3");
  });
});

describe("слова", () => {
  it("у каждого статуса есть ключ, и он переведён", () => {
    for (const k of ["before_start", "running", "reopened", "closed", "empty", "waiting_invoice", "in_work", "ready"] as const) {
      expect(t("ru", statusLabelKey(k))).not.toBe(statusLabelKey(k));
    }
  });
  it("название месяца с годом", () => {
    expect(monthLabel("2026-09", "ru").toLowerCase()).toContain("сентябрь");
  });
});

describe("reopenedBefore", () => {
  const e = (month: string, kind: "closed" | "reopened", at: string) => ev({ month: `${month}-01`, kind, created_at: at });
  it("берёт месяцы старше границы, где последнее событие — «открыт снова», новые выше", () => {
    const events = [
      e("2026-01", "closed", "2026-02-05T10:00:00Z"), e("2026-01", "reopened", "2026-04-01T10:00:00Z"),
      e("2026-03", "closed", "2026-04-05T10:00:00Z"), e("2026-03", "reopened", "2026-06-01T10:00:00Z"),
      e("2026-02", "closed", "2026-03-05T10:00:00Z"), // закрыт и не открывали
      e("2026-04", "closed", "2026-05-05T10:00:00Z"), e("2026-04", "reopened", "2026-06-02T10:00:00Z"),
      e("2026-05", "closed", "2026-06-05T10:00:00Z"), e("2026-05", "reopened", "2026-07-01T10:00:00Z"), // не старше границы
      e("2026-06", "closed", "2026-07-05T10:00:00Z"), e("2026-06", "reopened", "2026-07-06T10:00:00Z"), e("2026-06", "closed", "2026-07-07T10:00:00Z"), // закрыт заново
    ];
    expect(reopenedBefore(events, "2026-05")).toEqual(["2026-04", "2026-03", "2026-01"]);
    expect(reopenedBefore(events, "2026-05", "2026-03")).toEqual(["2026-04", "2026-03"]);
  });
  it("пусто, когда событий нет", () => {
    expect(reopenedBefore([], "2026-05")).toEqual([]);
  });

  it("лёгкая выборка (только признак collected) решает так же, как полная", () => {
    const full = [
      ev({ month: "2026-02-01", kind: "closed", created_at: "2026-03-05T10:00:00Z", details: { summary: { v: 1 } } }),
      ev({ month: "2026-02-01", kind: "reopened", created_at: "2026-03-06T10:00:00Z" }),
      // Поздний сбор после открытия снова — не закрытие: месяц остаётся открытым снова.
      ev({ month: "2026-02-01", kind: "closed", created_at: "2026-03-07T10:00:00Z", details: { collected: true, summary: { v: 1 } } }),
      ev({ month: "2026-03-01", kind: "reopened", created_at: "2026-04-05T10:00:00Z" }),
      ev({ month: "2026-03-01", kind: "closed", created_at: "2026-04-06T10:00:00Z", details: { summary: { v: 1 } } }),
    ];
    const light = lightJournalEvents(full.map(({ details, ...e }) => ({ ...e, collected: (details as { collected?: unknown }).collected ?? null })));
    expect(light.every((e) => !("summary" in e.details))).toBe(true);
    expect(reopenedBefore(light, "2026-05")).toEqual(reopenedBefore(full, "2026-05"));
    expect(reopenedBefore(light, "2026-05")).toEqual(["2026-02"]);
    // Только честное `true`: строка «true» или null признаком не считаются.
    expect(lightJournalEvents([{ ...full[2], collected: "true" } as never])[0].details).toEqual({});
  });
});

describe("monthLabel — «Сентябрь 2026», без суффикса года", () => {
  const EXPECTED = {
    de: "September 2026",
    ru: "Сентябрь 2026",
    ro: "Septembrie 2026",
    en: "September 2026",
    tr: "Eylül 2026",
    pl: "Wrzesień 2026",
  } as const;
  for (const [loc, label] of Object.entries(EXPECTED)) {
    it(`${loc}: ${label}`, () => {
      expect(monthLabel("2026-09", loc as keyof typeof EXPECTED)).toBe(label);
    });
  }
  it("ru: ни «г.», ни второй заглавной буквы", () => {
    const ru = monthLabel("2026-09", "ru");
    expect(ru).not.toContain("г.");
    expect(ru.slice(1)).toBe(ru.slice(1).toLowerCase());
  });
});

describe("closedEventText: строка журнала у закрытия", () => {
  const closed = (over: Partial<FuelAuditMonthEvent> = {}) => ev({ kind: "closed", ...over });
  it("обычное закрытие — прежний заголовок, собранный итог — свой", () => {
    expect(closedEventText("ru", closed()).title).toBe(t("ru", "fuelJournalClosed"));
    expect(closedEventText("ru", closed({ details: { collected: true } })).title).toBe(t("ru", "fuelJournalSummaryCollected"));
    expect(closedEventText("ru", closed({ details: { collected: false } })).title).toBe(t("ru", "fuelJournalClosed"));
  });
  it("счётчики остаются, примечание идёт отдельной строкой под ними", () => {
    const line = closedEventText("ru", closed({ reason: "сверили с Hoyer", details: { excluded: 2 } }));
    expect(line.extra).toBe(`${tFormat("ru", "fuelJournalClosedExcluded", { n: "2" })}\nсверили с Hoyer`);
  });
  it("примечание без счётчиков — единственная строка", () => {
    expect(closedEventText("ru", closed({ reason: "ок", details: { collected: true } })).extra).toBe("ок");
  });
  it("пустое или из пробелов примечание строки не даёт", () => {
    expect(closedEventText("ru", closed({ reason: "" })).extra).toBeNull();
    expect(closedEventText("ru", closed({ reason: "   " })).extra).toBeNull();
  });
});
