// Полный отчёт к итогу месяца (блоки 8–9 PDF): чистая модель — кто в каком блоке и в каком порядке,
// что считается и что не печатается, как подписаны решения и журнал.
import { describe, expect, it } from "vitest";
import { buildSummaryReport, type ReportInput } from "./month-summary-report";
import { personTitle } from "./month-summary-screen";
import { emptyDirectory, finding, monthEvent, person, uid } from "./month-summary-pdf.fixtures";
import { ERASED_EMPLOYEE_NAME } from "@/lib/personnel/erasure";
import type { BlockOwner } from "./person-blocks";
import { t, tFormat } from "@/lib/i18n/messages";

const EMP = { anna: uid(1, "1"), bob: uid(2, "1"), viktor: uid(3, "1"), erased: uid(4, "1"), gone: uid(5, "1"), zoe: uid(6, "1") };
const VEH = { a: uid(1, "e"), b: uid(2, "e") };
const CARD = { a: uid(1, "c"), b: uid(2, "c") };
const USER = { auditor: uid(1, "b"), left: uid(2, "b") };

const personOwner = (employeeId: string, name: string | null = null): BlockOwner => ({ kind: "person", key: `emp:${employeeId}`, employeeId, name });

function input(p: Partial<ReportInput>): ReportInput {
  return { findings: [], owners: new Map(), people: [], directory: emptyDirectory(), names: new Map(), events: [], ...p };
}

const tr = (key: string, vars?: Record<string, string | number>) => (vars ? tFormat("ru", key, vars) : t("ru", key));

