// «Передачи карт за период» в Excel, CSV или PDF: кто и когда получил и сдал топливную
// карту, переносы карт между локациями (05.10, владелец). Строки собирает чистый
// `buildHandoverReport`; здесь — гард, чтение журналов и формат.
//
// Доступ — право «Топливо» (хватает просмотра) или «Отчёты»; читателя (сессия или
// сервисный ключ) и журнал выгрузки выбирает beginReportExport. Нет журнала — нет файла.
// Сервисный ключ обходит RLS, поэтому каждое чтение ниже привязано к активной локации
// или к локациям этой же компании (`session.depots`).
//
// Период — как у остальных выгрузок топлива (`periodFromSearch`), язык документа —
// отдельно от языка интерфейса. Галочки имён у этого отчёта нет: см. handover-report.ts.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport, type ReportDb } from "@/lib/reports/export-db-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { readAll } from "@/lib/supabase/paged";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { dateIn, formatDate, todayIn } from "@/lib/i18n/datetime";
import { parseFuelExportRequest } from "@/lib/fuel-audit/export-request";
import { addDays } from "@/lib/fuel-audit/period";
import {
  buildHandoverReport,
  type ReportCard,
  type ReportHandover,
  type ReportMove,
} from "@/lib/cards/handover-report";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  const { period, locale, format } = parseFuelExportRequest(
    new URL(request.url).searchParams,
    resolveLocale(session.profile?.locale),
    todayIn(tz),
  );

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_cards_export",
    details: { format, from: period.from, to: period.to, documentLocale: locale },
  });
  if (!start.ok) return start.response;

  const { db, orgId, reader } = start;
  // Локации компании: имена держателей после переноса карты живут в прежней локации, а
  // строка переноса — в новой (198 переносит с картой всю её историю). Все локации
  // компании — только id, сервисным ключом после гарда (QA 05.10, R4): `session.depots`
  // знает лишь локации с членством, и человеку с правом «Отчёты» из одного депо имена и
  // переносы соседних локаций терялись. Обычный читатель дальше всё равно упирается в
  // RLS — для него имена берутся функцией журнала карты (как «История»), а про переносы
  // в недоступные ему локации файл говорит строкой.
  const allCompanyOrgIds = await companyLocationIds(session.company?.id ?? orgId);
  const companyOrgIds = reader === "service" ? allCompanyOrgIds : [...new Set([orgId, ...session.depots.map((d) => d.id)])];
  const movesPartial = reader === "user" && allCompanyOrgIds.some((id) => !companyOrgIds.includes(id));

  const [handovers, moves] = await Promise.all([
    readAll<ReportHandover>((from, to) =>
      db
        .from("fuel_card_handovers")
        .select(
          "id, card_id, action, employee_id, occurred_on, created_at, signature_path, company_signature_path, company_signer_name, note, recorded_by, source, operation_id, voided_at, void_reason",
        )
        .eq("organization_id", orgId)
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
        .or(`from_org_id.eq.${orgId},to_org_id.eq.${orgId}`)
        .gte("created_at", `${addDays(period.from, -1)}T00:00:00Z`)
        .lt("created_at", `${addDays(period.to, 2)}T00:00:00Z`)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);
  // Обрыв журнала — не «пустой период»: файл, выглядящий целым, хуже отказа.
  if (handovers.error || moves.error) {
    console.error("[cards] handover report:", handovers.error?.message ?? moves.error?.message);
    return new Response(t(locale, "saveFailed"), { status: 500 });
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
  const [cards, employees, authors] = await Promise.all([
    loadCards(db, companyOrgIds, cardIds),
    loadEmployees(db, reader, orgId, companyOrgIds, employeeIds, [...new Set(handovers.data.map((h) => h.card_id))]),
    loadAuthors(db, reader, orgId, cardIds, userIds),
  ]);

  const report = buildHandoverReport(handovers.data, periodMoves, {
    t: (key) => t(locale, key),
    tf: (key, params) => tFormat(locale, key, params),
    // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
    day: (iso) => formatDate(`${iso}T12:00:00Z`, "UTC", locale),
    card: (id) => cards.get(id),
    employee: (id) => (id ? (employees.get(id) ?? "—") : ""),
    author: (id) => (id ? authors.get(id) : undefined),
  });

  const sheetName = t(locale, "fcRptSheet");
  const notes = [
    report.summary,
    ...(report.anyVoided ? [t(locale, "fcRptVoidedNote")] : []),
    ...(movesPartial ? [t(locale, "fcRptMovesPartial")] : []),
  ];
  const tail = (text: string) => [text, ...Array.from({ length: report.headers.length - 1 }, () => null)];
  const sheet = withEmptyNote({ sheetName, headers: report.headers, rows: report.rows }, t(locale, "fcRptEmpty"));

  return sendSheets({
    // Сводка — под таблицей через пустую строку: в Excel её не спутать с записью журнала.
    sheets: [{ ...sheet, rows: [...sheet.rows, tail(""), ...notes.map(tail)] }],
    pdfSheets: [
      {
        sheetName,
        headers: report.headers,
        rows: report.pdfRows.length ? report.pdfRows : [tail(t(locale, "fcRptEmpty"))],
        note: notes.join("\n"),
      },
    ],
    format,
    file: { what: t(locale, "fileNameFuelCards"), company: fileCompanyLabel(session), period },
    locale,
  });
}

/** Карты по id — включая архивные и уехавшие в другую локацию компании. */
async function loadCards(db: ReportDb, orgIds: string[], ids: string[]): Promise<Map<string, ReportCard>> {
  if (!ids.length) return new Map();
  const { data, error } = await readAll<ReportCard & { id: string }>((from, to) =>
    db.from("fuel_cards").select("id, provider, card_number, label").in("organization_id", orgIds).in("id", ids).order("id").range(from, to),
  );
  if (error) console.error("[cards] handover report cards:", error.message);
  return new Map(data.map((c) => [c.id, { provider: c.provider, card_number: c.card_number, label: c.label }]));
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
  orgId: string,
  orgIds: string[],
  ids: string[],
  cardIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  if (reader === "user") {
    const results = await Promise.all(cardIds.map((card) => db.rpc("fuel_card_journal_employees", { p_org: orgId, p_card: card })));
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
  orgId: string,
  cardIds: string[],
  ids: string[],
): Promise<Map<string, { name: string; support: boolean }>> {
  const out = new Map<string, { name: string; support: boolean }>();
  if (!ids.length) return out;
  if (reader === "user") {
    const results = await Promise.all(cardIds.map((card) => db.rpc("fuel_card_journal_authors", { p_org: orgId, p_card: card })));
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
      db.from("organization_members").select("user_id").eq("organization_id", orgId).in("user_id", ids).order("user_id").range(from, to),
    ),
  ]);
  for (const e of [profiles.error, platform.error, members.error]) if (e) console.error("[cards] handover report authors:", e.message);
  const isPlatform = new Set(platform.data.map((p) => p.user_id));
  const isMember = new Set(members.data.map((m) => m.user_id));
  for (const p of profiles.data) out.set(p.id, { name: p.full_name ?? "", support: isPlatform.has(p.id) && !isMember.has(p.id) });
  return out;
}
