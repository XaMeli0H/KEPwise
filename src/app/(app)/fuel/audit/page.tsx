// Экран «Аудит» — список месяцев (спек 2026-10-11 § 4.2): по строке на месяц, статус словами,
// сверху то, что требует действия. Сами находки и шаги разбора живут на экране месяца
// (/fuel/audit/[month]); здесь только вход туда.
//
// ЭКРАН НИЧЕГО НЕ ПИШЕТ: статус месяца считается по данным при открытии. Гард — первой
// строкой, до служебного клиента (`loadMonthViews` читает в обход RLS).
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import type { FuelAuditMonthEvent } from "@/types/database";
import { isSetupNoTank, monthRange, type MonthKey } from "@/lib/fuel-audit/month";
import { isMonthKey } from "@/lib/fuel-audit/month-assemble";
import { auditStartMonth, firstFuelMonth, loadMonthViews } from "@/lib/fuel-audit/month-server";
import { monthTitle, reopenedBefore, sortMonths } from "@/lib/fuel-audit/month-text";
import { shiftMonth } from "@/lib/fuel-audit/odometer-journal";
import { MonthList } from "@/components/fuel-audit/month-list";
import { AuditMenu } from "@/components/fuel-audit/audit-menu";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";

/** Сколько месяцев показываем за раз; «Раньше» подгружает следующие. */
const WINDOW = 12;

type OpenFinding = { period_from: string | null; vehicle_id: string | null; details: Record<string, unknown> };

