import { isPickScope } from "@/lib/auth/scope";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, isDemoSession, canOpenEmployeeCard } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { badgeCount, type Reminder, type ReminderCategory } from "@/lib/reminders/query";
import { routedReminders } from "@/lib/reminders/personal";
import { isDismissible } from "@/lib/reminders/dismiss";
import { reminderDetail, reminderTitle } from "@/lib/reminders/detail";
import { DismissButton } from "@/components/reminders/dismiss-button";
import { ReminderBadgeSync } from "@/components/layout/reminder-bell";
import { getDoneVehicleTasks } from "@/lib/vehicle-tasks/query";
import type { Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { hiddenDepotLabel } from "@/lib/auth/place-switch";
import { reminderScopeHref } from "@/lib/reminders/scope-href";
import { reminderHrefForViewer } from "@/lib/reminders/viewer-href";
import type { ReactNode } from "react";

function categoryLabel(c: ReminderCategory, l: Locale) {
  switch (c) {
    case "service":
      return t(l, "remService");
    case "complaint":
      return t(l, "claims");
    case "warenschaden":
      return t(l, "remCatWarenschaden");
    // Прежняя категория "fuel" (аномалия расхода в месячном учёте) убрана вместе с учётом;
    // подпись «Топливо» теперь у строки про незакрытые месяцы аудита.
    case "fuel_audit":
      return t(l, "fuel");
    case "task":
      return t(l, "vehicleTasks");
    case "document":
      return t(l, "documents");
    case "birthday":
      return t(l, "birthday");
    case "inspection":
      return t(l, "walkaround");
    case "security":
      return t(l, "securityTitle");
    case "compliance":
      return t(l, "compliance");
    case "marktzugang":
      return t(l, "marktzugang");
    case "damage":
      return t(l, "damageInspection");
    case "stock":
      return t(l, "remCatStock");
    case "warranty":
      return t(l, "remCatWarranty");
    case "uvv":
      return t(l, "remCatUvv");
    case "card":
      return t(l, "remCatCard");
    case "insurance":
      return t(l, "remCatInsurance");
    case "incident":
      return t(l, "remCatIncident");
    case "onboarding":
      return t(l, "remCatOnboarding");
    case "briefing":
      return t(l, "remCatBriefing");
    case "sick_note":
      return t(l, "remCatSickNote");
    case "vacation":
      return t(l, "vacation");
    case "inventory":
      return t(l, "inventory");
    case "worktime":
      return t(l, "worktime");
    case "company_link":
      return t(l, "lnkTitle");
    case "dismissal":
      return t(l, "remCatDismissal");
    case "dfz":
      return t(l, "remCatDfz");
  }
}

// Ссылка строки. «Все локации» (08.10): вход в локацию (`/locations/open`) — GET
// с побочным эффектом, только обычной `<a>`: предзагрузка `<Link>` молча
// переключила бы депо, а клиентский переход не перерисовал бы шапку. Остальные
// адреса — `<Link>`, как прежде (с теми же настройками предзагрузки).
function RowLink({ href, className, prefetch, children }: { href: string; className: string; prefetch?: boolean; children: ReactNode }) {
  if (href.startsWith("/locations/open")) {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link prefetch={prefetch} href={href} className={className}>
      {children}
    </Link>
  );
}

// Строка напоминания. Крестик — только у информационных строк (дни рождения):
// они приходят всем, и человеку нужно убрать их у себя, не трогая у остальных.
// То, что требует действия, крестиком не прячется — см. isDismissible.
function ReminderRow({ r, locale, href }: { r: Reminder; locale: Locale; href: string | null }) {
  // Для обхода — локализованный отсчёт «через N дней» / «Просрочен» вместо даты.
  // Остальным подпись собирает reminderDetail: движок отдаёт её частями (ключ
  // словаря, день), потому что не знает локали зрителя.
  const sub =
    r.category === "inspection" && r.daysUntil != null
      ? r.daysUntil <= 0
        ? t(locale, "inspectionOverdue")
        : tFormat(locale, "inspectionDueIn", { days: r.daysUntil })
      : r.category === "damage"
        ? t(locale, "dmgIncompleteBadge")
        : reminderDetail(r, locale);
  return (
    <div className="flex items-center gap-1 rounded-2xl bg-card p-4 shadow-sm">
      {/* Без ссылки (href === null) строка остаётся видимой: зрителю закрыта карточка,
          куда она вела, а мёртвая ссылка уводила на домашний экран. */}
      {href ? (
        <RowLink href={href} className="flex min-w-0 flex-1 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`size-2 shrink-0 rounded-full ${
              r.severity === "red" ? "bg-danger" : "bg-warning"
            }`}
          />
          <div className="min-w-0">
            <p className="font-medium">{reminderTitle(r, locale)}</p>
            <p className="text-xs text-muted-foreground">
              {categoryLabel(r.category, locale)}
              {sub ? ` · ${sub}` : ""}
            </p>
          </div>
        </div>
        {r.key === "security-2fa" ? (
          <span className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground">
            {t(locale, "twoFaSetup")}
          </span>
        ) : (
          <span className="text-muted-foreground">›</span>
        )}
        </RowLink>
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`size-2 shrink-0 rounded-full ${
              r.severity === "red" ? "bg-danger" : "bg-warning"
            }`}
          />
          <div className="min-w-0">
            <p className="font-medium">{reminderTitle(r, locale)}</p>
            <p className="text-xs text-muted-foreground">
              {categoryLabel(r.category, locale)}
              {sub ? ` · ${sub}` : ""}
            </p>
          </div>
        </div>
        {r.key === "security-2fa" ? (
          <span className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground">
            {t(locale, "twoFaSetup")}
          </span>
        ) : (
          <span className="text-muted-foreground">›</span>
        )}
        </div>
      )}
      {isDismissible(r) && <DismissButton reminderKey={r.key} label={t(locale, "remHide")} />}
    </div>
  );
}

export default async function RemindersPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const orgTimezone = session.organization.timezone;
  const hiddenDepot = hiddenDepotLabel(isPickScope(session), session.depots, orgId, t(locale, "depotHead"));
  // Лента — по активной локации, значит и строки ведут в неё (обычный режим — как есть).
  const hrefOf = (href: string) => reminderScopeHref(href, isPickScope(session), orgId);
  // Карточка сотрудника открыта не всем: ссылку строки решаем по зрителю (viewer-href.ts).
  const canCard = canOpenEmployeeCard(session);
  const rowHref = (r: Reminder) => {
    const h = reminderHrefForViewer(r, canCard);
    return h === null ? null : hrefOf(h);
  };
  // Каждому — только его уведомления (по ответственным; нет ответственного →
  // владельцу; платформенный админ видит все). Общий сборщик с бейджем в шапке.
  const [{ reminders: routed, has2fa, responsiblesCount }, doneTasks] = await Promise.all([
    routedReminders(session),
    getDoneVehicleTasks(orgId),
  ]);

  // Персональное: у зрителя нет 2FA — предложить настроить (исчезает после включения).
  //
  // Именно ПРЕДЛОЖИТЬ. С 20.09 второй фактор больше не закрывает ни «Команду и
  // права», ни платформенный кабинет — решение владельца. Поэтому и строка здесь
  // жёлтая и без пометки «требует решения»: красный пункт, который человек не
  // обязан закрывать, за неделю приучает не смотреть на ленту вовсе, и рядом с
  // ним перестают замечать просроченный Anhörungsbogen и истёкший TÜV.
  // Демо (212): 2FA там не включить — и не предлагаем.
  const reminders: Reminder[] = has2fa || isDemoSession(session)
    ? routed
    : [
        {
          key: "security-2fa",
          category: "security",
          title: t(locale, "twoFaTitle"),
          detail: t(locale, "twoFaReminderHint"),
          href: "/settings/profile#security",
          severity: "yellow",
          actionRequired: false,
        },
        ...routed,
      ];

  // Приём на работу — отдельной группой и первой. Это разговор про человека, а
  // не про технику: вперемешку со сроками ТО он теряется, а цена промедления
  // здесь другая — неоформленный сотрудник ходит на работу.
  const hiring = reminders.filter((r) => r.category === "onboarding");
  const rest = reminders.filter((r) => r.category !== "onboarding");
  const action = rest.filter((r) => r.actionRequired);
  const info = rest.filter((r) => !r.actionRequired);

  return (
    <div className="space-y-5">
      {/* Лента посчитана только что — значок в шапке берёт её число сразу, а не
          через свою минуту. Считаем по `routed`: строка про 2FA в цифру не идёт. */}
      <ReminderBadgeSync cacheKey={`${session.userId}:${orgId}`} count={badgeCount(routed)} />
      <h1 className="page-title">{t(locale, "notifications")}</h1>
      {/* «Все локации» (07.10): напоминания считаются по скрытой активной
          локации — называем её, чтобы список не приняли за общий по всем. */}
      {hiddenDepot && (
        <p className="-mt-2 text-sm text-muted-foreground">{tFormat(locale, "allLocByLocation", { name: hiddenDepot })}</p>
      )}
      {responsiblesCount === 0 && isAdmin(session) && !session.isPlatformAdmin && (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t(locale, "remNoResponsibleHint")}
        </p>
      )}

      {reminders.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-success shadow-sm">
          ✓ {t(locale, "remNone")}
        </p>
      ) : (
        <>
          {hiring.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(locale, "remCatOnboarding")}
              </p>
              {hiring.map((r) => (
                <ReminderRow key={r.key} r={r} locale={locale} href={rowHref(r)} />
              ))}
            </section>
          )}
          {action.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(locale, "remActionRequired")}
              </p>
              {action.map((r) => (
                <ReminderRow key={r.key} r={r} locale={locale} href={rowHref(r)} />
              ))}
            </section>
          )}
          {info.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(locale, "remInfo")}
              </p>
              {info.map((r) => (
                <ReminderRow key={r.key} r={r} locale={locale} href={rowHref(r)} />
              ))}
            </section>
          )}
        </>
      )}

      {doneTasks.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold">
            {t(locale, "remHistory")}
          </summary>
          <ul className="mt-3 space-y-1.5">
            {doneTasks.map((tk) => (
              <li key={tk.id}>
                <RowLink
                  prefetch={false}
                  href={hrefOf(`/fleet/${tk.vehicle_id}`)}
                  className="flex items-center justify-between gap-2 text-sm text-muted-foreground hover:underline"
                >
                  <span className="truncate">
                    {tk.plate_number} · {tk.title}
                  </span>
                  <span className="shrink-0 text-xs">
                    ✓ {formatDate(tk.done_at, orgTimezone, locale)}
                  </span>
                </RowLink>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
