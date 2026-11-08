// src/lib/tourenplanung/board.ts — доска Tourenplanung из карточек и записей.
//
// Ничего не хранится, кроме записей плана: Stammfahrer, машина, отсутствия,
// FLEX и стажёры берутся из туров, машин, отпусков, больничных и сотрудников
// на момент показа (спек 2026-09-13-tourenplanung). Чистая логика без I/O:
// страница собирает входы одной волной, доска считается здесь и тестируется.
import { isIntern } from "@/lib/personnel/internship";
import { dateIn } from "@/lib/i18n/datetime";
import type { TourPlanEntry, TourPlanKind } from "@/types/database";

export interface BoardTour {
  id: string;
  tour_number: string;
  zone: string | null;
  is_active: boolean;
  assigned_employee_id: string | null;
}

export interface BoardEmployee {
  id: string;
  full_name: string;
  is_driver: boolean;
  is_flex: boolean;
  employed_since: string | null;
  internship_started_on: string | null;
  employed_until: string | null;
  archived_at: string | null;
}

export interface BoardVehicle {
  id: string;
  /** Госномер: его и пишем в Tourenplanung (просьба владельца 04.10; с 23.10 номер по программе не показываем нигде). */
  plate_number: string | null;
  assigned_employee_id: string | null;
  tour_id: string | null;
}

export interface BoardLeave {
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
  /** vacation / unpaid / parental / other — из leaves; sick — из sick_leaves. */
  reason: "vacation" | "unpaid" | "parental" | "other" | "sick";
}

export interface BoardInput {
  days: string[];
  today: string;
  tours: BoardTour[];
  employees: BoardEmployee[];
  vehicles: BoardVehicle[];
  absences: BoardLeave[];
  entries: TourPlanEntry[];
  /** Пояс фирмы: день архивации — дата момента `archived_at` в нём, не UTC (T5, 27.09). */
  tz?: string | null;
}

/** Почему человека нет в этот день. */
export interface Absence {
  reason: BoardLeave["reason"];
  starts_on: string;
  ends_on: string | null;
}

export type CellKind =
  /** Stammfahrer на месте. */
  | "stamm"
  /** Замена (или человек на flex-туре) стоит. */
  | "planned"
  /** Stammfahrer отсутствует, замены нет. */
  | "hole"
  /** Тур без ответственного, никого не поставили. */
  | "flex"
  /** Stammfahrer ушёл или в архиве: назначить нового в карточке. */
  | "no_owner";

export interface CellPerson {
  employee_id: string;
  name: string;
  /** Человек стоит по записи, но в этот день отсутствует (заболел после плана). */
  absent: Absence | null;
  /** Ушёл или архивен — запись на будущее показана красным «уволен». */
  gone: boolean;
  /**
   * Записи с employee_id, которого нет среди сотрудников локации (человек
   * переехал в другое депо): имени нет, считается ушедшим (gone), а не живым —
   * иначе дыра выглядела бы закрытой.
   */
  moved: boolean;
  /**
   * Stammfahrer на месте, но на день поставлена замена: он вытеснен — в этот
   * день не ездит по своему туру и свободен для других (решение владельца
   * 13.09: «поставить» на присутствующего — это заменить, а не добавить второго).
   */
  displaced: boolean;
  entry_id: string | null;
  kind: "stamm" | TourPlanKind;
}

export interface TourCell {
  tour_id: string;
  date: string;
  kind: CellKind;
  /** Кто ездит в этот день (для дыры и flex — пусто; для planned — все поставленные). */
  people: CellPerson[];
  /** Отсутствующий Stammfahrer, если он есть — причина дыры или подпись у замены. */
  stamm_absent: { employee_id: string; name: string; absence: Absence } | null;
  /** Стажёры, едущие с водителями этого тура в этот день. */
  interns: { employee_id: string; name: string; entry_id: string; with_employee_id: string }[];
  /**
   * Машина: по водителю дня, иначе по vehicles.tour_id. Госномер, а не номер
   * программы — на стене и в выгрузке машину узнают по номеру на кузове
   * (04.10); без госномера — пусто (23.10: номер программы людям не показываем).
   */
  vehicle_label: string | null;
  /** Та же машина ссылкой — сравнивать по ней, а не по подписи (поиск водителя для ДТП). */
  vehicle_id: string | null;
}

