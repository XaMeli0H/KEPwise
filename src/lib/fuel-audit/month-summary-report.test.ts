// Полный отчёт к итогу месяца (блоки 8–9 PDF): чистая модель — кто в каком блоке и в каком порядке,
// что считается и что не печатается, как подписаны решения и журнал.
import { describe, expect, it } from "vitest";
import { buildSummaryReport, HARD_CAP, SOFT_CAP, type ReportInput } from "./month-summary-report";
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
      f(8, { status: "ok" }), // «без привязки»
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
  it("решённые и заметные без решения — строками; подсказки без решения — только числом по видам; «больше не актуально» — числом", () => {
    const findings = [
      finding({ id: uid(1, "f"), status: "violation" }),
      finding({ id: uid(2, "f"), status: "ok" }),
      finding({ id: uid(3, "f"), rule: "A10", severity: "info", status: "open" }),
      finding({ id: uid(4, "f"), rule: "A3", severity: "soft", status: "open" }),
      finding({ id: uid(5, "f"), status: "violation", resolved_gone: true }),
      finding({ id: uid(6, "f"), status: "open", resolved_gone: true }),
      // Заправки без привязки (A9) с решением — тоже в отчёте, как в «Чем кончился аудит».
      finding({ id: uid(7, "f"), rule: "A9", severity: "hard", subject_kind: "card_period", status: "wrong_vehicle" }),
      finding({ id: uid(8, "f"), rule: "A10", severity: "info", status: "open" }),
      finding({ id: uid(9, "f"), rule: "A2", severity: "info", status: "open", details: { reason: "no_tank", products: "diesel", transactions: 2 } }),
      // Решение по подсказке — решение: печатается строкой.
      finding({ id: uid(10, "f"), rule: "A10", severity: "info", status: "ok", note: "Цену внесли" }),
    ];
    const report = buildSummaryReport(input({ findings }));
    const ids = report.blocks.flatMap((b) => b.rows.map((r) => r.finding.id));
    expect(ids.sort()).toEqual([uid(1, "f"), uid(2, "f"), uid(4, "f"), uid(7, "f"), uid(10, "f")].sort());
    expect(report.printed).toBe(5);
    expect(report.gone).toBe(2);
    expect(report.open).toBe(4);
    expect(report.openInfo).toBe(3);
    expect(report.infoByRule).toEqual([{ key: "auditRuleNoPrice", n: 2 }, { key: "auditRuleNoTank", n: 1 }]);
    expect(report.softCapped).toBe(false);
    expect(report.hardCap).toBeNull();
  });

  it("пустой месяц: ничего не напечатано, ничего не потеряно", () => {
    const report = buildSummaryReport(input({}));
    expect(report).toEqual(expect.objectContaining({ blocks: [], printed: 0, open: 0, openInfo: 0, infoByRule: [], gone: 0, journal: [], softCapped: false, hardCap: null }));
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

describe("buildSummaryReport: пределы размера", () => {
  /** n замечаний одного человека с решением `status`; комментарий — у каждого `withNoteEvery`-го. */
  const many = (from: number, n: number, employeeId: string, status: string, withNoteEvery = 0) =>
    Array.from({ length: n }, (_, i) => ({
      f: finding({ id: uid(from + i, "f"), status: status as never, note: withNoteEvery && i % withNoteEvery === 0 ? "Объяснение" : "" }),
      owner: personOwner(employeeId),
    }));
  const build = (parts: ReturnType<typeof many>[], people: ReturnType<typeof person>[] = []) => {
    const all = parts.flat();
    return buildSummaryReport(input({ findings: all.map((x) => x.f), owners: new Map(all.map((x) => [x.f.id, x.owner])), people }));
  };

  it(`до ${SOFT_CAP} строк — печатается всё, даже «В порядке» без комментария`, () => {
    const report = build([many(1, SOFT_CAP, EMP.anna, "ok")]);
    expect(report.printed).toBe(SOFT_CAP);
    expect(report.softCapped).toBe(false);
    expect(report.blocks[0].okHidden).toBe(0);
  });

  it(`больше ${SOFT_CAP}: «В порядке» без комментария — числом у человека, с комментарием и прочие решения — строками`, () => {
    const report = build([
      many(1, 150, EMP.anna, "ok", 10), // 15 с комментарием
      many(1000, 40, EMP.anna, "violation"),
      many(2000, 20, EMP.bob, "ok"), // у Боба все без комментария: блок — только строкой-числом
    ]);
    expect(report.softCapped).toBe(true);
    const anna = report.blocks.find((b) => b.key === `emp:${EMP.anna}`)!;
    const bob = report.blocks.find((b) => b.key === `emp:${EMP.bob}`)!;
    expect(anna.okHidden).toBe(135);
    expect(anna.rows.filter((r) => r.verdict === "ok").every((r) => r.comment)).toBe(true);
    expect(anna.rows.filter((r) => r.verdict === "ok")).toHaveLength(15);
    expect(anna.rows.filter((r) => r.verdict === "violation")).toHaveLength(40);
    expect(bob.rows).toHaveLength(0);
    expect(bob.okHidden).toBe(20);
    expect(report.printed).toBe(55);
    expect(report.hardCap).toBeNull();
  });

  it(`больше ${HARD_CAP} и после мягкого предела: печатаются первые ${HARD_CAP} по порядку блоков; люди с нарушениями режутся последними`, () => {
    // Анна — без нарушений в итоге (по алфавиту она первая), Виктор — с нарушениями: он идёт раньше.
    const report = build(
      [many(1, 250, EMP.anna, "wrong_vehicle"), many(1000, 120, EMP.viktor, "violation"), many(2000, 30, EMP.bob, "wrong_vehicle")],
      [person({ key: `emp:${EMP.viktor}`, title: "Viktor Lang", findingIds: Array.from({ length: 120 }, (_, i) => uid(1000 + i, "f")) })],
    );
    expect(report.hardCap).toEqual({ shown: HARD_CAP, total: 400 });
    expect(report.printed).toBe(HARD_CAP);
    expect(report.blocks.map((b) => [b.key, b.rows.length])).toEqual([
      [`emp:${EMP.viktor}`, 120],
      [`emp:${EMP.anna}`, 180],
    ]);
    // Блок, до которого очередь не дошла, не печатается вовсе.
    expect(report.blocks.some((b) => b.key === `emp:${EMP.bob}`)).toBe(false);
  });

  it(`больше ${SOFT_CAP}, но «В порядке» без комментария нет — числом показывать нечего, строки о пределе нет`, () => {
    const report = build([many(1, 250, EMP.anna, "ok", 1)]);
    expect(report.softCapped).toBe(false);
    expect(report.printed).toBe(250);
    expect(report.blocks[0].okHidden).toBe(0);
  });

  it("подсказки без решения не тратят предел: 900 «нет цены» — ни одной строки", () => {
    const hints = Array.from({ length: 900 }, (_, i) => finding({ id: uid(i + 1, "f"), rule: "A10", severity: "info", status: "open" }));
    const report = buildSummaryReport(input({ findings: [...hints, finding({ id: uid(5000, "f"), status: "violation" })] }));
    expect(report.printed).toBe(1);
    expect(report.openInfo).toBe(900);
    expect(report.infoByRule).toEqual([{ key: "auditRuleNoPrice", n: 900 }]);
    expect(report.softCapped).toBe(false);
    expect(report.hardCap).toBeNull();
  });
});
