// src/app/(app)/workshop/repairs/[id]/page.tsx — карточка ремонта (спек Веркштата §3.4–3.7).
//
// Видимость и кнопки решает право на мастерскую фирмы (`workshopPageRights`), а не членство
// активной локации. Кнопки этапа считает `repairActions`. Машина, номер и пробег берутся из
// `getRepairVehicles` (rpc): мастер из другого депо таблицу `vehicles` не читает.
import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canWrite, getSessionContext, hasOrgContext, moduleEditRightIgnoringScope } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { isUuid } from "@/lib/fuel-audit/validate";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepair } from "@/lib/maintenance/query";
import { getStockOverview } from "@/lib/workshop/query";
import { repairActions } from "@/lib/workshop/repair-stage";
import { planState, toResetRows, type ResetChoiceRow, type StockPartOption } from "@/lib/workshop/repair-ui";
import { resetChoices } from "@/lib/workshop/reset-plan";
import { loadOdometerTraces } from "@/lib/fleet/odometer-trace-server";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import { RepairCard } from "@/components/workshop/repair-card";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

export default async function RepairPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  const { id } = await params;
  // Не uuid — базе не отдаём: 22P02 выглядел бы как сбой, а это «такого ремонта нет».
  if (!isUuid(id)) notFound();

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;

  // Право и ремонт — одной волной; решение по результатам ниже.
  const [rights, detail] = await Promise.all([
    workshopPageRights(session),
    // companyId считается из сессии так же, как внутри workshopPageRights; без права RLS вернёт null.
    getRepair(workshopCompanyId(session), id),
  ]);
  if (!rights.view) redirect(homePath(session));
  if (!detail) notFound();

  const { repair, parts } = detail;
  const stage = repair.status;
  const writable = canWrite(session);
  const actions = repairActions(
    {
      status: stage,
      kind: repair.kind,
      liveParts: parts.filter((p) => !p.removed_at).length,
      // Любая складская запчасть, в том числе убранная: журнал склада на неё ссылается.
      stockPartsEver: parts.filter((p) => p.source === "stock").length,
      // Автор убирает свою пустую заготовку, только если сервер пустит (requireRepairEntry): мастерская ИЛИ fleet: edit.
      isMine: repair.recorded_by === session.userId && (rights.edit || moduleEditRightIgnoringScope(session, "fleet")),
      // Архивная или переданная машина: шаг назад и возврат из отмены база не пустит.
      vehicleArchived: Boolean(detail.vehicle?.is_archived),
    },
    { maintenanceEdit: rights.edit },
  );
  // Подписка только для чтения закрывает и удаление автора.
  if (!writable) actions.delete = false;

  const v = detail.vehicle;
  const vehicleLite: VehicleLite | null = v
    ? { id: v.vehicleId, make: v.make, model: v.model, year: v.year, current_odometer: v.currentOdometer }
    : null;

  // След источника пробега и показание трекера для итогового пробега — стартуют вместе со складом
  // и регламентом (независимые запросы). Показание нужно только открытой форме завершения.
  const tracesP = loadOdometerTraces(session.organization, ["repair_open", "repair_finish"], [repair.id]);
  const prefillP =
    stage === "in_progress" && rights.edit && writable && v
      ? loadOdometerPrefills(session.organization, [{ id: v.vehicleId, currentOdometer: v.currentOdometer }])
      : Promise.resolve({});

  // Склад и регламент нужны, только когда можно добавлять запчасти или завершать/править.
  const needsExtras = rights.edit && (stage === "in_progress" || stage === "done");
  let stock: StockPartOption[] = [];
  let planItems: ServicePlanItem[] = [];
  let points: VehicleServicePoint[] = [];
  if (needsExtras) {
    const supabase = await createClient();
    const [overview, itemsRes, pointsRes] = await Promise.all([
      getStockOverview(rights.companyId),
      readAll<ServicePlanItem>((from, to) =>
        supabase
          .from("service_plan_items")
          .select("*")
          .eq("company_id", rights.companyId)
          .order("make")
          .order("id")
          .range(from, to),
      ),
      readAll<VehicleServicePoint>((from, to) =>
        supabase
          .from("vehicle_service_points")
          .select("*")
          .eq("company_id", rights.companyId)
          .eq("vehicle_id", repair.vehicle_id)
          .order("item_id")
          .range(from, to),
      ),
    ]);
    // Ошибка чтения — исключение, а не «регламента нет».
    if (itemsRes.error) throw new Error(`repair plan items: ${itemsRes.error.message}`);
    if (pointsRes.error) throw new Error(`repair plan points: ${pointsRes.error.message}`);
    planItems = itemsRes.data ?? [];
    points = pointsRes.data ?? [];
    stock = overview.items.map((i) => ({
      id: i.id,
      name: i.name,
      partNumber: i.part_number,
      unit: i.unit,
      category: i.category,
      balance: i.balance,
      lastUnitPrice: i.lastUnitPrice,
      nextLot: i.nextLot,
      nextLotAfter: i.nextLotAfter,
      compatibleModels: i.compatible_models,
    }));
  }

  const [traces, prefills] = await Promise.all([tracesP, prefillP]);
  const today = todayIn(tz);
  let choices: ResetChoiceRow[] = vehicleLite ? toResetRows(resetChoices(planItems, points, vehicleLite, today)) : [];
  const appliedIds = detail.resets.filter((r) => !r.reverted_at).map((r) => r.item_id);
  if (stage === "done") {
    // Закрытый ремонтом пункт может уже не попадать в список (архив) — остаётся строкой, чтобы его можно было снять.
    for (const r of detail.resets) {
      if (!r.reverted_at && !choices.some((c) => c.itemId === r.item_id)) {
        choices = [
          ...choices,
          { itemId: r.item_id, title: r.itemTitle, state: "not_set", severity: "green", kmLeft: null, daysLeft: null },
        ];
      }
    }
  }

  // Завершённый ремонт закрыт (253), правят его через шаг назад и повторное завершение.
  // Чтобы это не было «заполни всё заново»: у ремонта, который уже завершали, форма
  // завершения открывается с прежними датой работы, счётом, гарантией и теми
  // пунктами регламента, что были отмечены. Итоговый пробег и «Общее ТО» шаг назад
  // обнуляет в базе — их вносят заново, и форма об этом говорит.
  const reopened = stage === "in_progress" && detail.events.some((e) => e.to_stage === "done");
  // Подставляем только пункты ПОСЛЕДНЕГО круга (строки сбросов, закрытые последним шагом
  // назад), а не всю историю: пункт, снятый на прошлой правке, сам не возвращается.
  const lastRevert = detail.resets.reduce((max, r) => (r.reverted_at && r.reverted_at > max ? r.reverted_at : max), "");
  const lastRound = lastRevert
    ? detail.resets.filter((r) => r.reverted_at && Math.abs(Date.parse(r.reverted_at) - Date.parse(lastRevert)) < 5000)
    : [];
  // Пункт, чью точку с тех пор сдвинул более поздний ремонт или ручная правка, НЕ подставляем:
  // повторное завершение вернуло бы точку назад, поверх более свежей (шаг назад её и не
  // откатывал — он об этом сообщил). Такие пункты названы в форме отдельной строкой.
  const repairKm = repair.last_finished_odometer ?? repair.odometer ?? 0;
  const isNewer = (itemId: string) => {
    const pt = points.find((x) => x.item_id === itemId);
    if (!pt) return false;
    return (
      (pt.last_done_on != null && pt.last_done_on > repair.occurred_on) ||
      (pt.last_done_odometer != null && pt.last_done_odometer > repairKm)
    );
  };
  const roundIds = [...new Set(lastRound.map((r) => r.item_id))].filter((id) => choices.some((c) => c.itemId === id));
  const revertedIds = roundIds.filter((id) => !isNewer(id));
  const staleTitles = roundIds
    .filter(isNewer)
    .map((id) => choices.find((c) => c.itemId === id)?.title ?? "")
    .filter(Boolean);
  const complete = {
    // После шага назад — прежний итоговый пробег (248 хранит его в last_finished_odometer):
    // иначе в поле стоял бы пробег НАЧАЛА ремонта и молча становился итоговым.
    odometer:
      stage === "done"
        ? (repair.finished_odometer ?? repair.odometer ?? 0)
        : ((reopened ? repair.last_finished_odometer : null) ?? repair.odometer ?? v?.currentOdometer ?? 0),
    staleTitles: reopened ? staleTitles : [],
    minOdometer: repair.odometer ?? undefined,
    prefill: v ? (prefills as Record<string, OdometerPrefill>)[v.vehicleId] : undefined,
    currentOdometer: v?.currentOdometer,
    timezone: tz,
    orgToday: today,
    initial:
      stage === "done"
        ? {
            occurredOn: repair.occurred_on,
            isExternal: repair.is_external,
            serviceName: repair.service_name,
            invoiceNumber: repair.invoice_number,
            underWarranty: repair.under_warranty,
            workWarrantyUntil: repair.work_warranty_until ?? "",
            resetCounter: repair.counter_before != null,
            resetItemIds: appliedIds,
          }
        : reopened
          ? {
              occurredOn: repair.occurred_on,
              isExternal: repair.is_external,
              serviceName: repair.service_name,
              invoiceNumber: repair.invoice_number,
              underWarranty: repair.under_warranty,
              workWarrantyUntil: repair.work_warranty_until ?? "",
              resetCounter: false,
              resetItemIds: revertedIds,
            }
          : undefined,
    choices,
    planState: planState(planItems, vehicleLite, choices.length),
  };

  return (
    <div className="space-y-3">
      <h1 className="sr-only">{t(locale, "workshopRepairs")}</h1>
      {!writable && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      <RepairCard
        detail={detail}
        locale={locale}
        tz={tz}
        today={today}
        actions={actions}
        canEditNew={rights.edit && stage === "new"}
        stock={stock}
        vehicle={vehicleLite}
        complete={complete}
        traces={traces}
      />
    </div>
  );
}
