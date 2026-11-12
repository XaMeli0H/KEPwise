// @vitest-environment node
// PDF итога месяца: что именно печатается. Текст из сжатого PDF не прочитать, поэтому `Text`
// подменён обёрткой, которая записывает свои строки и рисует настоящий `Text` дальше.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t, tFormat } from "@/lib/i18n/messages";

const printed: string[] = [];
/** Стили печатаемых строк и блоков (JSON): по ним видно тон плиток. */
const styledText: { text: string; style: string }[] = [];
const viewStyles: string[] = [];

vi.mock("@react-pdf/renderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@react-pdf/renderer")>();
  const flat = (c: unknown): string => (Array.isArray(c) ? c.map(flat).join("") : typeof c === "string" || typeof c === "number" ? String(c) : "");
  const Text = (props: React.PropsWithChildren<import("@react-pdf/renderer").TextProps>) => {
    printed.push(flat(props.children));
    styledText.push({ text: flat(props.children), style: JSON.stringify(props.style ?? {}) });
    return React.createElement(actual.Text, props);
  };
  const View = (props: React.PropsWithChildren<import("@react-pdf/renderer").ViewProps>) => {
    viewStyles.push(JSON.stringify(props.style ?? {}));
    return React.createElement(actual.View, props);
  };
  return { ...actual, Text, View };
});

const { renderMonthSummaryPdf } = await import("./month-summary-pdf");
const { pdfInput, person, pageCount, finding, monthEvent, reportOf, uid } = await import("./month-summary-pdf.fixtures");
const { formatDateTime } = await import("@/lib/i18n/datetime");

beforeEach(() => { printed.length = 0; styledText.length = 0; viewStyles.length = 0; });