describe("buildSummaryReport: блоки", () => {
  it("сначала люди с нарушениями в порядке «С кем говорить», затем остальные: люди по имени, стёртые, карты, машины, «без привязки»", () => {
    const f = (n: number, over: Parameters<typeof finding>[0] = {}) => finding({ id: uid(n, "f"), ...over });
    const findings = [
      f(1, { status: "violation" }), // Виктор — нарушение (второй в «С кем говорить»)
      f(2, { status: "violation" }), // Зоя — нарушение (первая)
      f(3, { status: "ok" }), // Анна
      f(4, { status: "ok" }), // Боб
      f(5, { status: "ok" }), // стёртый
      f(6, { status: "ok", subject_kind: "card_period", card_id: CARD.b }), // карта без держателя
      f(7, { status: "ok", subject_kind: "vehicle_period", card_id: null, vehicle_id: VEH.b }), // машина без водителя
      f(8, { status: "open", severity: "info" }), // «без привязки»
    ];
    const owners = new Map<string, BlockOwner>([
      [uid(1, "f"), personOwner(EMP.viktor)],
      // Пересчёт отнёс бы это нарушение к Анне — но в итоге оно у Зои: блок 8 следует за блоком 4.
      [uid(2, "f"), personOwner(EMP.anna)],
      [uid(3, "f"), personOwner(EMP.anna)],
      [uid(4, "f"), personOwner(EMP.bob)],
      [uid(5, "f"), personOwner(EMP.erased)],
      [uid(6, "f"), { kind: "card", key: `card:${CARD.b}`, cardId: CARD.b, number: "" }],
      [uid(7, "f"), { kind: "vehicle", key: `veh:${VEH.b}`, vehicleId: VEH.b }],
    ]);
    const directory = emptyDirectory();
    for (const [id, name] of [[EMP.anna, "Anna Weber"], [EMP.bob, "Bob Klein"], [EMP.erased, ERASED_EMPLOYEE_NAME]] as const) {
      (directory.employees as Map<string, { name: string; archived: boolean }>).set(id, { name, archived: false });
    }
    (directory.plates as Map<string, string>).set(VEH.a, "B-KW 21").set(VEH.b, "HH-AB 12");
    (directory.cards as Map<string, string>).set(CARD.a, "7001 0001").set(CARD.b, "7001 0002");
    const people = [
      person({ key: `emp:${EMP.zoe}`, title: "Zoe Bauer", findingIds: [uid(2, "f")] }),
      person({ key: `emp:${EMP.viktor}`, title: "Viktor Lang", findingIds: [uid(1, "f")] }),
    ];
    const report = buildSummaryReport(input({ findings, owners, people, directory }));

    expect(report.blocks.map((b) => b.key)).toEqual([
      `emp:${EMP.zoe}`, `emp:${EMP.viktor}`, `emp:${EMP.anna}`, `emp:${EMP.bob}`, `emp:${EMP.erased}`,
      `card:${CARD.b}`, `veh:${VEH.b}`, "other",
    ]);
    expect(report.blocks.map((b) => b.withViolations)).toEqual([true, true, false, false, false, false, false, false]);
    // Нарушение Зои — у Зои, а не у Анны, хотя пересчёт назвал бы Анну.
    expect(report.blocks[0].rows.map((r) => r.finding.id)).toEqual([uid(2, "f")]);
    expect(report.blocks[2].rows.map((r) => r.finding.id)).toEqual([uid(3, "f")]);
    // Подпись людей из «С кем говорить» — их же строка.
    expect(report.blocks[0].line).toBe(people[0]);
    // Подписи остальных — тем же правилом, что «С кем говорить» (`personTitle`).
    expect(personTitle(report.blocks[2].line, tr).title).toBe("Anna Weber");
    expect(personTitle(report.blocks[5].line, tr).title).toBe(`${t("ru", "fcNumber")}: 7001 0002`);
    expect(personTitle(report.blocks[6].line, tr).title).toBe("HH-AB 12");
    expect(personTitle(report.blocks[7].line, tr).title).toBe(t("ru", "fuelBlockUnassigned"));
  });

  it("стёртый по ст. 17 человек — без имени, как на экране итога: карты и госномера, иначе «Сотрудник удалён»", () => {
    const findings = [finding({ id: uid(1, "f"), status: "ok" }), finding({ id: uid(2, "f"), status: "ok", card_id: null, vehicle_id: null })];
    const directory = emptyDirectory();
    (directory.employees as Map<string, { name: string; archived: boolean }>).set(EMP.erased, { name: ERASED_EMPLOYEE_NAME, archived: true });
    (directory.plates as Map<string, string>).set(VEH.a, "B-KW 21");
    (directory.cards as Map<string, string>).set(CARD.a, "7001 0001");
    const owners = new Map<string, BlockOwner>([
      [uid(1, "f"), personOwner(EMP.erased, ERASED_EMPLOYEE_NAME)],
      // Сотрудника нет в справочнике вовсе — тоже стёрт.
      [uid(2, "f"), personOwner(EMP.gone, "Старое Имя")],
    ]);
    const report = buildSummaryReport(input({ findings, owners, directory }));
    const [withCards, bare] = report.blocks;
    expect(withCards.line.erased).toBe(true);
    expect(withCards.line.title).toBeNull();
    expect(withCards.line.former).toBe(false);
    expect(personTitle(withCards.line, tr).title).toBe("7001 0001 · B-KW 21");
    expect(personTitle(bare.line, tr).title).toBe(t("ru", "fuelSumErasedPerson"));
    // Имя из заправки («Старое Имя») не печатается нигде.
    expect(JSON.stringify(report.blocks.map((b) => b.line))).not.toContain("Старое Имя");
    expect(JSON.stringify(report.blocks.map((b) => b.line))).not.toContain(ERASED_EMPLOYEE_NAME);
  });

  it("внутри блока: «Нарушение» → «Без решения» → «Не та машина» → «В порядке», затем по дате", () => {
    const at = (n: number, status: string, date: string) =>
      finding({ id: uid(n, "f"), status: status as never, details: { date, liters: 40, product: "diesel" } });
    const findings = [
      at(1, "ok", "2026-10-03"), at(2, "wrong_vehicle", "2026-10-20"), at(3, "open", "2026-10-25"), at(4, "violation", "2026-10-28"),
      at(5, "violation", "2026-10-02"), at(6, "checked", "2026-10-01"), at(7, "open", "2026-10-05"),
    ];
    const owners = new Map(findings.map((f) => [f.id, personOwner(EMP.anna)]));
    const report = buildSummaryReport(input({ findings, owners }));
    expect(report.blocks).toHaveLength(1);
    expect(report.blocks[0].rows.map((r) => [r.verdict, r.finding.id])).toEqual([
      ["violation", uid(5, "f")], ["violation", uid(4, "f")],
      ["open", uid(7, "f")], ["open", uid(3, "f")],
      ["wrong_vehicle", uid(2, "f")],
      // Старое «checked» — это «В порядке».
      ["ok", uid(6, "f")], ["ok", uid(1, "f")],
    ]);
  });
});

describe("buildSummaryReport: счётчики", () => {
  it("печатаются решённые и без решения; «больше не актуально» — только числом; подсказки среди нерешённых — отдельно", () => {
    const findings = [
      finding({ id: uid(1, "f"), status: "violation" }),
      finding({ id: uid(2, "f"), status: "ok" }),
      finding({ id: uid(3, "f"), rule: "A10", severity: "info", status: "open" }),
      finding({ id: uid(4, "f"), rule: "A3", severity: "soft", status: "open" }),
      finding({ id: uid(5, "f"), status: "violation", resolved_gone: true }),
      finding({ id: uid(6, "f"), status: "open", resolved_gone: true }),
      // Заправки без привязки (A9) с решением — тоже в отчёте, как в «Чем кончился аудит».
      finding({ id: uid(7, "f"), rule: "A9", severity: "hard", subject_kind: "card_period", status: "wrong_vehicle" }),
    ];
    const report = buildSummaryReport(input({ findings }));
    expect(report.printed).toBe(5);
    expect(report.gone).toBe(2);
    expect(report.open).toBe(2);
    expect(report.openInfo).toBe(1);
    const ids = report.blocks.flatMap((b) => b.rows.map((r) => r.finding.id));
    expect(ids).not.toContain(uid(5, "f"));
    expect(ids).not.toContain(uid(6, "f"));
    expect(ids).toContain(uid(7, "f"));
  });

  it("пустой месяц: ничего не напечатано, ничего не потеряно", () => {
    const report = buildSummaryReport(input({}));
    expect(report).toEqual(expect.objectContaining({ blocks: [], printed: 0, open: 0, openInfo: 0, gone: 0, journal: [] }));
  });
});

