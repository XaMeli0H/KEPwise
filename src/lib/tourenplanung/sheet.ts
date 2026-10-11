// src/lib/tourenplanung/sheet.ts — «Лист» на стену в формате компании:
// Tournummer · Auto · Stammfahrer · Ersatzfahrer · Start ab, справа пулы.
// Строится из доски, руками ничего не переписывают.
import type { Board, Absence } from "./board";
import type { CourierDay } from "./courier";

export interface SheetRow {
  tour_number: string;
  zone: string | null;
  /** Госномер машины тура (или «#номер программы», если госномера нет). */
  vehicle_label: string | null;
  stamm_name: string | null;
  /** Stammfahrer отсутствует хоть один день недели: индексы дней. */
  absent_days: number[];
  /** Тур без ответственного (пусто или ушёл). */
  no_owner: boolean;
  /**
   * Дни (индексы), когда Stammfahrer уже ушёл: тур в эти дни без хозяина. Без них
   * лист печатал уходящего в среду человека водителем всей недели (OPS M10).
   */
  gone_days: number[];
  /** Кто ставился на тур и на какие дни (индексы), по людям. */
  ersatz: { name: string; days: number[]; kind: "replacement" | "flex"; struck: boolean }[];
  /** Первый день замены (индекс) — «Start ab». */
  start_ab: number | null;
  interns: string[];
}

export interface SheetPools {
  absent: { name: string; reason: Absence["reason"]; days: number[] }[];
  /**
   * free_days — дни «frei» (индексы); open_days — дни курьера без тура и без записи
   * («offen»). Без дней курьеров open_days пуст и free_days — «нет тура на доске».
   * С днями курьеров в пуле все FLEX из них, и без галочки «водитель» (в `board.people`
   * таких нет), по имени. Кто недоступен все показанные дни (отсутствует, ушёл, ещё не
   * вышел), в пул не попадает вовсе: пул читают как «кто свободен на неделе».
   */
  flex: { name: string; free_days: number[]; open_days: number[] }[];
  /** days — дни практики (индексы), если она кончается или начинается посреди недели; иначе пусто. */
  interns: { name: string; with: string | null; days: number[] }[];
}

export interface Sheet {
  rows: SheetRow[];
  pools: SheetPools;
}

/**
 * `courier` — дни курьеров тех же дат (спек § 6.6): тогда «frei» остаётся только у дней
 * с видом Frei, дни без тура и без записи — «offen», назначенные (тур, депо, другое
 * место, отпуск…) в пул не попадают. В пуле тогда каждый FLEX из этих дней — и тот,
 * у кого нет галочки «водитель»: на «Дне» и в месячном листе он есть, и лист на стене
 * не должен его терять. Без `courier` пул считается по доске, как раньше.
 */
