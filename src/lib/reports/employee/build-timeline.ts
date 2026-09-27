// Раздел «Хронология»: всё, что случилось с человеком, одной лентой — зеркало
// хронологии досье машины, включая порядок (по возрастанию, как читают историю) и
// правило «имена выдаются по порядку печати».
//
// Внутренние события (штрафы, ДТП) попадают в ленту ТОЛЬКО при отмеченных разделах:
// хронология не обходит галочку, которой человек решил не выносить их наружу.
// Суммы штрафов в ленте не печатаются — они в своём разделе, как деньги у машины.
import { ACCIDENT_FAULT_KEY } from "@/lib/incidents/accident-labels";
import { FINE_KIND_KEY } from "@/lib/incidents/fine-labels";
import { BRIEFING_CATEGORY_KEY } from "@/lib/briefings/labels";
import { TERMINATION_KEY } from "@/lib/personnel/termination";
import type { AccidentFault, TerminationType } from "@/types/database";
import type { ReportSection, TimelineItem } from "@/lib/reports/document";
import { HANDOVER_REASON_KEY } from "@/lib/reports/labels";
import { eventInPeriod } from "@/lib/reports/period";
import { kmText } from "@/lib/reports/vehicle/context";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import { absencesOf } from "./build-absences";
import { briefingStateText } from "./build-briefings";
import { docTypeText } from "./build-documents";
import { ABSENCE_KIND_KEY, CARD_ACTION_KEY } from "./labels";
import type { EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";
import { cardLabel, vehicleLabel } from "./vehicle-label";

// Текст события строится лениво: имена («Водитель N») выдаются только событиям,
// прошедшим фильтр периода и сортировку, — иначе июльское досье начиналось бы с
// «Водителя 4», а пропуски в номерах выдавали бы скрытых людей.
type Built = Omit<TimelineItem, "date" | "tone"> & { tone?: TimelineItem["tone"] };
type Event = { day: string | null; at: string; build: () => Built };

export function buildTimeline(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("timeline", ctx);
  const events: Event[] = [];
  const add = (at: string | null, build: () => Built) => {
    if (at) events.push({ day: ctx.day(at), at, build });
  };
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");
  const e = data.employee;

  // Вехи занятости. «Уволен» ставим только когда день уже ПРОШЁЛ: дата ухода — это
  // последний рабочий день (`isLeaving` в personnel/leaving.ts), и в сам этот день
  // человек ещё работает, ездит в рейс и числится в штате; в архив он уходит ночью
  // после него. До 20.09 здесь стояло «<=», и досье, выгруженное утром последнего
  // дня, уже писало «уволен» про работающего человека.
  add(e.internship_started_on, () => ({ kindLabel: ctx.tr("rptEvInternship"), text: "" }));
  add(e.employed_since, () => ({ kindLabel: ctx.tr("rptEvHired"), text: "" }));
  if (e.employed_until && e.employed_until < ctx.today) {
    const type = e.termination_type && e.termination_type in TERMINATION_KEY
      ? ctx.tr(TERMINATION_KEY[e.termination_type as TerminationType])
      : null;
    add(e.employed_until, () => ({ kindLabel: ctx.tr("rptEvLeft"), text: type ?? "" }));
  }
  add(e.archived_at, () => ({ kindLabel: ctx.tr("rptEvArchived"), text: "" }));

  for (const a of absencesOf(data, ctx)) {
    const text = join(
      `${ctx.date(a.starts_on)} – ${a.ends_on ? ctx.date(a.ends_on) : ctx.tr("ongoing")}`,
      a.days === null ? null : `${ctx.number(a.days)} ${ctx.tr("rptColDays")}`,
    );
    add(a.starts_on, () => ({ kindLabel: ctx.tr(ABSENCE_KIND_KEY[a.kind]), tone: a.kind === "sick" ? "alert" : "default", text }));
  }

  if (params.sections.includes("fines")) {
    for (const f of data.fines) {
      const text = join(
        ctx.tr(FINE_KIND_KEY[f.kind as keyof typeof FINE_KIND_KEY] ?? "fineKindOther"),
        vehicleLabel(data, f.vehicle_id),
        f.case_number || null,
        f.voided_at ? ctx.tr("fineStVoided") : null,
      );
      add(f.occurred_at, () => ({ kindLabel: ctx.tr("rptEvFine"), tone: f.voided_at ? "default" : "alert", text }));
    }
  }
  if (params.sections.includes("accidents")) {
    for (const a of data.accidents) {
      const text = join(
        vehicleLabel(data, a.vehicle_id),
        ctx.tr(ACCIDENT_FAULT_KEY[a.fault as AccidentFault] ?? "accFaultUnknown"),
        a.voided_at ? ctx.tr("accStVoided") : null,
      );
      add(a.occurred_at, () => ({ kindLabel: ctx.tr("rptEvAccident"), tone: a.voided_at ? "default" : "alert", text }));
    }
  }

  // Передача и смена закрепления в ту же минуту — одно событие: печатается передача
  // (то же правило, что в хронологии машины).
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  const submitted = data.handovers.filter((h) => h.submitted_at !== null);
  const coveredByHandover = (vehicleId: string, at: string) =>
    submitted.some((h) => h.vehicle_id === vehicleId && minute(h.submitted_at!) === minute(at));

  for (const a of data.assignments) {
    if (a.start_known && !coveredByHandover(a.vehicle_id, a.assigned_at)) {
      add(a.assigned_at, () => ({ kindLabel: ctx.tr("rptEvAssigned"), text: vehicleLabel(data, a.vehicle_id) }));
    }
    if (a.released_at && a.end_known && !coveredByHandover(a.vehicle_id, a.released_at)) {
      add(a.released_at, () => ({ kindLabel: ctx.tr("rptEvReleased"), text: vehicleLabel(data, a.vehicle_id) }));
    }
  }

  for (const h of submitted) {
    add(h.submitted_at, () => {
      const who = (id: string | null) => (id ? ctx.people.name(id) : ctx.tr("replaceReturnToBase"));
      return {
        kindLabel: ctx.tr("handoverHistoryEntry"),
        text: join(
          vehicleLabel(data, h.vehicle_id),
          `${who(h.from_employee_id)} → ${who(h.to_employee_id)}`,
          kmText(ctx, h.odometer_km),
          ctx.tr(HANDOVER_REASON_KEY[h.reason] ?? "replaceReasonOther"),
        ),
      };
    });
  }

  for (const h of data.cardHandovers) {
    add(h.occurred_on, () => ({
      kindLabel: ctx.tr(CARD_ACTION_KEY[h.action] ?? "rptEvCardIssued"),
      text: join(cardLabel(data, h.card_id), h.note || null),
    }));
  }

  // Истечение в будущем — ещё не событие.
  for (const d of data.documents) {
    const text = join(docTypeText(ctx, d.doc_type), d.number);
    add(d.issued_on, () => ({ kindLabel: ctx.tr("rptEvDocIssued"), text }));
    if (d.expires_on && d.expires_on <= ctx.today) add(d.expires_on, () => ({ kindLabel: ctx.tr("rptEvDocExpired"), text }));
  }

  // Черновик — не событие: инструктаж не закончен (решение владельца 28.09).
  for (const b of data.briefings) {
    if (b.briefing_status === "draft") continue;
    add(b.briefing_date, () => ({
      kindLabel: ctx.tr("rptEvBriefing"),
      text: join(b.title || ctx.tr(BRIEFING_CATEGORY_KEY[b.category]), briefingStateText(ctx, b)),
    }));
  }

  const shown = events
    .filter((ev) => eventInPeriod(ev.day, params.period))
    // День компании первым: дата без времени и метка времени одного дня стоят рядом.
    .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || Date.parse(a.at) - Date.parse(b.at));
  const reason = emptyReason(events.length, shown.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "timeline",
    // Имена выдаются здесь — по порядку печати.
    items: shown.map((ev) => {
      const item = ev.build();
      return { ...item, tone: item.tone ?? "default", date: ctx.date(ev.at) };
    }),
  }];
  return section;
}
