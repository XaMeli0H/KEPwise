// src/lib/fuel-audit/month-summary-report-server.ts — данные полного отчёта к итогу месяца
// (блоки 8 «Замечания и решения» и 9 «Журнал месяца» PDF, спек 2026-11-12). Читает, модель
// строит чистая `buildSummaryReport` (month-summary-report.ts).
//
// НЕ "use server": зовётся только из письма итога (`notifyOwners`), то есть после гарда права
// на топливо у закрытия и сбора итога. Чтение — в тот же момент, что итог: находки месяца те же,
// что у итога (их передаёт письмо), журнал — уже с только что записанным закрытием.
// Всё — по ГОЛОВЕ компании (`fuelOrgId`): заправки и журнал под RLS сессии, справочник людей и
// имена — теми же функциями, что подписывают итог и экран месяца (по локациям компании).
// Сбой любого чтения — исключение: письмо поймает его и приложит PDF без блоков 8–9, а не
// напечатает неполный список как полный.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { FuelAuditMonthEvent } from "@/types/database";
import { companyScope } from "./finding-details-server";
import type { FindingRow } from "./findings-query";
import { fuelOrgId } from "./fuel-org";
import { monthDate } from "./month-actions";
import { actorNames, type MonthView } from "./month-server";
import { loadDirectory } from "./month-summary-server";
import type { ReportInput } from "./month-summary-report";
import { resolvePeriod } from "./period";
import { findingOwners } from "./person-blocks";
import { getTransactions } from "./query";
import { vehiclePeriodDrivers } from "./vehicle-drivers-server";

const EVENT_COLUMNS = "id, organization_id, month, kind, half, vehicle_id, reason_code, reason, details, actor_id, created_at";

const present = (xs: readonly (string | null | undefined)[]): string[] => xs.filter((x): x is string => Boolean(x));

/**
 * Всё для блоков 8–9, кроме людей «С кем говорить» (их даёт модель итога). `monthFindings` —
 * находки, уже прочитанные для итога (пересечение с периодом); здесь из них берутся ровно те, что
 * считает загрузчик месяца. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО.
 */
export async function loadSummaryReportInput(
  session: OrgSessionContext,
  view: MonthView,
  monthFindings: readonly FindingRow[],
): Promise<Omit<ReportInput, "people">> {
  const month = view.month;
  const tz = session.organization.timezone;
  const period = resolvePeriod("month", monthDate(month));
  const head = fuelOrgId(session);
  const ofMonth = new Set(view.input.findings.map((f) => f.id));
  const findings = monthFindings.filter((f) => ofMonth.has(f.id));
  const vehicleIds = [...new Set(present(findings.map((f) => f.vehicle_id)))];
  const supabase = await createClient();

  // Первая волна: заправки месяца и водители периода (чей блок у находки — правило шага
  // «Находки»), журнал месяца, локации компании. Водители — `strict`: блоки без водителей
  // выглядели бы точными.
  const [txs, drivers, journal, scope] = await Promise.all([
    getTransactions(head, period),
    vehiclePeriodDrivers(session, vehicleIds, period, tz, undefined, { strict: true }),
    readAll<FuelAuditMonthEvent>((a, b) =>
      supabase.from("fuel_audit_month_events").select(EVENT_COLUMNS)
        .eq("organization_id", head)
        .eq("month", monthDate(month))
        .order("created_at").order("id").range(a, b)
        .overrideTypes<FuelAuditMonthEvent[], { merge: false }>()),
    companyScope(session),
  ]);
  if (journal.error) throw new Error(`fuel-audit summary report journal: ${journal.error.message}`);
  const owners = findingOwners(findings, txs, drivers);
  const ownerList = [...owners.values()];

  // Вторая волна: подписи людей, машин и карт всех блоков и строк; имена тех, кто решал и писал журнал.
  const [directory, names] = await Promise.all([
    loadDirectory(session, scope, {
      employeeIds: ownerList.flatMap((o) => (o.kind === "person" ? [o.employeeId] : [])),
      vehicleIds: [
        ...vehicleIds,
        ...ownerList.flatMap((o) => (o.kind === "vehicle" ? [o.vehicleId] : [])),
        ...present(journal.data.map((e) => e.vehicle_id)),
      ],
      cardIds: [
        ...present(findings.map((f) => f.card_id)),
        ...ownerList.flatMap((o) => (o.kind === "card" && o.cardId ? [o.cardId] : [])),
      ],
    }),
    actorNames(session.organization.id, present([...findings.map((f) => f.status_by), ...journal.data.map((e) => e.actor_id)])),
  ]);

  return { findings, owners, directory, names, events: journal.data };
}
