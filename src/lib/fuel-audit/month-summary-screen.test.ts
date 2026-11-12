import { describe, expect, it } from "vitest";
import { ERASED_EMPLOYEE_NAME, erasedEmployeePatch } from "@/lib/personnel/erasure";
import { SUMMARY_VERSION, type MonthSummarySnapshot, type SnapshotState, type SummaryPerson } from "./month-summary";
import type { FuelAuditFindingStatus } from "@/types/database";
import {
  PEOPLE_SHOWN, buildSummaryScreen, byRuleLabel, fleetNoDataText, hasNoFills, objectionText, personTitle, summarySectionKind, summaryPdfHref, tileTones,
  type PeopleDirectory, type PersonLine,
} from "./month-summary-screen";
import { t, tFormat } from "@/lib/i18n/messages";

function snap(over: Partial<MonthSummarySnapshot> = {}): MonthSummarySnapshot {
  return {
    v: SUMMARY_VERSION, month: "2026-10",
    money: {
      spentNet: 1000, liveFills: 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
      overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
    },
    counts: { violations: 0, peopleWithViolations: 0 },
    prevMonthHadSnapshot: true,
    people: [],
    outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
    fleet: { product: "diesel", median: 10, estimated: false, groups: [] },
    data: { objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
    decisions: [],
    ...over,
  };
}

const p = (key: string, over: Partial<SummaryPerson> = {}): SummaryPerson => ({
  key, kind: key.startsWith("emp:") ? "person" : key.startsWith("card:") ? "card" : key.startsWith("veh:") ? "vehicle" : "other",
  refId: key.includes(":") ? key.split(":")[1] : null, cardNumber: null, cardIds: [], vehicleIds: [],
  violations: 1, fills: 1, liters: 10, netEur: 20, streak: 1, findingIds: [], ...over,
});

const dir = (
  employees: Record<string, { name: string; archived: boolean }> = {},
  extra: Partial<PeopleDirectory> = {},
): PeopleDirectory => ({
  employees: new Map(Object.entries(employees)), plates: new Map(), cards: new Map(), ...extra,
});

const EVENT = { id: "e", actor_id: null, created_at: "2026-09-02T00:00:00Z", reason: null, details: {} } as unknown as Extract<SnapshotState, { state: "snapshot" }>["event"];
const STAMP = { note: "", signedBy: "Nicoleta", signedAt: "2026-11-10T12:54:00Z", collected: false };

function build(o: {
  people?: SummaryPerson[]; directory?: PeopleDirectory; prevHad?: boolean;
  current?: { id: string; rule?: string; status: FuelAuditFindingStatus; resolved_gone: boolean; comment: string | null }[];
  decisions?: { id: string; v: "ok" | "wrong_vehicle" | "violation" }[];
  neighbours?: { month: string; status: Parameters<typeof buildSummaryScreen>[0]["neighbours"][number]["status"]; state: SnapshotState }[];
  companyWide?: boolean;
} = {}) {
  return buildSummaryScreen({
    month: "2026-10",
    summary: snap({ people: o.people ?? [], prevMonthHadSnapshot: o.prevHad ?? true, decisions: o.decisions ?? [] }),
    stamp: STAMP,
    directory: o.directory ?? dir(),
    currentFindings: (o.current ?? []).map((f) => ({ rule: "A1", ...f })),
    neighbours: o.neighbours ?? [],
    companyWide: o.companyWide ?? false,
    today: "2026-11-12",
  });
}

describe("buildSummaryScreen: люди", () => {
  it("человек уволен — метка, имя на месте", () => {
    const m = build({ people: [p("emp:a")], directory: dir({ a: { name: "Ion Popescu", archived: true } }) });
    expect(m.people.shown[0]).toMatchObject({ title: "Ion Popescu", former: true, erased: false });
  });

  it("работающий человек — без метки", () => {
    const m = build({ people: [p("emp:a")], directory: dir({ a: { name: "Ion Popescu", archived: false } }) });
    expect(m.people.shown[0]).toMatchObject({ title: "Ion Popescu", former: false, erased: false });
  });

  it("имя стёрто (нет в карте или «Gelöschte Person») — карты и госномера вместо имени", () => {
    for (const d of [dir({}), dir({ a: { name: ERASED_EMPLOYEE_NAME, archived: true } })]) {
      const line = build({
        people: [p("emp:a", { cardIds: ["c1"], vehicleIds: ["v1"] })],
        directory: { ...d, cards: new Map([["c1", "7001"]]), plates: new Map([["v1", "KW BL 21"]]) },
      }).people.shown[0];
      expect(line).toMatchObject({ title: null, erased: true, former: false, cards: ["7001"], plates: ["KW BL 21"], vehicleGone: false });
    }
  });

  it("машины уже нет — vehicleGone, номера нет", () => {
    const line = build({
      people: [p("emp:a", { vehicleIds: ["v9"] })], directory: dir({ a: { name: "Ion", archived: false } }),
    }).people.shown[0];
    expect(line).toMatchObject({ vehicleGone: true, plates: [] });
  });

  it("одна машина жива, другой нет — номер есть и пометка тоже", () => {
    const line = build({
      people: [p("emp:a", { vehicleIds: ["v1", "v9"] })], directory: dir({ a: { name: "Ion", archived: false } }, { plates: new Map([["v1", "B-1"]]) }),
    }).people.shown[0];
    expect(line).toMatchObject({ vehicleGone: true, plates: ["B-1"] });
  });

  it("блок карты вне реестра: номер из снимка, имени нет", () => {
    const line = build({ people: [p("cardnum:77", { kind: "card", refId: null, cardNumber: "77" })] }).people.shown[0];
    expect(line).toMatchObject({ kind: "card", title: null, erased: false, cards: ["77"] });
  });

  it("шесть блоков: пять видны, один под «Ещё»", () => {
    const m = build({ people: Array.from({ length: 6 }, (_, i) => p(`emp:${i}`)) });
    expect(PEOPLE_SHOWN).toBe(5);
    expect(m.people.shown).toHaveLength(5);
    expect(m.people.hidden).toHaveLength(1);
    expect(m.people.hidden[0].key).toBe("emp:5");
  });

  it("нарушений нет — пустой список, ничего не падает", () => {
    expect(build({ people: [] }).people).toEqual({ shown: [], hidden: [] });
  });

  it("повтор и суммы переходят в строку как есть", () => {
    const line = build({ people: [p("emp:a", { streak: 3, violations: 2, liters: 91.5, netEur: 148.2, findingIds: ["f1", "f2"] })] }).people.shown[0];
    expect(line).toMatchObject({ streak: 3, violations: 2, liters: 91.5, netEur: 148.2, findingIds: ["f1", "f2"] });
  });
});

describe("buildSummaryScreen: комментарии аудитора читаются сейчас", () => {
  const cur = (id: string, status: FuelAuditFindingStatus, comment: string | null, gone = false) => ({ id, status, resolved_gone: gone, comment });
  it("берутся в порядке находок блока, пустые и пробельные отброшены", () => {
    const m = build({
      people: [p("emp:a", { findingIds: ["f2", "f1", "f3", "f4"] })],
      current: [cur("f1", "violation", "первый"), cur("f2", "violation", "  второй  "), cur("f3", "violation", "   "), cur("f4", "violation", null)],
    });
    expect(m.people.shown[0].comments).toEqual(["второй", "первый"]);
  });
  it("решение сменили на «в порядке» — старый комментарий не показываем", () => {
    const m = build({
      people: [p("emp:a", { findingIds: ["f1"] })],
      current: [cur("f1", "ok", "уже не нарушение")],
    });
    expect(m.people.shown[0].comments).toEqual([]);
  });
  it("находки нет в текущем списке — комментария нет", () => {
    expect(build({ people: [p("emp:a", { findingIds: ["zz"] })] }).people.shown[0].comments).toEqual([]);
  });
});

describe("buildSummaryScreen: остальное", () => {
  it("прошлого снимка нет — строка о повторах", () => {
    expect(build({ prevHad: false }).prevMissingNote).toBe(true);
    expect(build({ prevHad: true }).prevMissingNote).toBe(false);
  });

  it("решения сменили после закрытия", () => {
    const m = build({
      current: [{ id: "a", status: "ok", resolved_gone: false, comment: null }],
      decisions: [{ id: "a", v: "violation" }],
    });
    expect(m.changedDecisions).toBe(1);
    expect(build({
      current: [{ id: "a", status: "violation", resolved_gone: false, comment: null }],
      decisions: [{ id: "a", v: "violation" }],
    }).changedDecisions).toBe(0);
  });

  it("клеймо и признак «вся компания» переходят в модель", () => {
    const m = build({ companyWide: true });
    expect(m).toMatchObject({ note: "", signedBy: "Nicoleta", signedAt: STAMP.signedAt, collected: false, companyWide: true });
  });

  it("колонки: этот месяц снимком, ближний — словом, дальний — снимком", () => {
    const far = snap({ month: "2026-08" });
    const m = build({
      neighbours: [
        { month: "2026-09", status: "closed", state: { state: "closed_no_summary" } },
        { month: "2026-08", status: "closed", state: { state: "snapshot", summary: far, event: EVENT } },
      ],
    });
    expect(m.columns.map((c) => c.month)).toEqual(["2026-10", "2026-09", "2026-08"]);
    expect(m.columns[0].column).toMatchObject({ kind: "snapshot" });
    expect(m.columns[1].column).toEqual({ kind: "word", word: "closed_no_summary" });
    expect(m.columns[2].column).toEqual({ kind: "snapshot", summary: far });
  });

  it("колонка: открытый снова и идущий месяц — слова, даже со снимком в журнале", () => {
    const state: SnapshotState = { state: "snapshot", summary: snap(), event: EVENT };
    const m = build({ neighbours: [{ month: "2026-09", status: "reopened", state }, { month: "2026-08", status: "running", state }] });
    expect(m.columns[1].column).toEqual({ kind: "word", word: "reopened" });
    expect(m.columns[2].column).toEqual({ kind: "word", word: "running" });
  });

  it("медианы групп прошлого месяца — только из его снимка", () => {
    const prev = snap({ month: "2026-09", fleet: { product: "diesel", median: 10, estimated: false, groups: [
      { key: "g1", make: "MB", model: "Sprinter", vehicleType: "van", size: 5, median: 10.4 },
      { key: "g2", make: "VW", model: "Crafter", vehicleType: "van", size: 4, median: null },
    ] } });
    const withSnap = build({ neighbours: [{ month: "2026-09", status: "closed", state: { state: "snapshot", summary: prev, event: EVENT } }] });
    expect(withSnap.fleetPrev.get("g1")).toBe(10.4);
    expect(withSnap.fleetPrev.get("g2")).toBeNull();
    expect(build({ neighbours: [{ month: "2026-09", status: "closed", state: { state: "closed_no_summary" } }] }).fleetPrev.size).toBe(0);
  });
});

describe("«Открыть замечания»: куда ведёт", () => {
  const f = (id: string, rule: string, gone = false) => ({ id, rule, status: "violation" as const, resolved_gone: gone, comment: null });
  const linkOf = (person: SummaryPerson, current: ReturnType<typeof f>[]) => build({ people: [person], current }).people.shown[0].link;

  it("все находки блока — «без привязки» (A9): к шагу «Привязка», их там показывают списком", () => {
    expect(linkOf(p("emp:a", { findingIds: ["x", "y"] }), [f("x", "A9"), f("y", "A9")])).toBe("binding");
    expect(linkOf(p("other", { findingIds: ["x"] }), [f("x", "A9")])).toBe("binding");
  });
  it("есть хоть одна не-A9 — к блоку человека в шаге «Находки»; «прочее» — к шагу целиком", () => {
    expect(linkOf(p("emp:a", { findingIds: ["x", "y"] }), [f("x", "A9"), f("y", "A1")])).toBe("block");
    expect(linkOf(p("card:c", { findingIds: ["y"] }), [f("y", "N")])).toBe("block");
    expect(linkOf(p("other", { findingIds: ["y"] }), [f("y", "A1")])).toBe("step");
  });
  it("находок блока на сейчас нет (или ушли) — как раньше, по виду блока", () => {
    expect(linkOf(p("emp:a", { findingIds: ["x"] }), [])).toBe("block");
    expect(linkOf(p("emp:a", { findingIds: ["x", "y"] }), [f("x", "A9"), f("y", "A1", true)])).toBe("binding");
    expect(linkOf(p("other", { findingIds: ["x"] }), [f("x", "A9", true)])).toBe("step");
  });
});

describe("byRuleLabel", () => {
  it("известный ключ — его текст; «other» и неизвестный — «Остальные», а не сырой ключ", () => {
    expect(byRuleLabel("ru", "fuelSumRuleOther")).toBe(t("ru", "fuelSumRuleOther"));
    expect(byRuleLabel("de", "fuelSumSpent")).toBe(t("de", "fuelSumSpent"));
    expect(byRuleLabel("ru", "other")).toBe(t("ru", "fuelSumRuleOther"));
    expect(byRuleLabel("ru", "fuelRuleRenamedLongAgo")).toBe(t("ru", "fuelSumRuleOther"));
  });
});

describe("ERASED_EMPLOYEE_NAME", () => {
  it("обезличивание пишет ту же константу", () => {
    expect(erasedEmployeePatch("u", "2026-11-11T00:00:00Z").full_name).toBe(ERASED_EMPLOYEE_NAME);
    expect(ERASED_EMPLOYEE_NAME).toBe("Gelöschte Person");
  });
});

describe("summarySectionKind", () => {
  const withSnap: SnapshotState = { state: "snapshot", summary: snap(), event: EVENT };
  it("закрыт со снимком — блок", () => expect(summarySectionKind("closed", withSnap)).toBe("block"));
  it("закрыт без снимка или с битым — «не собрался»", () => {
    expect(summarySectionKind("closed", { state: "closed_no_summary" })).toBe("missing");
    expect(summarySectionKind("closed", { state: "never_closed" })).toBe("missing");
  });
  it("открыт снова — «итог появится», даже если в журнале последнее закрытие со снимком", () => {
    expect(summarySectionKind("reopened", { state: "reopened" })).toBe("reopened");
    expect(summarySectionKind("reopened", withSnap)).toBe("reopened");
    expect(summarySectionKind("reopened", { state: "never_closed" })).toBe("none");
  });
  it("остальные статусы — ничего, даже со снимком", () => {
    for (const st of ["running", "waiting_invoice", "in_work", "ready", "empty", "before_start"] as const) {
      expect(summarySectionKind(st, withSnap)).toBe("none");
    }
  });
});

describe("summaryPdfHref", () => {
  it("месяц и язык интерфейса — в адресе маршрута скачивания", () => {
    expect(summaryPdfHref("2026-10", "ru")).toBe("/api/fuel/audit/summary-pdf?month=2026-10&locale=ru");
  });
});

// ── Заголовки блоков людей: одна функция на экран, письмо и PDF ───────────────

const tr = (key: string, vars?: Record<string, string | number>) => (vars ? tFormat("ru", key, vars) : t("ru", key));
const line = (over: Partial<PersonLine>): PersonLine => ({
  key: "emp:a", kind: "person", title: null, former: false, erased: false, cards: [], plates: [], vehicleGone: false,
  violations: 1, liters: 1, netEur: 1, streak: 1, findingIds: [], comments: [], link: "block", ...over,
});

describe("personTitle", () => {
  it("человек с именем: имя, а карты и машины под ним", () => {
    expect(personTitle(line({ title: "Ion Popescu", cards: ["7001"], plates: ["B-KW 1"] }), tr)).toEqual({ title: "Ion Popescu", sub: "7001 · B-KW 1" });
  });
  it("бывший человек — имя то же (метку рисует вёрстка)", () => {
    expect(personTitle(line({ title: "Ion Popescu", former: true }), tr)).toEqual({ title: "Ion Popescu", sub: "" });
  });
  it("стёрт, но есть карты: карты и номера машин вместо имени", () => {
    expect(personTitle(line({ erased: true, cards: ["7001"], plates: ["B-KW 1"] }), tr)).toEqual({ title: "7001 · B-KW 1", sub: "" });
  });
  it("стёрт, есть только госномер", () => {
    expect(personTitle(line({ erased: true, plates: ["B-KW 1"] }), tr).title).toBe("B-KW 1");
  });
  it("стёрт и ничего не осталось — «Сотрудник удалён», а не «Без привязки»", () => {
    const r = personTitle(line({ erased: true }), tr);
    expect(r.title).toBe(t("ru", "fuelSumErasedPerson"));
    expect(r.title).not.toBe(t("ru", "fuelBlockUnassigned"));
  });
  it("блок карты с номером: «Номер карты: N», машины под ним", () => {
    expect(personTitle(line({ kind: "card", cards: ["7009"], plates: ["B-KW 1"] }), tr)).toEqual({ title: `${t("ru", "fcNumber")}: 7009`, sub: "B-KW 1" });
  });
  it("блок карты без единой подписи — читаемый текст, а не пустой хвост «Номер карты: »", () => {
    const r = personTitle(line({ kind: "card" }), tr);
    expect(r.title).toBe(t("ru", "fuelSumCardUnknown"));
    expect(r.title.trim().endsWith(":")).toBe(false);
  });
  it("блок машины: госномер, карты под ним", () => {
    expect(personTitle(line({ kind: "vehicle", plates: ["B-KW 1"], cards: ["7001"] }), tr)).toEqual({ title: "B-KW 1", sub: "7001" });
  });
  it("машины уже нет: «Машина удалена» заголовком, без повтора пометкой под ним", () => {
    expect(personTitle(line({ kind: "vehicle", vehicleGone: true }), tr)).toEqual({ title: t("ru", "fuelSumVehicleGoneTitle"), sub: "" });
  });
  it("одна из машин человека удалена — пометка к подзаголовку", () => {
    expect(personTitle(line({ title: "Ion", plates: ["B-KW 1"], vehicleGone: true }), tr).sub).toBe(`B-KW 1 · ${t("ru", "fuelSumVehicleGone")}`);
  });
  it("прочее — «Без привязки»", () => {
    expect(personTitle(line({ kind: "other" }), tr)).toEqual({ title: t("ru", "fuelBlockUnassigned"), sub: "" });
  });
});

describe("buildSummaryScreen: подписи блока карты и машины по refId", () => {
  it("блок карты без cardIds берёт номер из справочника по refId", () => {
    const m = build({ people: [p("card:c9")], directory: dir({}, { cards: new Map([["c9", "7009"]]) }) });
    expect(m.people.shown[0].cards).toEqual(["7009"]);
  });
  it("блок машины без vehicleIds берёт госномер по refId; нет в справочнике — vehicleGone", () => {
    expect(build({ people: [p("veh:v9")], directory: dir({}, { plates: new Map([["v9", "B-KW 9"]]) }) }).people.shown[0]).toMatchObject({ plates: ["B-KW 9"], vehicleGone: false });
    expect(build({ people: [p("veh:v9")] }).people.shown[0]).toMatchObject({ plates: [], vehicleGone: true });
  });
});

describe("месяц без заправок", () => {
  it("hasNoFills — по liveFills снимка", () => {
    expect(hasNoFills(snap())).toBe(false);
    expect(hasNoFills(snap({ money: { ...snap().money, liveFills: 0 } }))).toBe(true);
  });
  it("заправок нет, а нарушение или блок человека в снимке есть — блок показывается как обычно", () => {
    const money = { ...snap().money, liveFills: 0 };
    expect(hasNoFills(snap({ money, counts: { violations: 1, peopleWithViolations: 1 } }))).toBe(false);
    expect(hasNoFills(snap({ money, people: [p("emp:a")] }))).toBe(false);
  });
});

describe("fleetNoDataText", () => {
  const fleet = (median: number | null) => snap({ fleet: { product: "diesel", median, estimated: false, groups: [] } });
  const num = (n: number) => String(n);
  it("медиана есть — строки нет", () => expect(fleetNoDataText(fleet(9), tr, num)).toBeNull());
  it("медианы нет, есть машины без проверенного расхода — их число", () => {
    const s = fleet(null);
    s.data.noConsumption = 3;
    expect(fleetNoDataText(s, tr, num)).toBe(tFormat("ru", "fuelSumNoConsumption", { n: "3" }));
  });
  it("медианы нет и считать не из чего — одна строка без числа", () => {
    expect(fleetNoDataText(fleet(null), tr, num)).toBe(t("ru", "fuelSumFleetNoData"));
  });
});

describe("objectionText: срок возражения", () => {
  const day = (iso: string) => iso.split("-").reverse().join(".");
  it("срок не вышел (и в последний день) — «до даты», не истёк", () => {
    expect(objectionText("2026-03-14", "2026-03-10", tr, day)).toEqual({ text: tFormat("ru", "fuelSumObjection", { date: "14.03.2026" }), expired: false });
    expect(objectionText("2026-03-14", "2026-03-14", tr, day).expired).toBe(false);
  });
  it("срок прошёл — «истёк»", () => {
    expect(objectionText("2026-03-14", "2026-03-15", tr, day)).toEqual({ text: tFormat("ru", "fuelSumObjectionExpired", { date: "14.03.2026" }), expired: true });
  });
});

describe("tileTones: тон двух плиток денег (один источник для экрана, PDF и письма)", () => {
  const withMoney = (v: { violations: number; fills?: number; liters?: number; vehicles?: number; est?: number | null }) => {
    const base = snap();
    return snap({
      counts: { ...base.counts, violations: v.violations },
      money: {
        ...base.money, violationFills: v.fills ?? v.violations,
        overNorm: { liters: v.liters ?? 0, vehicles: v.vehicles ?? 0, estimateEur: v.est ?? null, unpricedFindings: 0 },
      },
    });
  };
  it("ни нарушений, ни перерасхода: обе спокойные", () => {
    expect(tileTones(withMoney({ violations: 0 }))).toEqual({ violations: "calm", overspend: "calm" });
  });
  it("нарушения есть, перерасхода нет", () => {
    expect(tileTones(withMoney({ violations: 3 }))).toEqual({ violations: "warm", overspend: "calm" });
  });
  it("перерасход есть, нарушений нет", () => {
    expect(tileTones(withMoney({ violations: 0, liters: 20, vehicles: 2, est: 18.75 }))).toEqual({ violations: "calm", overspend: "warm" });
  });
  it("и нарушения, и перерасход", () => {
    expect(tileTones(withMoney({ violations: 3, liters: 20, vehicles: 2, est: 18.75 }))).toEqual({ violations: "warm", overspend: "warm" });
  });
  it("перерасход без оценки (прочерк и «нет цены») — не хорошая новость, остаётся тёплой", () => {
    expect(tileTones(withMoney({ violations: 0, liters: 20, vehicles: 2, est: null })).overspend).toBe("warm");
  });
  it("заправки нарушений без счётчика нарушений — тоже нарушения (как печатает плитка)", () => {
    expect(tileTones(withMoney({ violations: 0, fills: 2 })).violations).toBe("warm");
  });
});