export function buildSheet(board: Board, courier?: CourierDay[]): Sheet {
  const rows: SheetRow[] = board.tours.map((r) => {
    const byPerson = new Map<string, SheetRow["ersatz"][number]>();
    const absentDays: number[] = [];
    const goneDays: number[] = [];
    const interns = new Set<string>();
    r.cells.forEach((c, i) => {
      if (c.stamm_absent) absentDays.push(i);
      if (c.kind === "no_owner" && r.stamm_name) goneDays.push(i);
      for (const p of c.people) {
        if (p.kind === "stamm") continue;
        const cur = byPerson.get(p.employee_id) ?? { name: p.name, days: [], kind: p.kind as "replacement" | "flex", struck: false };
        cur.days.push(i);
        if (p.absent || p.gone) cur.struck = true;
        byPerson.set(p.employee_id, cur);
      }
      for (const it of c.interns) interns.add(it.name);
    });
    const ersatz = [...byPerson.values()];
    const starts = ersatz.filter((e) => !e.struck).flatMap((e) => e.days);
    return {
      tour_number: r.tour.tour_number,
      zone: r.tour.zone,
      vehicle_label: r.cells.find((c) => c.vehicle_label)?.vehicle_label ?? null,
      stamm_name: r.stamm_name,
      absent_days: absentDays,
      gone_days: goneDays,
      no_owner: r.cells.every((c) => c.kind === "no_owner" || c.kind === "flex" || (c.kind === "planned" && !r.stamm_name)),
      ersatz,
      start_ab: starts.length ? Math.min(...starts) : null,
      interns: [...interns],
    };
  });

  const absent: SheetPools["absent"] = [];
  const flex: SheetPools["flex"] = [];
  const interns: SheetPools["interns"] = [];
  // Состояние курьера по «сотрудник|дата»; даты вне дней листа сюда не попадут — индекс берётся с доски.
  // Причина отсутствия — рядом: по ней подписывается «Abwesend» у курьера, которого нет среди людей доски.
  const courierState = new Map<string, CourierDay["state"]["kind"]>();
  const courierAbsence = new Map<string, Absence["reason"]>();
  for (const d of courier ?? []) {
    courierState.set(`${d.employee_id}|${d.date}`, d.state.kind);
    if (d.state.kind === "absent") courierAbsence.set(`${d.employee_id}|${d.date}`, d.state.absence.reason);
  }
  // Сколько первых строк «Abwesend» — люди группы flex: в списке людей доски они идут первыми.
  let flexAbsent = 0;
  for (const p of board.people) {
    const absentDays = p.cells.map((c, i) => (c.kind === "absent" ? i : -1)).filter((i) => i >= 0);
    if (absentDays.length) {
      const reason = p.cells.find((c) => c.absence)?.absence?.reason ?? "other";
      absent.push({ name: p.employee.full_name, reason, days: absentDays });
      if (p.group === "flex") flexAbsent++;
    }
    // С днями курьеров пул собирается ниже — по курьерам, а не по людям доски.
    // Недоступный все дни недели в пул не идёт: больной стоит в «Abwesend», а здесь с
    // подписью «voll» он читался как свободный курьер.
    const away = p.cells.length > 0 && p.cells.every((c) => c.kind === "absent" || c.kind === "gone" || c.kind === "not_started");
    if (p.group === "flex" && !courier && !away) {
      flex.push({ name: p.employee.full_name, free_days: p.cells.map((c, i) => (c.kind === "free" ? i : -1)).filter((i) => i >= 0), open_days: [] });
    }
    if (p.group === "intern") {
      // Только живой водитель: запись с отсутствующим/ушедшим — «ohne Fahrer».
      const w = p.cells.find((c) => c.kind === "intern_ok")?.with?.name ?? null;
      const internDays = p.cells.map((c, i) => (c.kind === "intern_ok" || c.kind === "intern_none" ? i : -1)).filter((i) => i >= 0);
      // Практика всю рабочую неделю — дни не пишем; кончается в понедельник — «Mo».
      const working = p.cells.filter((c) => c.kind !== "gone" && c.kind !== "not_started" && c.kind !== "absent").length;
      interns.push({ name: p.employee.full_name, with: w, days: internDays.length < working ? internDays : [] });
    }
  }
  if (courier) {
    // Flex-люди доски и все FLEX из дней курьеров, каждый один раз. Человек доски остаётся и
    // без единого дня курьера (неделя из одних праздников): подпись тогда «voll».
    const names = new Map<string, string>();
    for (const p of board.people) if (p.group === "flex") names.set(p.employee.id, p.employee.full_name);
    for (const d of courier) if (d.is_flex && !names.has(d.employee_id)) names.set(d.employee_id, d.name);
    const daysWhere = (id: string, kind: CourierDay["state"]["kind"]) =>
      board.days.map((day, i) => (courierState.get(`${id}|${day}`) === kind ? i : -1)).filter((i) => i >= 0);
    for (const [id, name] of names) {
      // То же правило, что без дней курьеров: все показанные рабочие дни — отсутствие или «вне
      // фирмы» — человека в пуле нет. Часть дней — остаётся со своими frei / offen (или «voll»).
      // Платформенному аккаунту больничные не отдаются: больной для него «offen» — это
      // объявленное ограничение (баннер `sickProviderBlocked`).
      const shown = board.days.map((day) => courierState.get(`${id}|${day}`)).filter((k) => k !== undefined);
      if (shown.length > 0 && shown.every((k) => k === "absent" || k === "outside")) continue;
      flex.push({ name, free_days: daysWhere(id, "frei"), open_days: daysWhere(id, "unassigned") });
    }
    // Локаль задана явно — тот же порядок, что в «Дне» (`dayList`), на любой машине.
    flex.sort((a, b) => a.name.localeCompare(b.name, "de"));

    // «Abwesend» выше собран по людям доски, а в ней только водители. FLEX без галочки «водитель»
    // туда не попадал: больной всю неделю не стоял ни в «Flex» (недоступен), ни в «Abwesend», а
    // больной часть недели был в «Flex» с оставшимися днями без слова о том, где остальные.
    // Его дни отсутствия берём из дней курьеров. Они приходят только рабочие
    // (`workdayCourierDays`), поэтому праздник внутри отпуска или больничного у такого человека
    // не перечислен — у людей доски он перечислен; расхождение принято.
    const onBoard = new Set(board.people.map((p) => p.employee.id));
    const added: SheetPools["absent"] = [];
    for (const [id, name] of names) {
      if (onBoard.has(id)) continue; // уже посчитан по доске — без повторов
      const days = board.days.map((day, i) => (courierState.get(`${id}|${day}`) === "absent" ? i : -1)).filter((i) => i >= 0);
      if (!days.length) continue;
      added.push({ name, reason: courierAbsence.get(`${id}|${board.days[days[0]]}`) ?? "other", days });
    }
    if (added.length) {
      // Порядок — как у доски: группа flex первой, внутри неё по имени (тем же сравнением, что `buildBoard`).
      const head = [...absent.slice(0, flexAbsent), ...added].sort((a, b) => a.name.localeCompare(b.name));
      absent.splice(0, flexAbsent, ...head);
    }
  }
  return { rows, pools: { absent, flex, interns } };
}

