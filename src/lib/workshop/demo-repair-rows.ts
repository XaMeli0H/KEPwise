// Строки ремонтов для публичного демо (src/lib/demo/seed.ts).
//
// Почему не функции базы: ночной сброс ходит служебным ключом без пользователя, а
// repair_* узнают автора по verified_uid(). Запись в таблицы служебному ключу
// открыта (247 отзывает права только у anon / authenticated), поэтому набор
// небольшой и согласованный пишется напрямую — всё, что обычно заполняют функции
// (автор, вид, причина, даты, имена запчастей, цены), проставлено здесь руками.
//
// ИЗВЕСТНОЕ УПРОЩЕНИЕ: точки журнала пробега, сбросы пунктов регламента и события
// статуса машин для этих ремонтов НЕ пишутся, `odometer_entry_id` не ставится.
// Ремонт «В работе» стоит на машине, которую засев уже держит в `in_maintenance`,
// поэтому статус подкреплён ремонтом; остальные машины в ремонтном статусе не стоят.
//
// Чистые функции: без базы и без времени (`today` и генератор id приходят снаружи) —
// форму строк проверяет тест против миграций 246–247.
import { addDaysIso } from "../marktzugang/dates";
import type { CompatibleModel } from "../../types/database";

type Row = Record<string, unknown>;

export interface DemoRepairVehicle {
  id: string;
  /** Организация самой машины (repairs.organization_id обязана совпасть — триггер 247). */
  orgId: string;
  odometer: number;
}

/**
 * Кому какой демо-ремонт и какая складская запчасть: номера машин демо (`B-DT 2001` + индекс в
 * VANS) и артикулы из DEMO_WORKSHOP_CATALOG. Запчасть обязана подходить машине по правилу
 * приложения (`itemFitsVehicle`) — это проверяет тест, а не глаз.
 * 2001 — Sprinter, 2003 — Crafter, 2004 — Ducato (его засев держит в in_maintenance),
 * 2006 — eSprinter.
 */
export const DEMO_REPAIR_PLAN = {
  open: { plate: "B-DT 2004", part: "KS-DUC" },
  done: { plate: "B-DT 2001", part: "BB-SPR-V" },
  recorded: { plate: "B-DT 2006" },
  cancelled: { plate: "B-DT 2003" },
} as const;

export interface DemoStockItem {
  id: string;
  name: string;
  part_number: string;
  unit: string;
  /** Совместимость позиции (пусто — подходит всем): нужна тесту на «деталь подходит машине». */
  compatible_models: CompatibleModel[];
  /** Цена последнего прихода с ценой (в демо у позиции она одна на все приходы). */
  price: number;
}

export interface DemoRepairInput {
  /** Головная организация (company_id склада и ремонта). */
  companyId: string;
  /** Существующий в демо пользователь: автор записей. */
  userId: string;
  /** Сегодня в поясе демо, ГГГГ-ММ-ДД. */
  today: string;
  newId: () => string;
  /** Ducato, которого засев уже держит в in_maintenance. */
  open: DemoRepairVehicle;
  /** Машины НЕ в ремонтном статусе. */
  done: DemoRepairVehicle;
  recorded: DemoRepairVehicle;
  cancelled: DemoRepairVehicle;
  stockOpen: DemoStockItem;
  stockDone: DemoStockItem;
}

export interface DemoRepairRows {
  repairs: Row[];
  repair_parts: Row[];
  workshop_movements: Row[];
  repair_stage_events: Row[];
}

const at = (day: string, hhmm: string) => `${day}T${hhmm}:00.000Z`;
/** Пробег «на тот день»: ≈70 км в сутки назад, не ниже нуля. */
const odoBack = (odo: number, days: number) => Math.max(0, odo - days * 70);

