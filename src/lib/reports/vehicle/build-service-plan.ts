// Раздел «Регламент обслуживания» (спек § 6.2–6.4). Всегда ТЕКУЩЕЕ состояние
// (решение контроллера): истории точек отсчёта нет, поэтому срок считается на сегодня
// по текущему пробегу, а у прошлого периода это сказано прямо. Модель без плана —
// «не применимо», а не «пусто».
import type { ReportBlock, ReportSection } from "@/lib/reports/document";
import { dueFor, itemAppliesTo, rangedItemsWithoutYear, serviceDueDate } from "@/lib/workshop/service-plan";
import { emptyBlock, sectionShell, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

export function buildServicePlan(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("service_plan", ctx);
  const v = data.vehicle;
  const items = data.servicePlanItems
    .filter((i) => itemAppliesTo(i, v))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const withoutYear = rangedItemsWithoutYear(data.servicePlanItems, v);
  if (items.length === 0) {
    section.blocks = [emptyBlock(ctx, "not_applicable", ctx.tr(withoutYear > 0 ? "rptNoYear" : "rptNoPlanForModel"))];
    return section;
  }
  const today = ctx.today;
  // Ноль у точки — законный пробег новой машины, поэтому не kmText.
  const km = (n: number) => `${ctx.number(n)} ${ctx.tr("km")}`;
  const blocks: ReportBlock[] = [];
  if (params.period.to !== null && params.period.to < today) blocks.push({ kind: "note", text: ctx.tr("rptServicePlanAsOfToday") });
  blocks.push({
    kind: "table",
    columns: ["rptColItem", "rptColLastDone", "rptColNext"].map((k) => ctx.tr(k)),
    rows: items.map((item) => {
      const point = data.servicePoints.find((x) => x.vehicle_id === v.id && x.item_id === item.id) ?? null;
      const last = point && point.last_done_odometer !== null
        ? [km(point.last_done_odometer), point.last_done_on ? ctx.date(point.last_done_on) : null].filter(Boolean).join(" · ")
        : ctx.tr("rptNotRecorded");
      const due = dueFor(item, point, v.current_odometer, today);
      let next: string;
      if (due.state === "not_set") next = ctx.tr("rptNotRecorded");
      else if (due.state === "skipped") next = ctx.tr("rptSkipped");
      else if (due.state === "ahead") next = ctx.tr("rptAhead");
      else {
        const parts = [due.kmLeft! >= 0 ? ctx.tr("rptDueInKm", { km: km(due.kmLeft!) }) : ctx.tr("rptOverdueKm", { km: km(-due.kmLeft!) })];
        if (item.interval_months != null && point?.last_done_on) {
          const date = ctx.date(serviceDueDate(point.last_done_on, item.interval_months));
          parts.push(ctx.tr(due.daysLeft !== null && due.daysLeft < 0 ? "rptOverdueSince" : "rptDueDate", { date }));
        }
        next = parts.join(" · ");
      }
      return [item.title, last, next];
    }),
  });
  // Пункты с годами, мимо которых машина без года, не пропадают молча рядом с таблицей.
  if (withoutYear > 0) blocks.push({ kind: "note", text: ctx.tr("rptNoYear") });
  section.blocks = blocks;
  return section;
}
