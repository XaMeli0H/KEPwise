// src/lib/warenschaden/expect-server.ts — рождение и уборка ожидаемого требования.
//
// Жалоба, закрытая «потеряна», ещё до бумаги Auftraggeber даёт требование `expected` (спек «Рождение
// из жалобы»): видно, что висит в воздухе. Правила прогулки:
// - п. 1: одно требование на жалобу — ожидаемое рождается, только если у жалобы нет НИ
//   ОДНОГО требования любого статуса («вернуть в работу → снова потеряна» при пришедшей
//   бумаге второго не даёт);
// - «вернуть в работу» и удаление жалобы (п. 2) убирают только `expected`; пришедшее
//   (`open` и дальше) — факт, оно остаётся.
// Вызывается изнутри уже проверенных действий (гард claims: edit — у вызывающего).
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordAuditEvent } from "@/lib/audit/log";
import { readAll } from "@/lib/supabase/paged";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { parcelBase } from "@/lib/complaints/task-keys";
import { deletableWarenschadenPaths } from "./paths";
import { removeWarenschadenFiles } from "./file-refs-server";
import type { OrgSessionContext } from "@/lib/auth/session";

type ComplaintRow = {
  id: string;
  status: string;
  parcel_number: string;
  client_tour_no: string | null;
  driver_id: string | null;
};

const isExpectedConflict = (e: { code?: string; message?: string }) =>
  e.code === "23505" && /complaint_expected/.test(e.message ?? "");

/**
 * Ожидаемое требование по жалобе «потеряна». Возвращает id ожидаемого (нового или уже
 * бывшего) или null: жалобы нет, она не «потеряна» или по ней уже есть требование
 * другого статуса (п. 1).
 */
export async function expectWarenschadenForComplaint(
  session: OrgSessionContext,
  complaintId: string,
): Promise<string | null> {
  const orgId = session.organization.id;
  const supabase = await createClient();
  const [complaintRes, claimsRes, parcelsRes] = await Promise.all([
    supabase
      .from("complaints")
      .select("id, status, parcel_number, client_tour_no, driver_id")
      .eq("id", complaintId)
      .eq("organization_id", orgId)
      .maybeSingle(),
    // По всей компании служебным ключом (только по complaint_id и локациям компании):
    // требование жалобы могло остаться в прежнем депо при переводе водителя, а под сессией
    // RLS его там не покажет — и родилось бы второе требование к той же жалобе (п. 1).
    companyOrgIdsOf(session.organization).then((companyOrgIds) =>
      createAdminClient()
        .from("warenschaden_claims")
        .select("id, status, organization_id")
        .eq("complaint_id", complaintId)
        .in("organization_id", companyOrgIds)
        .order("created_at")
        .limit(20),
    ),
    supabase
      .from("complaint_parcels")
      .select("parcel_number")
      .eq("organization_id", orgId)
      .eq("complaint_id", complaintId)
      .order("created_at")
      .limit(200),
  ]);
  if (complaintRes.error) throw new Error(complaintRes.error.message);
  if (claimsRes.error) throw new Error(claimsRes.error.message);
  if (parcelsRes.error) throw new Error(parcelsRes.error.message);
  const complaint = complaintRes.data as ComplaintRow | null;
  if (!complaint || complaint.status !== "lost") return null;

  const claims = (claimsRes.data ?? []) as { id: string; status: string; organization_id: string }[];
  // Ожидаемое в другом депо — не наше: id для ссылки отдаём только своё.
  if (claims.length) return claims.find((c) => c.status === "expected" && c.organization_id === orgId)?.id ?? null;

  const { data, error } = await supabase
    .from("warenschaden_claims")
    .insert({
      organization_id: orgId,
      complaint_id: complaint.id,
      parcel_number: complaint.parcel_number,
      status: "expected",
      kind: "lost",
      client_tour_no: complaint.client_tour_no ?? "",
      driver_id: complaint.driver_id,
      driver_source: complaint.driver_id ? "complaint" : null,
    })
    .select("id")
    .single();
  if (error) {
    // Гонка двух закрытий (две вкладки): база держит одно expected на жалобу — берём его.
    if (isExpectedConflict(error)) {
      const { data: again, error: againError } = await supabase
        .from("warenschaden_claims")
        .select("id")
        .eq("organization_id", orgId)
        .eq("complaint_id", complaintId)
        .eq("status", "expected")
        .limit(1)
        .maybeSingle();
      if (againError) throw new Error(againError.message);
      return (again as { id: string } | null)?.id ?? null;
    }
    throw new Error(error.message);
  }
  const id = (data as { id: string }).id;

  const mainBase = parcelBase(complaint.parcel_number);
  const seen = new Set([mainBase]);
  const extras: string[] = [];
  for (const { parcel_number } of (parcelsRes.data ?? []) as { parcel_number: string }[]) {
    const b = parcelBase(parcel_number);
    if (seen.has(b)) continue;
    seen.add(b);
    extras.push(parcel_number);
  }
  if (extras.length) {
    // Строки однородны (одни и те же ключи) — пакетная вставка безопасна.
    const { error: parcelsError } = await supabase
      .from("warenschaden_parcels")
      .insert(extras.map((p) => ({ organization_id: orgId, claim_id: id, parcel_number: p })));
    if (parcelsError) {
      // Ожидаемое без доп. посылок не найдёт бумагу по ним — откатываем и отдаём ошибку:
      // карточка жалобы покажет «UHB не заведён» с кнопкой «Ожидать UHB».
      // Delete у authenticated отозван (268) — откат служебным ключом: строку только что
      // вставило это же действие в своей организации.
      const { data: undone, error: undoError } = await createAdminClient()
        .from("warenschaden_claims")
        .delete()
        .eq("id", id)
        .eq("organization_id", orgId)
        .select("id");
      if (undoError || !undone?.length) {
        console.error(`[warenschaden] rollback of expected ${id} failed:`, undoError?.message ?? "0 rows");
      }
      throw new Error(parcelsError.message);
    }
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "warenschaden",
    entityId: id,
    action: "warenschaden_expected",
    payload: { complaint_id: complaint.id },
  });
  return id;
}

