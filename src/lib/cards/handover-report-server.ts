// Чтение журналов передач карт за период — общее для экрана «Передачи карт» и выгрузки
// (05.10): одно чтение, одни и те же строки на экране и в файле. Сборка строк — чистый
// handover-report.ts; здесь только база.
//
// Читатель приходит снаружи: экран читает как человек (RLS), выгрузка — как решит
// beginReportExport (сессия или сервисный ключ для права «Отчёты»). Сервисный ключ
// обходит RLS, поэтому каждое чтение привязано к активной локации или к локациям этой же
// компании.
import "server-only";

import type { ReportDb } from "@/lib/reports/export-db-server";
import type { SessionContext } from "@/types/database";
import { readAll } from "@/lib/supabase/paged";
import { cardReadOrgIds, cardsCompanyWide } from "@/lib/cards/scope-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dateIn } from "@/lib/i18n/datetime";
import { addDays } from "@/lib/fuel-audit/period";
import type { ReportCard, ReportHandover, ReportMove } from "./handover-report";

/** Карта для строки: реквизиты и локация, где она сейчас (ссылка на карточку — только из своей). */
export type HandoverCard = ReportCard & { organizationId: string };

export type CardHandoverData = {
  handovers: ReportHandover[];
  moves: ReportMove[];
  cards: Map<string, HandoverCard>;
  employees: Map<string, string>;
  authors: Map<string, { name: string; support: boolean }>;
  /** Переносы в локации, недоступные читателю, не видны — экран и файл говорят об этом. */
  movesPartial: boolean;
};

/**
 * Чьи журналы передач показывают экран «Передачи карт» и его файл (05.11): в «Hauptstandort» —
 * все депо с правом «Топливо», иначе активная. Одна функция на экран и выгрузку.
 */
export function handoverOrgIds(session: SessionContext, orgId: string): string[] {
  if (!cardsCompanyWide(session)) return [orgId];
  const ids = cardReadOrgIds(session);
  return ids.length ? ids : [orgId];
}