/**
 * Подпись Stammfahrer на листе и в Excel — одна на оба вывода. Ушедший на всю
 * неделю зачёркнут, а не напечатан водителем; ушедший посреди недели — с днями
 * «✗», когда тур уже без хозяина.
 */
export function stammLabel(r: SheetRow, dl: (idx: number[]) => string): { text: string; struck: boolean } {
  if (!r.stamm_name) return { text: r.no_owner ? "flex" : "", struck: false };
  // С хозяином no_owner значит «ушёл на всех днях» (flex у тура с хозяином не бывает).
  if (r.no_owner) return { text: `✗ ${r.stamm_name}`, struck: true };
  const parts: string[] = [];
  if (r.absent_days.length) parts.push(dl(r.absent_days));
  if (r.gone_days.length) parts.push(`✗ ${dl(r.gone_days)}`);
  return { text: parts.length ? `${r.stamm_name} (${parts.join("; ")})` : r.stamm_name, struck: false };
}

/**
 * Дни курьеров только рабочих дней фирмы — то, что отдают `buildSheet` недельного листа.
 * Праздник (и нерабочая суббота) не «offen»: день без тура и записи там не дыра. Цена:
 * запись «frei», поставленная на праздник, из пула тоже выпадает. Месячный лист так же
 * считает «не распределён» только по рабочим дням.
 */
export function workdayCourierDays(days: CourierDay[], workdays: ReadonlySet<string>): CourierDay[] {
  return days.filter((d) => workdays.has(d.date));
}

/**
 * Подпись человека из пула «Flex»: «frei Mo–Di; offen Mi», ни того ни другого — «voll».
 * Одна на экран, Excel и PDF — три копии разошлись бы на первой правке.
 */
export function flexPoolLabel(f: { free_days: number[]; open_days: number[] }, dl: (idx: number[]) => string): string {
  const parts: string[] = [];
  if (f.free_days.length) parts.push(`frei ${dl(f.free_days)}`);
  if (f.open_days.length) parts.push(`offen ${dl(f.open_days)}`);
  return parts.length ? parts.join("; ") : "voll";
}