/** Id ожидаемых требований жалобы (их не больше одного — unique-индекс 267). */
export async function expectedClaimIdsOf(session: OrgSessionContext, complaintId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("warenschaden_claims")
    .select("id")
    .eq("organization_id", session.organization.id)
    .eq("complaint_id", complaintId)
    .eq("status", "expected")
    .limit(5);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/**
 * Убрать ожидаемое требование жалобы (вернули в работу, удалили жалобу): бумаги не было —
 * ждать нечего. Только `status = 'expected'`; `true`, если что-то удалено. Удаление — с
 * `.select`: отказ политики — ноль строк без ошибки, и событие писать не о чем.
 *
 * `knownIds` — id, прочитанные заранее (`expectedClaimIdsOf`): удаление жалобы обнуляет
 * `complaint_id` (on delete set null), и после него ожидаемое по жалобе уже не найти.
 */
export async function dropExpectedForComplaint(
  session: OrgSessionContext,
  complaintId: string,
  knownIds?: string[],
): Promise<boolean> {
  const orgId = session.organization.id;
  const supabase = await createClient();
  const ids = knownIds ?? (await expectedClaimIdsOf(session, complaintId));
  if (!ids.length) return false;

  // Лента ожидаемого уходит каскадом — её файлы читаем до удаления.
  const { data: comments, error: commentsError } = await readAll<{ file_paths: string[] | null }>((from, to) =>
    supabase
      .from("warenschaden_comments")
      .select("file_paths")
      .eq("organization_id", orgId)
      .in("claim_id", ids)
      .order("created_at")
      .range(from, to),
  );
  if (commentsError) throw new Error(commentsError.message);

  // Delete у authenticated отозван (268): служебным ключом, но только id, прочитанные под
  // сессией в своей организации, и только `expected` — условие в самом запросе.
  const { data, error } = await createAdminClient()
    .from("warenschaden_claims")
    .delete()
    .eq("organization_id", orgId)
    .in("id", ids)
    .eq("status", "expected")
    .select("id, parcel_number");
  if (error) throw new Error(error.message);
  const gone = (data ?? []) as { id: string; parcel_number: string }[];
  for (const row of gone) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "warenschaden",
      entityId: row.id,
      action: "warenschaden_deleted",
      payload: { complaint_id: complaintId, status: "expected", parcel_number: row.parcel_number },
    });
  }
  if (gone.length) {
    const companyOrgIds = await companyOrgIdsOf(session.organization);
    const files = deletableWarenschadenPaths(
      comments.flatMap((c) => c.file_paths ?? []),
      companyOrgIds,
    );
    await removeWarenschadenFiles(files, session.organization);
  }
  return gone.length > 0;
}
