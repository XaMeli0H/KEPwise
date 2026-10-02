// Экран «Заправки» (спек § 7, экран 1): период → итоги → сверка со счётом → список.
//
// Первый вопрос экрана — «сколько и почём за этот период» (спек § 8). Поэтому крупным
// числом стоит нетто по договору: именно его человек сравнивает со счётом Hoyer, и ради
// этого сравнения всё и строится (решение 22). Литры разных продуктов не складываются
// (решение 1) — разбивка идёт чипами по продуктам, и рядом всегда видно, сколько строк
// осталось без цены: неполный итог не должен выглядеть полным.
//
// Период и фильтр живут в адресе: ссылкой можно поделиться, «назад» возвращает туда же,
// и чип фильтра не сбрасывает период (src/lib/fuel-audit/filters.ts).
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { periodFromSearch } from "@/lib/fuel-audit/period";
import { getInvoice, getTransactions } from "@/lib/fuel-audit/query";
import { reconcile, summarize } from "@/lib/fuel-audit/totals";
import { getCompanyFuelOverview, statementsElsewhere } from "@/lib/fuel-audit/company-overview";
import { resetNoticeOf } from "@/lib/fuel/reset-notice";
// Карта «версия причины → ключ словаря» лежит рядом с самими кодами
// (`explain-diff.ts`): там её сверяет тест со словарём.
import { DIFF_CAUSE_KEY, explainDiff, type DiffCause } from "@/lib/fuel-audit/explain-diff";
import {
  matchesFilter,
  matchesQuery,
  parseFilter,
  parseQuery,
  productFilter,
  QUERY_MAX,
  transactionsHref,
  type TxFilter,
} from "@/lib/fuel-audit/filters";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { SectionMenu } from "@/components/ui/section-menu";
import { ReplaceGetForm } from "@/components/ui/replace-get-form";
import { PeriodPicker } from "@/components/fuel-audit/period-picker";
import { TransactionList } from "@/components/fuel-audit/transaction-list";
import { TransactionCardGroups } from "@/components/fuel-audit/transaction-card-groups";
import { InvoiceForm } from "@/components/fuel-audit/invoice-form";
import { RecomputeButton } from "@/components/fuel-audit/transaction-actions";

/** Пока провайдер выписок один; экран заведомо готов к добавлению второго (фаза 2). */
const PROVIDER = "hoyer";

/**
 * Деньги в версиях причины приходят числом: разбор локали не знает. Здесь они
 * получают ту же запятую и те же два знака, что и все суммы на экране, —
 * иначе рядом с «192,40 €» стояло бы «-10.60 €».
 */
function diffValues(values: DiffCause["values"], locale: Locale): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, typeof v === "number" ? formatNumber(v, locale, 2) : v]),
  );
}

