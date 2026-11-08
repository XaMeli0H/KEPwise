import { describe, expect, it } from "vitest";
import { buildCourierMonth, placeCodes, withoutNotes } from "./courier-month";
import type { CourierDay, CourierState } from "./courier";
import type { Absence } from "./board";

const DATES = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10"]; // пн–сб
const ALL = new Set(DATES.slice(0, 5)); // суббота (10-го) — не рабочий день
const T = (n: string, id = n) => ({ tour_id: id, tour_number: n });
const absence = (reason: Absence["reason"]): Absence => ({ reason, starts_on: "2026-10-05", ends_on: null });

function day(state: CourierState, over: Partial<CourierDay> = {}): CourierDay {
  return {
    employee_id: "e1",
    name: "Ivanov",
    date: "2026-10-05",
    is_flex: true,
    state,
    entry: null,
    shadowed: false,
    note: "",
    ...over,
  };
}

const where = (s: CourierState) => s.kind;

function build(days: CourierDay[], over: Partial<Parameters<typeof buildCourierMonth>[1]> = {}) {
  return buildCourierMonth(days, {
    dates: DATES,
    workdays: ALL,
    today: "2026-10-31",
    trackingFrom: "2026-10-01",
    external: false,
    where,
    ...over,
  });
}

/** Код клетки одного дня. */
function code(state: CourierState, over: Partial<CourierDay> = {}, opts: Partial<Parameters<typeof buildCourierMonth>[1]> = {}) {
  const m = build([day(state, over)], opts);
  const cell = m.rows[0].cells.find((c) => c.date === (over.date ?? "2026-10-05"))!;
  return cell.code;
}

describe("placeCodes", () => {
  it("убирает слово Depot, различает совпадения цифрой", () => {
    const m = placeCodes(["Depot Köln", "Köln Süd", "Kölner Hof"]);
    expect(m.get("Depot Köln")).toBe("KÖL");
    expect(m.get("Köln Süd")).toBe("KÖ2");
    expect(m.get("Kölner Hof")).toBe("KÖ3");
  });

  it("порядок входа не влияет на результат", () => {
    const a = placeCodes(["Kölner Hof", "Depot Köln", "Köln Süd"]);
    expect(a.get("Depot Köln")).toBe("KÖL");
    expect(a.get("Köln Süd")).toBe("KÖ2");
    expect(a.get("Kölner Hof")).toBe("KÖ3");
  });

  it("«Depot» без названия берётся как есть", () => {
    expect(placeCodes(["Depot"]).get("Depot")).toBe("DEP");
  });

  it("чужое место с названием «HD» не занимает код своего депо", () => {
    expect(placeCodes(["HD"]).get("HD")).toBe("HD2");
  });

  it("Депо и Standort тоже отбрасываются, регистр не важен", () => {
    const m = placeCodes(["депо Москва", "STANDORT Bonn"]);
    expect(m.get("депо Москва")).toBe("МОС");
    expect(m.get("STANDORT Bonn")).toBe("BON");
  });

  it("код из одних цифр получает букву O, чтобы не сойтись с номером тура", () => {
    expect(placeCodes(["Depot 12"]).get("Depot 12")).toBe("O12");
    const m = placeCodes(["Depot 12", "Depot 123"]);
    expect(m.get("Depot 12")).toBe("O12");
    expect(m.get("Depot 123")).toBe("O13"); // O12 занят
    for (const c of m.values()) expect(c).not.toMatch(/^\d+$/);
  });

  it("место, совпавшее с кодом отсутствия, получает цифру", () => {
    expect(placeCodes(["Fr"]).get("Fr")).toBe("FR2");
  });
});