/** Подпись машины в Tourenplanung: госномер; без него — пусто (23.10). */
export function vehicleLabel(v: Pick<BoardVehicle, "plate_number">): string | null {
  const plate = v.plate_number?.trim();
  return plate ? plate : null;
}

export interface TourRow {
  tour: BoardTour;
  stamm_name: string | null;
  cells: TourCell[];
}

export type PersonCellKind = "free" | "tour" | "absent" | "intern_ok" | "intern_none" | "not_started" | "gone";

export interface PersonCell {
  employee_id: string;
  date: string;
  kind: PersonCellKind;
  /** Туры человека в этот день (Stammfahrer или по записи). */
  tours: { tour_id: string; tour_number: string; entry_id: string | null; kind: "stamm" | TourPlanKind }[];
  absence: Absence | null;
  /**
   * Стажёр: с кем едет (имя) и запись; пусто — записи нет. Если водитель в этот
   * день отсутствует, ушёл или переехал (absent / gone / moved), клетка всё равно
   * intern_none — но запись видна и её можно убрать, а не ждать, пока всплывёт.
   */
  with: {
    employee_id: string;
    name: string;
    entry_id: string;
    absent: Absence | null;
    gone: boolean;
    moved: boolean;
    /**
     * Водитель на месте, но в этот день ни на одном туре (его замену сняли или его
     * вытеснили): стажёру не с кем ехать. До 27.09 клетка оставалась «едет с X»
     * (OPS L12).
     */
    off_tour: boolean;
  } | null;
}

export type PersonGroup = "flex" | "intern" | "absent" | "driver";

export interface PersonRow {
  employee: BoardEmployee;
  group: PersonGroup;
  cells: PersonCell[];
}

export interface DayCounters {
  date: string;
  holes: number;
  interns_without: number;
  flex_open: number;
}

export interface Board {
  days: string[];
  tours: TourRow[];
  people: PersonRow[];
  counters: DayCounters[];
  /** Сколько туров без ответственного (после импорта — все). */
  no_owner_tours: number;
}

const spans = (a: { starts_on: string; ends_on: string | null }, date: string) =>
  a.starts_on <= date && (a.ends_on === null || a.ends_on >= date);

/** Отсутствие человека в день: первое по дате начала. */
export function absenceOn(absences: BoardLeave[], employeeId: string, date: string): Absence | null {
  let best: Absence | null = null;
  for (const a of absences) {
    if (a.employee_id !== employeeId || !spans(a, date)) continue;
    if (!best || a.starts_on < best.starts_on) best = { reason: a.reason, starts_on: a.starts_on, ends_on: a.ends_on };
  }
  return best;
}

/**
 * Ушёл к этому дню — ставить нельзя, а как Stammfahrer — тур без хозяина.
 *
 * Считаем от даты, а не от флага: прошлые недели доски, период аудита топлива и
 * подсказка водителя к штрафу смотрят в прошлое, где уволенный ещё работал
 * (ночной QA 27.09, OPS M3). Последний рабочий день — `employed_until`; без него
 * архив действует со дня архивации (`archived_at` — момент, берём его дату В ПОЯСЕ
 * ФИРМЫ: архивация 00:30 по Берлину — это UTC-«вчера», и человек пропадал с доски на
 * день раньше; T5, 27.09).
 */
export function isGone(e: BoardEmployee, date: string, tz?: string | null): boolean {
  if (e.employed_until) return e.employed_until < date;
  return Boolean(e.archived_at && dateIn(e.archived_at, tz) <= date);
}

/** Ещё не вышел: ни контракт, ни практика не начались к этому дню. */
export function notStarted(e: BoardEmployee, date: string): boolean {
  const since = [e.employed_since, e.internship_started_on].filter(Boolean).sort()[0];
  return Boolean(since && since > date);
}

/** Кого вообще можно ставить: водитель, не ушёл, уже вышел. */
export function placeable(e: BoardEmployee, date: string, tz?: string | null): boolean {
  return e.is_driver && !isGone(e, date, tz) && !notStarted(e, date);
}

/**
 * Кто из стоящих на туре реально едет в этот день: не отсутствует, не ушёл и не
 * вытеснен заменой. Правило одно на весь проект — доска и аудит топлива читают
 * его отсюда, иначе «кто вёл тур» разошлось бы в двух местах.
 */
const isDriving = (p: CellPerson): boolean => !p.absent && !p.gone && !p.displaced;