export default async function FuelAuditPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  const today = todayIn(tz);
  const canEdit = canEditModule(session, "fuel");
  const canOpenFleet = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance");
  const sp = await searchParams;
  // Дальше текущего месяца список не уходит: будущий `before` сводится к «завтрашнему» окну.
  const currentMonth = today.slice(0, 7);
  const before = isMonthKey(sp.before) ? (sp.before > currentMonth ? shiftMonth(currentMonth, 1) : sp.before) : null;

  // Одна волна: три запроса друг от друга не зависят. Открытые находки читаем под зрителем
  // (RLS), по голове компании: из них — «не указан бак» и месяцы фирмы без выписок.
  const supabase = await createClient();
  const [first, start, findings, events] = await Promise.all([
    firstFuelMonth(orgId),
    auditStartMonth(orgId),
    readAll<OpenFinding>((from, to) =>
      supabase
        .from("fuel_audit_findings")
        .select("period_from, vehicle_id, details")
        .eq("organization_id", fuelOrgId(session))
        .eq("status", "open")
        .eq("resolved_gone", false)
        .order("id")
        .range(from, to)
        .overrideTypes<OpenFinding[], { merge: false }>(),
    ),
    // События закрытия и открытия — лёгкая выборка (единицы в месяц): по ним ищем старые
    // месяцы, открытые снова, без тяжёлого загрузчика.
    readAll<FuelAuditMonthEvent>((from, to) =>
      supabase
        .from("fuel_audit_month_events")
        .select("id, organization_id, month, kind, half, vehicle_id, reason_code, reason, details, actor_id, created_at")
        .eq("organization_id", fuelOrgId(session))
        .in("kind", ["closed", "reopened"])
        .order("created_at")
        .order("id")
        .range(from, to)
        .overrideTypes<FuelAuditMonthEvent[], { merge: false }>(),
    ),
  ]);
  if (events.error) throw new Error(`fuel audit list events: ${events.error.message}`);
  if (findings.error) throw new Error(`fuel audit list findings: ${findings.error.message}`);

  // «Не хватает данных»: машины, у которых не указан бак (расход не посчитать).
  const noTank = new Set(findings.data.filter(isSetupNoTank).map((f) => f.vehicle_id).filter(Boolean)).size;

  // Какие месяцы показать. Без выписок — только месяцы, где уже есть находки.
  let window: MonthKey[] = [];
  let more: MonthKey | null = null;
  let preStart: MonthKey[] = [];
  const noStatements = first === null;
  if (first === null) {
    const months = new Set<MonthKey>();
    for (const f of findings.data) {
      if (isSetupNoTank(f)) continue;
      // period_from лежит в месяце заправки или периода находки (month-server.ts).
      if (f.period_from) months.add(f.period_from.slice(0, 7));
    }
    window = [...months].sort().reverse().slice(0, WINDOW);
  } else {
    const lo = start ?? first;
    const top = before ? shiftMonth(before, -1) : today.slice(0, 7);
    const all = lo <= top ? monthRange(lo, top) : [];
    window = all.slice(0, WINDOW);
    more = all.length > WINDOW ? window[window.length - 1] : null;
    if (more === null && start && first < start) preStart = monthRange(first, shiftMonth(start, -1));
  }

  // Месяцы старше окна, открытые снова: окно их не показывает, а сделать там надо раньше всего.
  const oldest = window.length ? window[window.length - 1] : null;
  const reopenedOld = oldest && !noStatements ? reopenedBefore(events.data, oldest, start) : [];

  const views = sortMonths(window.length ? await loadMonthViews(orgId, tz, window) : []);

  return (
    <div className="space-y-3 lg:mx-auto lg:w-full lg:max-w-3xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t(locale, "cardsNav")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "fuelListSubtitle")}</p>
        </div>
        <AuditMenu locale={locale} canEdit={canEdit} />
      </div>

      {!canEdit && <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">{t(locale, "fuelListReadOnly")}</p>}

      {noTank > 0 && (
        <div className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="font-medium">{t(locale, "fuelListGapsTitle")}</p>
          <p>{tFormat(locale, "fuelListGapsTanks", { n: String(noTank) })}</p>
          {canOpenFleet && (
            <Link href="/fleet" className={actionChipClasses("mt-2")}>
              {t(locale, "fuelListGapsLink")}
            </Link>
          )}
        </div>
      )}

      {noStatements && (
        <div className="space-y-2 rounded-2xl border border-dashed border-border p-4 text-sm">
          <p className="font-semibold">{t(locale, "fuelListEmptyTitle")}</p>
          <p className="text-muted-foreground">{t(locale, "fuelListEmptyText")}</p>
          {canEdit ? (
            <Link
              href="/fuel/transactions/import"
              className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 font-medium text-accent-foreground"
            >
              {t(locale, "fuelListEmptyUpload")}
            </Link>
          ) : (
            <p>{t(locale, "fuelListEmptyAsk")}</p>
          )}
          {views.length > 0 && <p className="pt-1 text-muted-foreground">{t(locale, "fuelListEmptyFindings")}</p>}
        </div>
      )}

      {reopenedOld.length > 0 && (
        <div className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="font-medium">{t(locale, "fuelListReopenedEarlier")}</p>
          {/* Месяцы — таблетками, а не синим подчёркнутым текстом (сторож no-underline-links). */}
          <div className={ACTION_ROW}>
            {reopenedOld.map((m) => (
              <Link key={m} href={`/fuel/audit/${m}`} prefetch={false} className={actionChipClasses("capitalize")}>
                {monthTitle(locale, m)}
              </Link>
            ))}
          </div>
        </div>
      )}

      {views.length > 0 && <MonthList views={views} locale={locale} tz={tz} today={today} />}

      {more && (
        <Link
          href={`/fuel/audit?before=${more}`}
          className="flex min-h-11 items-center justify-center rounded-xl border border-border bg-card text-sm font-medium"
        >
          {t(locale, "fuelListEarlier")}
        </Link>
      )}

      {preStart.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-medium">
            {tFormat(locale, "fuelListBeforeStart", { n: String(preStart.length) })}
          </summary>
          <ul className="mt-2 space-y-1 text-sm">
            {preStart.map((m) => (
              <li key={m}>
                <Link href={`/fuel/audit/${m}`} prefetch={false} className="block rounded-lg px-1 py-1.5 capitalize hover:bg-muted">
                  {monthTitle(locale, m)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
