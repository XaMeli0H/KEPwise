// src/lib/actions/service-plan.ts — регламент обслуживания по модели (143).
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, canWrite, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { isAllScope } from "@/lib/auth/scope";
import { planKey } from "@/lib/workshop/service-plan";
import { trackAction } from "@/lib/activity/track-server";
import type { ServicePlanIcon } from "@/types/database";
import { explainDbError } from "@/lib/actions/explain-error";

type Result = { ok: boolean; error?: string };

/**
 * Гард возвращает код, а не бросает. Экран регламента сохраняет по строке на
 * уходе с поля и читает только `r.ok`: брошенный отказ там не показывался никак —
 * человек вводил пробег и не видел ни успеха, ни ошибки (прогон 14.09, B3).
 */
async function access() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return { error: "Unauthorized" } as const;
  // «Все локации» — только чтение (08.10): код, который объясняет, что сделать,
  // а не безличный Forbidden от canEditModule. Первым — до подписки.
  if (isAllScope(session)) return { error: "allLocPickToEdit" } as const;
  if (!canWrite(session)) return { error: "subscription_read_only" } as const;
  if (!canEditModule(session, "maintenance")) return { error: "Forbidden" } as const;
  return { session } as const;
}

type Session = NonNullable<Extract<Awaited<ReturnType<typeof access>>, { session: unknown }>["session"]>;

/** Компания, а не локация: регламент один на фирму (см. шапку миграции 143). */
function companyOf(session: Session): string {
  return session.company?.id ?? session.organization!.id;
}

