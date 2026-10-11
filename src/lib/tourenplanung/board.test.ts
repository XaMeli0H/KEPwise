import { describe, expect, it } from "vitest";
import { buildBoard, vehicleLabel, candidatesFor, internDaysOnTour, internPairingsOn, internsWithoutDay, pairCardState, pairSuggestions, type BoardEmployee, type BoardInput, type BoardTour } from "./board";
import { tourSegments, personSegments } from "./segments";
import { buildSheet, stammLabel } from "./sheet";
import { addDays, defaultWeek, isoWeekNumber, mondayOf, resolveDay, resolveWeek, weekDays, weekday } from "./week";
import type { TourPlanEntry } from "@/types/database";

// Неделя 14–19.09.2026: понедельник 14-е, четверг 17-е.
const MON = "2026-09-14";
const DAYS6 = weekDays(MON, "mon_sat");
const DAYS5 = weekDays(MON, "mon_fri");

const emp = (id: string, over: Partial<BoardEmployee> = {}): BoardEmployee => ({
  id,
  full_name: id,
  is_driver: true,
  is_flex: false,
  employed_since: "2024-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
  ...over,
});
const tour = (id: string, num: string, stamm: string | null, over: Partial<BoardTour> = {}): BoardTour => ({
  id, tour_number: num, zone: null, is_active: true, assigned_employee_id: stamm, ...over,
});
let seq = 0;
const entry = (over: Partial<TourPlanEntry> & { plan_date: string; employee_id: string; kind: TourPlanEntry["kind"] }): TourPlanEntry => ({
  id: `e${++seq}`,
  organization_id: "org",
  tour_id: null,
  with_employee_id: null,
  created_by: null,
  created_at: "2026-09-13T10:00:00Z",
  removed_by: null,
  removed_at: null,
  ...over,
});

function input(over: Partial<BoardInput> = {}): BoardInput {
  return { days: DAYS6, today: "2026-09-17", tours: [], employees: [], vehicles: [], absences: [], entries: [], ...over };
}

