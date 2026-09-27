// Раздел «Инструктажи»: ведомости, в которых человек стоит участником.
//
// Печатается ФАКТ, а не «охват»: дата ведомости, тема, состояние участника и день
// подписи. Пересчитывать здесь, закрыт ли годовой цикл, нельзя — это правило живёт в
// briefings/rules.ts и решается по сегодняшнему дню, а досье может быть и за прошлый год.
//
// Ведомость — СОБЫТИЕ: в период попадает по дате инструктажа (briefing_date, дата без
// времени — пояс её не сдвигает). Аннулированные видны со своим состоянием: документ
// на десять лет не должен молча терять строку, за которую кто-то расписывался.
// Черновики — нет (решение владельца 28.09): инструктаж не закончен, в отчёте ему не
// место; когда ведомость закроют, строка появится сама.
import { briefingTitleKey } from "@/lib/briefings/title-i18n";
import { BRIEFING_CATEGORY_KEY, BRIEFING_PARTICIPANT_STATUS_KEY, BRIEFING_STATUS_KEY } from "@/lib/briefings/labels";
import type { ReportSection } from "@/lib/reports/document";
import { eventInPeriod } from "@/lib/reports/period";
import { emptyBlock, emptyReason, sectionShell, type BuildContext } from "./context";
import type { BriefingRow, EmployeeDossierData } from "./data";
import type { EmployeeDossierParams } from "./params";

export function briefingsInPeriod(data: EmployeeDossierData, params: EmployeeDossierParams): BriefingRow[] {
  return data.briefings
    .filter((b) => b.briefing_status !== "draft" && eventInPeriod(b.briefing_date, params.period))
    .sort((a, b) => a.briefing_date.localeCompare(b.briefing_date) || a.title.localeCompare(b.title));
}

/**
 * Название на языке досье (28.09): стандартное название темы — переводом по
 * словарю, своё — как было, с темой в скобках.
 */
export function briefingTitleText(ctx: BuildContext, b: BriefingRow): string {
  const key = briefingTitleKey(b.title);
  if (key) return ctx.tr(key);
  return b.title ? `${b.title} (${ctx.tr(BRIEFING_CATEGORY_KEY[b.category])})` : ctx.tr(BRIEFING_CATEGORY_KEY[b.category]);
}

/** Состояние строки: у закрытой ведомости — состояние участника, иначе — самой ведомости. */
export function briefingStateText(ctx: BuildContext, b: BriefingRow): string {
  if (b.briefing_status !== "closed") return ctx.tr(BRIEFING_STATUS_KEY[b.briefing_status]);
  return ctx.tr(BRIEFING_PARTICIPANT_STATUS_KEY[b.participant_status]);
}

export function buildBriefings(data: EmployeeDossierData, params: EmployeeDossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("briefings", ctx);
  const rows = briefingsInPeriod(data, params);
  const reason = emptyReason(data.briefings.filter((b) => b.briefing_status !== "draft").length, rows.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "table",
    columns: ["rptColDate", "rptColTopic", "rptColStatus", "rptColSigned"].map((k) => ctx.tr(k)),
    rows: rows.map((b) => [
      ctx.date(b.briefing_date),
      // Название фирмы — то, что стояло в подписанном документе; тема в скобках,
      // чтобы строку можно было сопоставить с обязательным циклом.
      briefingTitleText(ctx, b),
      briefingStateText(ctx, b),
      ctx.date(b.signed_at),
    ]),
  }];
  return section;
}