export default async function FuelTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{ preset?: string; anchor?: string; from?: string; to?: string; filter?: string; q?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "fuel");
  const sp = await searchParams;
  const period = periodFromSearch(sp, todayIn(tz));
  const filter = parseFilter(sp.filter);
  const query = parseQuery(sp.q);
  const isInvoicePreset = period.preset === "invoice_1_15" || period.preset === "invoice_16_end";

  const [rows, invoice, company] = await Promise.all([
    getTransactions(session.organization.id, period),
    isInvoicePreset
      ? getInvoice(session.organization.id, PROVIDER, period.from, period.to)
      : Promise.resolve(null),
    // Где компания грузит выписки и когда обнуляли топливо (201): пустой экран депо без
    // этого читается как «ещё не грузили» или поломка — а заправки лежат в головной.
    getCompanyFuelOverview(session.organization.id),
  ]);
  const loadedAt = statementsElsewhere(company);
  const reset = resetNoticeOf(company);
  const totals = summarize(rows);
  const rec = reconcile(totals, invoice);
  // Версии о причине расхождения. Разбор опирается на те же итоги и на брутто
  // счёта: без него отличить «не те цены» от «не тот набор строк» нечем, и он
  // честно молчит, а не выдумывает.
  const causes = explainDiff({ totals, rec, invoiceGross: invoice?.gross_total ?? null });
  // Итоги считаются по ВСЕМУ периоду (totals выше), а список сужается чипом и поиском.
  // Поэтому под поиском рядом со списком стоит «N из M»: иначе короткий список читается
  // как весь период, и человек решает по неполным числам.
  const inFilter = rows.filter((r) => matchesFilter(r, filter));
  const visible = inFilter.filter((r) => matchesQuery(r, query));
  // Ни одной цены за период — «0,00 €» было бы неправдой: это не «ничего не потратили»,
  // а «посчитать не по чему». Ставим прочерк, причина и ссылка на цены — ниже.
  const allUnpriced = totals.count > 0 && totals.unpriced === totals.count;

  // Чип показываем только когда за ним есть строки: пустой фильтр обещает то, чего нет.
  const chips: { value: TxFilter; label: string }[] = [
    { value: "all", label: t(locale, "fuelFilterAll") },
    ...(totals.unresolved > 0
      ? [{ value: "unresolved" as TxFilter, label: t(locale, "fuelFilterUnresolved") }]
      : []),
    ...totals.byProduct.map((b) => ({
      value: productFilter(b.product),
      label: t(locale, productLabelKey(b.product)),
    })),
    ...(totals.voided > 0 ? [{ value: "voided" as TxFilter, label: t(locale, "fuelFilterVoided") }] : []),
  ];
  const chipClass = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "fuelTransactionsTitle")}</h1>
        <div className="flex items-start gap-2">
          {canEdit && (
            <>
              <RecomputeButton />
              <Link
                href="/fuel/transactions/import"
                className="inline-flex min-h-11 items-center rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
              >
                {t(locale, "fuelStatementUpload")}
              </Link>
            </>
          )}
          {/* Выгрузка — по праву чтения, поэтому вне ветки canEdit: право «Отчёты» и
              «Топливо: просмотр» дают файл, но не запись. Адрес несёт ТОТ период, что
              открыт на экране — иначе человек скачает не то, что видит. */}
          {/* «Загруженные выписки» живёт здесь: строку-ссылку под шапкой убрали
              21.09 (решение владельца — портит вид, ей не пользуются), а других
              входов на этот экран нет, и без него не откатить загрузку. */}
          <SectionMenu
            items={[
              {
                label: t(locale, "exportExcelPeriod"),
                href: transactionsHref(period, "all", "/api/fuel/transactions/export"),
                icon: "chart",
              },
              {
                label: t(locale, "exportPdfPeriod"),
                href: `${transactionsHref(period, "all", "/api/fuel/transactions/export")}&format=pdf`,
                icon: "chart",
              },
              { label: t(locale, "fuelStatementsTitle"), href: "/fuel/transactions/statements", icon: "list" },
            ]}
          />
        </div>
      </div>

      {/* Цены и журнал выписок — рядом с заправками, а не только по адресу: «почему нетто
          пустое» и «откуда эти строки» спрашивают, глядя именно на этот список. Ссылки
          хаба — своя задача. */}
      <PeriodPicker period={period} filter={filter} tz={tz} query={query} />

      {rows.length === 0 ? (
        // Пусто — это не «список закончился», а вопрос «а что теперь делать»: одно
        // действие рядом с объяснением (спек § 8).
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          {/* Обнулила поддержка (здесь или там, где лежат выписки фирмы) — причина первой. */}
          {reset && (
            <p className="text-sm text-muted-foreground">
              {t(locale, reset.location ? "fuelResetBannerCompany" : "fuelResetBanner")
                .replace("{date}", formatDate(reset.at, tz, locale))
                .replace("{location}", reset.location ?? "")}
            </p>
          )}
          {/* Выписки фирмы грузят в другой локации — заправки там, а не «ещё не грузили».
              Кнопку «Загрузи первую» тогда не зовём: выписку фирмы грузят в одном месте, и
              та же выписка здесь получит отказ с именем локации (кнопка в шапке остаётся). */}
          <p className="text-sm text-muted-foreground">
            {loadedAt
              ? t(locale, "fuelEmptyTransactionsElsewhere").replace("{location}", loadedAt)
              : t(locale, "fuelEmptyTransactions")}
          </p>
          {canEdit && !loadedAt && (
            <Link
              href="/fuel/transactions/import"
              className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {t(locale, "fuelStatementUpload")}
            </Link>
          )}
        </div>
      ) : (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "fuelTotalNet")}</p>
          <p className="text-3xl font-semibold tabular-nums">
            {allUnpriced ? "—" : `${formatNumber(totals.netAmount, locale, 2)} €`}
          </p>

          <div className="mt-3 flex flex-wrap gap-1.5" aria-label={t(locale, "fuelTotalByProduct")}>
            {totals.byProduct.map((b) => (
              <span key={b.product} className="rounded-full bg-muted px-2.5 py-1 text-xs">
                {t(locale, productLabelKey(b.product))}{" "}
                <span className="font-semibold tabular-nums">
                  {formatNumber(b.liters, locale, 1)} {t(locale, productUnitKey(b.product))}
                </span>
                {/* Без цены сумма продукта — не «ноль евро», а «ещё не посчитана». */}
                {b.netAmount > 0 && (
                  <span className="tabular-nums text-muted-foreground">
                    {" · "}
                    {formatNumber(b.netAmount, locale, 2)} €
                  </span>
                )}
              </span>
            ))}
          </div>

          {(totals.unpriced > 0 || totals.unresolved > 0) && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {totals.unpriced > 0 && (
                <span className="rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium tabular-nums text-warning">
                  {t(locale, "fuelUnpriced")}: {totals.unpriced}
                </span>
              )}
              {totals.unresolved > 0 && (
                <Link
                  replace
                  href={transactionsHref(period, "unresolved")}
                  className="rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium tabular-nums text-warning"
                >
                  {t(locale, "fuelUnresolved")}: {totals.unresolved}
                </Link>
              )}
            </div>
          )}

          {totals.unpriced > 0 && (
            <p className="mt-2 text-xs leading-snug text-muted-foreground">
              {t(locale, "fuelNoPriceForPeriod")}{" "}
              {canEdit && (
                <Link href="/fuel/prices" className="font-medium text-accent underline">
                  {t(locale, "fuelPricesOpen")}
                </Link>
              )}
            </p>
          )}

          <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3">
            <div>
              <dt className="text-xs text-muted-foreground">{t(locale, "fuelTotalCount")}</dt>
              <dd className="text-sm font-medium tabular-nums">{totals.count}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t(locale, "fuelTotalGrossPump")}</dt>
              <dd className="text-sm font-medium tabular-nums">{formatNumber(totals.grossPump, locale, 2)} €</dd>
            </div>
          </dl>
        </section>
      )}

      {/* Блок держится и на пустом периоде, если человек может править: иначе он
          исчезал вместе с суммой сразу после «Убрать сумму счёта» — вместе с полями,
          в которые только что печатали, — и у фирмы, получившей счёт раньше выписки,
          вписать итог было негде вовсе. */}
      {isInvoicePreset && (rows.length > 0 || invoice || canEdit) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold">{t(locale, "fuelReconcileTitle")}</h2>
          {rec.netDiff === null ? (
            <p className="mt-1 text-sm text-muted-foreground">{t(locale, "fuelReconcileNoInvoice")}</p>
          ) : (
            <>
              <p className="mt-1 text-xs text-muted-foreground">{t(locale, "fuelReconcileDiff")}</p>
              {/* Красным — только настоящее расхождение. Каждая строка округляется
                  до цента, и на сотне заправок полцента набегают законно: красить
                  их как ошибку значит пугать там, где всё сошлось. Порог считает
                  `explainDiff` — он же объясняет причину ниже. */}
              <p
                className={`text-2xl font-semibold tabular-nums ${
                  causes[0]?.code === "rounding" || Math.abs(rec.netDiff) < 0.01
                    ? "text-success"
                    : "text-danger"
                }`}
              >
                {rec.netDiff > 0 ? "+" : ""}
                {formatNumber(rec.netDiff, locale, 2)} €
              </p>

              {/* Версии о причине: человек видел одно число и не знал, куда
                  смотреть. Говорим только то, что следует из данных — ложная
                  версия отправит искать не там и подорвёт доверие к сверке. */}
              {causes.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {causes.map((c) => (
                    <li key={c.code} className="text-xs text-muted-foreground">
                      {tFormat(locale, DIFF_CAUSE_KEY[c.code], diffValues(c.values, locale))}
                    </li>
                  ))}
                </ul>
              )}
              {/* Это РАЗНИЦА по брутто, а не брутто наших строк: под подписью
                  «Брутто по колонке» (она же стоит у суммы выше) число со знаком
                  минус читалось как «у нас минус тринадцать тысяч» — владелец так
                  его и прочитал, 22.09. Подпись теперь своя. */}
              {rec.grossDiff !== null && (
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t(locale, "fuelReconcileGrossDiff")}: {rec.grossDiff > 0 ? "+" : ""}
                  {formatNumber(rec.grossDiff, locale, 2)} €
                </p>
              )}
              {/* Строки без цены делают нетто заведомо неполным — иначе расхождение
                  спишут на провайдера, а дело в нашей таблице цен. */}
              {rec.unpricedCount > 0 && (
                <p className="mt-1 text-xs font-medium tabular-nums text-warning">
                  {t(locale, "fuelUnpriced")}: {rec.unpricedCount}
                </p>
              )}
              {invoice?.invoice_no && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(locale, "fuelInvoiceNo")}: {invoice.invoice_no}
                </p>
              )}
            </>
          )}
          {canEdit && (
            // key с периодом: при клиентской навигации форма иначе остаётся смонтированной и
            // держит суммы прошлого периода (сама форма тоже сбрасывает поля — защита двойная).
            <InvoiceForm
              key={`${PROVIDER}-${period.from}-${period.to}`}
              provider={PROVIDER}
              periodFrom={period.from}
              periodTo={period.to}
              invoice={invoice}
            />
          )}
        </section>
      )}

      {/* Поиск показываем и когда период пуст, но поиск в адресе есть: иначе человек,
          пришедший по ссылке с `q` на пустой период, видит пустоту без поля и без
          «Очистить» — выйти можно только сменой периода. */}
      {(rows.length > 0 || query) && (
        <>
          {/* Поиск живёт в адресе рядом с периодом и фильтром и ссылкой делится. Форма
              адрес ЗАМЕНЯЕТ (решение владельца 01.10): «назад» ведёт на прежний экран, а не
              на прежний запрос; без JS остаётся обычной GET-формой. Скрытые поля переносят
              период и чип: без них отправка формы молча увезла бы человека на период по
              умолчанию. */}
          <ReplaceGetForm action="/fuel/transactions" className="flex gap-2">
            <input type="hidden" name="preset" value={period.preset} />
            <input type="hidden" name="anchor" value={period.from} />
            {period.preset === "custom" && (
              <>
                <input type="hidden" name="from" value={period.from} />
                <input type="hidden" name="to" value={period.to} />
              </>
            )}
            {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
            <input
              type="search"
              name="q"
              defaultValue={query}
              maxLength={QUERY_MAX}
              placeholder={t(locale, "fuelSearchHint")}
              aria-label={t(locale, "search")}
              className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 text-sm"
            />
            <button
              type="submit"
              className="min-h-11 shrink-0 rounded-xl border border-border bg-card px-3 text-sm font-medium"
            >
              {t(locale, "search")}
            </button>
          </ReplaceGetForm>

          {query && (
            <p className="text-xs text-muted-foreground">
              <span className="tabular-nums">
                {tFormat(locale, "fuelSearchCount", {
                  n: String(visible.length),
                  m: String(inFilter.length),
                })}
              </span>
              {" · "}
              <Link replace href={transactionsHref(period, filter)} className="font-medium text-accent underline">
                {t(locale, "fuelSearchClear")}
              </Link>
            </p>
          )}
        </>
      )}

      {rows.length > 0 && (
        <>
          {chips.length > 1 && (
            <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "fuelFilters")}>
              {chips.map((c) => (
                <Link replace
                  key={c.value}
                  href={transactionsHref(period, c.value, "/fuel/transactions", query)}
                  scroll={false}
                  aria-current={filter === c.value ? "page" : undefined}
                  className={chipClass(filter === c.value)}
                >
                  {c.label}
                </Link>
              ))}
            </nav>
          )}
          {/* По картам — как в счёте провайдера: заголовок карты, её заправки,
              подытог. Когда в выборке одна карта (поиск по номеру, фильтр),
              группировать нечего — заголовок над единственной группой был бы
              шумом, и список остаётся плоским. */}
          {new Set(visible.map((r) => r.card_number_raw.replace(/\s+/g, ""))).size > 1 ? (
            <TransactionCardGroups
              rows={visible}
              locale={locale}
              tz={tz}
              empty={t(locale, "nothingFound")}
            />
          ) : (
            <TransactionList rows={visible} locale={locale} tz={tz} empty={t(locale, "nothingFound")} />
          )}
        </>
      )}
    </div>
  );
}