describe("week", () => {
  it("понедельник недели, дни по настройке компании, KW", () => {
    expect(mondayOf("2026-09-17")).toBe(MON);
    expect(mondayOf("2026-09-20")).toBe(MON); // воскресенье — ещё та же неделя
    expect(mondayOf(MON)).toBe(MON);
    expect(DAYS5).toHaveLength(5);
    expect(DAYS6[5]).toBe("2026-09-19");
    expect(weekday("2026-09-19")).toBe(6);
    expect(isoWeekNumber("2026-09-17")).toBe(38);
    expect(isoWeekNumber("2026-01-01")).toBe(1);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("параметры адреса: мусор → сегодняшняя неделя, день только внутри недели", () => {
    expect(resolveWeek("2026-09-19", "2026-09-01")).toBe(MON);
    expect(resolveWeek("мусор", "2026-09-17")).toBe(MON);
    // Воскресенье 13.09: рабочие дни прошли — по умолчанию следующая неделя; суббота у пн–сб ещё эта.
    expect(defaultWeek("2026-09-13")).toBe(MON);
    expect(defaultWeek("2026-09-12")).toBe(MON);
    expect(defaultWeek("2026-09-12", "mon_sat")).toBe("2026-09-07");
    expect(resolveWeek(undefined, "2026-09-13")).toBe(MON);
    expect(resolveWeek(undefined, "2026-09-17")).toBe(MON);
    expect(resolveDay("2026-09-18", DAYS6, "2026-09-17")).toBe("2026-09-18");
    expect(resolveDay("2026-10-01", DAYS6, "2026-09-17")).toBe("2026-09-17");
    expect(resolveDay(undefined, DAYS6, "2026-10-01")).toBe(MON);
  });
});

describe("buildBoard — пусто", () => {
  it("без туров — доска пустая, счётчики нули", () => {
    const b = buildBoard(input());
    expect(b.tours).toEqual([]);
    expect(b.counters.every((c) => c.holes === 0 && c.flex_open === 0)).toBe(true);
  });
  it("импорт: 36 туров без ответственного — все flex, не дыры; машина из vehicles.tour_id", () => {
    const tours = Array.from({ length: 36 }, (_, i) => tour(`t${i}`, String(6400 + i), null));
    const b = buildBoard(input({ tours, vehicles: [{ id: "v1", fleet_number: "12", plate_number: "B-KEP 1012", assigned_employee_id: null, tour_id: "t0" }] }));
    expect(b.no_owner_tours).toBe(36);
    expect(b.counters[0].holes).toBe(0);
    expect(b.counters[0].flex_open).toBe(36);
    expect(b.tours[0].cells[0].kind).toBe("flex");
    expect(b.tours[0].cells[0].vehicle_label).toBe("B-KEP 1012");
    expect(b.tours[0].cells[0].vehicle_id).toBe("v1");
  });
  it("офис и не вышедший в «Людях» не появляются; стажёр без записи — без водителя", () => {
    const employees = [
      emp("office", { is_driver: false }),
      emp("future", { employed_since: "2026-10-01" }),
      emp("intern", { employed_since: null, internship_started_on: "2026-09-01" }),
    ];
    const b = buildBoard(input({ employees }));
    expect(b.people.map((p) => p.employee.id)).toEqual(["intern", "future"]);
    expect(b.people[0].group).toBe("intern");
    expect(b.people[0].cells[0].kind).toBe("intern_none");
    expect(b.people[1].cells[0].kind).toBe("not_started");
    expect(b.counters[0].interns_without).toBe(1);
    expect(candidatesFor(b, [DAYS6[0]], null).map((c) => c.employee_id)).toEqual(["intern"]);
  });
});

describe("buildBoard — отсутствия и замены", () => {
  const employees = [emp("krauter"), emp("diaconu", { is_flex: true }), emp("krol", { is_flex: true }), emp("sivodin")];
  const tours = [tour("t6431", "6431", "krauter"), tour("t6455", "6455", null), tour("t6404", "6404", "sivodin")];
  const absences = [{ employee_id: "krauter", starts_on: "2026-09-17", ends_on: "2026-09-25", reason: "vacation" as const }];

  it("отпуск с четверга: Пн–Ср Stammfahrer, Чт–Сб дыра с причиной; счётчик по дням", () => {
    const b = buildBoard(input({ tours, employees, absences }));
    const row = b.tours.find((r) => r.tour.id === "t6431")!;
    expect(row.cells.map((c) => c.kind)).toEqual(["stamm", "stamm", "stamm", "hole", "hole", "hole"]);
    expect(row.cells[3].stamm_absent?.absence.reason).toBe("vacation");
    expect(b.counters.map((c) => c.holes)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(tourSegments(row.cells).map((s) => [s.from, s.span, s.cell.kind])).toEqual([[0, 3, "stamm"], [3, 3, "hole"]]);
  });

  it("замена Чт–Сб закрывает дыру; человек на flex-туре — planned; Stammfahrer занят у себя", () => {
    const entries = [
      ...["2026-09-17", "2026-09-18", "2026-09-19"].map((d) => entry({ plan_date: d, employee_id: "diaconu", kind: "replacement", tour_id: "t6431" })),
      entry({ plan_date: "2026-09-17", employee_id: "krol", kind: "flex", tour_id: "t6455" }),
    ];
    const b = buildBoard(input({ tours, employees, absences, entries }));
    const row = b.tours.find((r) => r.tour.id === "t6431")!;
    expect(row.cells[3].kind).toBe("planned");
    expect(row.cells[3].people.map((p) => p.name)).toEqual(["diaconu"]);
    expect(row.cells[3].stamm_absent?.name).toBe("krauter"); // подпись «за Krauter»
    expect(b.counters[3].holes).toBe(0);
    expect(b.tours.find((r) => r.tour.id === "t6455")!.cells[3].kind).toBe("planned");
    const diaconu = b.people.find((p) => p.employee.id === "diaconu")!;
    expect(diaconu.group).toBe("flex");
    expect(diaconu.cells[3].kind).toBe("tour");
    expect(diaconu.cells[0].kind).toBe("free");
    // кандидаты на Пт: FLEX свободный первым, занятый flex с пометкой, Stammfahrer чужого тура — занят
    const cands = candidatesFor(b, ["2026-09-18"], "t6455");
    expect(cands[0].employee_id).toBe("krol"); // свободен в Пт
    expect(cands.find((c) => c.employee_id === "diaconu")!.days[0].tours).toEqual(["6431"]);
    expect(cands.find((c) => c.employee_id === "sivodin")!.days[0].tours).toEqual(["6404"]);
    expect(cands.find((c) => c.employee_id === "krauter")).toBeUndefined(); // отсутствует все дни
  });

  it("замена на присутствующего Stammfahrer вытесняет его на день: он свободен, тур закрыт заменой", () => {
    const emps = [emp("a"), emp("b")];
    const t1 = tour("t1", "1", "a");
    const t2 = tour("t2", "2", null);
    const b = buildBoard(input({ tours: [t1, t2], employees: emps, entries: [entry({ plan_date: DAYS6[0], employee_id: "b", kind: "replacement", tour_id: "t1" })] }));
    const cell = b.tours.find((r) => r.tour.id === "t1")!.cells[0];
    expect(cell.kind).toBe("planned");
    expect(cell.people.find((p) => p.kind === "stamm")?.displaced).toBe(true);
    expect(cell.people.filter((p) => !p.displaced).map((p) => p.employee_id)).toEqual(["b"]);
    expect(b.counters[0].holes).toBe(0);
    const a = b.people.find((p) => p.employee.id === "a")!;
    expect(a.cells[0].kind).toBe("free"); // вытеснен — свободен для других туров
    expect(a.cells[1].kind).toBe("tour");
    expect(candidatesFor(b, [DAYS6[0]], "t2").find((c) => c.employee_id === "a")!.days[0].free).toBe(true);
  });

  it("ошибся: замена стоит, но человек заболел в среду — клетка снова дыра, запись зачёркнута", () => {
    const entries = DAYS6.map((d) => entry({ plan_date: d, employee_id: "krol", kind: "replacement", tour_id: "t6431" }));
    const abs = [
      ...absences,
      { employee_id: "krol", starts_on: "2026-09-16", ends_on: null, reason: "sick" as const },
    ];
    const b = buildBoard(input({ tours, employees, absences: abs, entries }));
    const row = b.tours.find((r) => r.tour.id === "t6431")!;
    expect(row.cells[3].kind).toBe("hole");
    expect(row.cells[3].people[0]).toMatchObject({ name: "krol", absent: { reason: "sick" } });
    // Пн–Вт Krol здоров, Stammfahrer на месте: живая замена вытесняет его на день (решение 13.09)
    expect(row.cells[0].kind).toBe("planned");
    expect(row.cells[0].people.map((p) => `${p.name}${p.displaced ? "*" : ""}`)).toEqual(["krauter*", "krol"]);
    // отменённая запись не считается
    const removed = entries.map((e) => ({ ...e, removed_at: "2026-09-16T08:00:00Z" }));
    const b2 = buildBoard(input({ tours, employees, absences: abs, entries: removed }));
    expect(b2.tours.find((r) => r.tour.id === "t6431")!.cells[3].people).toEqual([]);
  });

  it("стажёр едет с водителем: бейдж у тура; водитель заболел — стажёр без водителя", () => {
    const employees2 = [...employees, emp("rusu", { employed_since: null, internship_started_on: "2026-09-01" })];
    const entries = DAYS6.map((d) => entry({ plan_date: d, employee_id: "rusu", kind: "intern", with_employee_id: "sivodin" }));
    const abs = [{ employee_id: "sivodin", starts_on: "2026-09-18", ends_on: "2026-09-18", reason: "sick" as const }];
    const b = buildBoard(input({ tours, employees: employees2, absences: abs, entries }));
    const t6404 = b.tours.find((r) => r.tour.id === "t6404")!;
    expect(t6404.cells[0].interns.map((i) => i.name)).toEqual(["rusu"]);
    expect(t6404.cells[4].kind).toBe("hole");
    expect(t6404.cells[4].interns).toEqual([]);
    const rusu = b.people.find((p) => p.employee.id === "rusu")!;
    expect(rusu.cells[0].kind).toBe("intern_ok");
    expect(rusu.cells[4].kind).toBe("intern_none");
    expect(b.counters[4].interns_without).toBe(1);
    expect(personSegments(rusu.cells).map((s) => s.span)).toEqual([4, 1, 1]);
    // Запись при выпавшем водителе не пропадает: клетка знает, с кем и почему нельзя — есть чем убрать.
    expect(rusu.cells[4].with).toMatchObject({ employee_id: "sivodin", entry_id: entries[4].id, absent: { reason: "sick" }, gone: false, moved: false });
    expect(rusu.cells[0].with).toMatchObject({ employee_id: "sivodin", absent: null, gone: false });
    // На листе стажёр «mit sivodin» — по живому дню, а не по первой попавшейся записи.
    expect(buildSheet(b).pools.interns).toEqual([{ name: "rusu", with: "sivodin", days: [] }]);
  });

  it("стажёр едет с тем, кого нет в локации (переехал): без водителя, запись видна как moved", () => {
    const employees2 = [...employees, emp("rusu", { employed_since: null, internship_started_on: "2026-09-01" })];
    const entries = [entry({ plan_date: DAYS6[0], employee_id: "rusu", kind: "intern", with_employee_id: "somebody-else" })];
    const b = buildBoard(input({ tours, employees: employees2, entries }));
    const rusu = b.people.find((p) => p.employee.id === "rusu")!;
    expect(rusu.cells[0].kind).toBe("intern_none");
    expect(rusu.cells[0].with).toMatchObject({ employee_id: "somebody-else", entry_id: entries[0].id, absent: null, gone: true, moved: true });
    expect(b.tours.every((r) => r.cells[0].interns.length === 0)).toBe(true);
    expect(b.counters[0].interns_without).toBe(1);
    expect(buildSheet(b).pools.interns).toEqual([{ name: "rusu", with: null, days: [] }]);
  });

  it("замена из другой локации (employee_id не среди сотрудников): дыра остаётся дырой, запись — moved", () => {
    const entries = ["2026-09-17", "2026-09-18"].map((d) => entry({ plan_date: d, employee_id: "moved-away", kind: "replacement", tour_id: "t6431" }));
    const b = buildBoard(input({ tours, employees, absences, entries }));
    const row = b.tours.find((r) => r.tour.id === "t6431")!;
    expect(row.cells[3].kind).toBe("hole");
    expect(row.cells[3].people[0]).toMatchObject({ employee_id: "moved-away", name: "—", gone: true, moved: true, absent: null });
    expect(b.counters.map((c) => c.holes)).toEqual([0, 0, 0, 1, 1, 1]);
    // На flex-туре такая запись тоже не закрывает тур.
    const b2 = buildBoard(input({ tours, employees, entries: [entry({ plan_date: DAYS6[0], employee_id: "moved-away", kind: "flex", tour_id: "t6455" })] }));
    expect(b2.tours.find((r) => r.tour.id === "t6455")!.cells[0].kind).toBe("flex");
    expect(b2.counters[0].flex_open).toBe(1);
    // Живая запись помечена явно: не moved, не gone.
    expect(b.tours.find((r) => r.tour.id === "t6404")!.cells[0].people[0]).toMatchObject({ gone: false, moved: false });
  });
});

describe("buildBoard — через время", () => {
  it("прошлая неделя: уволенный и архивированный позже ещё Stammfahrer, а не «уволен» (OPS M3)", () => {
    // Ушёл 30.09 и в архиве с 01.10 — неделя 14–19.09 показывает его на туре и в «Людях».
    const employees = [
      emp("left-later", { employed_until: "2026-09-30", archived_at: "2026-10-01T08:00:00Z" }),
      emp("arch-later", { archived_at: "2026-10-01T08:00:00Z" }),
    ];
    const tours = [tour("t1", "6402", "left-later"), tour("t2", "6403", "arch-later")];
    const b = buildBoard(input({ tours, employees, today: "2026-10-05" }));
    expect(b.tours.map((r) => r.cells[0].kind)).toEqual(["stamm", "stamm"]);
    expect(b.people.map((p) => p.employee.id).sort()).toEqual(["arch-later", "left-later"]);
  });
  it("архив без даты ухода действует со дня архивации", () => {
    const employees = [emp("arch", { archived_at: "2026-09-16T10:00:00Z" })];
    const b = buildBoard(input({ tours: [tour("t1", "6402", "arch")], employees }));
    expect(b.tours[0].cells.map((c) => c.kind)).toEqual(["stamm", "stamm", "no_owner", "no_owner", "no_owner", "no_owner"]);
  });
  it("уволенный Stammfahrer — тур без ответственного, не дыра; в «Людях» его нет", () => {
    const employees = [emp("gone", { employed_until: "2026-09-10" }), emp("arch", { archived_at: "2026-09-01T00:00:00Z" })];
    const tours = [tour("t1", "6402", "gone"), tour("t2", "6403", "arch")];
    const b = buildBoard(input({ tours, employees }));
    expect(b.tours.map((r) => r.cells[0].kind)).toEqual(["no_owner", "no_owner"]);
    expect(b.counters[0].holes).toBe(0);
    expect(b.no_owner_tours).toBe(2);
    expect(b.people).toEqual([]);
  });
  it("ушедший в середине недели: до даты ухода — на месте, после — тур без хозяина; его запись на будущее — gone", () => {
    const employees = [emp("leaving", { employed_until: "2026-09-16" }), emp("krol", { is_flex: true })];
    const tours = [tour("t1", "6402", "leaving"), tour("t2", "6455", null)];
    const entries = [entry({ plan_date: "2026-09-18", employee_id: "leaving", kind: "flex", tour_id: "t2" })];
    const b = buildBoard(input({ tours, employees, entries }));
    expect(b.tours[0].cells.map((c) => c.kind)).toEqual(["stamm", "stamm", "stamm", "no_owner", "no_owner", "no_owner"]);
    expect(b.tours[1].cells[4].kind).toBe("flex");
    expect(b.tours[1].cells[4].people[0].gone).toBe(true);
  });
  it("открытый больничный — дыра до конца недели", () => {
    const b = buildBoard(input({
      tours: [tour("t1", "6402", "a")],
      employees: [emp("a")],
      absences: [{ employee_id: "a", starts_on: "2026-08-01", ends_on: null, reason: "sick" }],
    }));
    expect(b.tours[0].cells.every((c) => c.kind === "hole")).toBe(true);
  });
});

describe("candidatesFor — уход и выход посреди периода", () => {
  // Увольнение ставят будущей датой, поэтому человек работает до своего последнего
  // дня. Диспетчер открывает понедельник с диапазоном «до конца недели» — водитель,
  // уходящий в среду, обязан быть в списке: понедельник и вторник он ещё ездит.
  const tours = [tour("t1", "6431", null)];

  it("уход в среду: остаётся кандидатом, дни после ухода помечены и в запись не идут", () => {
    const employees = [emp("leaving", { employed_until: "2026-09-16" }), emp("free")];
    const b = buildBoard(input({ tours, employees }));
    const c = candidatesFor(b, DAYS6, "t1").find((x) => x.employee_id === "leaving")!;
    expect(c.days.filter((d) => !d.absent).map((d) => d.date)).toEqual(["2026-09-14", "2026-09-15", "2026-09-16"]);
    // Панель записывает только дни без пометки, поэтому день после ухода закрыт тем же
    // флагом, что и отпуск; причина при этом названа отдельно — это не отпуск.
    expect(c.days[3]).toMatchObject({ absent: true, outside: true, free: false });
    expect(c.days[0]).toMatchObject({ absent: false, outside: false, free: true });
    // Свободного всю неделю предлагаем раньше уходящего: выбор по умолчанию не должен
    // упираться в человека, который доступен только половину дней.
    expect(candidatesFor(b, DAYS6, "t1").map((x) => x.employee_id)).toEqual(["free", "leaving"]);
  });

  it("ушёл до начала периода — не кандидат: ставить его некуда", () => {
    const employees = [emp("left", { employed_until: "2026-09-10" })];
    const b = buildBoard(input({ tours, employees }));
    expect(candidatesFor(b, DAYS6, "t1")).toEqual([]);
  });

  it("контракт с четверга: до выхода дни закрыты, с четверга человек доступен", () => {
    // Зеркальный случай: принятого со следующей недели нельзя ставить на понедельник,
    // но и прятать его от четверга незачем.
    const employees = [emp("newcomer", { employed_since: "2026-09-17" })];
    const b = buildBoard(input({ tours, employees }));
    const c = candidatesFor(b, DAYS6, "t1").find((x) => x.employee_id === "newcomer")!;
    expect(c.days.filter((d) => !d.absent).map((d) => d.date)).toEqual(["2026-09-17", "2026-09-18", "2026-09-19"]);
    expect(c.days[0]).toMatchObject({ absent: true, outside: true });
    // Диапазон целиком до выхода — предлагать нечего.
    expect(candidatesFor(b, DAYS6.slice(0, 3), "t1")).toEqual([]);
  });

  it("без даты ухода ничего не изменилось: все дни открыты", () => {
    const employees = [emp("steady")];
    const b = buildBoard(input({ tours, employees }));
    const c = candidatesFor(b, DAYS6, "t1").find((x) => x.employee_id === "steady")!;
    expect(c.days.every((d) => !d.absent && !d.outside && d.free)).toBe(true);
  });

  it("отпуск по-прежнему помечает день как отсутствие, а не как уход", () => {
    // Пометка одна на оба случая, поэтому важно, чтобы причина не смешалась:
    // «в отпуске» и «уже уволен» — разные подписи в панели.
    const employees = [emp("vacationer")];
    const absences = [{ employee_id: "vacationer", starts_on: "2026-09-17", ends_on: "2026-09-25", reason: "vacation" as const }];
    const b = buildBoard(input({ tours, employees, absences }));
    const c = candidatesFor(b, DAYS6, "t1").find((x) => x.employee_id === "vacationer")!;
    expect(c.days[3]).toMatchObject({ absent: true, outside: false });
  });
});

describe("buildSheet — лист на стену", () => {
  it("Stammfahrer красный с днями, Ersatz с днями, Start ab — первый день замены, пулы", () => {
    const employees = [emp("krauter"), emp("diaconu", { is_flex: true }), emp("krol", { is_flex: true }), emp("rusu", { employed_since: null, internship_started_on: "2026-09-01" })];
    const tours = [tour("t6431", "6431", "krauter"), tour("t6455", "6455", null)];
    const absences = [{ employee_id: "krauter", starts_on: "2026-09-17", ends_on: "2026-09-25", reason: "vacation" as const }];
    const entries = [
      ...["2026-09-17", "2026-09-18", "2026-09-19"].map((d) => entry({ plan_date: d, employee_id: "diaconu", kind: "replacement", tour_id: "t6431" })),
      entry({ plan_date: "2026-09-14", employee_id: "krol", kind: "flex", tour_id: "t6455" }),
      entry({ plan_date: "2026-09-14", employee_id: "rusu", kind: "intern", with_employee_id: "krol" }),
    ];
    const sheet = buildSheet(buildBoard(input({ tours, employees, absences, entries })));
    const r = sheet.rows.find((x) => x.tour_number === "6431")!;
    expect(r.absent_days).toEqual([3, 4, 5]);
    expect(r.ersatz).toEqual([{ name: "diaconu", days: [3, 4, 5], kind: "replacement", struck: false }]);
    expect(r.start_ab).toBe(3);
    const f = sheet.rows.find((x) => x.tour_number === "6455")!;
    expect(f.no_owner).toBe(true);
    expect(f.interns).toEqual(["rusu"]);
    expect(sheet.pools.absent).toEqual([{ name: "krauter", reason: "vacation", days: [3, 4, 5] }]);
    expect(sheet.pools.flex.find((p) => p.name === "krol")!.free_days).toEqual([1, 2, 3, 4, 5]);
    expect(sheet.pools.interns).toEqual([{ name: "rusu", with: "krol", days: [] }]);
  });
});

describe("счётчик туров без ответственного", () => {
  it("уход в СЕРЕДИНЕ недели уже делает тур бесхозным", () => {
    // Человек уходит в среду 16.09: в понедельник он ещё работает, и счётчик,
    // смотревший на первый день недели, отвечал «ответственный есть», пока
    // половина клеток уже была пустой.
    const leaving = emp("leaving", { employed_until: "2026-09-16" });
    const board = buildBoard(input({ tours: [tour("t1", "T-1", "leaving")], employees: [leaving] }));
    expect(board.no_owner_tours).toBe(1);
    const kinds = board.tours[0].cells.map((c) => c.kind);
    // Понедельник–среда ещё за ним, с четверга — некому.
    expect(kinds[0]).not.toBe("no_owner");
    expect(kinds[3]).toBe("no_owner");
  });

  it("уход ПОСЛЕ недели бесхозным тур не делает", () => {
    const later = emp("later", { employed_until: "2026-10-31" });
    const board = buildBoard(input({ tours: [tour("t2", "T-2", "later")], employees: [later] }));
    expect(board.no_owner_tours).toBe(0);
  });
});

describe("лист на стену — уходящий Stammfahrer (OPS M10)", () => {
  const dl = (idx: number[]) => idx.join(",");
  it("уходит в среду: дни после ухода помечены ✗, тур не «его» на всю неделю", () => {
    const employees = [emp("leaving", { employed_until: "2026-09-16" })];
    const sheet = buildSheet(buildBoard(input({ tours: [tour("t1", "6402", "leaving")], employees })));
    expect(sheet.rows[0].gone_days).toEqual([3, 4, 5]);
    expect(sheet.rows[0].no_owner).toBe(false);
    expect(stammLabel(sheet.rows[0], dl)).toEqual({ text: "leaving (✗ 3,4,5)", struck: false });
  });
  it("ушёл до недели: зачёркнут, а не напечатан водителем", () => {
    const employees = [emp("left", { employed_until: "2026-09-10" })];
    const sheet = buildSheet(buildBoard(input({ tours: [tour("t1", "6402", "left")], employees })));
    expect(stammLabel(sheet.rows[0], dl)).toEqual({ text: "✗ left", struck: true });
  });
  it("тур без хозяина — flex, живой Stammfahrer — просто имя", () => {
    const sheet = buildSheet(buildBoard(input({ tours: [tour("t1", "6402", null), tour("t2", "6403", "ok")], employees: [emp("ok")] })));
    expect(stammLabel(sheet.rows[0], dl).text).toBe("flex");
    expect(stammLabel(sheet.rows[1], dl)).toEqual({ text: "ok", struck: false });
  });
});

describe("стажёр без водителя на туре (OPS L12)", () => {
  it("замену водителя сняли — стажёр больше не «едет с X»", () => {
    // flexy стоит FLEX-ом только в понедельник; стажёр записан «с flexy» на пн и вт.
    const employees = [emp("flexy", { is_flex: true }), emp("rusu", { internship_started_on: "2026-09-01", employed_since: null })];
    const tours = [tour("t1", "6402", null)];
    const entries = [
      entry({ plan_date: DAYS6[0], employee_id: "flexy", kind: "flex", tour_id: "t1" }),
      entry({ plan_date: DAYS6[0], employee_id: "rusu", kind: "intern", with_employee_id: "flexy" }),
      entry({ plan_date: DAYS6[1], employee_id: "rusu", kind: "intern", with_employee_id: "flexy" }),
    ];
    const b = buildBoard(input({ tours, employees, entries }));
    const rusu = b.people.find((p) => p.employee.id === "rusu")!;
    expect(rusu.cells[0].kind).toBe("intern_ok");
    expect(rusu.cells[1].kind).toBe("intern_none");
    expect(rusu.cells[1].with).toMatchObject({ employee_id: "flexy", off_tour: true });
  });
});

describe("счётчик «Стажёры без водителя» ведёт в «Люди» (владелец 30.09; 11.10 — День стал календарным)", () => {
  const c = (date: string, n: number) => ({ date, holes: 0, interns_without: n, flex_open: 0 });
  it("день с максимумом; сегодня — если там столько же; нет стажёров — никуда", () => {
    const counters = [c("2026-09-14", 1), c("2026-09-15", 2), c("2026-09-16", 2)];
    expect(internsWithoutDay(counters, "2026-09-14")).toBe("2026-09-15");
    expect(internsWithoutDay(counters, "2026-09-16")).toBe("2026-09-16");
    expect(internsWithoutDay([c("2026-09-14", 0)], "2026-09-14")).toBeNull();
    expect(internsWithoutDay([], "2026-09-14")).toBeNull();
  });
  it("страница делает счётчик ссылкой в «Люди»: там стажёр без водителя виден и ставится", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/app/(app)/tourenplanung/page.tsx", "utf8");
    const block = page.slice(page.indexOf("internsWithout > 0"), page.indexOf("tpInternsWithoutCount"));
    expect(block).toMatch(/<Link[\s\S]*href=\{href\(\{ view: "people" \}\)\}/);
  });
});

describe("pairSuggestions — с кем дальше ехать стажёру (вариант C, 30.09)", () => {
  // Неделя пн 14 – сб 19.09, сегодня ср 16.09. Rusu — стажёр, пн–вт ездил с Ionescu (6405).
  const TODAY = "2026-09-16";
  const rusu = emp("rusu", { full_name: "Andrei Rusu", employed_since: null, internship_started_on: "2026-09-01" });
  const pop = emp("pop", { full_name: "Dan Popescu", employed_since: null, internship_started_on: "2026-09-01" });
  const drivers = [
    emp("ion", { full_name: "Ion Ionescu" }),
    emp("popa", { full_name: "Mihai Popa" }),
    emp("wis", { full_name: "Jan Wiśniewski" }),
  ];
  const tours = [tour("t5", "6405", "ion"), tour("t1", "6401", "popa"), tour("t6", "6406", "wis")];
  const rode = (d: string, withId = "ion", who = "rusu") => entry({ plan_date: d, employee_id: who, kind: "intern", with_employee_id: withId });
  const base = (over: Partial<BoardInput> = {}) =>
    input({ today: TODAY, tours, employees: [...drivers, rusu], entries: [rode("2026-09-14"), rode("2026-09-15")], ...over });

  it("прежний водитель первым, дальше полные по номеру тура; прошлые дни не предлагаются", () => {
    const [p] = pairSuggestions(buildBoard(base()), TODAY);
    expect(p.intern_id).toBe("rusu");
    expect(p.days).toEqual(["2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"]);
    expect(p.rode_before).toEqual({ driver_id: "ion", driver_name: "Ion Ionescu", tour_number: "6405", days: ["2026-09-14", "2026-09-15"] });
    expect(p.suggestions.map((s) => [s.driver_id, s.reason, s.full])).toEqual([
      ["ion", "rode_before", true],
      ["popa", "free", true],
      ["wis", "free", true],
    ]);
    expect(p.suggestions[0].tour_number).toBe("6405");
  });

  it("день в прошлом без пары не попадает в подсказку", () => {
    // Пн без записи — прошлое; остаются только дни от сегодня.
    const [p] = pairSuggestions(buildBoard(base({ entries: [] })), TODAY);
    expect(p.days[0]).toBe(TODAY);
    expect(p.rode_before).toBeNull();
    expect(p.suggestions.every((s) => s.reason === "free")).toBe(true);
  });

  it("водитель отсутствует один день — частичное покрытие, в конце списка, даже если ездил раньше", () => {
    const b = buildBoard(base({ absences: [{ employee_id: "ion", starts_on: "2026-09-18", ends_on: "2026-09-18", reason: "sick" }] }));
    const [p] = pairSuggestions(b, TODAY);
    const last = p.suggestions[p.suggestions.length - 1];
    expect(last).toMatchObject({ driver_id: "ion", reason: "rode_before", full: false, days: ["2026-09-16", "2026-09-17", "2026-09-19"] });
    expect(p.suggestions[0].driver_id).toBe("popa");
  });

  it("водитель везёт другого стажёра один из дней — предлагается только на свободные дни", () => {
    const b = buildBoard(base({
      employees: [...drivers, rusu, pop],
      entries: [rode("2026-09-14"), rode("2026-09-15"), rode("2026-09-17", "popa", "pop")],
    }));
    const p = pairSuggestions(b, TODAY).find((x) => x.intern_id === "rusu")!;
    expect(p.suggestions.find((s) => s.driver_id === "popa")).toMatchObject({ full: false, days: ["2026-09-16", "2026-09-18", "2026-09-19"] });
    expect(p.suggestions.map((s) => s.driver_id)).toEqual(["ion", "wis", "popa"]);
  });

  it("водитель со стажёром на все нужные дни исключён", () => {
    const b = buildBoard(base({
      employees: [...drivers, rusu, pop],
      entries: [rode("2026-09-14"), rode("2026-09-15"), ...["2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"].map((d) => rode(d, "wis", "pop"))],
    }));
    const p = pairSuggestions(b, TODAY).find((x) => x.intern_id === "rusu")!;
    expect(p.suggestions.map((s) => s.driver_id)).toEqual(["ion", "popa"]);
    // У Popescu пара есть всю неделю — его в подсказке нет.
    expect(pairSuggestions(b, TODAY).some((x) => x.intern_id === "pop")).toBe(false);
  });

  it("никто не на туре — стажёр в списке, подсказок нет", () => {
    const b = buildBoard(base({ entries: [], absences: drivers.map((d) => ({ employee_id: d.id, starts_on: "2026-09-14", ends_on: "2026-09-19", reason: "vacation" as const })) }));
    const [p] = pairSuggestions(b, TODAY);
    expect(p.suggestions).toEqual([]);
    expect(p.none_reason).toBe("nobody_on_tour");
  });

  it("водители на туре есть, но каждый везёт своего стажёра — причина all_busy (F12)", () => {
    const busy = ["2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19"].flatMap((d) => [
      rode(d, "ion", "pop"), rode(d, "popa", "p2"), rode(d, "wis", "p3"),
    ]);
    const p2 = emp("p2", { employed_since: null, internship_started_on: "2026-09-01" });
    const p3 = emp("p3", { employed_since: null, internship_started_on: "2026-09-01" });
    const b = buildBoard(base({ employees: [...drivers, rusu, pop, p2, p3], entries: busy }));
    const p = pairSuggestions(b, TODAY).find((x) => x.intern_id === "rusu")!;
    expect(p.suggestions).toEqual([]);
    expect(p.none_reason).toBe("all_busy");
    expect(pairSuggestions(buildBoard(base()), TODAY)[0].none_reason).toBeNull();
  });

  it("стажёр в отпуске в дни без пары и FLEX с практикой — не в списке; неделя без стажёров — пусто", () => {
    const absent = buildBoard(base({ entries: [], absences: [{ employee_id: "rusu", starts_on: TODAY, ends_on: "2026-09-19", reason: "vacation" }] }));
    expect(pairSuggestions(absent, TODAY)).toEqual([]);
    const flex = buildBoard(base({ employees: [...drivers, { ...rusu, is_flex: true }], entries: [] }));
    expect(pairSuggestions(flex, TODAY)).toEqual([]);
    expect(pairSuggestions(buildBoard(base({ employees: drivers, entries: [] })), TODAY)).toEqual([]);
  });

  it("порядок детерминирован: равные — по номеру тура численно, потом по имени", () => {
    const more = [...drivers, emp("z", { full_name: "Aaron Z" })];
    const b = buildBoard(base({ employees: [...more, rusu], tours: [...tours, tour("t10", "640", "z")], entries: [] }));
    const [p] = pairSuggestions(b, TODAY);
    expect(p.suggestions.map((s) => s.tour_number)).toEqual(["640", "6401", "6405", "6406"]);
  });
});

describe("pairCardState — зелёное только без единого дня без пары (QA F6, 30.09)", () => {
  const TODAY = "2026-09-16";
  const rusu = emp("rusu", { full_name: "Andrei Rusu", employed_since: null, internship_started_on: "2026-09-01" });
  const ion = emp("ion", { full_name: "Ion Ionescu" });
  const rode = (d: string) => entry({ plan_date: d, employee_id: "rusu", kind: "intern", with_employee_id: "ion" });
  const mk = (over: Partial<BoardInput> = {}) =>
    buildBoard(input({ days: DAYS5, today: TODAY, tours: [tour("t5", "6405", "ion")], employees: [ion, rusu], ...over }));

  it("все дни недели с парой — all_ok", () => {
    expect(pairCardState(mk({ entries: DAYS5.map(rode) }), TODAY)).toEqual({ kind: "all_ok" });
  });
  it("без пары только прошедшие пн–вт — past_only, не all_ok", () => {
    const b = mk({ entries: DAYS5.slice(2).map(rode) });
    expect(pairSuggestions(b, TODAY)).toEqual([]);
    expect(pairCardState(b, TODAY)).toEqual({ kind: "past_only", days: 2, first: MON });
  });
  it("впереди есть дни без пары — suggest", () => {
    expect(pairCardState(mk(), TODAY).kind).toBe("suggest");
  });
  it("прошлая неделя — hidden, даже если всё с парой; стажёров нет — hidden", () => {
    expect(pairCardState(mk({ today: "2026-09-25", entries: DAYS5.map(rode) }), "2026-09-25")).toEqual({ kind: "hidden" });
    expect(pairCardState(mk({ today: "2026-09-25" }), "2026-09-25")).toEqual({ kind: "hidden" });
    expect(pairCardState(mk({ employees: [ion] }), TODAY)).toEqual({ kind: "hidden" });
  });
  it("впереди без пары только FLEX с практикой — hidden (счётчик страницы скажет сам)", () => {
    expect(pairCardState(mk({ employees: [ion, { ...rusu, is_flex: true }] }), TODAY)).toEqual({ kind: "hidden" });
  });
  it("страница прячет счётчик и при строке «прошедшие дни» — двух сигналов нет", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/app/(app)/tourenplanung/page.tsx", "utf8");
    expect(page).toMatch(/cardKind === "suggest" \|\| cardKind === "past_only"/);
  });
});

describe("пары стажёра в листе тура (QA F4, F5)", () => {
  const rusu = emp("rusu", { employed_since: null, internship_started_on: "2026-09-01" });
  const b = buildBoard(input({
    days: DAYS5,
    tours: [tour("t1", "6401", "ion"), tour("t2", "6402", "kaya")],
    employees: [emp("ion", { full_name: "Ion Ionescu" }), emp("kaya", { full_name: "Kerem Kaya" }), rusu],
    entries: [
      entry({ plan_date: DAYS5[0], employee_id: "rusu", kind: "intern", with_employee_id: "ion" }),
      entry({ plan_date: DAYS5[1], employee_id: "rusu", kind: "intern", with_employee_id: "kaya" }),
      entry({ plan_date: DAYS5[2], employee_id: "rusu", kind: "intern", with_employee_id: "kaya" }),
    ],
  }));
  it("internDaysOnTour — только дни с водителем этого тура", () => {
    expect(internDaysOnTour(b.tours[0], "rusu", DAYS5)).toEqual([DAYS5[0]]);
    expect(internDaysOnTour(b.tours[1], "rusu", DAYS5)).toEqual([DAYS5[1], DAYS5[2]]);
    expect(internDaysOnTour(b.tours[1], "rusu", [DAYS5[0]])).toEqual([]);
  });
  it("internPairingsOn — по водителям и только на выбранные дни", () => {
    expect(internPairingsOn(b, "rusu", DAYS5)).toEqual([
      { driver_id: "ion", driver_name: "Ion Ionescu", days: [DAYS5[0]] },
      { driver_id: "kaya", driver_name: "Kerem Kaya", days: [DAYS5[1], DAYS5[2]] },
    ]);
    expect(internPairingsOn(b, "rusu", [DAYS5[3]])).toEqual([]);
    expect(internPairingsOn(b, "nobody", DAYS5)).toEqual([]);
  });
});

describe("vehicleLabel", () => {
  it("госномер, а не номер программы (04.10)", () => {
    expect(vehicleLabel({ fleet_number: "37", plate_number: "B-KEP 1005" })).toBe("B-KEP 1005");
  });
  it("без госномера — «#номер программы», пробелы не считаются номером", () => {
    expect(vehicleLabel({ fleet_number: "37", plate_number: "  " })).toBe("#37");
    expect(vehicleLabel({ fleet_number: "37", plate_number: null })).toBe("#37");
  });
  it("нет ничего — пусто", () => {
    expect(vehicleLabel({ fleet_number: "", plate_number: null })).toBeNull();
  });
});

describe("стажёр — по показанной неделе, а не по сегодняшнему дню (04.10)", () => {
  // Сегодня 10.09 (прошлая неделя): практика идёт, контракт с понедельника 14.09.
  const oleksandr = emp("oleksandr", { internship_started_on: "2026-08-01", employed_since: MON });
  const tours = [tour("t1", "6412", "oleksandr")];

  it("на неделе, когда уже действует контракт, он водитель — не в «Praktikanten»", () => {
    const b = buildBoard(input({ days: DAYS5, today: "2026-09-10", tours, employees: [oleksandr] }));
    expect(b.people.find((p) => p.employee.id === "oleksandr")?.group).toBe("driver");
    expect(buildSheet(b).pools.interns).toEqual([]);
  });

  it("контракт посреди недели — в стажёрах с днями практики", () => {
    const midweek = emp("oleksandr", { internship_started_on: "2026-08-01", employed_since: "2026-09-16" });
    const b = buildBoard(input({ days: DAYS5, today: "2026-09-10", tours, employees: [midweek] }));
    expect(b.people.find((p) => p.employee.id === "oleksandr")?.group).toBe("intern");
    expect(buildSheet(b).pools.interns).toEqual([{ name: "oleksandr", with: null, days: [0, 1] }]);
  });
});