/**
 * Кто фактически вёл тур в этот день — по уже посчитанной доске, а не заново:
 * замены, FLEX, отпуска, больничные и уволенные уже учтены в клетке. Стажёр за
 * руль своего тура не садится, он едет «с кем-то» (в `people` его нет).
 *
 * Живых людей на клетке может быть несколько (двух поставили на один тур) —
 * берём первого: доска кладёт Stammfahrer первым, дальше записи по порядку.
 * Тура или дня нет на доске — `null`, а не исключение: период аудита шире, чем
 * жизнь тура.
 */
export function driverOfTourOnDay(board: Board, tourId: string, day: string): string | null {
  const cell = board.tours.find((r) => r.tour.id === tourId)?.cells.find((c) => c.date === day);
  return cell?.people.find(isDriving)?.employee_id ?? null;
}

export function buildBoard(input: BoardInput): Board {
  const { days, tours, employees, vehicles, absences, entries } = input;
  const empById = new Map(employees.map((e) => [e.id, e]));
  const name = (id: string) => empById.get(id)?.full_name ?? "—";
  const live = entries.filter((e) => !e.removed_at);
  const vehicleByDriver = new Map<string, BoardVehicle>();
  const vehicleByTour = new Map<string, BoardVehicle>();
  for (const v of vehicles) {
    if (v.assigned_employee_id && !vehicleByDriver.has(v.assigned_employee_id)) vehicleByDriver.set(v.assigned_employee_id, v);
    if (v.tour_id && !vehicleByTour.has(v.tour_id)) vehicleByTour.set(v.tour_id, v);
  }
  const entriesByTourDate = new Map<string, TourPlanEntry[]>();
  const internsByDate = new Map<string, TourPlanEntry[]>();
  for (const e of live) {
    if (e.kind === "intern") {
      const list = internsByDate.get(e.plan_date) ?? [];
      list.push(e);
      internsByDate.set(e.plan_date, list);
    } else if (e.tour_id) {
      const key = `${e.tour_id}|${e.plan_date}`;
      const list = entriesByTourDate.get(key) ?? [];
      list.push(e);
      entriesByTourDate.set(key, list);
    }
  }

  // Кто на каком туре в день: Stammfahrer (если на месте) + записи.
  const driverOfTourDay = new Map<string, string[]>(); // tour|date → employee ids on the tour
  const toursOfPersonDay = new Map<string, PersonCell["tours"]>(); // emp|date → tours
  const push = (empId: string, date: string, t: PersonCell["tours"][number]) => {
    const key = `${empId}|${date}`;
    const list = toursOfPersonDay.get(key) ?? [];
    list.push(t);
    toursOfPersonDay.set(key, list);
  };

  const tourRows: TourRow[] = [];
  let noOwnerTours = 0;
  const sortedTours = [...tours].sort((a, b) => a.tour_number.localeCompare(b.tour_number, undefined, { numeric: true }));
  for (const tour of sortedTours) {
    const stamm = tour.assigned_employee_id ? empById.get(tour.assigned_employee_id) ?? null : null;
    // По ПОСЛЕДНЕМУ дню периода, а не по первому: человек, уходящий в среду, в
    // понедельник ещё работает, и счётчик по первому дню отвечал «ответственный
    // есть», пока половина клеток недели уже была пустой. Счётчик существует ради
    // вопроса «что останется без водителя», поэтому смотрит на конец периода.
    const ownerGone = stamm ? isGone(stamm, days[days.length - 1], input.tz) : false;
    if (!stamm || ownerGone) noOwnerTours++;
    const cells: TourCell[] = days.map((date) => {
      const planned = entriesByTourDate.get(`${tour.id}|${date}`) ?? [];
      const people: CellPerson[] = [];
      let stammAbsent: TourCell["stamm_absent"] = null;
      let stammPerson: CellPerson | null = null;
      let kind: CellKind;
      if (!stamm || isGone(stamm, date, input.tz)) {
        kind = stamm ? "no_owner" : "flex";
      } else {
        const abs = absenceOn(absences, stamm.id, date);
        if (abs) {
          stammAbsent = { employee_id: stamm.id, name: stamm.full_name, absence: abs };
          kind = "hole";
        } else {
          kind = "stamm";
          stammPerson = { employee_id: stamm.id, name: stamm.full_name, absent: null, gone: false, moved: false, displaced: false, entry_id: null, kind: "stamm" };
          people.push(stammPerson);
        }
      }
      for (const e of planned) {
        const emp = empById.get(e.employee_id);
        const abs = absenceOn(absences, e.employee_id, date);
        // Нет в списке локации (переехал в другое депо) — как ушедший: дыра остаётся дырой.
        const gone = emp ? isGone(emp, date, input.tz) : true;
        people.push({ employee_id: e.employee_id, name: name(e.employee_id), absent: abs, gone, moved: !emp, displaced: false, entry_id: e.id, kind: e.kind });
        if (!abs && !gone) {
          // Живая замена при присутствующем Stammfahrer вытесняет его на день.
          if (stammPerson) stammPerson.displaced = true;
          kind = "planned";
        }
      }
      // Замена или flex-человек — кто-то живой на туре; иначе дыра/flex как было.
      const driversToday = people.filter(isDriving).map((p) => p.employee_id);
      driverOfTourDay.set(`${tour.id}|${date}`, driversToday);
      for (const p of people) {
        if (p.displaced) continue; // вытесненный в этот день свободен, тур ему не считается
        push(p.employee_id, date, { tour_id: tour.id, tour_number: tour.tour_number, entry_id: p.entry_id, kind: p.kind });
      }
      const driverVehicle = driversToday.map((id) => vehicleByDriver.get(id)).find(Boolean);
      const fleet = driverVehicle ?? (stamm && !ownerGone ? vehicleByDriver.get(stamm.id) : undefined) ?? vehicleByTour.get(tour.id);
      return { tour_id: tour.id, date, kind, people, stamm_absent: stammAbsent, interns: [], vehicle_label: fleet ? vehicleLabel(fleet) : null, vehicle_id: fleet?.id ?? null };
    });
    tourRows.push({ tour, stamm_name: stamm?.full_name ?? null, cells });
  }

  // Стажёры: запись «едет с» привязывает к человеку; на доске туров — бейдж у его тура.
  const internCells = new Map<string, PersonCell["with"]>(); // intern|date
  for (const date of days) {
    for (const e of internsByDate.get(date) ?? []) {
      if (!e.with_employee_id) continue;
      const withEmp = empById.get(e.with_employee_id);
      const withAbsent = absenceOn(absences, e.with_employee_id, date);
      const withGone = withEmp ? isGone(withEmp, date, input.tz) : true;
      internCells.set(`${e.employee_id}|${date}`, {
        employee_id: e.with_employee_id,
        name: name(e.with_employee_id),
        entry_id: e.id,
        absent: withAbsent,
        gone: withGone,
        moved: !withEmp,
        off_tour: !(toursOfPersonDay.get(`${e.with_employee_id}|${date}`)?.length),
      });
      // Водитель выпал — стажёр без водителя; запись остаётся в клетке, чтобы её было чем убрать.
      if (withAbsent || withGone) continue;
      for (const row of tourRows) {
        const cell = row.cells.find((c) => c.date === date);
        if (cell && cell.people.some((p) => p.employee_id === e.with_employee_id && !p.absent && !p.gone)) {
          cell.interns.push({ employee_id: e.employee_id, name: name(e.employee_id), entry_id: e.id, with_employee_id: e.with_employee_id });
        }
      }
    }
  }

  // Люди: водители локации, группы FLEX / стажёры / отсутствуют / остальные.
  const people: PersonRow[] = [];
  for (const emp of employees) {
    // Архивный — только если на показанных днях он уже ушёл: в прошлых неделях он ещё работал.
    if (!emp.is_driver || (emp.archived_at && days.every((d) => isGone(emp, d, input.tz)))) continue;
    const cells: PersonCell[] = days.map((date) => {
      const gone = isGone(emp, date, input.tz);
      const abs = absenceOn(absences, emp.id, date);
      const tours = toursOfPersonDay.get(`${emp.id}|${date}`) ?? [];
      if (gone) return { employee_id: emp.id, date, kind: "gone", tours, absence: null, with: null };
      if (notStarted(emp, date)) return { employee_id: emp.id, date, kind: "not_started", tours: [], absence: null, with: null };
      if (abs) return { employee_id: emp.id, date, kind: "absent", tours, absence: abs, with: null };
      if (isIntern(emp, date)) {
        const w = internCells.get(`${emp.id}|${date}`) ?? null;
        const withLive = Boolean(w && !w.absent && !w.gone && !w.off_tour);
        return { employee_id: emp.id, date, kind: withLive ? "intern_ok" : "intern_none", tours, absence: null, with: w };
      }
      return { employee_id: emp.id, date, kind: tours.length ? "tour" : "free", tours, absence: null, with: null };
    });
    if (cells.every((c) => c.kind === "gone")) continue;
    const absentAll = cells.every((c) => c.kind === "absent" || c.kind === "gone");
    // Стажёр — по показанным дням, а не по сегодняшнему (просьба владельца 04.10):
    // у кого контракт начинается в понедельник, на следующей неделе уже водитель,
    // а раньше он висел в «Praktikanten» на любой неделе вперёд, пока не настанет
    // этот понедельник. Стажёр хотя бы в один показанный день — в группе стажёров.
    const intern = cells.some((c) => c.kind === "intern_ok" || c.kind === "intern_none");
    const group: PersonGroup = emp.is_flex ? "flex" : intern ? "intern" : absentAll ? "absent" : "driver";
    people.push({ employee: emp, group, cells });
  }
  const order: Record<PersonGroup, number> = { flex: 0, intern: 1, absent: 2, driver: 3 };
  people.sort((a, b) => order[a.group] - order[b.group] || a.employee.full_name.localeCompare(b.employee.full_name));

  const counters: DayCounters[] = days.map((date) => ({
    date,
    holes: tourRows.filter((r) => r.cells.find((c) => c.date === date)?.kind === "hole").length,
    interns_without: people.filter((p) => p.cells.find((c) => c.date === date)?.kind === "intern_none").length,
    flex_open: tourRows.filter((r) => r.cells.find((c) => c.date === date)?.kind === "flex").length,
  }));

  return { days, tours: tourRows, people, counters, no_owner_tours: noOwnerTours };
}

