// Раздел «Отсутствия»: отпуска и больничные одной лентой плюс итоги по годам.
//
// Лента и итоги считаются ТОЙ ЖЕ чистой логикой, что карточка сотрудника
// (`absenceHistory` / `absenceYears`): иначе цифра «за 2026-й» в досье разошлась бы с
// цифрой на экране, и верить было бы нечему. Неделя списания — настройка компании (134),
// праздники — земля локации (148); отпуск списывается по будням, больничный — календарно.
//
// Отсутствие — СОСТОЯНИЕ: в период попадает, если интервал его пересекает. Досье «за
// июль» обязано показать отпуск с 28 июня по 5 июля, иначе выглядит, будто человек работал.
import { absenceHistory, absenceYears, type Absence } from "@/lib/personnel/absence-history";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import type { VacationWeek } from "@/lib/scheduling/vacation";
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { stateIntersects } from "@/lib/reports/period";
import { daysCell, emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import { ABSENCE_KIND_KEY } from "./labels";
import type { EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";

/** Неделя из настроек компании; неизвестное значение — «пн–пт», как в остальной программе. */
export function vacationWeekOf(data: EmployeeDossierData): VacationWeek {
  return data.company.vacationWeek === "mon_sat" ? "mon_sat" : "mon_fri";
}

/** Праздники земли за все годы, которых касается история, с запасом в год. */
export function holidaysFor(data: EmployeeDossierData, ctx: BuildContext): ReadonlySet<string> {
  const state = resolveFederalState({ federal_state: data.company.federalState }, null);
  const years = [
    ...data.leaves.flatMap((l) => [l.starts_on, l.ends_on]),
    ...data.sickLeaves.flatMap((s) => [s.starts_on, s.ends_on ?? s.starts_on]),
    ctx.today,
  ].map((d) => Number(d.slice(0, 4)));
  if (!years.length) return new Set();
  return new Set(holidaysBetween(Math.min(...years), Math.max(...years) + 1, state).keys());
}

/** Вся лента отсутствий человека, свежее сверху (как на карточке). */
export function absencesOf(data: EmployeeDossierData, ctx: BuildContext): Absence[] {
  return absenceHistory(data.leaves, data.sickLeaves, vacationWeekOf(data), holidaysFor(data, ctx));
}

/** Отсутствия, пересекающие период. Незакрытый больничный конца не имеет — он открыт. */
export function absencesInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): Absence[] {
  return absencesOf(data, ctx).filter((a) => stateIntersects(a.starts_on, a.ends_on, params.period));
}

export function buildAbsences(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("absences", ctx);
  const all = absencesOf(data, ctx);
  const shown = absencesInPeriod(data, params, ctx);
  const reason = emptyReason(all.length, shown.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }

  const blocks: ReportBlock[] = [];
  // Больничные могли быть не прочитаны вовсе (провайдер): молчание об этом читается
  // как «человек не болел». Говорим прямо, до таблицы.
  if (!data.rights.sickLeave) blocks.push({ kind: "note", text: ctx.tr("rptAbsenceNoSick") });
  blocks.push({
    kind: "table",
    columns: ["rptColKind", "rptColFrom", "rptColTo", "rptColDays", "rptColNote"].map((k) => ctx.tr(k)),
    numeric: [false, false, false, true, false],
    rows: shown.map((a) => [
      ctx.tr(ABSENCE_KIND_KEY[a.kind]),
      ctx.date(a.starts_on),
      // Больничный без даты окончания ещё не закрыт: «laufend», а не пустая клетка.
      a.ends_on ? ctx.date(a.ends_on) : ctx.tr("ongoing"),
      daysCell(ctx, a.days),
      noteOf(data, a),
    ]),
  });

  // Итоги по годам считаются по ПОКАЗАННЫМ отсутствиям: год в документе должен
  // складываться из его же строк, иначе бухгалтер не сведёт таблицу с лентой.
  const years = absenceYears(shown, vacationWeekOf(data), holidaysFor(data, ctx));
  if (years.length) {
    blocks.push({
      kind: "table",
      title: ctx.tr("rptAbsenceByYear"),
      columns: [ctx.tr("rptColYear"), ctx.tr("vacation"), ctx.tr("unpaid"), ctx.tr("parentalLeave"), ctx.tr("otherLeave"), ctx.tr("sickLeave"), ctx.tr("rptColTotal")],
      numeric: [false, true, true, true, true, true, true],
      rows: years.map((y) => [
        String(y.year),
        daysCell(ctx, y.vacation),
        daysCell(ctx, y.unpaid),
        daysCell(ctx, y.parental),
        daysCell(ctx, y.other),
        daysCell(ctx, y.sick),
        daysCell(ctx, y.total),
      ]),
    });
    // Незакрытый больничный в итоги не попадает — иначе год «недосчитан» без объяснения.
    if (shown.some((a) => a.ends_on === null)) blocks.push({ kind: "note", text: ctx.tr("rptAbsenceOpenNote") });
  }
  section.blocks = blocks;
  return section;
}

/** Заметка строки: у отпуска — своя, у больничного — своя; id ленты совпадает с id строки. */
function noteOf(data: EmployeeDossierData, a: Absence): string {
  const note = a.kind === "sick"
    ? data.sickLeaves.find((s) => s.id === a.id)?.note
    : data.leaves.find((l) => l.id === a.id)?.note;
  return note || "—";
}
