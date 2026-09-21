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
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { fineStatsByDriver, type FineForStats } from "@/lib/incidents/by-driver";
import { finePeriodFromSearch, shiftDay, type FinePeriodPreset } from "@/lib/incidents/period";
import { incidentsLookup } from "@/lib/incidents/lookup-server";
import { FINE_KIND_KEY } from "@/lib/incidents/fine-labels";
import type { FineKind } from "@/types/database";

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
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  const sp = await searchParams;
  const period = finePeriodFromSearch(sp, todayIn(tz));

  const supabase = await createClient();
  // Волной, не ступенями: справочник имён не зависит от штрафов, и ждать его
  // после выборки значит платить второй поход в базу на каждом открытии.
  const [finesRes, lookup] = await Promise.all([
    readAll<FineForStats>((a, b) =>
      supabase
        .from("fines")
        .select(
          "driver_id, driver_source, driver_unresolved, occurred_at, kind, amount, charged_to_driver, charged_amount, voided_at",
        )
        .eq("organization_id", orgId)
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
  const active = stats.filter((r) => r.driverId && !person.get(r.driverId)?.archived_at);
  const archived = stats.filter((r) => r.driverId && person.get(r.driverId)?.archived_at);
  const unnamed = stats.filter((r) => !r.driverId);

  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const money = (v: number) => (v > 0 ? `${formatNumber(v, locale, 2)} €` : "—");
  const href = (preset: FinePeriodPreset) =>
    preset === "custom"
      ? `/incidents/fines/by-driver?period=custom&from=${period.from}&to=${period.to}`
      : `/incidents/fines/by-driver?period=${preset}`;
  const chipClass = (on: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      on ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  const kinds = (byKind: Record<FineKind, number>) =>
    (Object.keys(FINE_KIND_KEY) as FineKind[])
      .filter((k) => byKind[k] > 0)
      .map((k) => `${t(locale, FINE_KIND_KEY[k])} ${byKind[k]}`)
      .join(" · ");

  const row = (r: (typeof stats)[number], name: string) => (
    <tr key={r.driverId ?? "none"} className="border-t border-border">
      <td className="p-3">
        {/* «Водитель не установлен» — такая же ссылка, как имя: список принимает
            `driver=none`. Без неё строка, по которой чаще всего и хотят
            посмотреть, что там за штрафы, остаётся единственной некликабельной. */}
        <Link
          href={`/incidents/fines?driver=${r.driverId ?? "none"}`}
          className="font-medium underline-offset-2 hover:underline"
        >
          {name}
        </Link>
        {/* Строки, подставленные нынешним водителем, слабее остальных: журнала
            закреплений на тот день не было. Прятать это нельзя — иначе «пять
            штрафов» прочтут как установленный факт (спек § 3.2). */}
        {r.currentSourceCount > 0 && (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {tFormat(locale, "fineStatCurrent", { n: String(r.currentSourceCount) })}
          </span>
        )}
      </td>
      <td className="p-3 text-right tabular-nums">{r.count}</td>
      {/* Сумма не переносится: «160,00» и «€» на разных строках читались как две цифры. */}
      <td className="whitespace-nowrap p-3 text-right tabular-nums">{money(r.amount)}</td>
      <td className="whitespace-nowrap p-3 text-right tabular-nums">{money(r.chargedAmount)}</td>
      <td className="p-3 text-xs text-muted-foreground">{kinds(r.byKind)}</td>
    </tr>
  );

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "fineByDriver")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "fineByDriverHint")}</p>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/incidents/fines" className="font-medium text-accent underline">
          {t(locale, "incFines")}
        </Link>
      </div>

      {/* Период — обычными ссылками: работает без JS, живёт в адресе, экраном
          делятся ссылкой, и «назад» возвращает туда же. */}
      <div className="space-y-2">
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "rptPeriod")}>
          {(Object.keys(PERIOD_KEY) as FinePeriodPreset[]).map((preset) => (
            <Link replace
              key={preset}
              href={href(preset)}
              scroll={false}
              aria-current={period.preset === preset ? "page" : undefined}
              className={chipClass(period.preset === preset)}
            >
              {t(locale, PERIOD_KEY[preset])}
            </Link>
          ))}
          <span className="self-center text-xs tabular-nums text-muted-foreground">
            {day(period.from)} – {day(period.to)}
          </span>
        </nav>
        {period.preset === "custom" && (
          // Обычная GET-форма: свой период не требует ни состояния, ни JS.
          <form method="get" className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3 shadow-sm">
            <input type="hidden" name="period" value="custom" />
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t(locale, "rptDateFrom")}
              <input
                type="date"
                name="from"
                defaultValue={period.from}
                className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t(locale, "rptDateTo")}
              <input
                type="date"
                name="to"
                defaultValue={period.to}
                className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground"
              />
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {t(locale, "statsShow")}
            </button>
          </form>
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
        <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3">{t(locale, "driver")}</th>
                <th className="p-3 text-right">{t(locale, "fineStatCount")}</th>
                <th className="p-3 text-right">{t(locale, "fineStatAmount")}</th>
                <th className="p-3 text-right">{t(locale, "fineStatCharged")}</th>
                <th className="p-3">{t(locale, "fineStatKinds")}</th>
              </tr>
            </thead>
            <tbody>
              {active.map((r) => row(r, person.get(r.driverId as string)?.full_name ?? "—"))}
              {archived.length > 0 && (
                <tr className="border-t border-border bg-muted/40">
                  <td colSpan={5} className="p-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {t(locale, "fineArchivedDrivers")}
                  </td>
                </tr>
              )}
              {archived.map((r) => row(r, person.get(r.driverId as string)?.full_name ?? "—"))}
              {unnamed.map((r) => row(r, t(locale, "fineDriverUnset")))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