/**
 * Куда ведёт счётчик «Стажёры без водителя · N»: в «День», где их N (счётчик
 * показывает максимум по дням) — сегодня, если сегодня столько же, иначе первый
 * такой день недели. Там они стоят в «Не закрыто» с кнопкой «Закрыть». Нет ни
 * одного — `null` (счётчик не показан).
 */
export function internsWithoutDay(counters: DayCounters[], today: string): string | null {
  const max = Math.max(0, ...counters.map((c) => c.interns_without));
  if (max === 0) return null;
  if (counters.some((c) => c.date === today && c.interns_without === max)) return today;
  return counters.find((c) => c.interns_without === max)?.date ?? null;
}

/** Кого можно поставить на тур в эти дни, с пометкой занятости. */
export interface Candidate {
  employee_id: string;
  name: string;
  is_flex: boolean;
  intern: boolean;
  /**
   * По дням: свободен / на турах (номера) / ставить нельзя (`absent`).
   *
   * `absent` отвечает на вопрос «можно ли поставить его в этот день», а не
   * «в отпуске ли он»: панель предлагает к записи только дни без этой пометки,
   * поэтому день вне работы в фирме помечен так же, как отпуск. Чем именно день
   * закрыт — говорит `outside`.
   */
  days: { date: string; free: boolean; tours: string[]; absent: boolean; outside: boolean }[];
}