describe("коды клеток", () => {
  it('drives "6405"; два тура "6405*"', () => {
    expect(code({ kind: "drives", tours: [T("6405")] })).toBe("6405");
    expect(code({ kind: "drives", tours: [T("6405"), T("6406")] })).toBe("6405*");
    expect(build([day({ kind: "drives", tours: [T("6405")] })]).rows[0].cells[0].kind).toBe("drives");
  });

  it('помощь "6405+"; rides_with "6405+"', () => {
    const help = build([day({ kind: "tour_help", tour_id: "t", tour_number: "6405", no_driver: false })]).rows[0].cells[0];
    expect(help.code).toBe("6405+");
    expect(help.kind).toBe("help");
    const ride = build([day({ kind: "rides_with", driver_name: "Popescu", tours: [T("6405")] })]).rows[0].cells[0];
    expect(ride.code).toBe("6405+");
    expect(ride.kind).toBe("help");
  });

  it("HD, U, UU, FR", () => {
    expect(code({ kind: "own_depot" })).toBe("HD");
    expect(code({ kind: "absent", absence: absence("vacation") })).toBe("U");
    expect(code({ kind: "absent", absence: absence("unpaid") })).toBe("UU");
    expect(code({ kind: "absent", absence: absence("parental") })).toBe("EZ");
    expect(code({ kind: "frei" })).toBe("FR");
    expect(build([day({ kind: "own_depot" })]).rows[0].cells[0].kind).toBe("own");
  });

  it("другое место — код из placeCodes", () => {
    const cell = build([day({ kind: "other_place", label: "Depot Köln", custom: false })]).rows[0].cells[0];
    expect(cell.code).toBe("KÖL");
    expect(cell.kind).toBe("place");
  });

  it("outside — пустая серая клетка", () => {
    // Второй день — рабочий: строка того, кто не работал в месяце ни дня, в лист не идёт вовсе.
    const cell = build([day({ kind: "outside" }), day({ kind: "own_depot" }, { date: "2026-10-06" })]).rows[0].cells[0];
    expect(cell.kind).toBe("blank");
    expect(cell.code).toBe("");
    expect(cell.leftover).toBeUndefined();
  });

  it("больничный: external false → K, external true → A", () => {
    const sick: CourierState = { kind: "absent", absence: absence("sick") };
    expect(code(sick, {}, { external: false })).toBe("K");
    expect(code(sick, {}, { external: true })).toBe("A");
    expect(build([day(sick)], { external: true }).rows[0].cells[0].kind).toBe("A");
    expect(code({ kind: "absent", absence: absence("other") })).toBe("A");
  });
});

describe("не заполнено", () => {
  const un: CourierState = { kind: "unassigned" };

  it("unfilled считается только у FLEX", () => {
    expect(build([day(un, { is_flex: true })]).rows[0].cells[0].kind).toBe("unfilled");
    expect(build([day(un, { is_flex: true })]).rows[0].cells[0].code).toBe("—");
    expect(build([day(un, { is_flex: false })]).rows[0].cells[0].kind).toBe("blank");
  });

  it("unfilled считается только в рабочий день", () => {
    // суббота (10-го) при пятидневке — вне workdays
    const m = build([day(un, { date: "2026-10-10" })]);
    expect(m.rows[0].cells.find((c) => c.date === "2026-10-10")!.kind).toBe("blank");
  });

  it("unfilled считается только до сегодня включительно", () => {
    const m = build([day(un, { date: "2026-10-07" }), day(un, { date: "2026-10-08" })], { today: "2026-10-07" });
    const by = (d: string) => m.rows[0].cells.find((c) => c.date === d)!.kind;
    expect(by("2026-10-07")).toBe("unfilled");
    expect(by("2026-10-08")).toBe("blank");
  });

  it("unfilled считается только с trackingFrom", () => {
    const m = build([day(un, { date: "2026-10-06" }), day(un, { date: "2026-10-07" })], { trackingFrom: "2026-10-07" });
    const by = (d: string) => m.rows[0].cells.find((c) => c.date === d)!.kind;
    expect(by("2026-10-06")).toBe("blank");
    expect(by("2026-10-07")).toBe("unfilled");
  });

  it("trackingFrom null — ни одной unfilled", () => {
    const m = build([day(un), day(un, { date: "2026-10-06" })], { trackingFrom: null });
    expect(m.unfilled).toBe(0);
    expect(m.rows[0].unfilled).toBe(0);
    expect(m.rows[0].cells.every((c) => c.kind === "blank")).toBe(true);
  });

  it("счётчики: по строке и по месяцу", () => {
    const m = build([
      day(un, { date: "2026-10-05" }),
      day(un, { date: "2026-10-06" }),
      day(un, { employee_id: "e2", name: "Popescu", date: "2026-10-05" }),
    ]);
    expect(m.rows.map((r) => r.unfilled)).toEqual([2, 1]);
    expect(m.unfilled).toBe(3);
  });
});

