// Экран «Штрафы по водителям» (спек § 4.2): кто копит штрафы за период.
//
// Вопрос у владельца один — «кто ездит так, что фирма платит», и до этого экрана
// ответа на него не было нигде: письма лежали в папке, а сумма растворялась в
// расходах. Поэтому таблица называет человека, число писем, сумму и то, сколько
// из неё вернулось удержанием.
//
// ПЕРИОД СЧИТАЕТСЯ В ПОЯСЕ ФИРМЫ. Границы приходят календарными датами, а момент
// нарушения хранится как timestamptz: нарушение в 23:50 по Берлину обязано попасть
// в берлинский день. Запрос к базе поэтому берёт окно НА СУТКИ ШИРЕ с обеих сторон
// (UTC-край не совпадает с берлинским), а точную отсечку делает `fineStatsByDriver`
// — одна на продукт, с тестом.
//
// ЧЕГО ЗДЕСЬ НЕТ. Экран ничего не пишет: он работает и у права «просмотр», и у
// организации в режиме чтения. Ошибочные штрафы в счёт не идут — их отсекает та же
// чистая функция (спек § 4.1).
import Link from "next/link";
import { ReplaceGetForm } from "@/components/ui/replace-get-form";
import { FinesTabs } from "@/components/incidents/fines-tabs";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { fineStatsByDriver, type FineForStats } from "@/lib/incidents/by-driver";
import { finePeriodFromSearch, shiftDay, type FinePeriodPreset } from "@/lib/incidents/period";
import { incidentsLookup, incidentsOrgIds } from "@/lib/incidents/lookup-server";
import { FINE_KIND_KEY } from "@/lib/incidents/fine-labels";
import type { FineKind } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

const PERIOD_KEY: Record<FinePeriodPreset, string> = {
  months12: "finePeriodMonths12",
  year: "finePeriodYear",
  custom: "finePeriodCustom",
};