export function candidatesFor(board: Board, dates: string[], excludeTourId: string | null): Candidate[] {
  const out: Candidate[] = [];
  for (const row of board.people) {
    const cells = row.cells.filter((c) => dates.includes(c.date));
    if (!cells.length) continue;
    const intern = row.group === "intern";
    const days = cells.map((c) => {
      // Уход с середины периода перестал быть редкостью: увольнение теперь ставят
      // будущей датой, и человек работает до своего последнего дня. Раньше любой
      // такой день выкидывал его из списка целиком — диспетчер открывал понедельник
      // с диапазоном «до конца недели» и не находил водителя, который в понедельник
      // на работе. Закрываем день, а не человека; то же для ещё не начатого контракта.
      const outside = c.kind === "gone" || c.kind === "not_started";
      return {
        date: c.date,
        free: c.kind === "free",
        tours: c.tours.filter((t) => t.tour_id !== excludeTourId).map((t) => t.tour_number),
        absent: c.kind === "absent" || outside,
        outside,
      };
    });
    // Нет ни одного дня, куда его можно поставить — в списке ему делать нечего.
    if (days.every((d) => d.absent)) continue;
    out.push({ employee_id: row.employee.id, name: row.employee.full_name, is_flex: row.employee.is_flex, intern, days });
  }
  // FLEX первыми, потом полностью свободные, потом занятые; стажёры в конце (их не ставят, только «едет с»).
  const score = (c: Candidate) =>
    (c.intern ? 100 : 0) + (c.is_flex ? 0 : 10) + (c.days.every((d) => d.free) ? 0 : 5) + (c.days.some((d) => d.absent) ? 20 : 0);
  return out.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}