describe("суббота при пятидневке", () => {
  it("с записью own_depot — HD, без записи — blank", () => {
    const m = build([
      day({ kind: "own_depot" }, { date: "2026-10-10" }),
      day({ kind: "unassigned" }, { employee_id: "e2", name: "Popescu", date: "2026-10-10" }),
    ]);
    const sat = (name: string) => m.rows.find((r) => r.name === name)!.cells.find((c) => c.date === "2026-10-10")!;
    expect(sat("Ivanov").code).toBe("HD");
    expect(sat("Popescu").kind).toBe("blank");
    expect(m.days.find((d) => d.date === "2026-10-10")!.workday).toBe(false);
    expect(m.days.find((d) => d.date === "2026-10-05")!.workday).toBe(true);
  });
});

describe("заметки и details", () => {
  const sick: CourierState = { kind: "absent", absence: absence("sick") };

  it("note у клетки и строка в details, по дате и имени", () => {
    const m = build([
      day({ kind: "own_depot" }, { date: "2026-10-06", note: "ключ у вахтёра" }),
      day({ kind: "frei" }, { employee_id: "e2", name: "Adam", date: "2026-10-06" }),
      day({ kind: "own_depot" }, { employee_id: "e2", name: "Adam", date: "2026-10-05" }),
    ]);
    expect(m.rows.find((r) => r.name === "Ivanov")!.cells.find((c) => c.date === "2026-10-06")!.note).toBe(true);
    expect(m.details.map((d) => `${d.date} ${d.name}`)).toEqual(["2026-10-05 Adam", "2026-10-06 Adam", "2026-10-06 Ivanov"]);
    expect(m.details[2]).toEqual({ date: "2026-10-06", employee_id: "e1", name: "Ivanov", where: "own_depot", note: "ключ у вахтёра" });
  });

  it("заметка без места в воскресенье — точка у клетки и строка в details", () => {
    const m = build([day({ kind: "unassigned" }, { date: "2026-10-10", note: "позвонить диспетчеру" })]);
    const cell = m.rows[0].cells.find((c) => c.date === "2026-10-10")!;
    expect(cell.kind).toBe("blank");
    expect(cell.note).toBe(true);
    expect(m.details).toEqual([{ date: "2026-10-10", employee_id: "e1", name: "Ivanov", where: "unassigned", note: "позвонить диспетчеру" }]);
  });

  it("пустые дни (blank) в details не идут", () => {
    const m = build([day({ kind: "outside" }), day({ kind: "own_depot" }, { date: "2026-10-06" })]);
    expect(m.details.map((d) => d.date)).toEqual(["2026-10-06"]);
  });

  it("заметка из пробелов — не заметка", () => {
    const m = build([day({ kind: "own_depot" }, { note: "   " })]);
    expect(m.rows[0].cells[0].note).toBe(false);
  });

  it("внутри: заметка дня отсутствия видна", () => {
    const m = build([day(sick, { note: "krank bis Fr" })]);
    expect(m.rows[0].cells[0].note).toBe(true);
    expect(m.details[0].note).toBe("krank bis Fr");
  });

  it("external: заметка дня отсутствия не попадает в details и не ставит точку", () => {
    const m = build([day(sick, { note: "krank bis Fr" }), day({ kind: "own_depot" }, { date: "2026-10-06", note: "ключ" })], { external: true });
    const absent = m.rows[0].cells[0];
    expect(absent.note).toBe(false);
    const row = m.details.find((d) => d.date === "2026-10-05")!;
    expect(row.note).toBe("");
    expect(row.where).toBe("absent"); // сам день в листе «Tage» остаётся
    expect(m.details.some((d) => d.note.includes("krank"))).toBe(false);
    // обычный день своё примечание сохраняет
    expect(m.rows[0].cells[1].note).toBe(true);
  });
});

