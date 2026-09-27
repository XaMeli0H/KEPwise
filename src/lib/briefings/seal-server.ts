// src/lib/briefings/seal-server.ts — отпечаток ведомости и хэш-журнал Nachweis
// (200; требование владельца 28.09, спек § 16). Чистая часть — seal.ts.
//
// Не "use server": это не эндпоинт, а общий кусок для закрытия ведомости
// (`closeBriefing` пишет `sealed`) и выгрузки Nachweis (печатает отпечаток,
// сверяет с `sealed`, пишет `export` с SHA-256 выданного PDF).
//
// Всё — служебным ключом и только ПОСЛЕ гарда вызывающего (право compliance уже
// проверено): журнал пишет лишь сервер (у клиента нет права на INSERT), а
// подписи лежат в бакете без политик чтения под пользователем. Пути файлов
// сверяются с папкой этой ведомости своей организации, прежде чем их читать.
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { sealFilePaths, sealPayload, type SealBriefing, type SealParticipant } from "./seal";

const BRIEFING_SEAL_COLUMNS = `id, organization_id, category, title, content_summary, briefing_date, duration_minutes,
  instructor_name, instructor_role, job_roles, hire_employee_id, participant_mode, variant, delivery_mode,
  comprehension_checked, comprehension_note, questions_logged, closed_at, closed_by, held_at,
  instructor_signature_path, instructor_signed_at, created_by`;

const PARTICIPANT_SEAL_COLUMNS = `id, employee_id, job_role, cycle_months, status, signer_name, signature_path,
  signed_at, confirm_locale, absent_reason, void_reason, voided_at, voided_by`;

export function sha256Hex(data: string | Buffer | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Папка файлов ведомости в бакете подписей — со слэшем на конце. */
export function briefingFileFolder(orgId: string, briefingId: string): string {
  return `${orgId}/briefing/${briefingId}/`;
}

/**
 * Отпечаток ведомости по текущим данным базы: SHA-256 `sealPayload`. `null` —
 * ведомость не прочиталась (нет такой в этой организации, сбой базы).
 */
export async function computeSeal(orgId: string, briefingId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: briefing, error } = await admin
    .from("staff_briefings")
    .select(BRIEFING_SEAL_COLUMNS)
    .eq("id", briefingId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !briefing) {
    console.error("[briefing seal] ведомость не прочитана", error?.message);
    return null;
  }
  const rows = await readAll<SealParticipant>((a, b) =>
    admin
      .from("staff_briefing_participants")
      .select(PARTICIPANT_SEAL_COLUMNS)
      .eq("briefing_id", briefingId)
      .eq("organization_id", orgId)
      .order("id")
      .range(a, b),
  );
  if (rows.error) {
    console.error("[briefing seal] строки не прочитаны", rows.error.message);
    return null;
  }

  const folder = briefingFileFolder(orgId, briefingId);
  const hashes: Record<string, string> = {};
  const bucket = admin.storage.from(STORAGE_BUCKETS.signatures);
  for (const path of sealFilePaths(briefing as SealBriefing, rows.data)) {
    // Путь вне папки этой ведомости не читаем вовсе (служебный ключ видит всё):
    // такой путь сам по себе — след подмены, и в отпечаток он идёт меткой.
    if (!path.startsWith(folder) || path.includes("..")) {
      hashes[path] = "foreign";
      continue;
    }
    const file = await bucket.download(path);
    if (file.error || !file.data) {
      hashes[path] = "missing";
      continue;
    }
    hashes[path] = sha256Hex(Buffer.from(await file.data.arrayBuffer()));
  }
  return sha256Hex(sealPayload(briefing as SealBriefing, rows.data, hashes));
}

/**
 * Записать отпечаток закрытой ведомости. Не кидает: ведомость уже закрыта, и
 * сказать человеку «не сохранилось» было бы неправдой — пропуск журнала виден
 * в логе и в Nachweis («при закрытии отпечаток не записан»).
 */
export async function recordSeal(orgId: string, briefingId: string, actorId: string | null): Promise<string | null> {
  try {
    const hash = await computeSeal(orgId, briefingId);
    if (!hash) return null;
    const { error } = await createAdminClient().from("staff_briefing_report_hashes").insert({
      organization_id: orgId,
      briefing_id: briefingId,
      kind: "sealed",
      sha256: hash,
      created_by: actorId,
    });
    if (error) {
      console.error("[briefing seal] журнал не записан", error.message);
      return null;
    }
    return hash;
  } catch (e) {
    console.error("[briefing seal] сбой", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Отпечаток, записанный при закрытии (самый ранний `sealed`), или null. */
export async function sealedHash(orgId: string, briefingId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("staff_briefing_report_hashes")
    .select("sha256")
    .eq("organization_id", orgId)
    .eq("briefing_id", briefingId)
    .eq("kind", "sealed")
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) {
    console.error("[briefing seal] журнал не прочитан", error.message);
    return null;
  }
  return (data?.[0]?.sha256 as string | undefined) ?? null;
}

/** SHA-256 выданного PDF под id выгрузки, напечатанным на документе. */
export async function recordExportHash(
  orgId: string,
  briefingId: string,
  exportId: string,
  pdf: Buffer,
  actorId: string | null,
): Promise<boolean> {
  const { error } = await createAdminClient().from("staff_briefing_report_hashes").insert({
    organization_id: orgId,
    briefing_id: briefingId,
    kind: "export",
    sha256: sha256Hex(pdf),
    export_id: exportId,
    created_by: actorId,
  });
  if (error) {
    console.error("[briefing seal] хэш выгрузки не записан", error.message);
    return false;
  }
  return true;
}