/** Водитель, с которым стажёру предлагают ехать в дни без пары. */
export interface PairSuggestion {
  driver_id: string;
  driver_name: string;
  /** Тур(ы) водителя в первый из предложенных дней, «6405» или «6405+6406». */
  tour_number: string;
  /** Нужные дни, в которые он на туре и без своего стажёра. */
  days: string[];
  /** `rode_before` — стажёр уже ездил с ним на этой неделе; `free` — просто свободен от стажёра. */
  reason: "rode_before" | "free";
  /** Покрывает все дни без пары. */
  full: boolean;
}

export interface InternPairing {
  intern_id: string;
  intern_name: string;
  /** Дни от сегодня, когда стажёр работает, а водителя у него нет. */
  days: string[];
  /** С кем ездил раньше на этой неделе (до первого дня без пары) — для подписи «пн–вт ездил с …». */
  rode_before: { driver_id: string; driver_name: string; tour_number: string | null; days: string[] } | null;
  suggestions: PairSuggestion[];
  /**
   * Почему подсказок нет (QA F12, 30.09): `nobody_on_tour` — в эти дни на турах
   * вообще никого (сначала поставить водителей), `all_busy` — водители на туре
   * есть, но каждый уже везёт своего стажёра. Подсказки есть — `null`.
   */
  none_reason: "nobody_on_tour" | "all_busy" | null;
}

/**
 * Подсказка «с кем дальше ехать стажёру» (вариант C, владелец 30.09).
 *
 * Берём дни от сегодня, где стажёр работает, но водителя нет (`intern_none`);
 * прошлые дни не предлагаем — их уже не поправить. Кандидат — человек, который в
 * этот день на туре и не везёт своего стажёра (стажёр в день едет с одним, и
 * водителю второго не подсаживаем). Порядок: полное покрытие раньше частичного;
 * внутри — тот, с кем стажёр уже ездил на этой неделе; дальше больше дней, номер
 * тура, имя. FLEX с датой практики стажёром не считается (как в листе тура).
 */
export function pairSuggestions(board: Board, today: string): InternPairing[] {
  const byId = new Map(board.people.map((p) => [p.employee.id, p]));
  // Кто в какой день уже везёт стажёра: date → driver ids.
  const carrying = new Map<string, Map<string, string>>(); // date → driver → intern
  for (const p of board.people) {
    for (const c of p.cells) {
      if (c.kind !== "intern_ok" || !c.with) continue;
      const m = carrying.get(c.date) ?? new Map<string, string>();
      m.set(c.with.employee_id, p.employee.id);
      carrying.set(c.date, m);
    }
  }
  const tourNumbers = (driverId: string, date: string) =>
    byId.get(driverId)?.cells.find((c) => c.date === date)?.tours.map((t) => t.tour_number).join("+") ?? "";
  const cmpTour = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

  const out: InternPairing[] = [];
  for (const row of board.people) {
    if (row.employee.is_flex) continue;
    const days = row.cells.filter((c) => c.kind === "intern_none" && c.date >= today).map((c) => c.date);
    if (!days.length) continue;
    const internId = row.employee.id;

    // С кем ездил раньше: последний день с парой до первого дня без пары.
    const earlierOk = row.cells.filter((c) => c.date < days[0] && c.kind === "intern_ok" && c.with);
    const last = earlierOk[earlierOk.length - 1];
    const rodeBefore = last?.with
      ? {
          driver_id: last.with.employee_id,
          driver_name: last.with.name,
          tour_number: tourNumbers(last.with.employee_id, last.date) || null,
          days: earlierOk.filter((c) => c.with!.employee_id === last.with!.employee_id).map((c) => c.date),
        }
      : null;

    const suggestions: PairSuggestion[] = [];
    for (const d of board.people) {
      if (d.employee.id === internId || d.group === "intern") continue;
      const ok = days.filter((date) => {
        const cell = d.cells.find((c) => c.date === date);
        if (!cell || cell.kind !== "tour") return false;
        const other = carrying.get(date)?.get(d.employee.id);
        return !other || other === internId;
      });
      if (!ok.length) continue;
      suggestions.push({
        driver_id: d.employee.id,
        driver_name: d.employee.full_name,
        tour_number: tourNumbers(d.employee.id, ok[0]),
        days: ok,
        reason: rodeBefore?.driver_id === d.employee.id ? "rode_before" : "free",
        full: ok.length === days.length,
      });
    }
    suggestions.sort(
      (a, b) =>
        Number(b.full) - Number(a.full) ||
        Number(b.reason === "rode_before") - Number(a.reason === "rode_before") ||
        b.days.length - a.days.length ||
        cmpTour(a.tour_number, b.tour_number) ||
        a.driver_name.localeCompare(b.driver_name),
    );
    const anyOnTour = board.people.some(
      (d) => d.employee.id !== internId && d.group !== "intern" && d.cells.some((c) => days.includes(c.date) && c.kind === "tour"),
    );
    const noneReason = suggestions.length ? null : anyOnTour ? "all_busy" : "nobody_on_tour";
    out.push({ intern_id: internId, intern_name: row.employee.full_name, days, rode_before: rodeBefore, suggestions, none_reason: noneReason });
  }
  return out;
}