/** Отказ базы → код для `tError`. Сырой текст Postgres человеку не показываем. */
function dbError(error: { code?: string; message: string }): string {
  if (error.code === "23505") return "errServiceItemExists";
  if (error.message.includes("other_company")) return "errOtherCompany";
  console.error("[service-plan]", error.message);
  // Остальные коды базы (права, not_a_company, company_immutable) — общим разбором.
  return explainDbError(error, "error");
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ServicePlanItemInput {
  id?: string;
  make: string;
  model: string;
  title: string;
  icon: ServicePlanIcon;
  /** Рестайлинг: диапазон годов выпуска; null с обеих сторон — все годы. */
  yearFrom?: number | null;
  yearTo?: number | null;
  intervalKm: number;
  intervalMonths: number | null;
}

/**
 * Завести или исправить пункт. Исправление сохраняет идентификатор — точки
 * отсчёта парка остаются при пункте: опечатка в «Zahriemen» не должна стоить ста
 * повторно введённых чисел (спек § 3). Смена интервала точки не переставляет:
 * точка — факт, интервал — правило (§ 8).
 */
export async function saveServicePlanItem(
  input: ServicePlanItemInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const a = await access();
  if ("error" in a) return { ok: false, error: a.error };
  const { session } = a;
  const supabase = await createClient();
  const companyId = companyOf(session);

  const make = input.make.trim();
  const model = input.model.trim();
  const title = input.title.trim();
  if (!make || !model || !title) return { ok: false, error: "errFieldMissing" };
  if (!(input.intervalKm > 0)) return { ok: false, error: "errIntervalRequired" };
  if (input.yearFrom != null && input.yearTo != null && input.yearFrom > input.yearTo) {
    return { ok: false, error: "errYearsOrder" };
  }

  const row = {
    company_id: companyId,
    make,
    model,
    make_key: planKey(make),
    model_key: planKey(model),
    title,
    title_key: planKey(title),
    icon: input.icon,
    year_from: input.yearFrom ?? null,
    year_to: input.yearTo ?? null,
    interval_km: Math.round(input.intervalKm),
    interval_months:
      input.intervalMonths != null && input.intervalMonths > 0
        ? Math.round(input.intervalMonths)
        : null,
  };

  const q = input.id
    ? supabase.from("service_plan_items").update(row).eq("id", input.id).eq("company_id", companyId)
    : supabase.from("service_plan_items").insert(row);
  const { data, error } = await q.select("id").maybeSingle();
  // Уникальный индекс: два пункта с одним названием у модели неразличимы в
  // выпадающем списке механика — он обнулит один, второй останется красным.
  if (error) return { ok: false, error: dbError(error) };
  // Правка без строки — отказ RLS или пункт исчез: ноль строк без ошибки.
  if (!data) return { ok: false, error: input.id ? "errRecordGone" : "errNoRightsHere" };
  await trackAction(session, "saveServicePlanItem", "ok");
  revalidatePath("/workshop/service-plan");
  revalidatePath("/fleet", "layout");
  return { ok: true, id: data.id as string };
}

/** Архив и возврат из архива. Удаления нет: за пунктом стоят точки и ремонты (149). */
export async function setServicePlanItemArchived(id: string, archived: boolean): Promise<Result> {
  const a = await access();
  if ("error" in a) return { ok: false, error: a.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("service_plan_items")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("company_id", companyOf(a.session))
    .select("id");
  // Возврат, когда за время архива завели такой же пункт, упирается в уникальный
  // индекс — это и надо сказать словами.
  if (error) return { ok: false, error: dbError(error) };
  if (!data?.length) return { ok: false, error: "errRecordGone" };
  revalidatePath("/workshop/service-plan");
  revalidatePath("/fleet", "layout");
  return { ok: true };
}

/**
 * Точка отсчёта у машины. Сохраняется ПО СТРОКЕ: на телефоне одна отправка в
 * конце означала бы потерю шестидесяти введённых чисел.
 *
 * `odometer = null` возвращает пункт в состояние «не задано» — он замолкает.
 */
export async function setServicePoint(input: {
  vehicleId: string;
  itemId: string;
  odometer: number | null;
  doneOn?: string | null;
}): Promise<Result> {
  const a = await access();
  if ("error" in a) return { ok: false, error: a.error };
  const supabase = await createClient();
  const companyId = companyOf(a.session);

  const odometer = input.odometer != null ? Math.round(input.odometer) : null;
  if (odometer != null && (!Number.isFinite(odometer) || odometer < 0)) {
    return { ok: false, error: "invalid_amount" };
  }
  if (input.doneOn && !ISO_DATE.test(input.doneOn)) return { ok: false, error: "invalid_date" };
  if (odometer != null) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("current_odometer")
      .eq("id", input.vehicleId)
      .maybeSingle();
    if (!v) return { ok: false, error: "errRecordGone" };
    // Одометр назад не крутится: точка выше текущего пробега дала бы уверенный
    // зелёный срок там, где на деле опечатка или устаревший пробег машины.
    if (odometer > Number(v.current_odometer)) return { ok: false, error: "errServicePointAhead" };
  }

  const { data, error } = await supabase
    .from("vehicle_service_points")
    .upsert(
      {
        company_id: companyId,
        vehicle_id: input.vehicleId,
        item_id: input.itemId,
        last_done_odometer: odometer,
        last_done_on: input.doneOn || null,
        // Точку поставил человек руками — ссылка на ремонт больше не актуальна.
        set_by_repair_id: null,
        skipped_at: null,
        skip_reason: "",
      },
      { onConflict: "vehicle_id,item_id" },
    )
    .select("vehicle_id");
  if (error) return { ok: false, error: dbError(error) };
  if (!data?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop/service-plan");
  revalidatePath(`/fleet/${input.vehicleId}`);
  return { ok: true };
}

/**
 * «Этой машине пункт не нужен» — у неё цепь вместо ремня.
 *
 * Введённый пробег НЕ стирается: `dueFor` и так молчит у пропущенного пункта, а
 * стирание делало ошибочное нажатие необратимым — «↺» возвращал бы «не задано»
 * вместо числа, которое человек уже вводил.
 */
export async function setServicePointSkipped(input: {
  vehicleId: string;
  itemId: string;
  skipped: boolean;
  reason?: string;
}): Promise<Result> {
  const a = await access();
  if ("error" in a) return { ok: false, error: a.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vehicle_service_points")
    .upsert(
      {
        company_id: companyOf(a.session),
        vehicle_id: input.vehicleId,
        item_id: input.itemId,
        skipped_at: input.skipped ? new Date().toISOString() : null,
        skip_reason: input.skipped ? (input.reason ?? "").slice(0, 200) : "",
      },
      { onConflict: "vehicle_id,item_id" },
    )
    .select("vehicle_id");
  if (error) return { ok: false, error: dbError(error) };
  if (!data?.length) return { ok: false, error: "errNoRightsHere" };
  revalidatePath("/workshop/service-plan");
  revalidatePath(`/fleet/${input.vehicleId}`);
  return { ok: true };
}
