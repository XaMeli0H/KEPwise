// Экран «Цены» (спек § 7, экран 5): договорная цена нетто по периодам счёта.
//
// Первый вопрос экрана — «что действует сейчас» (спек § 8), поэтому открыт он на текущей
// половине счёта, а внутри периода первой стоит базовая цена: она точка отсчёта, а строки
// станций — исключения из неё. Форма — ниже таблицы: сначала видно, что уже заведено,
// потом дописывают рядом.
//
// КАЛЕНДАРЬ ЛИСТАЕТ ИСТОРИЮ (решение владельца 22.09). Стрелки ходят по половинам счёта
// (1–15 → 16–конец), и список показывает цены, которые действовали в открытой половине, —
// вопрос «а сколько было в июле» задают чаще, чем заводят новую цену. Раньше здесь лежал
// весь список сверху вниз, и за прошлым месяцем надо было скроллить.
//
// Половина живёт в адресе (`?from=`): работает без JS, делится ссылкой, возврат браузером
// ведёт в тот же период. Период пересекается со строкой, а не совпадает с ней: цену можно
// завести любым отрезком, и период 07–20 обязан быть виден в обеих половинах сентября —
// он в обеих и действовал.
//
// Без цены нетто заправки остаётся пустым (спек § 4.1) — это и написано в пустом
// состоянии, вместе с самой формой как единственным действием.
//
// Правка живёт в адресе (`?edit=<id>`): «изменить» — обычная ссылка, работает без JS,
// возврат браузером ведёт туда же, а форма получает строку с сервера и не хранит копию
// таблицы на клиенте.
import Link from "next/link";
import { actionChipClasses } from "@/components/ui/action-chip";
import { buttonClasses } from "@/components/ui/button";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { invoiceHalfKey, invoicePeriodFor, isIsoDate, nextPeriod, previousPeriod, type Period } from "@/lib/fuel-audit/period";
import { groupPricesByPeriod } from "@/lib/fuel-audit/prices";
import { getPrices, getStations } from "@/lib/fuel-audit/query";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { PriceDeleteButton, PriceForm } from "@/components/fuel-audit/price-form";
import { StationNames } from "@/components/fuel-audit/station-names";
import { stationLabel } from "@/lib/fuel-audit/station-name";

/** Пока провайдер выписок один; экран заведомо готов ко второму (фаза 2). */
const PROVIDER = "hoyer";
const BASE_PATH = "/fuel/prices";

export default async function FuelPricesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; from?: string }>;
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

  // Сегодня в поясе фирмы: по нему и половина по умолчанию, и пометка «действует сейчас»
  // у периода в списке. UTC-полночь показала бы вчерашний день до двух ночи по Берлину и
  // открыла бы не ту половину.
  const today = todayIn(tz);
  // Якорь из адреса: мусор и чужой формат просто игнорируем — экран открывается на
  // сегодняшней половине, а не падает и не показывает пустоту без объяснения.
  const anchor = sp.from && isIsoDate(sp.from) ? sp.from : today;
  const period = invoicePeriodFor(anchor);
  const half: Period = {
    ...period,
    preset: period.from.endsWith("-01") ? "invoice_1_15" : "invoice_16_end",
  };
  const prev = previousPeriod(half);
  const next = nextPeriod(half);
  const periodHalfKey = invoiceHalfKey(period.from, period.to);
  // Подпись половины счёта считаем здесь, рядом с группировкой: цену можно завести
  // любым диапазоном, и у такого периода имени половины просто нет — разметка тогда
  // молчит, а не подписывает его наугад.
  // Пересечение с открытой половиной, а не равенство: см. шапку файла.
  const groups = groupPricesByPeriod(prices)
    .filter((g) => g.from <= period.to && period.from <= g.to)
    .map((g) => ({ ...g, half: invoiceHalfKey(g.from, g.to) }));
  // Правим только свою строку и только с правом записи: чужой id из адреса — просто
  // форма добавления, а не ошибка на весь экран.
  const editing = canEdit && sp.edit ? (prices.find((p) => p.id === sp.edit) ?? null) : null;

  /** Календарная дата периода — без пояса: пояс сдвинул бы её на сутки. */
  const day = (iso: string) => formatDate(iso, null, locale);
  /** Ссылка на другую половину. `edit` не переносим: правка чужого периода — не то, куда шли. */
  const periodHref = (from: string) => `${BASE_PATH}?from=${from}`;
  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-lg leading-none text-muted-foreground";

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "fuelPricesTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "fuelPricesHint")}</p>
      </div>

      {/* Календарь истории: стрелки ходят половинами счёта, подпись называет открытую
          половину словами, «Сегодня» возвращает из прошлого одним касанием. */}
      <div>
        <div className="flex items-center gap-2">
          <Link replace href={periodHref(prev.from)} scroll={false} aria-label={t(locale, "fuelPeriodPrev")} className={arrow}>
            ‹
          </Link>
          <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
            {day(period.from)} – {day(period.to)}
          </p>
          <Link replace href={periodHref(next.from)} scroll={false} aria-label={t(locale, "fuelPeriodNext")} className={arrow}>
            ›
          </Link>
        </div>
        <div className="mt-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          {periodHalfKey && <span>{t(locale, periodHalfKey)}</span>}
          {!(period.from <= today && today <= period.to) && (
            <Link replace href={BASE_PATH} scroll={false} className={actionChipClasses()}>
              {t(locale, "today")}
            </Link>
          )}
        </div>
      </div>

      {/* Экран не должен быть доступен только по адресу: отсюда видно и заправки, и журнал
          выписок (ссылки хаба — своя задача). */}
      {prices.length === 0 ? (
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
      ) : groups.length === 0 ? (
        // Цены в фирме есть, а в этой половине нет: разные сообщения, иначе человек решит,
        // что цены пропали, и заведёт их второй раз.
        <p className="rounded-2xl bg-card p-4 text-sm leading-snug text-muted-foreground">
          {t(locale, "fuelPricesEmptyHalf")}
        </p>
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
                        {p.station_id ? stationLabel(p.station) : t(locale, "fuelPriceBase")}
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
                        <Link prefetch={false} replace
                          href={`${BASE_PATH}?edit=${p.id}`}
                          scroll={false}
                          className={buttonClasses("ghost", "px-3 text-xs")}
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
          period={period}
          basePath={BASE_PATH}
        />
      )}

      {/* Короткие имена станций (05.10): при загрузке они составляются сами, поправить
          их можно только здесь. Только с правом записи — правка имени тоже запись. */}
      {canEdit && (
        <StationNames stations={stations.map((s) => ({ id: s.id, name_raw: s.name_raw, short_name: s.short_name }))} />
      )}
    </div>
  );
}
