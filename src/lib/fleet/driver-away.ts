// Ответственный за машину сегодня отсутствует — машина свободна, но остаётся за ним
// (решение владельца 05.10).
//
// Пока водитель в отпуске или на больничном, его машина стоит. Парк показывает её
// «Свободной» с подписью, чья она и почему стоит, а ответственный в базе НЕ меняется:
// ни строки в истории закреплений, ни ночной правки. Отдать машину на это время —
// обычная передача («Замена» или «Возврат»), и ответственный меняется по её правилам.
// Не передали — после отпуска машина снова «В работе» за ним сама: «свободна» считается
// на сегодняшний день, а не хранится.
//
// Причину называем только у отпуска. Больничный — сведения о здоровье (ст. 9 DSGVO):
// строку машины видит весь автопарк, поэтому там нейтральное «отсутствует». Срок при этом
// называем (05.10, владелец: «непонятно, когда отсутствует»): «сегодня отсутствует»,
// «отсутствует по 08.10» или «отсутствует с 04.10 · без даты выхода» — по сроку не
// видно, болезнь это или отгул.
//
// Отпуск считается и запланированный, и одобренный — как в Tourenplanung: машина
// стоит одинаково.

export type AwayLeaveRow = { employee_id: string; starts_on: string; ends_on: string; leave_type: string };
export type AwaySickRow = { employee_id: string; starts_on: string; ends_on: string | null };

export type DriverAway =
  /** В отпуске (оплачиваемом или за свой счёт) по `until` включительно. */
  | { kind: "vacation"; until: string }
  /** Отсутствует — больничный или «другое»; причину не называем. `until` null — без даты выхода. */
  | { kind: "absent"; since: string; until: string | null };

const VACATION_TYPES = new Set(["vacation", "unpaid"]);

/**
 * Кто из сотрудников отсутствует в день `today`. Больничный и «другое» сильнее отпуска:
 * если периоды пересеклись, строка говорит нейтральное «отсутствует», а не «в отпуске».
 * У нескольких периодов одного вида, захвативших сегодня, — самое раннее начало и самый
 * поздний конец (без даты выхода — сильнее любой даты).
 */
export function driversAwayOn(leaves: AwayLeaveRow[], sick: AwaySickRow[], today: string): Map<string, DriverAway> {
  const out = new Map<string, DriverAway>();
  const markAbsent = (id: string, since: string, until: string | null) => {
    const prev = out.get(id);
    if (prev?.kind !== "absent") return void out.set(id, { kind: "absent", since, until });
    out.set(id, {
      kind: "absent",
      since: since < prev.since ? since : prev.since,
      until: prev.until === null || until === null ? null : until > prev.until ? until : prev.until,
    });
  };
  for (const l of leaves) {
    if (l.starts_on > today || l.ends_on < today) continue;
    if (!VACATION_TYPES.has(l.leave_type)) {
      markAbsent(l.employee_id, l.starts_on, l.ends_on);
      continue;
    }
    const prev = out.get(l.employee_id);
    if (prev?.kind === "absent") continue;
    if (!prev || l.ends_on > prev.until) out.set(l.employee_id, { kind: "vacation", until: l.ends_on });
  }
  for (const s of sick) {
    if (s.starts_on > today || (s.ends_on !== null && s.ends_on < today)) continue;
    markAbsent(s.employee_id, s.starts_on, s.ends_on);
  }
  // Продление отдельной строкой (QA 05.10, T2): отпуск 01–11.10 и следующий 12–20.10
  // («за свой счёт» сразу после отпуска, отпуск, продлённый новой строкой — у отпуска
  // нет правки дат) — это одно отсутствие, и подпись «по 11.10» звала бы машину назад
  // раньше времени. Идём по цепочке, пока следующий период того же вида начинается не
  // позже, чем на следующий день после конца.
  for (const [id, away] of out) {
    if (away.until === null) continue;
    const next = away.kind === "vacation"
      ? leaves.filter((l) => l.employee_id === id && VACATION_TYPES.has(l.leave_type)).map((l) => ({ starts_on: l.starts_on, ends_on: l.ends_on as string | null }))
      : [
          ...leaves.filter((l) => l.employee_id === id && !VACATION_TYPES.has(l.leave_type)).map((l) => ({ starts_on: l.starts_on, ends_on: l.ends_on as string | null })),
          ...sick.filter((x) => x.employee_id === id),
        ];
    let until: string | null = away.until;
    for (let guard = 0; until !== null && guard < 50; guard++) {
      const dayAfter = nextDay(until);
      const cont = next.filter((p) => p.starts_on <= dayAfter && (p.ends_on === null || p.ends_on > (until as string)));
      if (!cont.length) break;
      until = cont.some((p) => p.ends_on === null) ? null : cont.reduce((m, p) => ((p.ends_on as string) > m ? (p.ends_on as string) : m), until);
    }
    if (until !== away.until) out.set(id, away.kind === "vacation" ? { kind: "vacation", until: until as string } : { ...away, until });
  }
  return out;
}

/** Период отсутствия без причины: только «в отпуске» или нейтральное «отсутствует». */
export type AwayPeriod = { employeeId: string; kind: DriverAway["kind"]; starts_on: string; ends_on: string | null };

/**
 * Отпуска и больничные → периоды «в отпуске» / «отсутствует» по тем же правилам, что
 * `driversAwayOn`: отпуск и «за свой счёт» — отпуск, больничный и «другое» — отсутствие
 * без названия причины (ст. 9 DSGVO). Для графика «Свободные машины по дням».
 */
export function awayPeriods(leaves: AwayLeaveRow[], sick: AwaySickRow[]): AwayPeriod[] {
  return [
    ...leaves.map((l): AwayPeriod => ({
      employeeId: l.employee_id,
      kind: VACATION_TYPES.has(l.leave_type) ? "vacation" : "absent",
      starts_on: l.starts_on,
      ends_on: l.ends_on,
    })),
    ...sick.map((s): AwayPeriod => ({ employeeId: s.employee_id, kind: "absent", starts_on: s.starts_on, ends_on: s.ends_on })),
  ];
}

function nextDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Подпись рядом с именем ответственного: ключ словаря и дата, если она нужна. Дата —
 * ISO, формат выбирает вызывающий (`awayDay`). Последний день — словами «сегодня»: «по
 * 05.10» в сам день 05.10 читается как «ещё неизвестно сколько».
 */
export function driverAwayLabel(away: DriverAway, today: string): { key: string; date?: string } {
  if (away.kind === "vacation") {
    return away.until === today ? { key: "fleetDriverVacationLastDay" } : { key: "fleetDriverOnVacation", date: away.until };
  }
  if (away.until === null) return { key: "fleetDriverAbsentOpen", date: away.since };
  if (away.until === today) return { key: "fleetDriverAbsentToday" };
  return { key: "fleetDriverAbsentUntil", date: away.until };
}

/** Дата подписи: «12.10» в текущем году, «12.01.2027» — в другом. */
export function awayDay(iso: string, today: string, intlLocale: string): string {
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat(intlLocale, {
    day: "2-digit",
    month: "2-digit",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
}

/** «На линии» ли машина: есть ответственный, и сегодня он не отсутствует. */
export function driverOnDuty(assignedEmployeeId: string | null | undefined, away: ReadonlyMap<string, DriverAway>): boolean {
  return Boolean(assignedEmployeeId) && !away.has(assignedEmployeeId as string);
}