describe("PDF итога: печатаемый текст", () => {
  it("«≈» не печатается нигде: ни в словах словаря, ни в примечании, ни в комментариях и именах", async () => {
    // Комментарии с 12.11 печатаются у замечаний (блок 8), а не в «С кем говорить».
    await renderMonthSummaryPdf(pdfInput({
      locale: "ru", note: "Расход ≈ 12 л сверх нормы", estimateEur: 18.75, overLiters: 20, fleetEstimated: true,
      people: [person({ title: "Иван ≈ Петров" })],
      report: reportOf({ findings: [
        finding({ id: uid(1, "f"), status: "ok", note: "≈ две заправки" }),
        // Фраза перерасхода с оценочным расходом несёт «≈» из словаря.
        finding({ id: uid(2, "f"), rule: "N", subject_kind: "vehicle_period", transaction_id: null, card_id: null, status: "violation",
          details: { km: 1229.5, norm: 10.8, limit: 152.7, liters: 157.1, product: "diesel", estimated: 1, consumption: 12.8, theoretical: 132.8, tolerancePercent: 15 } }),
      ] }),
    }));
    const all = printed.join("\n");
    expect(all).toContain("Расход ~ 12 л сверх нормы");
    expect(all).toContain("Иван ~ Петров");
    expect(all).toContain("~ две заправки");
    expect(all).toContain("~ 12,8");
    expect(all).not.toContain("≈");
  }, 60000);

  it("заправки нарушений без цены: «из них без цены: N» под суммой нарушений; нет — строки нет", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", violationUnpricedFills: 2 }));
    expect(printed).toContain(tFormat("ru", "fuelSumViolUnpriced", { n: "2" }));
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed.some((x) => x.startsWith(tFormat("ru", "fuelSumViolUnpriced", { n: "" }).trim()))).toBe(false);
  }, 60000);

  it("месяц без заправок: одна строка, ни денег, ни блока людей", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", liveFills: 0, violations: 0 }));
    expect(printed).toContain(t("ru", "fuelSumNoFills"));
    // Плитка денег с подсказкой «из чего сумма» не печатается (подпись «Потрачено» есть и в таблице месяцев).
    expect(printed.some((x) => x.startsWith(t("ru", "fuelSumSpentHint")))).toBe(false);
    expect(printed).not.toContain(t("ru", "fuelSumNoViol"));
    expect(printed).not.toContain(t("ru", "fuelSumPeopleTitle"));
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed).not.toContain(t("ru", "fuelSumNoFills"));
  }, 60000);

  it("расход парка без медианы: строка вместо прочерка и без подсказки про группы", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", median: null, noConsumption: 2 }));
    expect(printed).toContain(tFormat("ru", "fuelSumNoConsumption", { n: "2" }));
    expect(printed.some((x) => x.startsWith("Медиана группы"))).toBe(false);
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", median: null, noConsumption: 0 }));
    expect(printed).toContain(t("ru", "fuelSumFleetNoData"));
  }, 60000);

  it("срок возражения: по дню подписи в поясе фирмы — «до …» или «истёк …»", async () => {
    // Подпись 02.11 (в 23:30 по Берлину), срок 20.11 — не вышел.
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", objectionDeadline: "2026-11-20" }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjection", { date: "20.11.2026" }));
    printed.length = 0;
    // Подпись 21.11 — срок прошёл.
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", objectionDeadline: "2026-11-20", signedAt: "2026-11-21T10:00:00.000Z" }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjectionExpired", { date: "20.11.2026" }));
    expect(printed).not.toContain(tFormat("ru", "fuelSumObjection", { date: "20.11.2026" }));
  }, 60000);

  it("«на момент» (asOf): подпись «Решения на …» и срок возражения считаются от него, а не от подписи", async () => {
    // Закрыли 02.11, срок 10.11; файл скачан 15.11 — срок уже вышел, подпись несёт день скачивания.
    const asOf = "2026-11-15T09:00:00.000Z";
    const report = reportOf({ findings: [finding({ id: uid(1, "f"), status: "violation" })] });
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", signedAt: "2026-11-02T22:30:00.000Z", objectionDeadline: "2026-11-10", report, asOf }));
    expect(printed).toContain(tFormat("ru", "fuelRepAsOf", { date: formatDateTime(asOf, "Europe/Berlin", "ru") }));
    expect(printed).not.toContain(tFormat("ru", "fuelRepAsOf", { date: formatDateTime("2026-11-02T22:30:00.000Z", "Europe/Berlin", "ru") }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjectionExpired", { date: "10.11.2026" }));
    expect(printed).not.toContain(tFormat("ru", "fuelSumObjection", { date: "10.11.2026" }));
    // Без asOf (письмо) — как раньше: от дня подписи, срок не вышел.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", signedAt: "2026-11-02T22:30:00.000Z", objectionDeadline: "2026-11-10", report }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjection", { date: "10.11.2026" }));
    expect(printed).toContain(tFormat("ru", "fuelRepAsOf", { date: formatDateTime("2026-11-02T22:30:00.000Z", "Europe/Berlin", "ru") }));
  }, 60000);

  it("шапка и подвал: «KEPwise», название раздела, название итога, месяц, фирма, «стр. X из Y», оговорка о закрытии", async () => {
    const input = pdfInput({ locale: "ru" });
    await renderMonthSummaryPdf(input);
    expect(printed).toContain("KEPwise");
    expect(printed).toContain(t("ru", "fileNameFuelAudit"));
    expect(printed).toContain(t("ru", "fuelSumTitle"));
    expect(printed).toContain(input.monthLabel);
    expect(printed).toContain(`KEPwise · ${t("ru", "fuelSumTitle")} · ${input.monthLabel} · ${input.companyName}`);
    // «Стр. X из Y» считается при вёрстке (render-узел); словарь для него — `rptPageOf`, он есть во всех локалях.
    expect(t("ru", "rptPageOf")).not.toBe("rptPageOf");
    expect(printed).toContain(t("ru", "fuelSumPdfFooter"));
  }, 60000);

  it("оговорка «действителен на момент закрытия» печатается ровно один раз — и в обычном месяце, и без заправок", async () => {
    const sentence = t("ru", "fuelSumPdfFooter");
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed.filter((x) => x === sentence)).toHaveLength(1);
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", liveFills: 0, violations: 0 }));
    expect(printed.filter((x) => x === sentence)).toHaveLength(1);
  }, 60000);

  it("человек с 40 длинными комментариями: каждый напечатан у своего замечания (блок 8), страниц больше одной", async () => {
    const comments = Array.from({ length: 40 }, (_, i) => `Комментарий номер ${i + 1}: ${"объяснение водителя по заправке ".repeat(4)}`.trim());
    const findings = comments.map((note, i) => finding({ id: uid(i + 1, "f"), status: "violation", note }));
    const buf = await renderMonthSummaryPdf(pdfInput({
      locale: "ru", people: [person({ title: "Иван Петров", comments, findingIds: findings.map((f) => f.id) })], report: reportOf({ findings }),
    }));
    for (const c of comments) expect(printed.filter((x) => x === tFormat("ru", "fuelSumComment", { text: c }))).toHaveLength(1);
    expect(pageCount(buf)).toBeGreaterThan(1);
  }, 60000);
});