export async function loadCardHandoverData(p: {
  session: SessionContext;
  db: ReportDb;
  reader: "user" | "service";
  orgId: string;
  /**
   * Локации, чьи журналы читаем (вся фирма, 05.11): в «Hauptstandort» — все депо с правом
   * «Топливо». Нет — одна `orgId`. Экран и выгрузка передают ОДИН и тот же список.
   */
  orgIds?: string[];
  period: { from: string; to: string };
  tz: string | null | undefined;
}): Promise<CardHandoverData | null> {
  const { session, db, reader, orgId, period, tz } = p;
  const here = p.orgIds?.length ? p.orgIds : [orgId];
  // Локации компании: имена держателей после переноса карты живут в прежней локации, а
  // строка переноса — в новой (198 переносит с картой всю её историю). Все локации
  // компании — только id, сервисным ключом после гарда (QA 05.10, R4): `session.depots`
  // знает лишь локации с членством, и человеку с правом «Отчёты» из одного депо имена и
  // переносы соседних локаций терялись. Обычный читатель дальше всё равно упирается в
  // RLS — для него имена берутся функцией журнала карты (как «История»), а про переносы
  // в недоступные ему локации файл говорит строкой.
  const allCompanyOrgIds = await companyLocationIds(session.company?.id ?? orgId);
  // Читаемые локации — только из компании: список снаружи не расширяет границу чтения.
  const own = here.filter((id) => allCompanyOrgIds.includes(id));
  const companyOrgIds = reader === "service" ? allCompanyOrgIds : [...new Set([...own, ...session.depots.map((d) => d.id)])];
  const movesPartial = reader === "user" && allCompanyOrgIds.some((id) => !companyOrgIds.includes(id));

  const [handovers, moves] = await Promise.all([
    readAll<ReportHandover>((from, to) =>
      db
        .from("fuel_card_handovers")
        .select(
          "id, card_id, action, employee_id, occurred_on, created_at, signature_path, company_signature_path, company_signer_name, note, recorded_by, source, operation_id, voided_at, void_reason",
        )
        .in("organization_id", own)
        .gte("occurred_on", period.from)
        .lte("occurred_on", period.to)
        .order("occurred_on")
        .order("id")
        .range(from, to),
    ),
    // Переносы СЮДА и ОТСЮДА. Момент переноса — timestamptz, а период — дни в поясе
    // компании: берём с запасом в сутки по краям и отсекаем точно по `dateIn`.
    readAll<Omit<ReportMove, "day">>((from, to) =>
      db
        .from("fuel_card_moves")
        .select("id, card_id, created_at, from_name, to_name, moved_by")
        .in("organization_id", companyOrgIds)
        .or(`from_org_id.in.(${own.join(",")}),to_org_id.in.(${own.join(",")})`)
        .gte("created_at", `${addDays(period.from, -1)}T00:00:00Z`)
        .lt("created_at", `${addDays(period.to, 2)}T00:00:00Z`)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  // Обрыв журнала — не «пустой период»: список или файл, выглядящий целым, хуже отказа.
  if (handovers.error || moves.error) {
    console.error("[cards] handover report:", handovers.error?.message ?? moves.error?.message);
    return null;
  }
  const periodMoves: ReportMove[] = moves.data
    .map((m) => ({ ...m, day: dateIn(m.created_at, tz) }))
    .filter((m) => m.day >= period.from && m.day <= period.to);

  const cardIds = [...new Set([...handovers.data.map((h) => h.card_id), ...periodMoves.map((m) => m.card_id)])];
  const employeeIds = [...new Set(handovers.data.map((h) => h.employee_id).filter((id): id is string => Boolean(id)))];
  const userIds = [
    ...new Set(
      [...handovers.data.map((h) => h.recorded_by), ...periodMoves.map((m) => m.moved_by)].filter((id): id is string => Boolean(id)),
    ),
  ];
  // Функции журнала (`fuel_card_journal_*`) спрашиваются по локации КАРТЫ (05.11): у карты
  // депо в «Hauptstandort» головная вернула бы пусто, и пропали бы имена держателей.
  const cards = await loadCards(db, companyOrgIds, cardIds);
  const orgOfCard = (id: string) => cards.get(id)?.organizationId ?? orgId;
  const [employees, authors] = await Promise.all([
    loadEmployees(db, reader, orgOfCard, companyOrgIds, employeeIds, [...new Set(handovers.data.map((h) => h.card_id))]),
    loadAuthors(db, reader, orgOfCard, own, cardIds, userIds),
  ]);

  return { handovers: handovers.data, moves: periodMoves, cards, employees, authors, movesPartial };
}

/** Карты по id — включая архивные и уехавшие в другую локацию компании. */
async function loadCards(db: ReportDb, orgIds: string[], ids: string[]): Promise<Map<string, HandoverCard>> {
  if (!ids.length) return new Map();
  const { data, error } = await readAll<ReportCard & { id: string; organization_id: string }>((from, to) =>
    db
      .from("fuel_cards")
      .select("id, provider, card_number, label, organization_id")
      .in("organization_id", orgIds)
      .in("id", ids)
      .order("id")
      .range(from, to),
  );
  if (error) console.error("[cards] handover report cards:", error.message);
  return new Map(
    data.map((c) => [c.id, { provider: c.provider, card_number: c.card_number, label: c.label, organizationId: c.organization_id }]),
  );
}

/** Все локации компании (головная и её депо) — только id, для границы чтения. */
async function companyLocationIds(companyId: string): Promise<string[]> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("id")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`)
    .limit(500);
  if (error) console.error("[cards] handover report locations:", error.message);
  return [...new Set([companyId, ...((data ?? []) as { id: string }[]).map((o) => o.id)])];
}

/**
 * Имена держателей — включая уволенных и переехавших в другую локацию компании. Обычный
 * читатель сначала спрашивает функцию журнала карты (`fuel_card_journal_employees`, 198):
 * держатели старых передач после переноса карты числятся в прежней локации, RLS этой их
 * имён не отдаёт, и в протоколе стояло бы «—», хотя «История» карты имя показывает
 * (QA 05.10, R4). Сервисный ключ читает сотрудников всех локаций компании напрямую.
 */
async function loadEmployees(
  db: ReportDb,
  reader: "user" | "service",
  orgOfCard: (cardId: string) => string,
  orgIds: string[],
  ids: string[],
  cardIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  if (reader === "user") {
    const results = await Promise.all(cardIds.map((card) => db.rpc("fuel_card_journal_employees", { p_org: orgOfCard(card), p_card: card })));
    for (const r of results) {
      if (r.error) console.error("[cards] handover report journal employees:", r.error.message);
      for (const e of (r.data ?? []) as { employee_id: string; full_name: string | null }[]) out.set(e.employee_id, e.full_name ?? "");
    }
  }
  const missing = ids.filter((id) => !out.has(id));
  if (!missing.length) return out;
  const { data, error } = await readAll<{ id: string; full_name: string }>((from, to) =>
    db.from("employees").select("id, full_name").in("organization_id", orgIds).in("id", missing).order("id").range(from, to),
  );
  if (error) console.error("[cards] handover report employees:", error.message);
  for (const e of data) out.set(e.id, e.full_name);
  return out;
}

/**
 * Авторы записей: имя и признак «поддержка KEPwise» — по тому же правилу, что «История»
 * карты (`fuel_card_journal_authors`, 198): платформенный аккаунт, который не состоит в
 * этой организации. Обычный читатель зовёт ту же функцию по каждой карте периода (таблицу
 * платформенных админов ему не прочитать); сервисный ключ функцию не пройдёт — у него нет
 * пользователя, — и собирает тот же ответ сам.
 */
async function loadAuthors(
  db: ReportDb,
  reader: "user" | "service",
  orgOfCard: (cardId: string) => string,
  memberOrgIds: string[],
  cardIds: string[],
  ids: string[],
): Promise<Map<string, { name: string; support: boolean }>> {
  const out = new Map<string, { name: string; support: boolean }>();
  if (!ids.length) return out;
  if (reader === "user") {
    const results = await Promise.all(cardIds.map((card) => db.rpc("fuel_card_journal_authors", { p_org: orgOfCard(card), p_card: card })));
    for (const r of results) {
      if (r.error) console.error("[cards] handover report authors:", r.error.message);
      for (const a of (r.data ?? []) as { user_id: string; full_name: string | null; is_support: boolean }[]) {
        out.set(a.user_id, { name: a.full_name ?? "", support: a.is_support === true });
      }
    }
    return out;
  }
  const [profiles, platform, members] = await Promise.all([
    readAll<{ id: string; full_name: string | null }>((from, to) =>
      db.from("profiles").select("id, full_name").in("id", ids).order("id").range(from, to),
    ),
    readAll<{ user_id: string }>((from, to) =>
      db.from("platform_admins").select("user_id").in("user_id", ids).order("user_id").range(from, to),
    ),
    readAll<{ user_id: string }>((from, to) =>
      db.from("organization_members").select("user_id").in("organization_id", memberOrgIds).in("user_id", ids).order("user_id").range(from, to),
    ),
  ]);
  for (const e of [profiles.error, platform.error, members.error]) if (e) console.error("[cards] handover report authors:", e.message);
  const isPlatform = new Set(platform.data.map((p) => p.user_id));
  const isMember = new Set(members.data.map((m) => m.user_id));
  for (const p of profiles.data) out.set(p.id, { name: p.full_name ?? "", support: isPlatform.has(p.id) && !isMember.has(p.id) });
  return out;
}
