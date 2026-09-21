// Сводка досье сотрудника: плитки за период и факты на конец периода (иначе — на
// сегодня). Пустое — «не внесено», а не «0»: ноль у человека без записей читается как
// «ничего не было», а это разные вещи.
//
// Деньги и счёт штрафов/ДТП показываются ТОЛЬКО при отмеченных внутренних разделах —
// то же правило, что у ремонтов и топлива в досье машины: внутреннее уходит в файл
// осознанной галочкой.
import { TERMINATION_KEY } from "@/lib/personnel/termination";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import type { EmploymentType, JobRole, TerminationType } from "@/types/database";
import type { KeyValue, ReportDocument, Tile } from "@/lib/reports/document";
import { asOfDate } from "@/lib/reports/period";
import { type BuildContext } from "./context";
import { ROUTE_TYPE_KEY } from "./labels";
import { absencesInPeriod } from "./build-absences";
import { accidentsInPeriod, ownFaultCount } from "./build-accidents";
import { finesInPeriod, finesTotal } from "./build-fines";
import { handoversInPeriod } from "./build-handovers";
import type { EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";
import { vehicleLabel } from "./vehicle-label";

// Те же ключи, что у карточки сотрудника (employees/[id]/page.tsx).
const EMPLOYMENT_KEY: Record<EmploymentType, string> = {
  full_time: "fullTime",
  part_time: "partTime",
  mini_job: "miniJob",
  temporary: "temporaryType",
  lent_out: "lentOutType",
  borrowed: "borrowedType",
  managing_director: "managingDirectorType",
  unknown: "unknownType",
};

export function buildSummary(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportDocument["summary"] {
  const p = params.period;
  const asOf = asOfDate(p, ctx.today);
  const nr = ctx.tr("rptNotRecorded");
  const e = data.employee;
  const tiles: Tile[] = [];

  // Дни отсутствия за период: отпуск и «за свой счёт» отдельно от больничных — это
  // разные вопросы («сколько отгулял» и «сколько болел»), и складывать их нельзя.
  const absences = absencesInPeriod(data, params, ctx);
  const sum = (kinds: string[]) => absences.filter((a) => kinds.includes(a.kind)).reduce((s, a) => s + (a.days ?? 0), 0);
  tiles.push({ label: ctx.tr("rptTileAbsenceDays"), value: data.leaves.length ? ctx.number(sum(["vacation", "unpaid", "other"])) : nr });
  // Плитки больничных НЕТ ВОВСЕ, когда читать их было нельзя (провайдер, ст. 9 DSGVO):
  // «не внесено» в этом случае — ложь, человек мог проболеть полгода.
  if (data.rights.sickLeave) {
    tiles.push({ label: ctx.tr("rptTileSickDays"), value: data.sickLeaves.length ? ctx.number(sum(["sick"])) : nr });
  }

  if (params.sections.includes("fines")) {
    const rows = finesInPeriod(data, params, ctx);
    // Штрафы и ДТП — записанные события: ноль означает «в деле их нет».
    const tile: Tile = { label: ctx.tr("incFines"), value: ctx.number(rows.length) };
    const total = finesTotal(rows);
    if (total > 0) tile.note = ctx.money(total);
    if (rows.some((f) => !f.voided_at)) tile.tone = "alert";
    tiles.push(tile);
  }
  if (params.sections.includes("accidents")) {
    const rows = accidentsInPeriod(data, params, ctx);
    const own = ownFaultCount(rows);
    const tile: Tile = { label: ctx.tr("incAccidents"), value: ctx.number(rows.length) };
    if (own > 0) {
      tile.note = ctx.tr("rptOwnFaultCount", { n: own });
      // Своя вина — предупреждение: в PDF пометка плитки красным.
      tile.tone = "alert";
    }
    tiles.push(tile);
  }
  tiles.push({
    label: ctx.tr("rptTileHandovers"),
    // Ноль передач — факт, а не пробел в учёте: акт либо есть, либо его не было.
    value: ctx.number(handoversInPeriod(data, params, ctx).length),
  });

  const facts: KeyValue[] = [
    { label: ctx.tr("employeeCode"), value: e.employee_code || nr },
    { label: ctx.tr("jobRole"), value: ctx.tr(JOB_ROLE_KEY[e.job_role as JobRole] ?? "jobRoleOther") },
    { label: ctx.tr("employmentType"), value: ctx.tr(EMPLOYMENT_KEY[e.employment_type] ?? "unknownType") },
    { label: ctx.tr("internshipStartedOn"), value: e.internship_started_on ? ctx.date(e.internship_started_on) : nr },
    { label: ctx.tr("employedSince"), value: e.employed_since ? ctx.date(e.employed_since) : nr },
    { label: ctx.tr("employedUntil"), value: leavingText(data, ctx) ?? nr },
    { label: ctx.tr("status"), value: statusAt(data, ctx, asOf) },
    { label: ctx.tr("locCurrent"), value: data.locationNames.get(e.organization_id) ?? nr },
    { label: ctx.tr("vehicle"), value: vehiclesText(data) ?? nr },
    { label: ctx.tr("tour"), value: toursText(data, ctx) ?? nr },
    { label: ctx.tr("empRouteType"), value: routeText(data, ctx) ?? nr },
  ];

  return { tiles, facts, factsAsOf: ctx.tr("rptFactsAsOf", { date: ctx.date(asOf) }) };
}

/** Дата ухода вместе с основанием: «31.10.2026 · Kündigung durch AN». */
function leavingText(data: EmployeeDossierData, ctx: BuildContext): string | null {
  const e = data.employee;
  if (!e.employed_until) return null;
  const type = e.termination_type && e.termination_type in TERMINATION_KEY
    ? ctx.tr(TERMINATION_KEY[e.termination_type as TerminationType])
    : null;
  return [ctx.date(e.employed_until), type].filter(Boolean).join(" · ");
}

function statusAt(data: EmployeeDossierData, ctx: BuildContext, asOf: string): string {
  const e = data.employee;
  const archivedDay = ctx.day(e.archived_at);
  if (archivedDay && archivedDay <= asOf) return ctx.tr("rptArchivedOn", { date: ctx.date(e.archived_at) });
  return ctx.tr("active");
}

/** Машины, закреплённые за человеком СЕЙЧАС (состояние на момент выгрузки). */
function vehiclesText(data: EmployeeDossierData): string | null {
  const labels = data.currentVehicleIds.map((id) => vehicleLabel(data, id)).filter((s) => s !== "—");
  return labels.length ? labels.join(", ") : null;
}

/** Туры человека: у одного сотрудника их может быть несколько (решение владельца). */
function toursText(data: EmployeeDossierData, ctx: BuildContext): string | null {
  const active = data.tours.filter((t) => t.is_active);
  if (!active.length) return null;
  const flex = data.employee.is_flex ? ` · ${ctx.tr("flexDriver")}` : "";
  return active.map((t) => [t.tour_number, t.zone].filter(Boolean).join(" · ")).join(", ") + flex;
}

function routeText(data: EmployeeDossierData, ctx: BuildContext): string | null {
  const e = data.employee;
  const route = e.route_type ? ctx.tr(ROUTE_TYPE_KEY[e.route_type] ?? "empRouteNotSet") : null;
  const km = e.extra_km ? `${ctx.tr("empExtraKm")}: ${ctx.number(e.extra_km)} ${ctx.tr("km")}` : null;
  const parts = [route, km].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
