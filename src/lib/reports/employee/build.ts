// Досье сотрудника целиком: сводка всегда, разделы — отмеченные, в порядке реестра
// EMPLOYEE_SECTIONS. Зеркало build.ts досье машины; отличий два.
//
// 1. Картинок нет. Подписи живут в акте передачи и в Nachweis инструктажа — вшивать
//    их в личное дело незачем, поэтому ImageRequest здесь не собирается вовсе.
// 2. Имя САМОГО человека печатается всегда: это его дело, и «Водитель 1» в шапке
//    собственной папки — бессмыслица. Галочка имён управляет именами ДРУГИХ людей
//    (вторая сторона передачи). Единственное исключение — удалённый по ст. 17 DSGVO:
//    он обезличен всегда, даже в собственном досье, иначе удаление ничего не значит.
import type { ReportDocument } from "@/lib/reports/document";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import { EMPLOYEE_SECTIONS, type EmployeeDossierParams, type EmployeeSectionId } from "./params";
import type { EmployeeDossierData } from "./data";
import type { BuildContext } from "./context";
import { buildSummary } from "./build-summary";
import { buildAbsences } from "./build-absences";
import { buildFines } from "./build-fines";
import { buildAccidents } from "./build-accidents";
import { buildHandovers } from "./build-handovers";
import { buildDocuments } from "./build-documents";
import { buildBriefings } from "./build-briefings";
import { buildTimeline } from "./build-timeline";

/** Имя человека для шапки документа и имени файла: своё, кроме удалённого по ст. 17. */
export function subjectName(data: EmployeeDossierData, ctx: BuildContext): string {
  return data.employee.archive_reason === DSGVO_DELETED_REASON ? ctx.tr("rptWordDeleted") : data.employee.full_name;
}

export function buildEmployeeDossier(
  data: EmployeeDossierData,
  params: EmployeeDossierParams,
  ctx: BuildContext,
): { document: ReportDocument } {
  const bySection: Record<EmployeeSectionId, () => ReturnType<typeof buildTimeline>> = {
    timeline: () => buildTimeline(data, params, ctx),
    absences: () => buildAbsences(data, params, ctx),
    fines: () => buildFines(data, params, ctx),
    accidents: () => buildAccidents(data, params, ctx),
    handovers: () => buildHandovers(data, params, ctx),
    documents: () => buildDocuments(data, params, ctx),
    briefings: () => buildBriefings(data, params, ctx),
  };
  // Сводка печатается первой — и строится первой: «Водитель N» нумеруется по первому
  // появлению в документе, а createPeople выдаёт номер при первом вызове name().
  const summary = buildSummary(data, params, ctx);
  // Разделы строятся строго в порядке документа (map по реестру) по той же причине.
  const sections = EMPLOYEE_SECTIONS.filter((s) => params.sections.includes(s.id)).map((s) => ({
    ...bySection[s.id](),
    id: s.id,
    title: ctx.tr(s.titleKey),
    internal: s.internal,
    personal: s.personal,
  }));

  const e = data.employee;
  const name = subjectName(data, ctx);
  const subject = [name, e.employee_code ? `№ ${e.employee_code}` : null].filter(Boolean).join(" · ");
  // Шапка страниц разделов: одно имя, без табельного номера.
  const subjectShort = name || subject;
  const firstDate = [e.internship_started_on, e.employed_since, e.created_at]
    .filter((d): d is string => Boolean(d))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? e.created_at;
  const p = params.period;
  const document: ReportDocument = {
    locale: params.locale,
    title: ctx.tr("rptEmployeeDossier"),
    subject,
    subjectShort,
    period: p.from || p.to
      ? `${ctx.date(p.from ?? firstDate)} – ${ctx.date(p.to ?? ctx.today)}`
      : ctx.tr("rptWholeHistory", { from: ctx.date(firstDate), to: ctx.date(ctx.today) }),
    generatedAt: ctx.tr("rptGeneratedAt", { date: ctx.date(ctx.today) }),
    company: data.company.name,
    summary,
    summaryTitle: ctx.tr("rptSummary"),
    factsTitle: ctx.tr("rptEmployeeLabel"),
    contentsTitle: ctx.tr("rptContents"),
    internalMark: ctx.tr("rptInternalMark"),
    internalShort: ctx.tr("rptInternalShort"),
    timelineColumns: [ctx.tr("rptColDate"), ctx.tr("rptColType"), ctx.tr("rptColText")],
    photoUnavailable: ctx.tr("rptPhotoUnavailable"),
    pageLabel: ctx.tr("rptPageOf"),
    sections,
  };
  return { document };
}
