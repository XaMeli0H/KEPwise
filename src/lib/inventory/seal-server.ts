// src/lib/inventory/seal-server.ts — печать протокола пересчёта и хэш-журнал
// (223 `inventory_count_report_hashes`; по образцу src/lib/briefings/seal-server.ts).
// Чистая часть — seal.ts.
//
// Не "use server": это не эндпоинт, а общий кусок для закрытия пересчёта
// (`closeCount` пишет `sealed`) и протокола PDF (печатает печать, сверяет с
// `sealed`, пишет `export` с SHA-256 выданного PDF).
//
// Всё — служебным ключом и только ПОСЛЕ гарда вызывающего (право «Инвентаря»
// уже проверено): журнал пишет лишь сервер (у клиента нет права на INSERT), а
// подписи лежат в бакете без политик чтения под пользователем. Пути файлов
// сверяются с папкой этого пересчёта своей организации, прежде чем их читать.
import "server-only";
import { createHash } from "node:crypto";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { sealFilePaths, sealPayload, type SealCount, type SealEntry, type SealLine, type SealSignature } from "./seal";

const COUNT_SEAL_COLUMNS = `id, organization_id, count_no, title, method, reference_date, place_ids, blind_stock,
  instruction, snapshot_on, started_at, started_by_name, leader_name, closed_at`;

const LINE_SEAL_COLUMNS = `id, line_no, source, item_kind, inventory_number, item_name, serial_number, unit,
  place_id, place_name, place_detail, expected_qty, expected_status, difference_reason, resolution_note,
  apply_move, withdrawn_at, withdrawn_reason, same_as_line_id, counted_qty, difference, result`;

const ENTRY_SEAL_COLUMNS = `id, line_id, counted_qty, found_place_id, found_place_name, condition, note,
  is_recount, correction_reason, counter_name, device_recorded_at, created_at`;

const SIGNATURE_SEAL_COLUMNS = `id, role, signer_name, signature_path, signed_at, status, unable_reason,
  voided_at, void_reason, created_at`;