describe("buildSummaryReport: строка замечания", () => {
  it("заправка без машины: госномера нет, карта — из реестра, иначе из выписки", () => {
    const directory = emptyDirectory();
    (directory.cards as Map<string, string>).set(CARD.a, "7001 0001");
    const report = buildSummaryReport(input({
      directory,
      findings: [
        finding({ id: uid(1, "f"), rule: "A9", severity: "hard", subject_kind: "card_period", vehicle_id: null, card_id: CARD.a, status: "violation" }),
        finding({ id: uid(2, "f"), rule: "A9", severity: "hard", subject_kind: "card_period", vehicle_id: null, card_id: null, status: "violation", details: { card: "7008 4412 0003", count: 2, liters: 99.8 } }),
      ],
    }));
    const byId = new Map(report.blocks.flatMap((b) => b.rows).map((r) => [r.finding.id, [r.plate, r.card]]));
    expect(byId.get(uid(1, "f"))).toEqual([null, "7001 0001"]);
    expect(byId.get(uid(2, "f"))).toEqual([null, "7008 4412 0003"]);
  });

  it("решение: имя из команды; подпись есть, а человека нет — «бывший»; решение без подписи и замечание без решения — без имени", () => {
    const report = buildSummaryReport(input({
      names: new Map([[USER.auditor, "Anna Weber"]]),
      findings: [
        finding({ id: uid(1, "f"), status: "violation", status_by: USER.auditor, status_at: "2026-10-30T09:15:00.000Z", note: "  Объяснил, что заправлял чужую машину.  " }),
        finding({ id: uid(2, "f"), status: "ok", status_by: USER.left, status_at: "2026-10-29T09:15:00.000Z", note: "Был на подмене." }),
        finding({ id: uid(3, "f"), status: "ok", status_by: null, status_at: "2026-10-28T09:15:00.000Z", note: "" }),
        finding({ id: uid(4, "f"), status: "open", status_by: null, status_at: null, note: "Позвонить водителю" }),
      ],
    }));
    const byId = new Map(report.blocks.flatMap((b) => b.rows).map((r) => [r.finding.id, r]));
    expect(byId.get(uid(1, "f"))).toEqual(expect.objectContaining({ decidedBy: "Anna Weber", decidedAt: "2026-10-30T09:15:00.000Z", comment: "Объяснил, что заправлял чужую машину." }));
    // Комментарий печатается у всех решений, не только у нарушений.
    expect(byId.get(uid(2, "f"))).toEqual(expect.objectContaining({ decidedBy: "former", comment: "Был на подмене." }));
    expect(byId.get(uid(3, "f"))).toEqual(expect.objectContaining({ decidedBy: null, decidedAt: "2026-10-28T09:15:00.000Z", comment: null }));
    expect(byId.get(uid(4, "f"))).toEqual(expect.objectContaining({ decidedBy: null, decidedAt: null, comment: "Позвонить водителю" }));
  });
});

describe("buildSummaryReport: журнал месяца", () => {
  it("старые сверху, повторы системных событий свёрнуты, подписи — команда, имя из события, «бывший», «автоматически»", () => {
    const events = [
      monthEvent({ id: uid(5, "a"), kind: "closed", actor_id: USER.auditor, created_at: "2026-11-05T10:00:00.000Z" }),
      monthEvent({ id: uid(1, "a"), kind: "closed", actor_id: USER.left, details: { actor_name: "Olga Brandt" }, created_at: "2026-11-01T10:00:00.000Z" }),
      monthEvent({ id: uid(2, "a"), kind: "reopened", actor_id: null, reason_code: "new_invoice", created_at: "2026-11-02T10:00:00.000Z" }),
      monthEvent({ id: uid(3, "a"), kind: "reopened", actor_id: null, reason_code: "new_invoice", created_at: "2026-11-02T10:05:00.000Z" }),
      monthEvent({ id: uid(4, "a"), kind: "half_accepted", half: 2, actor_id: null, details: {}, created_at: "2026-11-03T10:00:00.000Z" }),
    ];
    const report = buildSummaryReport(input({ events, names: new Map([[USER.auditor, "Anna Weber"]]) }));
    expect(report.journal.map((j) => [j.event.id, j.system, j.actor])).toEqual([
      [uid(1, "a"), false, "Olga Brandt"],
      [uid(2, "a"), true, null],
      // Событие человека, автор которого не прочитался ни в команде, ни в событии: null → «бывший сотрудник».
      [uid(4, "a"), false, null],
      [uid(5, "a"), false, "Anna Weber"],
    ]);
  });
});