/**
 * Что показывает карточка «Стажёр без пары» над «Турами» (QA F6, 30.09). Зелёное
 * «все с водителем» — только если за показанную неделю НЕТ ни одного дня стажёра
 * без водителя, прошлые включительно: иначе рядом со счётчиком «Стажёры без
 * водителя · N» зелёная строка врала. Дни без пары только в прошлом — нейтральная
 * строка со ссылкой в «День» (поправить их уже нельзя, но и «всё хорошо» — неправда).
 * Прошлая неделя — ни подсказок, ни зелёного.
 */
export type PairCardState =
  | { kind: "hidden" }
  | { kind: "all_ok" }
  | { kind: "past_only"; days: number; first: string }
  | { kind: "suggest"; pairings: InternPairing[] };

export function pairCardState(board: Board, today: string): PairCardState {
  if (!board.people.some((p) => p.group === "intern")) return { kind: "hidden" };
  if (board.days.every((d) => d < today)) return { kind: "hidden" };
  const pairings = pairSuggestions(board, today);
  if (pairings.length) return { kind: "suggest", pairings };
  const unpaired = board.counters.filter((c) => c.interns_without > 0).map((c) => c.date);
  if (!unpaired.length) return { kind: "all_ok" };
  if (unpaired.every((d) => d < today)) return { kind: "past_only", days: unpaired.length, first: unpaired[0] };
  // Дни без пары впереди, но подсказать нечего (FLEX с практикой): счётчик страницы скажет сам.
  return { kind: "hidden" };
}

/**
 * С кем стажёр уже едет в эти дни — по записям «едет с», сгруппировано по
 * водителю (и с выпавшим водителем: запись всё равно есть и будет заменена).
 * Нужно листу тура (QA F5): «＋ Стажёр» пересаживает стажёра, и об этом надо
 * сказать до нажатия, а «Отменить» — вернуть прежние пары ровно такими.
 */
export function internPairingsOn(
  board: Board,
  internId: string,
  dates: string[],
): { driver_id: string; driver_name: string; days: string[] }[] {
  const row = board.people.find((p) => p.employee.id === internId);
  const out: { driver_id: string; driver_name: string; days: string[] }[] = [];
  for (const c of row?.cells ?? []) {
    if (!c.with || !dates.includes(c.date)) continue;
    const g = out.find((x) => x.driver_id === c.with!.employee_id);
    if (g) g.days.push(c.date);
    else out.push({ driver_id: c.with.employee_id, driver_name: c.with.name, days: [c.date] });
  }
  return out;
}

/**
 * Дни из выбранных, когда стажёр едет с водителем ИМЕННО этого тура (QA F4):
 * «убрать» в листе тура снимает только их, а пары с другими водителями в эти
 * же дни не трогает.
 */
export function internDaysOnTour(row: TourRow, internId: string, dates: string[]): string[] {
  return row.cells.filter((c) => dates.includes(c.date) && c.interns.some((i) => i.employee_id === internId)).map((c) => c.date);
}