export function sha256Hex(data: string | Buffer | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Папка подписей пересчёта в бакете `signatures` — со слэшем на конце (223, 224). */
export function inventurSignatureFolder(orgId: string, countId: string): string {
  return `${orgId}/inventur/${countId}/`;
}

/**
 * Файла подписи правда нет в хранилище (а не сбой чтения): список папки
 * прочитался, и имени в нём нет. Сбой списка — «не знаем» (false).
 */
async function confirmedMissing(
  bucket: ReturnType<ReturnType<typeof createAdminClient>["storage"]["from"]>,
  path: string,
): Promise<boolean> {
  const cut = path.lastIndexOf("/");
  const dir = path.slice(0, cut);
  const name = path.slice(cut + 1);
  const { data, error } = await bucket.list(dir, { search: name, limit: 100 });
  if (error || !data) return false;
  return !data.some((o) => o.name === name);
}

/**
 * Печать протокола по текущим данным базы: SHA-256 `sealPayload`. `null` —
 * пересчёт не прочитался (нет такого в этой организации, сбой базы).
 *
 * `forRecord` — печать ЗАПИСЫВАЕТСЯ: сбой скачивания файла подписи не должен
 * навсегда вмёрзнуть в печать как `missing` (потом протокол показывал бы
 * «verändert», а вторую печать не поставить). Тогда — `null`, закрытие вернёт
 * `sealed: false`, и экран предложит «Поставить печать» ещё раз. `missing`
 * остаётся только для подтверждённого отсутствия файла и для сверки в PDF.
 */
export async function computeInventorySeal(
  orgId: string,
  countId: string,
  opts: { forRecord?: boolean } = {},
): Promise<string | null> {
  const admin = createAdminClient();
  const { data: count, error } = await admin
    .from("inventory_counts")
    .select(COUNT_SEAL_COLUMNS)
    .eq("id", countId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !count) {
    console.error("[inventory seal] пересчёт не прочитан", error?.message);
    return null;
  }
  const [lines, entries, signatures] = await Promise.all([
    readAll<SealLine>((a, b) =>
      admin
        .from("inventory_count_lines")
        .select(LINE_SEAL_COLUMNS)
        .eq("count_id", countId)
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
    readAll<SealEntry>((a, b) =>
      admin
        .from("inventory_count_entries")
        .select(ENTRY_SEAL_COLUMNS)
        .eq("count_id", countId)
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
    readAll<SealSignature>((a, b) =>
      admin
        .from("inventory_count_signatures")
        .select(SIGNATURE_SEAL_COLUMNS)
        .eq("count_id", countId)
        .eq("organization_id", orgId)
        .order("id")
        .range(a, b),
    ),
  ]);
  const failed = lines.error ?? entries.error ?? signatures.error;
  if (failed) {
    console.error("[inventory seal] протокол не прочитан", failed.message);
    return null;
  }

  const folder = inventurSignatureFolder(orgId, countId);
  const hashes: Record<string, string> = {};
  const bucket = admin.storage.from(STORAGE_BUCKETS.signatures);
  for (const path of sealFilePaths(signatures.data)) {
    // Путь вне папки этого пересчёта не читаем вовсе (служебный ключ видит всё):
    // такой путь сам по себе — след подмены, и в печать он идёт меткой.
    if (!path.startsWith(folder) || path.includes("..")) {
      hashes[path] = "foreign";
      continue;
    }
    const file = await bucket.download(path);
    if (file.error || !file.data) {
      if (opts.forRecord && !(await confirmedMissing(bucket, path))) {
        console.error("[inventory seal] файл подписи не прочитан, печать отложена", path, file.error?.message);
        return null;
      }
      hashes[path] = "missing";
      continue;
    }
    hashes[path] = sha256Hex(Buffer.from(await file.data.arrayBuffer()));
  }
  return sha256Hex(sealPayload(count as SealCount, lines.data, entries.data, signatures.data, hashes));
}

/**
 * Записать печать закрытого пересчёта. Не кидает: пересчёт уже закрыт, и
 * сказать человеку «не сохранилось» было бы неправдой — пропуск виден в логе,
 * на экране («Поставить печать») и в протоколе.
 */
export async function recordInventorySeal(
  orgId: string,
  countId: string,
  actorId: string | null,
): Promise<string | null> {
  try {
    const hash = await computeInventorySeal(orgId, countId, { forRecord: true });
    if (!hash) return null;
    const { error } = await createAdminClient().from("inventory_count_report_hashes").insert({
      organization_id: orgId,
      count_id: countId,
      kind: "sealed",
      sha256: hash,
      created_by: actorId,
    });
    if (error) {
      // Печать у пересчёта одна (индекс 223): параллельное закрытие уже её
      // поставило — это «стоит», а не «не записалось».
      if (error.code === "23505") return await sealedInventoryHash(orgId, countId);
      console.error("[inventory seal] журнал не записан", error.message);
      return null;
    }
    return hash;
  } catch (e) {
    console.error("[inventory seal] сбой", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Печать, записанная при закрытии (самая ранняя `sealed`), или null. Кидает
 * при сбое чтения: «печати нет» и «не прочиталось» — разные ответы, иначе
 * повтор поставил бы вторую печать.
 */
export async function sealedInventoryHash(orgId: string, countId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("inventory_count_report_hashes")
    .select("sha256")
    .eq("organization_id", orgId)
    .eq("count_id", countId)
    .eq("kind", "sealed")
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`inventory seal journal: ${error.message}`);
  return (data?.[0]?.sha256 as string | undefined) ?? null;
}

/** SHA-256 выданного PDF под id выгрузки, напечатанным на документе. */
export async function recordInventoryExportHash(
  orgId: string,
  countId: string,
  exportId: string,
  pdf: Buffer,
  actorId: string | null,
): Promise<boolean> {
  const { error } = await createAdminClient().from("inventory_count_report_hashes").insert({
    organization_id: orgId,
    count_id: countId,
    kind: "export",
    sha256: sha256Hex(pdf),
    export_id: exportId,
    created_by: actorId,
  });
  if (error) {
    console.error("[inventory seal] хэш выгрузки не записан", error.message);
    return false;
  }
  return true;
}

/**
 * Убрать загруженный PNG подписи, если строка подписи так и не встала (отказ
 * функции 224). Только в папке этого пересчёта и только если на путь не
 * ссылается ни одна подпись: удалять из бакета подписей обычная политика не
 * даёт никому, а уборка служебным ключом не должна стереть улику. Тихо: сбой
 * уборки не заслоняет настоящую причину отказа.
 */
export async function removeUnreferencedCountSignature(orgId: string, countId: string, path: string): Promise<void> {
  if (!path.startsWith(inventurSignatureFolder(orgId, countId)) || path.includes("..")) return;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("inventory_count_signatures")
      .select("id")
      .eq("organization_id", orgId)
      .eq("signature_path", path)
      .limit(1);
    if (error || (data?.length ?? 0) > 0) return;
    const { error: rmError } = await admin.storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    if (rmError) console.error("[inventory] orphan signature not removed:", rmError.message);
  } catch (e) {
    console.error("[inventory] orphan signature not removed:", e instanceof Error ? e.message : e);
  }
}