describe("день вне работы в фирме (outside) заметку не несёт", () => {
  // Диспетчер написал «krank bis Fr» на пн–пт, кадры внесли больничный, в среду человека уволили:
  // чт и пт — уже outside, и правило «заметки дней отсутствия не идут» их не накрывает.
  const sick: CourierState = { kind: "absent", absence: absence("sick") };
  const week = () => [
    ...["05", "06", "07"].map((d) => day(sick, { date: `2026-10-${d}`, note: "krank bis Fr" })),
    ...["08", "09"].map((d) => day({ kind: "outside" }, { date: `2026-10-${d}`, note: "krank bis Fr" })),
  ];

  it("файл наружу: A A A и две пустые клетки; строк чт и пт в details нет, «krank» нет нигде", () => {
    const m = build(week(), { external: true });
    expect(m.rows[0].cells.slice(0, 5).map((c) => c.code)).toEqual(["A", "A", "A", "", ""]);
    expect(m.rows[0].cells.some((c) => c.note)).toBe(false);
    expect(m.details.map((d) => d.date)).toEqual(["2026-10-05", "2026-10-06", "2026-10-07"]);
    expect(JSON.stringify(m)).not.toMatch(/krank/);
  });

  it("экран фирмы: у дней после ухода ни точки, ни строки; заметка дня болезни остаётся", () => {
    const m = build(week());
    const by = (d: string) => m.rows[0].cells.find((c) => c.date === d)!;
    expect(by("2026-10-07").note).toBe(true);
    expect(by("2026-10-08")).toEqual({ date: "2026-10-08", kind: "blank", code: "", note: false });
    expect(by("2026-10-09").note).toBe(false);
    expect(m.details.map((d) => d.date)).toEqual(["2026-10-05", "2026-10-06", "2026-10-07"]);
  });

  it("обычный пустой нерабочий день с заметкой строку и точку сохраняет", () => {
    const m = build([day({ kind: "unassigned" }, { date: "2026-10-10", note: "позвонить диспетчеру" })], { external: true });
    expect(m.rows[0].cells.find((c) => c.date === "2026-10-10")!.note).toBe(true);
    expect(m.details.map((d) => d.note)).toEqual(["позвонить диспетчеру"]);
  });
});

describe("легенда и строки", () => {
  it("legend содержит только места, встретившиеся в месяце", () => {
    const m = build([
      day({ kind: "other_place", label: "Depot Köln", custom: false }),
      day({ kind: "other_place", label: "Köln Süd", custom: false }, { date: "2026-10-06" }),
      day({ kind: "other_place", label: "Depot Köln", custom: false }, { date: "2026-10-07" }),
      day({ kind: "own_depot" }, { date: "2026-10-08" }),
    ]);
    expect(m.legend).toEqual([
      { code: "KÖL", label: "Depot Köln" },
      { code: "KÖ2", label: "Köln Süd" },
    ]);
  });

  it("без чужих мест легенда пуста", () => {
    expect(build([day({ kind: "own_depot" })]).legend).toEqual([]);
  });

  it("строки — по имени, клетки — в порядке дат, пропущенный день пуст", () => {
    const m = build([
      day({ kind: "own_depot" }, { employee_id: "e2", name: "Popescu", date: "2026-10-06" }),
      day({ kind: "own_depot" }, { employee_id: "e1", name: "Ivanov", date: "2026-10-07" }),
    ]);
    expect(m.rows.map((r) => r.name)).toEqual(["Ivanov", "Popescu"]);
    expect(m.rows[0].cells.map((c) => c.date)).toEqual(DATES);
    expect(m.rows[0].cells[0].kind).toBe("blank");
  });

  it("trackingFrom пробрасывается как есть", () => {
    expect(build([], { trackingFrom: "2026-10-12" }).trackingFrom).toBe("2026-10-12");
    expect(build([]).rows).toEqual([]);
  });
});

