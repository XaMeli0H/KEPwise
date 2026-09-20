// Экран «Цены» (спек § 7, экран 5): договорная цена нетто по периодам счёта.
//
// Первый вопрос экрана — «что действует сейчас» (спек § 8), поэтому сверху идут периоды
// сверху вниз от свежего, а внутри периода первой стоит базовая цена: она точка отсчёта,
// а строки станций — исключения из неё. Форма — ниже таблицы: сначала видно, что уже
// заведено, потом дописывают рядом.
//
// Без цены нетто заправки остаётся пустым (спек § 4.1) — это и написано в пустом
// состоянии, вместе с самой формой как единственным действием.
//
// Правка живёт в адресе (`?edit=<id>`): «изменить» — обычная ссылка, работает без JS,
// возврат браузером ведёт туда же, а форма получает строку с сервера и не хранит копию
// таблицы на клиенте.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { invoiceHalfKey, invoicePeriodChoices } from "@/lib/fuel-audit/period";
import { groupPricesByPeriod } from "@/lib/fuel-audit/prices";
import { getPrices, getStations } from "@/lib/fuel-audit/query";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { PriceDeleteButton, PriceForm } from "@/components/fuel-audit/price-form";
import { StationShortNames } from "@/components/fuel-audit/station-names";

/** Пока провайдер выписок один; экран заведомо готов ко второму (фаза 2). */
const PROVIDER = "hoyer";
const BASE_PATH = "/fuel/prices";

export default async function FuelPricesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "fuel");
  const sp = await searchParams;

  const [prices, stations] = await Promise.all([
    getPrices(session.organization.id),
    getStations(session.organization.id),
  ]);

  // Половинки счёта считаем в поясе фирмы: в браузере человека может быть другой день,
  // и кнопка «этот период счёта» тогда предложила бы чужую половину месяца.
  // Сегодня в поясе фирмы: по нему и половинки для формы, и пометка «действует
  // сейчас» у периода в списке. UTC-полночь показала бы вчерашний день до двух
  // ночи по Берлину и пометила бы не тот период.
  const today = todayIn(tz);
  const periods = invoicePeriodChoices(today);
  // Подпись половины счёта считаем здесь, рядом с группировкой: цену можно завести
  // любым диапазоном, и у такого периода имени половины просто нет — разметка тогда
  // молчит, а не подписывает его наугад.
  const groups = groupPricesByPeriod(prices).map((g) => ({ ...g, half: invoiceHalfKey(g.from, g.to) }));
  // Правим только свою строку и только с правом записи: чужой id из адреса — просто
  // форма добавления, а не ошибка на весь экран.
  const editing = canEdit && sp.edit ? (prices.find((p) => p.id === sp.edit) ?? null) : null;

  /** Календарная дата периода — без пояса: пояс сдвинул бы её на сутки. */
  const day = (iso: string) => formatDate(iso, null, locale);

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "fuelPricesTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "fuelPricesHint")}</p>
      </div>

      {/* Экран не должен быть доступен только по адресу: отсюда видно и заправки, и журнал
          выписок (ссылки хаба — своя задача). */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/fuel/transactions" className="font-medium text-accent underline">
          {t(locale, "fuelTransactionsTitle")}
        </Link>
        <Link href="/fuel/transactions/statements" className="font-medium text-accent underline">
          {t(locale, "fuelStatementsTitle")}
        </Link>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm text-muted-foreground">{t(locale, "fuelEmptyPrices")}</p>
          {!canEdit && (
            <Link
              href="/fuel/transactions"
              className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {t(locale, "fuelTransactionsTitle")}
            </Link>
          )}
        </div>
      ) : (
        <ul className="space-y-2">
          {groups.map((g) => (
            <li key={`${g.from}|${g.to}`} className="rounded-2xl bg-card p-4 shadow-sm">
              {/* Половина месяца названа словами: до этого заголовком стоял
                  голый диапазон дат, и экран никак не сообщал, что цена
                  меняется дважды в месяц — по счёту за 1–15 и по счёту за
                  вторую половину. Пометка «действует сейчас» отвечает на первый
                  вопрос экрана: какая цена работает сегодня. */}
              <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold tabular-nums">
                <span>
                  {day(g.from)} – {day(g.to)}
                </span>
                {g.half && (
                  <span className="text-xs font-normal text-muted-foreground">{t(locale, g.half)}</span>
                )}
                {g.from <= today && today <= g.to && (
                  <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                    {t(locale, "activeNow")}
                  </span>
                )}
              </h2>
              <ul className="mt-2 divide-y divide-border">
                {g.rows.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      {/* Переносим, а не обрезаем: пока станции не дали короткое имя, в строке
                          стоит длинное имя из выписки, и «Hoyer Tankstel…» на телефоне не
                          говорит, какая это станция — а именно это в строке и главное. */}
                      <p className="text-sm font-medium break-words">
                        {p.station_id
                          ? p.station?.short_name || p.station?.name_raw || ""
                          : t(locale, "fuelPriceBase")}
                      </p>
                      <p className="text-xs text-muted-foreground">{t(locale, productLabelKey(p.product))}</p>
                      {p.note && <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{p.note}</p>}
                    </div>
                    {/* Четыре знака — как в счёте: третий и четвёртый решают расхождение на
                        тысячах литров, и округление до цента здесь соврало бы. */}
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatNumber(p.net_price, locale, 4)}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        €/{t(locale, productUnitKey(p.product))}
                      </span>
                    </p>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Link
                          href={`${BASE_PATH}?edit=${p.id}`}
                          scroll={false}
                          className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-accent underline"
                        >
                          {t(locale, "edit")}
                        </Link>
                        <PriceDeleteButton id={p.id} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        // key со строкой правки: при переходе «изменить» у другой цены форма монтируется
        // заново и не держит поля прошлой строки (сама форма тоже сверяется с пропами).
        <PriceForm
          key={editing?.id ?? "new"}
          price={editing}
          stations={stations}
          // Правка сохраняет провайдера своей строки: подставить провайдера экрана значило бы
          // молча перевесить цену на Hoyer, когда появится второй провайдер (фаза 2).
          provider={editing?.provider ?? PROVIDER}
          periods={periods}
          basePath={BASE_PATH}
        />
      )}

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">{t(locale, "fuelStationsTitle")}</h2>
        <p className="mt-1 mb-3 text-xs leading-snug text-muted-foreground">{t(locale, "fuelStationsHint")}</p>
        {stations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "fuelStationsEmpty")}</p>
        ) : canEdit ? (
          <StationShortNames stations={stations} />
        ) : (
          <ul className="space-y-2">
            {stations.map((s) => (
              <li key={s.id} className="text-sm">
                <p className="font-medium">{s.short_name || s.name_raw}</p>
                {s.short_name && <p className="text-xs leading-snug text-muted-foreground">{s.name_raw}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