describe("PDF итога: полный отчёт (блоки 8–9)", () => {
  const SIGNED = "2026-11-02T22:30:00.000Z";

  it("блоки на месте: «Замечания и решения» со счётчиком и «Решения на <момент итога>», журнал; под «С кем говорить» — ссылка на блок 8", async () => {
    const report = reportOf({
      findings: [finding({ id: uid(1, "f"), status: "violation" }), finding({ id: uid(2, "f"), status: "ok" })],
      events: [monthEvent({ id: uid(1, "a") })],
    });
    const buf = await renderMonthSummaryPdf(pdfInput({ locale: "ru", signedAt: SIGNED, report }));
    expect(printed).toContain(t("ru", "fuelRepTitle"));
    expect(printed).toContain("2");
    expect(printed).toContain(tFormat("ru", "fuelRepAsOf", { date: formatDateTime(SIGNED, "Europe/Berlin", "ru") }));
    expect(printed).toContain(t("ru", "fuelJournalTitle"));
    expect(printed).toContain(t("ru", "fuelRepPeopleHint"));
    expect(printed).toContain(t("ru", "fuelVerdictViolation"));
    expect(printed).toContain(t("ru", "fuelVerdictOk"));
    expect(printed).toContain(t("ru", "auditRuleOffHours"));
    expect(printed).not.toContain(t("ru", "fuelRepFailed"));
    expect(pageCount(buf)).toBeGreaterThanOrEqual(1);
  }, 60000);

  it("блок 8 не начинает новую страницу: короткий итог и одно замечание — на одной странице", async () => {
    const buf = await renderMonthSummaryPdf(pdfInput({
      locale: "de", liveFills: 0, violations: 0, median: null, noConsumption: 0, objectionDeadline: null,
      report: reportOf({ findings: [finding({ status: "ok", note: "Beleg liegt vor" })] }),
    }));
    expect(printed).toContain(t("de", "fuelRepTitle"));
    expect(pageCount(buf)).toBe(1);
  }, 60000);

  it("комментарии — только в блоке 8: у человека в «С кем говорить» их больше нет", async () => {
    await renderMonthSummaryPdf(pdfInput({
      locale: "ru",
      people: [person({ title: "Иван Петров", comments: ["Комментарий старого места"], findingIds: [uid(1, "f")] })],
      report: reportOf({ findings: [finding({ id: uid(1, "f"), status: "violation", note: "Комментарий у замечания" })] }),
    }));
    expect(printed).toContain(tFormat("ru", "fuelSumComment", { text: "Комментарий у замечания" }));
    expect(printed.some((x) => x.includes("Комментарий старого места"))).toBe(false);
    // Без отчёта комментариев в PDF нет вовсе.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", people: [person({ comments: ["Комментарий старого места"] })] }));
    expect(printed.some((x) => x.includes("Комментарий старого места"))).toBe(false);
  }, 60000);

  it("замечания или журнал не прочитались: одна строка об этом, блоков 8–9 и ссылки на них нет", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: null }));
    expect(printed).toContain(t("ru", "fuelRepFailed"));
    expect(printed).not.toContain(t("ru", "fuelRepTitle"));
    expect(printed).not.toContain(t("ru", "fuelJournalTitle"));
    expect(printed).not.toContain(t("ru", "fuelRepPeopleHint"));
    expect(printed.filter((x) => x === t("ru", "fuelSumPdfFooter"))).toHaveLength(1);
  }, 60000);

  it("без решения: подсказки — числом по видам (частые первыми, не больше пяти, дальше «и другие»), строками не печатаются", async () => {
    const hint = (n: number, rule: string, details: Record<string, string | number> = { date: "2026-10-04", liters: 47.5, product: "diesel" }) =>
      finding({ id: uid(n, "f"), rule, severity: "info", status: "open", details });
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: [
      hint(1, "A10"), hint(2, "A10"), hint(3, "A2", { reason: "no_tank", products: "diesel", transactions: 2 }),
      finding({ id: uid(9, "f"), status: "violation", resolved_gone: true }),
    ] }) }));
    const lower = (key: string) => { const x = t("ru", key); return x.charAt(0).toLocaleLowerCase("ru") + x.slice(1); };
    expect(printed).toContain(tFormat("ru", "fuelRepOpenInfo", { n: "3", kinds: `${lower("auditRuleNoPrice")} 2, ${lower("auditRuleNoTank")} 1` }));
    expect(printed).toContain(tFormat("ru", "fuelRepGone", { n: "1" }));
    // Строкой подсказка не печатается: ни плашки «Без решения», ни фразы карточки.
    expect(printed).not.toContain(t("ru", "fuelRepNoDecision"));
    expect(printed).not.toContain(t("ru", "auditRuleNoPrice"));

    // Семь видов: пять названы, остальные — «и другие N».
    printed.length = 0;
    const rules = ["A10", "A10", "A10", "A2", "A2", "A1", "A3", "A4", "A6", "A8"];
    await renderMonthSummaryPdf(pdfInput({ locale: "de", report: reportOf({ findings: rules.map((r, i) => hint(i + 1, r)) }) }));
    const line = printed.find((x) => x.startsWith("Ohne Entscheidung: 10"));
    expect(line).toBeDefined();
    expect(line).toContain(`${t("de", "auditRuleNoPrice")} 3`);
    expect(line).toContain(tFormat("de", "fuelRepKindsMore", { n: "2" }));

    // Подсказки и заметное, появившееся после закрытия: заметное — строкой, в строке сказано, откуда оно.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: [hint(1, "A10"), finding({ id: uid(2, "f"), rule: "A3", severity: "soft", status: "open" })] }) }));
    expect(printed).toContain(tFormat("ru", "fuelRepOpenMixed", { n: "2", m: "1", kinds: `${lower("auditRuleNoPrice")} 1` }));
    expect(printed).toContain(t("ru", "fuelRepNoDecision"));

    // Только заметные без решения.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: [finding({ rule: "A3", severity: "soft", status: "open" })] }) }));
    expect(printed).toContain(tFormat("ru", "fuelRepOpenLate", { n: "1" }));

    // Всё решено — строк нет.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: [finding({ status: "ok" })] }) }));
    expect(printed.some((x) => x.startsWith("Без решения"))).toBe(false);
    expect(printed.some((x) => x.startsWith(tFormat("ru", "fuelRepGone", { n: "" }).trim()))).toBe(false);
  }, 60000);

  it("пределы: мягкий — строка под заголовком и «В порядке без комментария: N» у человека; жёсткий — «Напечатаны первые 300 из N»", async () => {
    const owners = new Map<string, import("./person-blocks").BlockOwner>();
    const rows = Array.from({ length: 420 }, (_, i) => {
      const f = finding({ id: uid(i + 1, "f"), status: i < 350 ? "wrong_vehicle" : "ok" });
      owners.set(f.id, { kind: "person", key: "emp:x", employeeId: uid(1, "1"), name: null });
      return f;
    });
    const buf = await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: rows, owners }) }));
    expect(printed).toContain(t("ru", "fuelRepSoftCap"));
    expect(printed).toContain(tFormat("ru", "fuelRepHardCap", { shown: "300", total: "350" }));
    // 300 плашек строк и одна подпись в «Чем кончился аудит».
    expect(printed.filter((x) => x === t("ru", "fuelVerdictWrongVehicle"))).toHaveLength(301);
    expect(pageCount(buf)).toBeGreaterThan(10);
    // Под пределом — ни одной из этих строк.
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: rows.slice(0, 50), owners }) }));
    expect(printed).not.toContain(t("ru", "fuelRepSoftCap"));
    expect(printed.some((x) => x.startsWith("Напечатаны первые"))).toBe(false);
  }, 120000);

  it("мягкий предел: у человека, все решения которого «В порядке» без комментария, — заголовок и одна строка-число", async () => {
    const owners = new Map<string, import("./person-blocks").BlockOwner>();
    const rows = Array.from({ length: 210 }, (_, i) => {
      const f = finding({ id: uid(i + 1, "f"), status: i < 200 ? "violation" : "ok" });
      owners.set(f.id, i < 200 ? { kind: "person", key: "emp:a", employeeId: uid(1, "1"), name: null } : { kind: "person", key: "emp:b", employeeId: uid(2, "1"), name: null });
      return f;
    });
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report: reportOf({ findings: rows, owners }) }));
    expect(printed).toContain(tFormat("ru", "fuelRepOkHidden", { n: "10" }));
    // «В порядке» — только подпись в «Чем кончился аудит», плашек строк нет.
    expect(printed.filter((x) => x === t("ru", "fuelVerdictOk"))).toHaveLength(1);
  }, 120000);

  it("журнал: старые сверху, слова ленты экрана, причина «открыт снова», повтор системного события — одной строкой", async () => {
    const report = reportOf({
      names: new Map([[uid(1, "b"), "Anna Weber"]]),
      events: [
        monthEvent({ id: uid(3, "a"), kind: "closed", created_at: "2026-11-04T10:00:00.000Z" }),
        monthEvent({ id: uid(1, "a"), kind: "closed", created_at: "2026-11-01T10:00:00.000Z" }),
        monthEvent({ id: uid(2, "a"), kind: "reopened", actor_id: uid(1, "b"), reason: "Счёт Hoyer пришёл позже", created_at: "2026-11-02T10:00:00.000Z" }),
        monthEvent({ id: uid(4, "a"), kind: "reopened", actor_id: null, reason_code: "new_statement", created_at: "2026-11-03T10:00:00.000Z" }),
        monthEvent({ id: uid(5, "a"), kind: "reopened", actor_id: null, reason_code: "new_statement", created_at: "2026-11-03T10:01:00.000Z" }),
      ],
    });
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", report }));
    const titles = printed.filter((x) => x === t("ru", "fuelJournalClosed") || x === t("ru", "fuelJournalReopened"));
    expect(titles).toEqual([t("ru", "fuelJournalClosed"), t("ru", "fuelJournalReopened"), t("ru", "fuelJournalReopened"), t("ru", "fuelJournalClosed")]);
    expect(printed).toContain("Счёт Hoyer пришёл позже");
    expect(printed.filter((x) => x === t("ru", "fuelReopenNewStatement"))).toHaveLength(1);
    expect(printed).toContain(tFormat("ru", "fuelVerdictSigned", { who: t("ru", "fuelJournalSystem"), date: formatDateTime("2026-11-03T10:00:00.000Z", "Europe/Berlin", "ru") }));
    expect(printed).toContain(tFormat("ru", "fuelVerdictSigned", { who: "Anna Weber", date: formatDateTime("2026-11-02T10:00:00.000Z", "Europe/Berlin", "ru") }));
    // Оговорка о моменте — один раз и с полным отчётом.
    expect(printed.filter((x) => x === t("ru", "fuelSumPdfFooter"))).toHaveLength(1);
  }, 60000);

  // Тон плиток нарушений и перерасхода — из `tileTones`: чистый — нейтральная плитка и зелёная строка состояния.
  it("чистый месяц: плитки нарушений и перерасхода нейтральные, строки состояния зелёные", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", violations: 0, people: [] }));
    expect(viewStyles.filter((v) => v.includes("#fff7e6"))).toHaveLength(0);
    for (const key of ["fuelSumViol", "fuelSumOver"]) {
      const label = styledText.find((x) => x.text === t("ru", key));
      expect(label?.style).toContain("#667085");
      expect(label?.style).not.toContain("#92400e");
    }
    for (const key of ["fuelSumNoViol", "fuelSumOverNone"]) {
      expect(styledText.find((x) => x.text === t("ru", key) && x.style.includes("#15803d"))).toBeTruthy();
    }
  }, 60000);

  it("нарушения и перерасход: тёплые плитки, как раньше", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", overLiters: 20, estimateEur: 18.75 }));
    expect(viewStyles.filter((v) => v.includes("#fff7e6"))).toHaveLength(2);
    expect(styledText.find((x) => x.text === t("ru", "fuelSumViol"))?.style).toContain("#92400e");
    expect(styledText.find((x) => x.text === t("ru", "fuelSumNoViol") && x.style.includes("#15803d"))).toBeFalsy();
  }, 60000);
});
