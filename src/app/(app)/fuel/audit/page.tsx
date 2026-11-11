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
import { isSetupNoTank, type MonthKey } from "@/lib/fuel-audit/month";
import { isMonthKey } from "@/lib/fuel-audit/month-assemble";
import { auditBounds, loadMonthViews } from "@/lib/fuel-audit/month-server";
import { listWindow } from "@/lib/fuel-audit/month-screen";
import { lightJournalEvents, monthLabel, reopenedBefore, sortMonths, type LightJournalRow } from "@/lib/fuel-audit/month-text";
import { MonthList } from "@/components/fuel-audit/month-list";
import { AuditMenu } from "@/components/fuel-audit/audit-menu";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";
import { buttonClasses } from "@/components/ui/button";

type OpenFinding = { period_from: string | null; details: Record<string, unknown> };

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
  // `before` собирают и руками: будущий месяц и месяц раньше начала аудита отбрасывает `listWindow`.
  const currentMonth = today.slice(0, 7);
  const before = isMonthKey(sp.before) ? sp.before : null;

  // Одна волна: три чтения друг от друга не зависят. Находки читаем под зрителем (RLS), по
  // голове компании, и только те, что экрану нужны: открытые «не указан бак».
  const supabase = await createClient();
  const [bounds, tanks, events] = await Promise.all([
    auditBounds(orgId),
    readAll<{ vehicle_id: string | null }>((from, to) =>
      supabase
        .from("fuel_audit_findings")
        .select("vehicle_id")
        .eq("organization_id", fuelOrgId(session))
        .eq("status", "open")
        .eq("resolved_gone", false)
        .eq("details->>reason", "no_tank")
        .order("id")
        .range(from, to)
        .overrideTypes<{ vehicle_id: string | null }[], { merge: false }>(),
    ),
    // События закрытия и открытия — лёгкая выборка (единицы в месяц): по ним ищем старые
    // месяцы, открытые снова, без тяжёлого загрузчика. Из `details` — только признак позднего
    // сбора: снимки итога месяца списку не нужны (`lightJournalEvents`).
    readAll<LightJournalRow>((from, to) =>
      supabase
        .from("fuel_audit_month_events")
        .select("id, organization_id, month, kind, half, vehicle_id, reason_code, reason, actor_id, created_at, collected:details->collected")
        .eq("organization_id", fuelOrgId(session))
        .in("kind", ["closed", "reopened"])
        .order("created_at")
        .order("id")
        .range(from, to)
        .overrideTypes<LightJournalRow[], { merge: false }>(),
    ),
  ]);
  if (events.error) throw new Error(`fuel audit list events: ${events.error.message}`);
  if (tanks.error) throw new Error(`fuel audit list findings: ${tanks.error.message}`);
  const { first, start } = bounds;

  // «Не хватает данных»: машины, у которых не указан бак (расход не посчитать).
  const noTank = new Set(tanks.data.map((f) => f.vehicle_id).filter(Boolean)).size;

  // Фирма без единой выписки: список — месяцы, где уже есть находки (правила P и N считаются
  // по пробегу и заправок не требуют). Только тогда и читаем открытые находки целиком.
  const noStatements = first === null;
  const findingMonths: MonthKey[] = [];
  if (noStatements) {
    const open = await readAll<OpenFinding>((from, to) =>
      supabase
        .from("fuel_audit_findings")
        .select("period_from, details")
        .eq("organization_id", fuelOrgId(session))
        .eq("status", "open")
        .eq("resolved_gone", false)
        .order("id")
        .range(from, to)
        .overrideTypes<OpenFinding[], { merge: false }>(),
    );
    if (open.error) throw new Error(`fuel audit list findings: ${open.error.message}`);
    for (const f of open.data) {
      // period_from лежит в месяце заправки или периода находки (month-server.ts).
      if (!isSetupNoTank(f) && f.period_from) findingMonths.push(f.period_from.slice(0, 7));
    }
  }

  // Какие месяцы показать — чистое решение (`listWindow`): страницы по двенадцать, `before`
  // раньше начала аудита пустого экрана не даёт.
  const { window, more, preStart } = listWindow({ first, start, before, currentMonth, findingMonths });

  // Месяцы старше окна, открытые снова: окно их не показывает, а сделать там надо раньше всего.
  const oldest = window.length ? window[window.length - 1] : null;
  const reopenedOld = oldest && !noStatements ? reopenedBefore(lightJournalEvents(events.data), oldest, start) : [];

  const views = sortMonths(window.length ? await loadMonthViews(orgId, tz, window) : []);

  return (
    <div className="space-y-3 lg:mx-auto lg:w-full lg:max-w-3xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "cardsNav")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "fuelListSubtitle")}</p>
        </div>
        <AuditMenu locale={locale} canEdit={canEdit} canFleet={hasModuleAccess(session, "fleet")} />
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
              className={buttonClasses("primary")}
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
              <Link key={m} href={`/fuel/audit/${m}`} prefetch={false} className={actionChipClasses()}>
                {monthLabel(m, locale)}
              </Link>
            ))}
          </div>
        </div>
      )}

      {views.length > 0 && <MonthList views={views} locale={locale} tz={tz} today={today} canEdit={canEdit} />}

      {more && (
        <Link
          href={`/fuel/audit?before=${more}`}
          className={buttonClasses("secondary", "w-full")}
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
                <Link href={`/fuel/audit/${m}`} prefetch={false} className="block rounded-lg px-1 py-1.5 hover:bg-muted">
                  {monthLabel(m, locale)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
