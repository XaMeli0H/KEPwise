// Общий экран выгрузок топлива (решение 54): «Заправки», «Аудит», «Расход по группам» и
// «Передачи карт» выбираются здесь вместе с периодом, языком документа и форматом.
//
// Гард — тот же, что у самих маршрутов (`chooseExportReader`): право модуля «Топливо»
// (хватает просмотра — выгрузка это чтение) ИЛИ право «Отчёты». Наблюдателю провайдера
// без открытой сессии поддержки формы нет — вместо неё объяснение (форма, которая отдаст
// 403 на кнопке, — обещание, которого экран не держит).
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { chooseExportReader, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { FocusScreen } from "@/components/ui/focus-screen";
import { LOCALE_LABELS, LOCALES, resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { periodFromSearch } from "@/lib/fuel-audit/period";
import { FUEL_REPORTS, parseFuelReport } from "@/lib/fuel-audit/export-params";
import { FuelExportForm } from "@/components/reports/fuel-export-form";
import { isPickScope, pickHref } from "@/lib/auth/scope";
import { fuelScreenReportAllScope } from "@/lib/reports/registry";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function FuelExportsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  // Запасной выход — homePath, а не жёсткий адрес: /fleet без права уводил бы на /login,
  // а /login вошедшего — обратно.
  if (!session.organization) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // Наблюдатель провайдера без сессии поддержки: экран не прячем, а объясняем, как у
  // «Численности» (QA 05.10, R3). С 05.10 сюда ведёт пункт «⋯ → Передачи карт» в
  // «Топливе», который наблюдатель видит, — молчаливый уход в автопарк читался как сбой.
  if (isObserverWithoutSupport(session)) {
    return (
      <FocusScreen title={t(locale, "rptFuelExports")}>
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t(locale, "rptSupportOnly")}
        </p>
      </FocusScreen>
    );
  }
  if (chooseExportReader(session, "fuel") === "forbidden") redirect(homePath(session));

  const tz = session.organization.timezone;
  const sp = await searchParams;
  // «Все локации» (07.10): отчёты по одной локации («Передачи карт») в выборе не
  // показываем, а прямой адрес на такой отчёт ведём на «Выбери локацию» — иначе файл
  // молча ушёл бы по скрытой активной локации.
  // Только отдельный пункт «только смотреть»: в «Hauptstandort» (12.10) активная локация
  // настоящая — головная, и отчёт по одной локации считает её.
  const all = isPickScope(session);
  const initialReport = parseFuelReport(first(sp.report));
  if (all && !fuelScreenReportAllScope(initialReport)) {
    redirect(pickHref(`/reports/fuel?report=${initialReport}`));
  }
  const reports = all ? FUEL_REPORTS.filter((r) => fuelScreenReportAllScope(r.id)) : FUEL_REPORTS;
  // «Сегодня» — в поясе фирмы: в UTC до двух ночи по Берлину это вчера, и период по
  // умолчанию оказался бы прошлой половиной счёта.
  const period = periodFromSearch(
    { preset: first(sp.preset), anchor: first(sp.anchor), from: first(sp.from), to: first(sp.to) },
    todayIn(tz),
  );

  return (
    <FuelExportForm
      title={t(locale, "rptFuelExports")}
      hint={t(locale, "rptFuelExportsHint")}
      reports={reports.map((r) => ({ id: r.id, title: t(locale, r.titleKey), desc: t(locale, r.descKey) }))}
      initialReport={initialReport}
      initialPeriod={period}
      languages={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
      timezone={tz}
    />
  );
}