const HIDDEN = "anderer Ort";

describe("withoutNotes", () => {
  // Ivanov: заметка у дня с назначением и заметка у пустой субботы (строка details живёт только ради неё).
  const noted = () =>
    build([
      day({ kind: "own_depot" }, { date: "2026-10-06", note: "krank bis Fr" }),
      day({ kind: "unassigned" }, { date: "2026-10-10", note: "Samstag, ohne Einsatz" }),
    ]);
  it("ни одной заметки в details и ни одной точки", () => {
    const built = noted();
    const out = withoutNotes(built, HIDDEN);
    expect(out.details.every((d) => d.note === "")).toBe(true);
    expect(out.rows.flatMap((r) => r.cells).some((c) => c.note)).toBe(false);
    // Исходный лист не тронут: вызывающий может держать его для экрана.
    expect(built.rows[0].cells.some((c) => c.note)).toBe(true);
  });
  it("строка details пустого дня с заметкой исчезает, строка дня с назначением остаётся", () => {
    expect(noted().details.map((d) => d.date)).toEqual(["2026-10-06", "2026-10-10"]);
    expect(withoutNotes(noted(), HIDDEN).details.map((d) => d.date)).toEqual(["2026-10-06"]);
  });
});

describe("withoutNotes — место, вписанное руками, без текста", () => {
  // Колонка «где был» словами: у места — его подпись, как у экрана и у файла.
  const words = (s: CourierState) => (s.kind === "other_place" ? s.label : s.kind);
  const typed = (label: string): CourierState => ({ kind: "other_place", label, custom: true });
  const listed = (label: string): CourierState => ({ kind: "other_place", label, custom: false });
  const sheet = () =>
    build(
      [
        day(typed("Arzt / krank zu Hause"), { date: "2026-10-05" }),
        day(typed("Zahnarzt"), { employee_id: "e2", name: "Popescu", date: "2026-10-06" }),
        day(listed("Depot Nord"), { date: "2026-10-07" }),
        day({ kind: "drives", tours: [T("6405")] }, { date: "2026-10-08" }),
      ],
      { where: words },
    );
  const cellOn = (m: ReturnType<typeof build>, name: string, date: string) =>
    m.rows.find((r) => r.name === name)!.cells.find((c) => c.date === date)!;

  it("у фирмы вписанное название остаётся как есть (контроль)", () => {
    const m = sheet();
    expect(m.legend.map((l) => l.label)).toEqual(["Arzt / krank zu Hause", "Depot Nord", "Zahnarzt"]);
    expect(cellOn(m, "Ivanov", "2026-10-05").code).toBe("ARZ");
    expect(m.details.find((d) => d.date === "2026-10-05")!.where).toBe("Arzt / krank zu Hause");
  });

  it("все вписанные места — один код и одна строка легенды; текста нет ни в клетках, ни в легенде, ни в details", () => {
    const out = withoutNotes(sheet(), HIDDEN);
    expect(JSON.stringify(out)).not.toMatch(/Arzt|krank|Zahnarzt|ARZ|ZAH/);
    const a = cellOn(out, "Ivanov", "2026-10-05");
    const b = cellOn(out, "Popescu", "2026-10-06");
    expect(a.kind).toBe("place");
    expect(a.code).toBe(b.code);
    expect(out.legend.filter((l) => l.label === HIDDEN)).toEqual([{ code: a.code, label: HIDDEN }]);
    expect(out.details.find((d) => d.date === "2026-10-05")!.where).toBe(HIDDEN);
    expect(out.details.find((d) => d.date === "2026-10-06")!.where).toBe(HIDDEN);
  });

  it("локация из списка фирмы и номер тура не тронуты", () => {
    const out = withoutNotes(sheet(), HIDDEN);
    expect(cellOn(out, "Ivanov", "2026-10-07").code).toBe("NOR");
    expect(out.legend).toContainEqual({ code: "NOR", label: "Depot Nord" });
    expect(out.details.find((d) => d.date === "2026-10-07")!.where).toBe("Depot Nord");
    expect(cellOn(out, "Ivanov", "2026-10-08").code).toBe("6405");
    expect(out.legend).toHaveLength(2);
  });

  it("код нейтральной подписи не совпадает с кодом локации фирмы", () => {
    const out = withoutNotes(
      build([day(listed("Andernach"), { date: "2026-10-05" }), day(typed("Arzt"), { date: "2026-10-06" })], { where: words }),
      HIDDEN,
    );
    const firm = cellOn(out, "Ivanov", "2026-10-05").code;
    const hidden = cellOn(out, "Ivanov", "2026-10-06").code;
    expect(firm).toBe("AND");
    expect(hidden).not.toBe(firm);
    expect(out.legend).toEqual(expect.arrayContaining([{ code: "AND", label: "Andernach" }, { code: hidden, label: HIDDEN }]));
  });

  it("одно название и вписано, и выбрано из списка: день из списка остаётся, вписанный — скрыт", () => {
    const out = withoutNotes(
      build([day(listed("Depot Nord"), { date: "2026-10-05" }), day(typed("Depot Nord"), { date: "2026-10-06" })], { where: words }),
      HIDDEN,
    );
    expect(cellOn(out, "Ivanov", "2026-10-05").code).toBe("NOR");
    expect(out.details.find((d) => d.date === "2026-10-05")!.where).toBe("Depot Nord");
    expect(out.details.find((d) => d.date === "2026-10-06")!.where).toBe(HIDDEN);
    expect(out.legend.map((l) => l.label).sort()).toEqual(["Depot Nord", HIDDEN].sort());
  });

  it("вписанных мест нет — строки нейтральной подписи в легенде нет", () => {
    const out = withoutNotes(build([day(listed("Depot Nord"))], { where: words }), HIDDEN);
    expect(out.legend).toEqual([{ code: "NOR", label: "Depot Nord" }]);
  });
});