export function buildDemoRepairRows(i: DemoRepairInput): DemoRepairRows {
  const d = (back: number) => addDaysIso(i.today, -back);
  const repairs: Row[] = [];
  const parts: Row[] = [];
  const moves: Row[] = [];
  const events: Row[] = [];

  // Все строки одной таблицы несут ОДИН набор ключей (null там, где значения нет):
  // пакетная вставка PostgREST иначе подставила бы NULL вместо умолчания схемы.
  const repair = (r: {
    id: string; v: DemoRepairVehicle; status: string; kind: "repair" | "recorded"; cause?: string;
    description: string; occurredOn: string; recordedAt: string; startedAt?: string; finishedAt?: string;
    cancelledAt?: string; cancelReason?: string; odometer: number; finishedOdometer?: number;
    labor: number; service: string; invoice?: string; warrantyUntil?: string; statusBefore: string | null;
  }) => {
    repairs.push({
      id: r.id,
      organization_id: r.v.orgId,
      company_id: i.companyId,
      vehicle_id: r.v.id,
      occurred_on: r.occurredOn,
      description: r.description,
      status: r.status,
      kind: r.kind,
      cause: r.cause ?? "breakdown",
      is_external: true,
      service_name: r.service,
      under_warranty: false,
      labor_cost: r.labor,
      invoice_number: r.invoice ?? "",
      odometer: r.odometer,
      comment: "",
      work_warranty_until: r.warrantyUntil ?? null,
      started_at: r.startedAt ?? null,
      finished_at: r.finishedAt ?? null,
      finished_odometer: r.finishedOdometer ?? null,
      cancelled_at: r.cancelledAt ?? null,
      cancel_reason: r.cancelReason ?? "",
      vehicle_status_before: r.statusBefore,
      recorded_by: i.userId,
      recorded_at: r.recordedAt,
    });
  };
  const event = (repairId: string, v: DemoRepairVehicle, from: string | null, to: string, createdAt: string, reason = "") => {
    events.push({
      id: i.newId(),
      company_id: i.companyId,
      vehicle_id: v.id,
      repair_id: repairId,
      from_stage: from,
      to_stage: to,
      reason,
      actor_id: i.userId,
      created_at: createdAt,
    });
  };
  const stockPart = (repairId: string, v: DemoRepairVehicle, item: DemoStockItem, qty: number, day: string, hhmm: string) => {
    const partId = i.newId();
    parts.push({
      id: partId,
      organization_id: v.orgId,
      company_id: i.companyId,
      repair_id: repairId,
      source: "stock",
      item_id: item.id,
      name: item.name,
      part_number: item.part_number,
      supplier: "",
      quantity: qty,
      unit: item.unit,
      unit_price: item.price,
      price_known: true,
      created_by: i.userId,
      created_at: at(day, hhmm),
    });
    moves.push({
      id: i.newId(),
      company_id: i.companyId,
      item_id: item.id,
      kind: "out",
      quantity: qty,
      unit_price: item.price,
      occurred_on: day,
      note: "",
      reason: "",
      recorded_by: i.userId,
      repair_part_id: partId,
      created_at: at(day, hhmm),
    });
  };
  const oneOffPart = (repairId: string, v: DemoRepairVehicle, name: string, qty: number, price: number, supplier: string, day: string, hhmm: string) => {
    parts.push({
      id: i.newId(),
      organization_id: v.orgId,
      company_id: i.companyId,
      repair_id: repairId,
      source: "one_off",
      item_id: null,
      name,
      part_number: "",
      supplier,
      quantity: qty,
      unit: "pcs",
      unit_price: price,
      price_known: true,
      created_by: i.userId,
      created_at: at(day, hhmm),
    });
  };

  // 1. «В работе»: Ducato, которого засев держит в in_maintenance (статус подкреплён ремонтом).
  const openId = i.newId();
  repair({
    id: openId, v: i.open, status: "in_progress", kind: "repair",
    description: "Kupplung prüfen, Geräusch beim Anfahren", occurredOn: d(2),
    // Засев топлива ставит событие «в мастерской» на d(2) в 07:30 по Берлину (= самая ранняя
    // дата ремонта машины): ремонт заведён и начат в тот же день, но позже события.
    recordedAt: at(d(2), "08:15"), startedAt: at(d(2), "09:00"),
    odometer: i.open.odometer, labor: 0, service: "Werkstatt Berlin-Nord", statusBefore: "at_base",
  });
  event(openId, i.open, null, "new", at(d(2), "08:15"));
  event(openId, i.open, "new", "in_progress", at(d(2), "09:00"));
  stockPart(openId, i.open, i.stockOpen, 1, d(2), "09:30");

  // 2. «Завершён» (настоящий ремонт): шаги за три дня, работа, гарантия на работу, запчасти.
  const doneId = i.newId();
  repair({
    id: doneId, v: i.done, status: "done", kind: "repair",
    description: "Bremsbeläge vorn erneuert", occurredOn: d(12),
    recordedAt: at(d(14), "08:40"), startedAt: at(d(13), "09:10"), finishedAt: at(d(12), "16:20"),
    odometer: odoBack(i.done.odometer, 14), finishedOdometer: odoBack(i.done.odometer, 12),
    labor: 240, service: "Werkstatt Berlin-Nord", invoice: `RE-${d(12).replace(/-/g, "").slice(2)}-1`,
    warrantyUntil: addDaysIso(d(12), 365), statusBefore: "at_base",
  });
  event(doneId, i.done, null, "new", at(d(14), "08:40"));
  event(doneId, i.done, "new", "in_progress", at(d(13), "09:10"));
  event(doneId, i.done, "in_progress", "done", at(d(12), "16:20"));
  stockPart(doneId, i.done, i.stockDone, 1, d(13), "09:45");
  oneOffPart(doneId, i.done, "Verschleißsensor Bremsbelag", 1, 18.5, "Autoteile Krause", d(13), "09:50");

  // 3. «Выполненная работа»: записана задним числом, одно событие в «Завершён».
  const recId = i.newId();
  repair({
    id: recId, v: i.recorded, status: "done", kind: "recorded",
    description: "Inspektion nach Plan", occurredOn: d(30),
    // Работа сделана d(30), записана через два дня. База ставит записанной работе
    // finished_at = момент записи (248, repair_record_done), а не дату работы: «завершено»
    // раньше «записано» не бывает.
    recordedAt: at(d(28), "13:00"), finishedAt: at(d(28), "13:00"),
    odometer: odoBack(i.recorded.odometer, 30), finishedOdometer: odoBack(i.recorded.odometer, 30),
    labor: 380, service: "Mercedes Service Berlin", invoice: `RE-${d(30).replace(/-/g, "").slice(2)}-2`,
    statusBefore: null,
  });
  event(recId, i.recorded, null, "done", at(d(28), "13:00"));

  // 4. «Отменён» с причиной.
  const canId = i.newId();
  repair({
    id: canId, v: i.cancelled, status: "cancelled", kind: "repair",
    description: "Außenspiegel rechts wackelt", occurredOn: d(8),
    recordedAt: at(d(8), "09:00"), cancelledAt: at(d(7), "11:30"),
    cancelReason: "Kein Defekt: Halterung am Standort nachgezogen",
    odometer: i.cancelled.odometer, labor: 0, service: "", statusBefore: "at_base",
  });
  event(canId, i.cancelled, null, "new", at(d(8), "09:00"));
  event(canId, i.cancelled, "new", "cancelled", at(d(7), "11:30"), "Kein Defekt: Halterung am Standort nachgezogen");

  return { repairs, repair_parts: parts, workshop_movements: moves, repair_stage_events: events };
}
