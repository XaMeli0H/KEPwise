// src/lib/warenschaden/sweep-server.ts — ночной крон «ohne Folgen» (267). Только крон,
// служебный ключ: у прогона нет пользователя, события пишутся с `actor_id = null`.
//
// Ожидаемое требование (`expected`, бумаги нет), прождавшее `warenschaden_expect_days`
// головной организации (п. 7 спека — одно значение для всех депо компании), закрывается
// `no_consequence`. Связанная жалоба `lost` переходит в `no_consequence` (резолюция
// остаётся `lost`) — только если закрытое требование у неё единственное (п. 1).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { buildAuditEvent } from "@/lib/audit/event";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import type { WarenschadenStatus } from "@/types/database";
import { complaintsToClose, expiredExpected } from "./sweep";

export const WARENSCHADEN_SWEEP_CRON_JOB = "warenschaden-sweep";
const DEFAULT_EXPECT_DAYS = 60;
// Длинный `in (...)` упёрся бы в предел адреса запроса.
const CHUNK = 200;

export type WarenschadenSweepStats = {
  organizations: number;
  closed: number;
  complaintsClosed: number;
  failed: number;
};

type ExpectedRow = {
  id: string;
  organization_id: string;
  complaint_id: string | null;
  status: WarenschadenStatus;
  created_at: string;
};
type OrgRow = { id: string; parent_id: string | null; is_demo: boolean | null; warenschaden_expect_days: number | null };
type Admin = ReturnType<typeof createAdminClient>;

