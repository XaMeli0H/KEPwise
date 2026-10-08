// src/lib/actions/uploads.ts — уборка файла прямой загрузки, который так и не
// лёг в строку.
//
// Браузер кладёт файл в бакет сам (`direct-upload.ts`) и только потом зовёт
// действие записи. Если запись отказала (нет прав, запись уже удалена, сеть
// оборвалась на ответе) — объект остался бы в приватном бакете без строки:
// его никто не видит и никто не удалит (удалять в бакете вправе только
// администратор, 008). Форма после отказа зовёт `discardDirectUpload`.
//
// Что держит это действие от злоупотребления:
//   • право — то же, что у действия записи этой папки, но БЕЗ биллинг-гейта
//     (`hasModuleEditRight`, а не `canEditModule`): подписку могли перевести в
//     «только чтение» между загрузкой и записью, запись отказала — и убрать свой
//     только что загруженный объект надо и тогда. Это уборка, не запись данных:
//     объект не закреплён ни за одной строкой (см. ниже), иначе он не трогается;
//   • путь — ровно в папке своей сущности своей организации (`isOwnedObjectPath`),
//     сущность должна принадлежать организации;
//   • файл, на который ссылается хоть одна строка, НЕ трогается никогда —
//     иначе этим действием стирали бы сохранённые документы.
// Отказ тихий (`{ ok: false }`): лучше сирота, чем потерянный документ.
"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getSessionContext,
  hasModuleEditRight,
  hasOrgContext,
  moduleEditRightIgnoringScope,
} from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { inventoryItemFolder } from "@/lib/inventory/paths";
import { inventoryOrgId } from "@/lib/inventory/org";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

export type DirectUploadTarget =
  | "vehicle_document"
  | "insurance_file"
  | "fine_file"
  | "ma_document"
  | "employee_photo"
  | "briefing_sheet"
  | "inventory_file";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TargetRule = {
  /** Право на модуль — то же, что у гарда действия этой папки (без биллинг-гейта, см. шапку). */
  canEdit: (session: SessionContext) => boolean;
  /** Таблица сущности, которой принадлежит папка; `null` — папка общая (pq). */
  owner: string | null;
  /** Папка (или папки) сущности; `companyId` — головная организация (реестр Marktzugang, 209). */
  folder: (orgId: string, entityId: string, companyId: string) => string | string[];
  /** Где путь мог бы уже быть записан — такой файл не трогаем. */
  ref: { table: string; column: string };
  /** Ещё таблицы, где путь мог быть записан (пакет загрузки Marktzugang). */
  extraRefs?: { table: string; column: string }[];
  /**
   * Строки лежат на компании, а не на активной организации (реестр Marktzugang,
   * «Инвентарь» с 240): владелец папки и ссылки ищутся на головной.
   */
  companyScoped?: boolean;
  /** Бакет папки; по умолчанию documents. */
  bucket?: string;
  /**
   * Журнал сущности, где путь мог остаться после замены: событие правки хранит
   * `{ <ключ>: { from, to } }` в jsonb. Прежний чек вещи «Инвентаря» уже не в
   * колонке строки, но журнал на него ссылается — такой файл тоже не трогаем (R8).
   */
  journalRef?: { table: string; entityColumn: string; jsonColumn: string; keys: string[] };
};