describe("withoutNotes — однофамильцы", () => {
  it("строка пустого дня одного Ivanov не выживает за счёт дня другого Ivanov", () => {
    const built = build([
      // e1: пустая суббота с заметкой — строка details живёт только ради неё.
      day({ kind: "unassigned" }, { employee_id: "e1", name: "Ivanov", date: "2026-10-10", note: "krank bis Fr" }),
      // e2: тёзка, в ту же субботу в своём депо.
      day({ kind: "own_depot" }, { employee_id: "e2", name: "Ivanov", date: "2026-10-10" }),
    ]);
    expect(built.details.map((d) => d.employee_id).sort()).toEqual(["e1", "e2"]);
    const out = withoutNotes(built, HIDDEN);
    expect(out.details).toEqual([{ date: "2026-10-10", employee_id: "e2", name: "Ivanov", where: "own_depot", note: "" }]);
  });
});

describe("кто в месяце не работал — в листе не стоит (решение 45)", () => {
  const ENTRY = { id: "x", kind: "own_depot", note: "" } as never;
  const NOTE = { id: "n", kind: "note", note: "позвонить" } as never;
  const outsideAll = (over: Partial<CourierDay> = {}) => DATES.map((date) => day({ kind: "outside" }, { employee_id: "gone", name: "Weg", date, ...over }));
  const worker = () => day({ kind: "own_depot" }, { date: "2026-10-05" });

  it("все дни месяца вне фирмы — строки нет ни на экране, ни в файле", () => {
    for (const external of [false, true]) {
      const m = build([...outsideAll(), worker()], { external });
      expect(m.rows.map((r) => r.name)).toEqual(["Ivanov"]);
    }
  });

  it("ушёл посреди месяца — строка есть, дни после ухода пустые и без пометки", () => {
    for (const external of [false, true]) {
      const m = build(
        [
          day({ kind: "own_depot" }, { date: "2026-10-05" }),
          day({ kind: "unassigned" }, { date: "2026-10-06" }),
          ...["07", "08", "09", "10"].map((d) => day({ kind: "outside" }, { date: `2026-10-${d}` })),
        ],
        { external },
      );
      expect(m.rows).toHaveLength(1);
      expect(m.rows[0].leftoverOnly).toBeUndefined();
      expect(m.rows[0].cells.map((c) => c.code)).toEqual(["HD", "—", "", "", "", ""]);
      expect(m.rows[0].cells.some((c) => c.leftover)).toBe(false);
    }
  });

  it("ушёл раньше, а живая запись на день месяца осталась: на экране строка с помеченной клеткой, в файле строки нет", () => {
    const days = [...outsideAll().map((d) => (d.date === "2026-10-07" ? { ...d, entry: ENTRY } : d)), worker()];
    const screen = build(days);
    const row = screen.rows.find((r) => r.employee_id === "gone")!;
    expect(row.leftoverOnly).toBe(true);
    expect(row.cells.map((c) => c.leftover ?? "")).toEqual(["", "", "entry", "", "", ""]);
    // Сама клетка остаётся пустой и серой: в счёт дней и в «по дням» она не идёт.
    expect(row.cells[2]).toMatchObject({ kind: "blank", code: "", note: false });
    expect(screen.details.some((d) => d.employee_id === "gone")).toBe(false);

    const file = build(days, { external: true });
    expect(file.rows.map((r) => r.employee_id)).toEqual(["e1"]);
    expect(JSON.stringify(file)).not.toMatch(/leftover/);
  });

  it("ушёл посреди месяца с записью на день после ухода — клетка помечена только на экране", () => {
    const days = [day({ kind: "own_depot" }, { date: "2026-10-05" }), day({ kind: "outside" }, { date: "2026-10-08", entry: ENTRY })];
    expect(build(days).rows[0].cells.find((c) => c.date === "2026-10-08")!.leftover).toBe("entry");
    expect(build(days, { external: true }).rows[0].cells.find((c) => c.date === "2026-10-08")!.leftover).toBeUndefined();
  });

  it("withoutNotes: пометка от одной заметки снимается, строка только ради неё уходит; пометка назначения остаётся", () => {
    const noteOnly = build([...outsideAll().map((d) => (d.date === "2026-10-07" ? { ...d, entry: NOTE, note: "позвонить" } : d)), worker()]);
    expect(noteOnly.rows.find((r) => r.employee_id === "gone")!.cells[2].leftover).toBe("note");
    const cleaned = withoutNotes(noteOnly, HIDDEN);
    expect(cleaned.rows.map((r) => r.employee_id)).toEqual(["e1"]);
    expect(JSON.stringify(cleaned)).not.toMatch(/leftover":"note|позвонить/);

    const placed = build([...outsideAll().map((d) => (d.date === "2026-10-07" ? { ...d, entry: ENTRY } : d)), worker()]);
    const kept = withoutNotes(placed, HIDDEN).rows.find((r) => r.employee_id === "gone")!;
    expect(kept.cells[2].leftover).toBe("entry");
  });
});