function chunks<T>(xs: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

async function readOrgs(admin: Admin, ids: readonly string[]): Promise<Map<string, OrgRow>> {
  const out = new Map<string, OrgRow>();
  for (const part of chunks(ids)) {
    const { data, error } = await admin
      .from("organizations")
      .select("id, parent_id, is_demo, warenschaden_expect_days")
      .in("id", part);
    if (error) throw new Error(`organizations: ${error.message}`);
    for (const o of (data ?? []) as OrgRow[]) out.set(o.id, o);
  }
  return out;
}

export async function runWarenschadenSweep(now: Date): Promise<WarenschadenSweepStats> {
  const admin = createAdminClient();
  const stats: WarenschadenSweepStats = { organizations: 0, closed: 0, complaintsClosed: 0, failed: 0 };

  const expectedRes = await readAll<ExpectedRow>((from, to) =>
    admin
      .from("warenschaden_claims")
      .select("id, organization_id, complaint_id, status, created_at")
      .eq("status", "expected")
      .order("id")
      .range(from, to) as never,
  );
  if (expectedRes.error) throw new Error(`warenschaden_claims: ${expectedRes.error.message}`);
  const byOrg = new Map<string, ExpectedRow[]>();
  for (const r of expectedRes.data) byOrg.set(r.organization_id, [...(byOrg.get(r.organization_id) ?? []), r]);
  if (byOrg.size === 0) return stats;

  // Срок — от головной: у депо своего значения нет (форма правил только в головной).
  const orgs = await readOrgs(admin, [...byOrg.keys()]);
  const missingHeads = [...new Set([...orgs.values()].map((o) => o.parent_id).filter(Boolean) as string[])].filter(
    (id) => !orgs.has(id),
  );
  for (const [id, o] of await readOrgs(admin, missingHeads)) orgs.set(id, o);

  for (const [orgId, rows] of byOrg) {
    const org = orgs.get(orgId);
    const head = org?.parent_id ? orgs.get(org.parent_id) : org;
    // Демо живёт своей ночью (сброс в 01–02 UTC переписывает сцены) — кроны его пропускают.
    if (![org, head].every((o) => o && !o.is_demo)) continue;
    stats.organizations++;
    try {
      const days = head?.warenschaden_expect_days ?? DEFAULT_EXPECT_DAYS;
      const ids = expiredExpected(rows, now, days);
      if (ids.length) await closeOrg(admin, { id: orgId, parent_id: org?.parent_id ?? null }, days, ids, now, stats);
    } catch (e) {
      stats.failed++;
      console.error("[warenschaden/sweep] org failed:", orgId, e instanceof Error ? e.message : e);
    }
  }
  return stats;
}

async function closeOrg(
  admin: Admin,
  org: { id: string; parent_id: string | null },
  days: number,
  ids: string[],
  now: Date,
  stats: WarenschadenSweepStats,
) {
  const orgId = org.id;
  const at = now.toISOString();
  const closed: { id: string; complaint_id: string | null }[] = [];
  for (const part of chunks(ids)) {
    // `status = expected` в условии: если днём пришла бумага, строка уже `open` — не трогаем.
    const { data, error } = await admin
      .from("warenschaden_claims")
      .update({ status: "no_consequence", status_changed_at: at, closed_at: at })
      .eq("organization_id", orgId)
      .eq("status", "expected")
      .in("id", part)
      .select("id, complaint_id");
    if (error) throw new Error(`warenschaden_claims update: ${error.message}`);
    closed.push(...((data ?? []) as { id: string; complaint_id: string | null }[]));
  }
  if (!closed.length) return;
  stats.closed += closed.length;

  // Строки одной формы — одной вставкой (ключи совпадают, NULL не подставится).
  const { error: auditErr } = await admin.from("audit_log").insert(
    closed.map((c) =>
      buildAuditEvent({
        organizationId: orgId,
        actorId: null,
        entityType: "warenschaden",
        entityId: c.id,
        action: "warenschaden_status_changed",
        // `source`, а не `note`: история показывает «закрыто автоматически за N дней», а не
        // слово «sweep» как заметку человека.
        payload: { from: "expected", to: "no_consequence", source: "sweep", days },
      }),
    ),
  );
  if (auditErr) throw new Error(`audit_log: ${auditErr.message}`);

  // Жалоба — только при единственном требовании (п. 1): считаем требования любого статуса.
  const complaintIds = [...new Set(closed.map((c) => c.complaint_id).filter(Boolean) as string[])];
  if (!complaintIds.length) return;
  const counts = new Map<string, number>();
  for (const part of chunks(complaintIds)) {
    const res = await readAll<{ complaint_id: string }>((from, to) =>
      admin
        .from("warenschaden_claims")
        .select("complaint_id")
        .in("complaint_id", part)
        .order("id")
        .range(from, to) as never,
    );
    if (res.error) throw new Error(`warenschaden_claims count: ${res.error.message}`);
    for (const r of res.data) counts.set(r.complaint_id, (counts.get(r.complaint_id) ?? 0) + 1);
  }

  // Жалоба — только в локациях компании требования: служебный ключ обходит RLS, и ссылка
  // требования на жалобу чужой фирмы (страж 267 держит её, но вторая линия дешёвая) не
  // должна дать крону писать туда.
  const companyOrgIds = await companyOrgIdsOf(org);
  for (const { complaintId } of complaintsToClose(closed, counts)) {
    const { data, error } = await admin
      .from("complaints")
      .update({ status: "no_consequence" })
      .eq("id", complaintId)
      .in("organization_id", companyOrgIds)
      .eq("status", "lost")
      .select("id, organization_id");
    if (error) throw new Error(`complaints update: ${error.message}`);
    const row = (data ?? [])[0] as { id: string; organization_id: string } | undefined;
    if (!row) continue; // жалобу успели вернуть в работу или закрыть иначе
    stats.complaintsClosed++;
    const { error: evErr } = await admin.from("audit_log").insert(
      buildAuditEvent({
        organizationId: row.organization_id,
        actorId: null,
        entityType: "complaint",
        entityId: row.id,
        action: "complaint_status_changed",
        payload: { from: "lost", to: "no_consequence", source: "warenschaden_sweep" },
      }),
    );
    if (evErr) throw new Error(`audit_log: ${evErr.message}`);
  }
}