const TARGETS: Record<DirectUploadTarget, TargetRule> = {
  vehicle_document: {
    canEdit: (s) => hasModuleEditRight(s, "fleet") || hasModuleEditRight(s, "maintenance"),
    owner: "vehicles",
    folder: (org, id) => `${org}/${id}/`,
    ref: { table: "vehicle_documents", column: "file_path" },
  },
  insurance_file: {
    canEdit: (s) => hasModuleEditRight(s, "insurance"),
    owner: "insurance_policies",
    folder: (org, id) => `${org}/insurance/${id}/`,
    ref: { table: "insurance_files", column: "file_path" },
  },
  fine_file: {
    canEdit: (s) => hasModuleEditRight(s, "incidents"),
    owner: "fines",
    folder: (org, id) => `${org}/incidents/fines/${id}/`,
    ref: { table: "fine_files", column: "file_path" },
  },
  // Реестр Marktzugang — у компании (209); закрытые документы — в своей папке.
  ma_document: {
    canEdit: (s) => hasModuleEditRight(s, "marktzugang"),
    owner: null,
    folder: (_org, _id, company) => [`${company}/pq/`, `${company}/pq-restricted/`],
    ref: { table: "ma_documents", column: "file_path" },
    extraRefs: [{ table: "ma_upload_batches", column: "file_path" }],
    companyScoped: true,
  },
  employee_photo: {
    canEdit: (s) => hasModuleEditRight(s, "fleet") || hasModuleEditRight(s, "hr"),
    owner: "employees",
    folder: (org, id) => `${org}/employees/${id}/`,
    ref: { table: "employees", column: "photo_path" },
  },
  // Скан бумажного подписного листа на всю ведомость (200). Бакет подписей:
  // удалять в нём не может никто по обычной политике (улика), поэтому уборка
  // несвязанного листа — только здесь, служебным ключом после тех же проверок.
  briefing_sheet: {
    canEdit: (s) => hasModuleEditRight(s, "compliance"),
    owner: "staff_briefings",
    folder: (org, id) => `${org}/briefing/${id}/sheet/`,
    ref: { table: "staff_briefing_participants", column: "signature_path" },
    bucket: STORAGE_BUCKETS.signatures,
  },
  // Фото и чек вещи «Инвентаря» (223, спек 5.3) — одна папка на вещь, ссылки
  // в двух колонках строки. Инвентарь общий на фирму (240–241): вещь — на головной,
  // новые файлы — только в её папке под головной (старые папки локаций — только
  // чтение уже записанного, новых загрузок там не бывает). «Все локации» правку
  // «Инвентаря» не закрывает — право без учёта режима, как у гарда действий.
  inventory_file: {
    canEdit: (s) => moduleEditRightIgnoringScope(s, "inventory"),
    owner: "inventory_items",
    folder: (_org, id, company) => inventoryItemFolder(company, id),
    companyScoped: true,
    ref: { table: "inventory_items", column: "photo_path" },
    extraRefs: [{ table: "inventory_items", column: "receipt_path" }],
    journalRef: {
      table: "inventory_events",
      entityColumn: "item_id",
      jsonColumn: "changes",
      keys: ["photo_path", "receipt_path"],
    },
  },
};

export async function discardDirectUpload(input: {
  target: DirectUploadTarget;
  entityId?: string | null;
  path: string;
}): Promise<{ ok: boolean }> {
  const rule = TARGETS[input?.target];
  if (!rule || typeof input.path !== "string") return { ok: false };
  const session = await getSessionContext();
  if (!hasOrgContext(session) || !rule.canEdit(session)) return { ok: false };
  const orgId = session.organization!.id;
  const entityId = String(input.entityId ?? "");
  // Папка сущности — только по настоящему id: иначе `entityId = "briefings"`
  // превращал бы `<org>/<id>/` в папку чужого модуля.
  if (rule.owner && !UUID_RE.test(entityId)) return { ok: false };
  const companyId = inventoryOrgId(session);
  const folders = [rule.folder(orgId, entityId, companyId)].flat();
  if (!folders.some((f) => isOwnedObjectPath(input.path, f))) return { ok: false };

  const refOrg = rule.companyScoped ? companyId : orgId;
  const supabase = await createClient();
  if (rule.owner) {
    const { data: own } = await supabase
      .from(rule.owner)
      .select("id")
      .eq("id", entityId)
      .eq("organization_id", refOrg)
      .maybeSingle();
    if (!own) return { ok: false };
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false };
  }
  // Ссылку ищем служебным ключом: строка могла лечь и стать невидимой для
  // этого человека по RLS — «не вижу» не значит «нет».
  for (const ref of [rule.ref, ...(rule.extraRefs ?? [])]) {
    const { data: used, error } = await admin
      .from(ref.table)
      .select("id")
      .eq("organization_id", refOrg)
      .eq(ref.column, input.path)
      .limit(1);
    if (error || used?.length) return { ok: false };
  }
  // Путь, который хоть раз стоял в строке (до или после правки), — сохранённый
  // документ, а не сирота загрузки: его хранит журнал, удалять нельзя.
  if (rule.journalRef) {
    const j = rule.journalRef;
    for (const key of j.keys) {
      for (const side of ["from", "to"] as const) {
        const { data: seen, error } = await admin
          .from(j.table)
          .select("id")
          .eq(j.entityColumn, entityId)
          .contains(j.jsonColumn, { [key]: { [side]: input.path } })
          .limit(1);
        if (error || seen?.length) return { ok: false };
      }
    }
  }
  const { error: rmError } = await admin.storage
    .from(rule.bucket ?? STORAGE_BUCKETS.documents)
    .remove([input.path]);
  return { ok: !rmError };
}
