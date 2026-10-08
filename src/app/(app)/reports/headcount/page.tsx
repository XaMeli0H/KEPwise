// «Численность по месяцам» (Personalbestand) — экран выбора: с года, по год, язык
// документа, формат (спек 03.10, раздел A; образец — /reports/fuel).
//
// Гард — тот же, что у маршрута (`chooseExportReader`): право «Кадры» (хватает
// просмотра) ИЛИ право «Отчёты». Наблюдателю провайдера без сессии поддержки экран
// не прячем, а объясняем: смотреть он может, выносить файлом — только в сессии
// поддержки. Фирма, где ни у кого нет даты начала, получает объяснение, а не пустой файл;
// локация без единого сотрудника — своё «пока нет сотрудников» (/qa 08.10, E4).
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { chooseExportReader, exportOrgIds, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { LOCALE_LABELS, LOCALES, resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { FocusScreen } from "@/components/ui/focus-screen";
import { HeadcountExportForm } from "@/components/reports/headcount-export-form";
import { headcountFirstStart, headcountHasEmployees } from "@/lib/reports/headcount/load-server";
import { HEADCOUNT_MAX_YEARS } from "@/lib/reports/headcount/model";
import { headcountEmptyKey, headcountScope } from "@/lib/reports/headcount/scope";
import { firmHasManyLocations } from "@/lib/reports/firm-locations-server";

export default async function HeadcountExportPage() {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!session.organization) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const title = t(locale, "rptHeadcountExport");

  if (isObserverWithoutSupport(session)) {
    return (
      <FocusScreen title={title}>
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t(locale, "rptSupportOnly")}
        </p>
      </FocusScreen>
    );
  }
  const reader = chooseExportReader(session, "hr");
  if (reader === "forbidden") redirect(homePath(session));

  const today = todayIn(session.organization.timezone);
  // Та же область, что у выгрузки (beginReportExport с allScope): локация — только она
  // (решение 6), «Все локации» — депо из сессии по тому же праву.
  // «Есть ли люди вообще» — в той же волне, одна строка (/qa 08.10, E4): пустой
  // локации нечего «вносить в карточке», ей нужен свой текст.
  const orgIds = exportOrgIds(session, "hr", reader);
  const [firstStart, hasEmployees, manyLocations] = await Promise.all([
    headcountFirstStart(orgIds),
    headcountHasEmployees(orgIds),
    firmHasManyLocations(session),
  ]);
  // Подсказка области (в т.ч. «все твои локации вместе: вверху «Все локации»») —
  // и на пустом экране: людей может не быть только здесь.
  const hint = t(locale, headcountScope(session, manyLocations).hintKey);
  const emptyKey = headcountEmptyKey(firstStart, hasEmployees);

  if (!firstStart) {
    return (
      <FocusScreen title={title} subtitle={hint}>
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t(locale, emptyKey ?? "rptHeadcountEmpty")}
        </p>
      </FocusScreen>
    );
  }

  const currentYear = Number(today.slice(0, 4));
  // Годы — с первого приёма фирмы (раньше всё «x»), но не дальше 15 лет назад.
  const firstYear = Math.max(Math.min(Number(firstStart.slice(0, 4)), currentYear), currentYear - HEADCOUNT_MAX_YEARS + 1);
  const years = Array.from({ length: currentYear - firstYear + 1 }, (_, i) => firstYear + i);

  return (
    <FocusScreen title={title} subtitle={hint}>
      <HeadcountExportForm
        years={years}
        // По умолчанию — четыре года, как на листе клиента (2023–2026).
        initialFrom={Math.max(firstYear, currentYear - 3)}
        initialTo={currentYear}
        languages={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
      />
    </FocusScreen>
  );
}
