// src/lib/tourenplanung/sheet.ts — «Лист» на стену в формате компании:
// Tournummer · Auto · Stammfahrer · Ersatzfahrer · Start ab, справа пулы.
// Строится из доски, руками ничего не переписывают.
import type { Board, Absence } from "./board";

export interface SheetRow {
  tour_number: string;
  zone: string | null;
  fleet_number: string | null;
  stamm_name: string | null;
  /** Stammfahrer отсутствует хоть один день недели: индексы дней. */
  absent_days: number[];
  /** Тур без ответственного (пусто или ушёл). */
  no_owner: boolean;
  /** Кто ставился на тур и на какие дни (индексы), по людям. */
  ersatz: { name: string; days: number[]; kind: "replacement" | "flex"; struck: boolean }[];
  /** Первый день замены (индекс) — «Start ab». */
  start_ab: number | null;
  interns: string[];
}

export interface SheetPools {
  absent: { name: string; reason: Absence["reason"]; days: number[] }[];
  flex: { name: string; free_days: number[] }[];
  interns: { name: string; with: string | null }[];
}

export interface Sheet {
  rows: SheetRow[];
  pools: SheetPools;
}

export function buildSheet(board: Board): Sheet {
  const rows: SheetRow[] = board.tours.map((r) => {
    const byPerson = new Map<string, SheetRow["ersatz"][number]>();
    const absentDays: number[] = [];
    const interns = new Set<string>();
    r.cells.forEach((c, i) => {
      if (c.stamm_absent) absentDays.push(i);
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
      fleet_number: r.cells.find((c) => c.fleet_number)?.fleet_number ?? null,
      stamm_name: r.stamm_name,
      absent_days: absentDays,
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
      interns.push({ name: p.employee.full_name, with: w });
    }
  }
  return { rows, pools: { absent, flex, interns } };
}