export default async function FinesByDriverPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const sp = await searchParams;
  const period = finePeriodFromSearch(sp, todayIn(tz));

  const supabase = await createClient();
  // Все локации фирмы с правом «Происшествия», как список штрафов (решение №275):
  // ссылка в список показывает ровно число статистики (F15).
  const companyOrgIds = await incidentsOrgIds(session);
  // Волной, не ступенями: справочник имён не зависит от штрафов, и ждать его
  // после выборки значит платить второй поход в базу на каждом открытии.
  const [finesRes, lookup] = await Promise.all([
    readAll<FineForStats>((a, b) =>
      supabase
        .from("fines")
        .select(
          "driver_id, driver_name, secondary_kind, driver_source, driver_unresolved, occurred_at, kind, amount, charged_to_driver, charged_amount, voided_at",
        )
        .in("organization_id", companyOrgIds)
        .gte("occurred_at", `${shiftDay(period.from, -1)}T00:00:00Z`)
        .lte("occurred_at", `${shiftDay(period.to, 1)}T23:59:59Z`)
        .order("occurred_at", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    // Имена людей роль «ДТП и штрафы» читает служебной функцией: политика
    // `employees` её не знает, и без этого таблица была бы из одних id.
    incidentsLookup(session),
  ]);

  const stats = fineStatsByDriver(finesRes.data, period.from, period.to, tz);
  const person = new Map(lookup.people.map((p) => [p.id, p]));
  // Три группы по убыванию достоверности: действующие сотрудники, затем ушедшие
  // (их штрафы никуда не делись — спек § 7), и в самом низу письма без названного
  // водителя: сумма есть, спросить не с кого.
  // Водитель текстом из письма (нет в списке сотрудников) стоит среди действующих
  // с пометкой: он назван, спросить есть с кого, но карточки у него нет.
  const active = stats.filter((r) => (r.driverId && !person.get(r.driverId)?.archived_at) || (!r.driverId && r.driverName));
  const archived = stats.filter((r) => r.driverId && person.get(r.driverId)?.archived_at);
  const unnamed = stats.filter((r) => !r.driverId && !r.driverName);

  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const money = (v: number) => (v > 0 ? `${formatNumber(v, locale, 2)} €` : "—");
  const href = (preset: FinePeriodPreset) =>
    preset === "custom"
      ? `/incidents/fines/by-driver?period=custom&from=${period.from}&to=${period.to}`
      : `/incidents/fines/by-driver?period=${preset}`;

  const kinds = (byKind: Record<FineKind, number>) =>
    (Object.keys(FINE_KIND_KEY) as FineKind[])
      .filter((k) => byKind[k] > 0)
      .map((k) => `${t(locale, FINE_KIND_KEY[k])}: ${byKind[k]}`)
      .join(" · ");

  // Водитель — карточкой с цветным аватаром и полоской доли (вариант B, 30.09,
  // владелец): кто копит штрафы, видно без чтения цифр. Таблица в пять колонок
  // на телефоне уезжала за край.
  const maxAmount = Math.max(0, ...stats.map((r) => r.amount));
  const barTone = (r: (typeof stats)[number]) => {
    if (!r.driverId && !r.driverName) return "bg-muted-foreground/60";
    const share = maxAmount > 0 ? r.amount / maxAmount : 0;
    return share >= 0.66 ? "bg-danger" : share >= 0.33 ? "bg-warning" : "bg-accent";
  };
  const row = (r: (typeof stats)[number], name: string) => (
    <li key={r.driverId ?? r.driverName ?? "none"}>
      {/* «Водитель не установлен» — такая же ссылка, как имя: список принимает
          `driver=none`. Без неё строка, по которой чаще всего и хотят
          посмотреть, что там за штрафы, осталась бы единственной некликабельной. */}
      {/* Период уходит в список (QA 30.09, F15): число на карточке и число
          строк в списке — одно и то же. */}
      <Link
        prefetch={false}
        href={`/incidents/fines?${r.driverId ? `driver=${r.driverId}` : r.driverName ? `name=${encodeURIComponent(r.driverName)}` : "driver=none"}&from=${period.from}&to=${period.to}`}
        className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3 shadow-sm transition duration-100 hover:ring-1 hover:ring-accent/40 active:scale-[0.99]"
      >
        {r.driverId || r.driverName ? (
          <InitialsAvatar name={name} seed={r.driverId ?? r.driverName ?? name} size={40} />
        ) : (
          <span
            aria-hidden
            className="flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground text-sm font-semibold text-muted-foreground"
          >
            ?
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-semibold">
              {name}
              {!r.driverId && r.driverName && (
                <span className="ml-2 rounded-full bg-muted px-2 py-0.5 align-middle text-[11px] font-medium text-muted-foreground">
                  {t(locale, "fineDriverNotInList")}
                </span>
              )}
            </span>
            {/* Сумма не переносится: «160,00» и «€» на разных строках читались как две цифры. */}
            <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{money(r.amount)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-muted" aria-hidden>
            <div
              className={`h-1.5 rounded-full ${barTone(r)}`}
              style={{ width: `${maxAmount > 0 ? Math.max(4, Math.round((r.amount / maxAmount) * 100)) : 4}%` }}
            />
          </div>
          <p className={`text-xs tabular-nums ${r.driverId || r.driverName ? "text-muted-foreground" : "text-warning"}`}>
            {t(locale, "fineStatCount")}: {r.count}
            {r.chargedAmount > 0 ? ` · ${t(locale, "fineStatCharged")}: ${money(r.chargedAmount)}` : ""}
            {!r.driverId && !r.driverName ? ` — ${t(locale, "fineAssignDriverHint")}` : ""}
          </p>
          {kinds(r.byKind) && <p className="text-[11px] text-muted-foreground">{kinds(r.byKind)}</p>}
          {/* Строки, подставленные нынешним водителем, слабее остальных: журнала
              закреплений на тот день не было. Прятать это нельзя — иначе «пять
              штрафов» прочтут как установленный факт (спек § 3.2). */}
          {r.currentSourceCount > 0 && (
            <p className="text-[11px] text-warning">
              {tFormat(locale, "fineStatCurrent", { n: String(r.currentSourceCount) })}
            </p>
          )}
        </div>
      </Link>
    </li>
  );

  return (
    <div className="space-y-4">
      {/* Шапка — та же, что у списка, с кнопкой: иначе вкладки прыгали на 40 px
          при переключении (30.09). */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "incFines")}</h1>
        {canEditModule(session, "incidents") && (
          <Link
            href="/incidents/fines/new"
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-blue-600 px-3 text-sm font-medium text-white"
          >
            ＋ {t(locale, "fineNew")}
          </Link>
        )}
      </div>
      <FinesTabs locale={locale} active="by-driver" />
      <p className="text-sm leading-snug text-muted-foreground">{t(locale, "fineByDriverHint")}</p>

      {/* Период — обычными ссылками: работает без JS, живёт в адресе, экраном
          делятся ссылкой, и «назад» возвращает туда же. */}
      <div className="space-y-2">
        {/* Период — сегментом (вариант B): три равные кнопки вместо таблеток. */}
        <nav
          className="grid grid-cols-3 gap-1 rounded-2xl bg-card p-1 text-center text-xs shadow-sm"
          aria-label={t(locale, "rptPeriod")}
        >
          {(Object.keys(PERIOD_KEY) as FinePeriodPreset[]).map((preset) => (
            <Link replace
              key={preset}
              href={href(preset)}
              scroll={false}
              aria-current={period.preset === preset ? "page" : undefined}
              className={`flex min-h-9 items-center justify-center truncate rounded-xl px-1 ${
                period.preset === preset ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t(locale, PERIOD_KEY[preset])}
            </Link>
          ))}
        </nav>
        <p className="text-xs tabular-nums text-muted-foreground">
          {day(period.from)} – {day(period.to)}
          {stats.length > 0
            ? ` · ${t(locale, "fineStatCount")}: ${stats.reduce((n, r) => n + r.count, 0)} · ${money(stats.reduce((n, r) => n + r.amount, 0))}`
            : ""}
        </p>
        {period.preset === "custom" && (
          // GET-форма, которая адрес заменяет (решение владельца 01.10): «назад» —
          // на прежний экран, а не на прежний период. Без JS — обычная GET-форма.
          <ReplaceGetForm className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3 shadow-sm">
            <input type="hidden" name="period" value="custom" />
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t(locale, "rptDateFrom")}
              <DateField
                name="from"
                defaultValue={period.from}
                range={{ with: "to", role: "start" }}
                className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t(locale, "rptDateTo")}
              <DateField
                name="to"
                defaultValue={period.to}
                range={{ with: "from", role: "end" }}
                className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground"
              />
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {t(locale, "statsShow")}
            </button>
          </ReplaceGetForm>
        )}
      </div>

      {/* Обрыв выборки молчать не имеет права: пустая таблица читается как «штрафов
          нет», а это ровно та ложь, из-за которой экран и заводили. */}
      {finesRes.error && (
        <p className="rounded-2xl bg-card p-3 text-sm text-danger shadow-sm">{t(locale, "error")}</p>
      )}

      {stats.length === 0 ? (
        // Пусто — словами и с выходом: пустая рамка не говорит, что период можно
        // сменить, и человек уходит с экрана, решив, что считать нечего.
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
          {t(locale, "fineByDriverEmpty")}{" "}
          <Link
            replace
            href={href(period.preset === "months12" ? "year" : "months12")}
            className="font-medium text-accent underline"
          >
            {t(locale, PERIOD_KEY[period.preset === "months12" ? "year" : "months12"])}
          </Link>
        </p>
      ) : (
        <ul className="space-y-2">
          {active.map((r) => row(r, r.driverId ? (person.get(r.driverId)?.full_name ?? "—") : (r.driverName ?? "—")))}
          {archived.length > 0 && (
            <li className="px-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t(locale, "fineArchivedDrivers")}
            </li>
          )}
          {archived.map((r) => row(r, person.get(r.driverId as string)?.full_name ?? "—"))}
          {unnamed.map((r) => row(r, t(locale, "fineDriverUnset")))}
        </ul>
      )}
    </div>
  );
}
