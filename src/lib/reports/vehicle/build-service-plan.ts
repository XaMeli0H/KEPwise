// Раздел «Регламент обслуживания» (спек § 6.2–6.4). Точка регламента — состояние:
// период пункты не фильтрует. Срок — общий dueFor на конец периода, пробег — текущий
// пробег машины (истории точек нет). Модель без плана — «не применимо», а не «пусто».
import type { ReportSection } from "@/lib/reports/document";
import { asOfDate } from "@/lib/reports/period";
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
  if (items.length === 0) {
    const note = rangedItemsWithoutYear(data.servicePlanItems, v) > 0 ? "rptNoYear" : "rptNoPlanForModel";
    section.blocks = [emptyBlock(ctx, "not_applicable", ctx.tr(note))];
    return section;
  }
  const asOf = asOfDate(params.period, ctx.today);
  // Ноль у точки — законный пробег новой машины, поэтому не kmText.
  const km = (n: number) => `${ctx.number(n)} ${ctx.tr("km")}`;
  section.blocks = [{
    kind: "table",
    columns: ["rptColItem", "rptColLastDone", "rptColNext"].map((k) => ctx.tr(k)),
    rows: items.map((item) => {
      const point = data.servicePoints.find((x) => x.vehicle_id === v.id && x.item_id === item.id) ?? null;
      const last = point && point.last_done_odometer !== null
        ? [km(point.last_done_odometer), point.last_done_on ? ctx.date(point.last_done_on) : null].filter(Boolean).join(" · ")
        : ctx.tr("rptNotRecorded");
      const due = dueFor(item, point, v.current_odometer, asOf);
      let next: string;
      if (due.state === "not_set") next = ctx.tr("rptNotRecorded");
      else if (due.state === "skipped") next = ctx.tr("rptSkipped");
      else if (due.state === "ahead") next = ctx.tr("rptAhead");
      else {
        const parts = [due.kmLeft! >= 0 ? ctx.tr("rptDueInKm", { km: km(due.kmLeft!) }) : ctx.tr("rptOverdueKm", { km: km(-due.kmLeft!) })];
        if (item.interval_months != null && point?.last_done_on) {
          parts.push(ctx.tr("rptDueDate", { date: ctx.date(serviceDueDate(point.last_done_on, item.interval_months)) }));
        }
        next = parts.join(" · ");
      }
      return [item.title, last, next];
    }),
  }];
  return section;
}
