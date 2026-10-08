// Типы «Связанных фирм» (236–238): связка, блокеры передачи и форма ответов превью.
//
// Формы превью — один в один jsonb из `vehicle_transfer_preview` (237) и
// `inventory_transfer_preview` (238), поэтому поля в snake_case: камелкейс здесь
// означал бы слой перекладывания, где поле можно потерять. Источник истины — SQL
// миграций; правишь функцию — правь тип.
import type { CompanyLink, CompanyTransfer } from "@/types/database";

export type { CompanyLink, CompanyLinkEvent, CompanyLinkStatus, CompanyTransfer, TransferKind } from "@/types/database";

/** Поля связки, нужные для вопроса «чей ход»: хватает их, не всей строки. */
export type CompanyLinkSides = Pick<
  CompanyLink,
  "company_a" | "company_b" | "status" | "a_confirmed_at" | "b_confirmed_at"
>;

/**
 * Что мешает передать. Первые коды — те, что превью возвращает в `blockers`;
 * `tracker_*` и `tracker_check_failed` добавляет слой приложения (трекер знает только
 * внешний сервис, не база). У `plate_taken`, `vin_taken` и `inventory_number_taken`
 * в строке после двоеточия стоит занятое значение (`plate_taken:KW-BL 21`) —
 * тип описывает КОД, значение несёт строка целиком. `unsigned_damage` — тоже со значением
 * (день акта, см. `BLOCKERS_WITH_VALUE`).
 */
export const TRANSFER_BLOCKERS = [
  "link_inactive",
  "forbidden",
  "handed_out",
  "open_repairs",
  "unsigned_damage",
  "open_tasks",
  "tracker_lock_schedule",
  "tracker_live_link",
  "tracker_check_failed",
  "plate_taken",
  "vin_taken",
  "count_open",
  "inventory_number_taken",
  "qty_invalid",
  "place_other_org",
  // 243: место фирмы-получателя, которое передающий не правит (комната локации, где он не состоит).
  "place_no_right",
  "place_required",
  "place_archived",
  "target_item_invalid",
  "item_missing",
] as const;
export type TransferBlocker = (typeof TRANSFER_BLOCKERS)[number];

/**
 * Блокер, который база отдаёт со значением: `<код>:<значение>`. У `unsigned_damage` —
 * день самого раннего неподписанного акта `ГГГГ-ММ-ДД` (решение AA): экран показывает его
 * датой и ведёт в «Повреждения».
 */
export const BLOCKERS_WITH_VALUE = ["plate_taken", "vin_taken", "inventory_number_taken", "unsigned_damage"] as const;

// ── Превью машины (237) ──────────────────────────────────────────────────────

export interface VehicleTransferPreview {
  /** Что уезжает с машиной. `service_points` — пунктов регламента, нашедших пару у получателя. */
  goes: {
    plate_number: string;
    vin: string | null;
    make: string | null;
    model: string | null;
    year: number | null;
    odometer: number;
    documents: { doc_type: string; expires_on: string | null; has_file: boolean }[];
    service_points: number | null;
    fire_extinguisher_due: string | null;
    damage_marks: number;
  };
  /** Что остаётся у отправителя: счётчики записей истории. */
  stays: {
    fuel_entries: number;
    repairs: number;
    inspections: number;
    damage_reports: number;
    handovers: number;
    accidents: number;
    fines: number;
    insurance_policies: number;
    documents_staying: number;
    tasks: number;
  };
  /** Что изменится при переезде. Поля получателя — null, пока связка или права не открывают его данные. */
  changes: {
    fleet_number_before: string | null;
    fleet_number_after: string | null;
    tour_cleared: boolean;
    day_marks_removed: { day: string; code: "E" | "W" | "S" }[];
    service_points_unmatched: number | null;
    tracker_stays: boolean;
    marks_left_open: number | null;
  };
  /** Коды отказов базы; пусто — передавать можно. Элемент — `код` или `код:значение`. */
  blockers: string[];
  is_return: boolean | null;
  target_org: string | null;
  target_vehicle_id: string | null;
  /** Файлы, которые приложение обязано скопировать под префикс получателя ДО вызова передачи. */
  documents_to_copy: { id: string; storage_path: string; doc_type: string }[];
}

// ── Превью вещи инвентаря (238) ──────────────────────────────────────────────

export interface InventoryTransferPreview {
  kind: "piece" | "stock";
  goes: {
    name: string;
    inventory_number: string;
    category: string;
    manufacturer: string | null;
    model: string | null;
    serial_number: string | null;
    condition: string | null;
    unit: string;
    quantity: number | null;
    purchased_on: string | null;
    unit_cost_net: number | null;
    warranty_until: string | null;
    has_photo: boolean;
    has_receipt: boolean;
  };
  stays: { events: number };
  changes: {
    inventory_number_before: string;
    inventory_number_after: string | null;
    new_qr: boolean | null;
    place_after: string | null;
    quantity_after_source: number | null;
    quantity_after_target: number | null;
  };
  blockers: string[];
  is_return: boolean | null;
  /** Головная организация фирмы-получателя (243: инвентарь общий на фирму, 240). */
  target_org: string | null;
  target_item_id: string | null;
  target_place_id: string | null;
  files_to_copy: { slot: "photo" | "receipt"; storage_path: string }[];
}

// ── Ответы функций передачи ──────────────────────────────────────────────────

export interface VehicleTransferResult {
  transfer_id: string;
  target_id: string;
  target_org: string;
  is_return: boolean;
  fleet_number: string;
  manifest: Record<string, unknown>;
}

export interface InventoryTransferResult {
  transfer_id: string;
  target_id: string;
  target_org: string;
  is_return: boolean;
  inventory_number: string;
  qr_code: string;
  manifest: Record<string, unknown>;
}

// ── Прошлая история ──────────────────────────────────────────────────────────

/**
 * Строка цепочки передач — ответ `transfer_chain` (237, решение W), из которого
 * складываются отрезки «Прошлой истории». `id` — порядок при одинаковом времени;
 * `source_id`/`target_id` — ЗАПИСИ (машина или вещь), по ним решаем, жива ли показанная
 * карточка: имена и организации для этого не годятся (фирму переименуют, `target_org`
 * может быть локацией, названия могут совпасть). Сторона, где человек не член и не
 * читает модуль, приходит без id организации и записи (null): имя и дата — да,
 * ссылка на запись чужой фирмы — нет.
 */
export type TransferJournalRow = Pick<CompanyTransfer, "id" | "source_name" | "target_name" | "transferred_at" | "object_key"> & {
  source_org: string | null;
  source_id: string | null;
  target_org: string | null;
  target_id: string | null;
};

/**
 * Отрезок жизни объекта в одной фирме. `from` пуст у первого отрезка (когда объект
 * там появился, журнал не знает), `to` — день передачи по часовому поясу, `orgId` пуст,
 * если фирму удалили: имя берётся из снимка журнала. `recordId` — запись объекта В ТОЙ
 * фирме (`source_id`, у хвоста — `target_id`): кнопка «Открыть в фирме …» ведёт на неё;
 * null — сторона чужая для человека (см. `TransferJournalRow`), кнопки нет.
 * `ongoing` — хвост «где он сейчас» на архивной карточке: отрезок не закрыт, `to` — сегодня.
 */
export type HistorySegment = {
  companyName: string;
  from: string | null;
  to: string;
  orgId: string | null;
  recordId: string | null;
  ongoing: boolean;
};
