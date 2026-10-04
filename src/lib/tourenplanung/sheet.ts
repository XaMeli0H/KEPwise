// src/lib/tourenplanung/sheet.ts — «Лист» на стену в формате компании:
// Tournummer · Auto · Stammfahrer · Ersatzfahrer · Start ab, справа пулы.
// Строится из доски, руками ничего не переписывают.
import type { Board, Absence } from "./board";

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
  flex: { name: string; free_days: number[] }[];
  /** days — дни практики (индексы), если она кончается или начинается посреди недели; иначе пусто. */
  interns: { name: string; with: string | null; days: number[] }[];
}

export interface Sheet {
  rows: SheetRow[];
  pools: SheetPools;
}

export function buildSheet(board: Board): Sheet {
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
  for (const p of board.people) {
    const absentDays = p.cells.map((c, i) => (c.kind === "absent" ? i : -1)).filter((i) => i >= 0);
    if (absentDays.length) {
      const reason = p.cells.find((c) => c.absence)?.absence?.reason ?? "other";
      absent.push({ name: p.employee.full_name, reason, days: absentDays });
    }
    if (p.group === "flex") {
      flex.push({ name: p.employee.full_name, free_days: p.cells.map((c, i) => (c.kind === "free" ? i : -1)).filter((i) => i >= 0) });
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
