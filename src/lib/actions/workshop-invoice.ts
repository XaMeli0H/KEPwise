// Закупка из счёта с разбором ИИ (спек 2026-11-01, миграция 282): проведение, уборка
// несохранённой загрузки, ссылка на файл счёта из карточки закупки.
//
// Поток: браузер грузит файл в documents/<фирма>/workshop/invoices/<имя>, роут /api/ai/invoice
// его разбирает (читает из хранилища), человек проверяет строки, затем bookInvoice проводит
// счёт одной транзакцией (функция workshop_book_invoice: строка файла + новые позиции +
// приходы со ссылкой на счёт). Закрыл окно до проведения — discardInvoice убирает объект
// (строки в базе ещё нет: она рождается только при проведении).
"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { isUuid } from "@/lib/fuel-audit/validate";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  hasWorkshopEditRight,
  requireWorkshopAccess,
  requireWorkshopEdit,
  workshopCompanyId,
} from "@/lib/workshop/require-server";
import { invoiceFolder } from "@/lib/workshop/invoice";
import { ActionError } from "./action-error";
import { explainDbError } from "./explain-error";

const FILE_URL_TTL_S = 600;

type BookLine = {
  mode: "new" | "existing";
  itemId?: string;
  name?: string;
  partNumber?: string;
  unit?: string;
  category?: string;
  quantity: number;
  unitPrice?: number | null;
};

type BookHeader = {
  supplier?: string;
  invoiceNumber?: string;
  invoiceDate?: string | null;
  currency?: string;
  netTotal?: number | null;
  vatTotal?: number | null;
  grossTotal?: number | null;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number | null;
  aiModel?: string;
  aiResult?: unknown;
};

/**
 * Провести счёт одной транзакцией. `path` — уже загруженный файл в папке счетов фирмы.
 * Строки с режимом «новая»/«к существующей» решены на сервере приложения (сопоставление),
 * база лишь проводит. Любая неверная строка — весь счёт откатывается.
 */
export async function bookInvoice(input: {
  path: string;
  header: BookHeader;
  lines: BookLine[];
}): Promise<{ ok: boolean; error?: string; booked?: number; newItems?: number }> {
  const session = await requireWorkshopEdit();
  const companyId = workshopCompanyId(session);
  if (typeof input.path !== "string" || !isOwnedObjectPath(input.path, invoiceFolder(companyId))) {
    return { ok: false, error: "forbidden" };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, error: "wsInvoiceNoLines" };
  }
  // Шапка для функции базы: имена полей как ждёт workshop_book_invoice (repair_json_*).
  const h = input.header ?? {};
  const header = {
    supplier: h.supplier ?? "",
    invoice_number: h.invoiceNumber ?? "",
    invoice_date: h.invoiceDate ?? null,
    currency: h.currency ?? "EUR",
    net_total: h.netTotal ?? null,
    vat_total: h.vatTotal ?? null,
    gross_total: h.grossTotal ?? null,
    file_name: h.fileName ?? "",
    mime_type: h.mimeType ?? "",
    size_bytes: h.sizeBytes ?? null,
    ai_model: h.aiModel ?? "",
    ai_result: h.aiResult ?? null,
  };
  const lines = input.lines.map((l) => ({
    mode: l.mode,
    item_id: l.itemId ?? null,
    name: l.name ?? "",
    part_number: l.partNumber ?? "",
    unit: l.unit ?? "pcs",
    category: l.category ?? "other",
    quantity: l.quantity,
    unit_price: l.unitPrice ?? null,
  }));

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("workshop_book_invoice", {
    p_path: input.path,
    p_header: header,
    p_lines: lines,
  });
  if (error) {
    console.error("[workshop invoice] book:", error.message);
    return { ok: false, error: explainDbError(error) };
  }
  revalidatePath("/workshop", "layout");
  const result = (data ?? {}) as { booked?: number; new_items?: number };
  return { ok: true, booked: result.booked ?? 0, newItems: result.new_items ?? 0 };
}

/**
 * Убрать несохранённую загрузку (человек закрыл окно, не проведя счёт). Строки в базе нет —
 * убираем только объект хранилища служебным ключом, как `discardEquipmentUpload`. Без
 * платёжного барьера: это уборка, а не запись. Отказ тихий.
 */
export async function discardInvoice(input: { path: string }): Promise<{ ok: boolean }> {
  const session = await getSessionContext();
  if (!hasOrgContext(session) || typeof input.path !== "string") return { ok: false };
  if (!(await hasWorkshopEditRight(session))) return { ok: false };
  const companyId = workshopCompanyId(session);
  if (!isOwnedObjectPath(input.path, invoiceFolder(companyId))) return { ok: false };
  try {
    // На путь не должна ссылаться ни одна строка (проведённый счёт файл не отдаёт на удаление).
    const { data } = await createAdminClient()
      .from("workshop_invoice_files")
      .select("id")
      .eq("file_path", input.path)
      .limit(1);
    if ((data ?? []).length > 0) return { ok: false };
    const { error } = await createAdminClient().storage.from(STORAGE_BUCKETS.documents).remove([input.path]);
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}

/**
 * Временная ссылка на файл счёта — по нажатию из карточки закупки. Строку читает
 * пользовательский клиент (RLS: право «Мастерская» в фирме), путь сверяется с папкой счетов
 * фирмы — служебный ключ подписывает только то, что лежит где положено.
 */
export async function invoiceFileUrl(fileId: string): Promise<{ url: string | null; name: string }> {
  const session = await requireWorkshopAccess();
  if (!isUuid(fileId)) throw new ActionError("not_found");
  const companyId = workshopCompanyId(session);
  const supabase = await createClient();
  const { data: file } = await supabase
    .from("workshop_invoice_files")
    .select("file_path, file_name")
    .eq("id", fileId)
    .eq("company_id", companyId)
    .maybeSingle();
  const path = file?.file_path as string | undefined;
  if (!file || !path || !isOwnedObjectPath(path, invoiceFolder(companyId))) {
    return { url: null, name: "" };
  }
  try {
    const { data } = await createAdminClient()
      .storage.from(STORAGE_BUCKETS.documents)
      .createSignedUrl(path, FILE_URL_TTL_S);
    return { url: data?.signedUrl ?? null, name: (file.file_name as string) || "" };
  } catch {
    return { url: null, name: "" };
  }
}
