// Формы запросов, которыми сиды говорят с мастерской (246–248).
//
// Сиды (scripts/seed-pilot.ts, scripts/seed-demo.ts) не прогоняются в CI и не видны
// sentinel'у rpc-contract: ошибка в имени ключа payload дойдёт до человека только как
// `repair_invalid_payload` при сбросе базы. Поэтому сборка payload и совместимости —
// здесь, с тестом, который сверяет ключи со списками из миграции 248.
import { planKey } from "./service-plan";
import type { CompatibleModel } from "../../types/database";

/** Совместимость позиции склада с моделью: ключи — `planKey`, как у сверки с машиной (246). */
export function compatModel(
  make: string,
  model: string,
  years?: { from?: number; to?: number },
): CompatibleModel {
  const m: CompatibleModel = { make, model, make_key: planKey(make), model_key: planKey(model) };
  if (years?.from != null) m.year_from = years.from;
  if (years?.to != null) m.year_to = years.to;
  return m;
}

/** Запчасть «выполненной работы»: со склада или разовая покупка (repair_record_done.parts). */
export type RecordedPart =
  | { source: "stock"; item_id: string; quantity: number }
  | { source: "one_off"; name: string; quantity: number; unit?: string; unit_price?: number; supplier?: string };

/** Поля завершённого ремонта (общие у repair_set_stage → done и repair_record_done). */
export interface DoneFields {
  labor_cost?: number;
  is_external?: boolean;
  service_name?: string;
  invoice_number?: string;
  under_warranty?: boolean;
  work_warranty_until?: string | null;
  reset_counter?: boolean;
  reset_item_ids?: string[];
  comment?: string;
}

function defined<T extends object>(o: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** payload для repair_set_stage(…, 'done', payload): без description и без occurred_on по умолчанию. */
export function finishPayload(fields: DoneFields & { finished_odometer?: number; occurred_on?: string }) {
  return defined(fields);
}

/** payload для repair_record_done(vehicle, payload): odometer и description обязательны. */
export function recordedPayload(
  fields: DoneFields & { occurred_on: string; odometer: number; description: string; parts?: RecordedPart[] },
) {
  return defined(fields);
}

/** Ключи, которые принимает база (248): сверяются в seed-shapes.test.ts с текстом миграции. */
export const FINISH_KEYS = [
  "occurred_on", "labor_cost", "is_external", "service_name", "invoice_number", "under_warranty",
  "work_warranty_until", "reset_counter", "reset_item_ids", "comment", "finished_odometer",
] as const;
export const RECORDED_KEYS = [
  "occurred_on", "odometer", "description", "labor_cost", "is_external", "service_name", "invoice_number",
  "under_warranty", "work_warranty_until", "reset_counter", "reset_item_ids", "parts", "comment",
] as const;
export const RECORDED_PART_KEYS = ["source", "item_id", "name", "quantity", "unit", "unit_price", "supplier"] as const;
