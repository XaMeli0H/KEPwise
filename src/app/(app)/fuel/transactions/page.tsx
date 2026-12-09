// Экран «Заправки» (спек § 4.4): месяц → итоги → список. Сверка со счётом живёт в аудите месяца.
//
// Первый вопрос экрана — «сколько и почём за этот месяц» (спек § 8). Поэтому крупным
// числом стоит нетто по договору: именно его человек сравнивает со счётом Hoyer, и ради
// этого сравнения всё и строится (решение 22). Литры разных продуктов не складываются
// (решение 1) — разбивка идёт чипами по продуктам, и рядом всегда видно, сколько строк
// осталось без цены: неполный итог не должен выглядеть полным.
//
// Месяц и фильтр живут в адресе: ссылкой можно поделиться, «назад» возвращает туда же,
// и чип фильтра не сбрасывает месяц (src/lib/fuel-audit/filters.ts). Старые ссылки с
// preset/anchor/from приводятся к месяцу якоря (monthFromSearch).
import Link from "next/link";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { resolvePeriod } from "@/lib/fuel-audit/period";
import { getLatestTransactionMonth, getTransactions } from "@/lib/fuel-audit/query";
import { summarize } from "@/lib/fuel-audit/totals";
import { getCompanyFuelOverview } from "@/lib/fuel-audit/company-overview";
import { resetNoticeOf } from "@/lib/fuel/reset-notice";
import {
  matchesFilter,
  matchesQuery,
  parseFilter,
  monthFromSearch,
  parseQuery,
  productFilter,
  QUERY_MAX,
  transactionsHref,
  type TxFilter,
} from "@/lib/fuel-audit/filters";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { SectionMenu } from "@/components/ui/section-menu";
import { ReplaceGetForm } from "@/components/ui/replace-get-form";
import { MonthPicker } from "@/components/fuel-audit/month-picker";
import { TransactionList } from "@/components/fuel-audit/transaction-list";
import { TransactionCardGroups } from "@/components/fuel-audit/transaction-card-groups";

export default async function FuelTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    month?: string;
    // Старые ссылки (до 11.10): приводятся к месяцу якоря.
    preset?: string;
    anchor?: string;
    from?: string;
    to?: string;
    filter?: string;
    q?: string;
  }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "fuel");
  const sp = await searchParams;
  const today = todayIn(tz);
  // Месяц не указан — последний, где есть заправки: счёт за текущий месяц приходит в следующем,
  // и пустой текущий месяц выглядел как «ничего не загружено». Стрелки ведут дальше как обычно.
  const explicit = Boolean(sp.month || sp.anchor || sp.from);
  const latest = explicit ? null : await getLatestTransactionMonth(session.organization.id);
  const month = latest && latest < today.slice(0, 7) ? latest : monthFromSearch(sp, today);
  const period = resolvePeriod("month", `${month}-01`);
  const filter = parseFilter(sp.filter);
  const query = parseQuery(sp.q);

  // Топливо одно на фирму (230): заправки и итог счёта читаются из головы компании — query.ts
  // приводит локацию к голове сам, и из любого депо экран один и тот же.
  const [rows, company] = await Promise.all([
    getTransactions(session.organization.id, period),
    // Когда поддержка обнуляла топливо фирмы: пустой экран без этого читается как
    // «ещё не грузили» или поломка.
    getCompanyFuelOverview(session.organization.id),
  ]);
  const reset = resetNoticeOf(company);
  // Выгрузка принимает те же параметры, что и раньше: месяц — это пресет «month» с якорем.
  const exportHref = `/api/fuel/transactions/export?preset=month&anchor=${month}-01`;
  const totals = summarize(rows);
  // Итоги считаются по ВСЕМУ месяцу (totals выше), а список сужается чипом и поиском.
  // Поэтому под поиском рядом со списком стоит «N из M»: иначе короткий список читается
  // как весь месяц, и человек решает по неполным числам.
  const inFilter = rows.filter((r) => matchesFilter(r, filter));
  const visible = inFilter.filter((r) => matchesQuery(r, query));
  // Ни одной цены за месяц — «0,00 €» было бы неправдой: это не «ничего не потратили»,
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
        <h1 className="page-title">{t(locale, "fuelTransactionsTitle")}</h1>
        <div className="flex items-start gap-2">
          {canEdit && (
            <>
              <Link
                href="/fuel/transactions/import"
                className="inline-flex min-h-11 items-center rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
              >
                {t(locale, "fuelStatementUpload")}
              </Link>
            </>
          )}
          {/* Выгрузка — по праву чтения, поэтому вне ветки canEdit: право «Отчёты» и
              «Топливо: просмотр» дают файл, но не запись. Адрес несёт ТОТ месяц, что
              открыт на экране — иначе человек скачает не то, что видит. */}
          {/* «Загруженные выписки» живёт здесь: строку-ссылку под шапкой убрали
              21.09 (решение владельца — портит вид, ей не пользуются), а других
              входов на этот экран нет, и без него не откатить загрузку. */}
          <SectionMenu
            items={[
              {
                label: t(locale, "exportExcelPeriod"),
                href: exportHref,
                icon: "excel",
              },
              {
                label: t(locale, "exportPdfPeriod"),
                href: `${exportHref}&format=pdf`,
                icon: "pdf",
              },
              { label: t(locale, "exportOpen"), href: `${exportHref}&format=pdf&view=1`, icon: "file", newTab: true, fileName: t(locale, "fuelTransactionsTitle") },
              { label: t(locale, "fuelStatementsTitle"), href: "/fuel/transactions/statements", icon: "list" },
            ]}
          />
        </div>
      </div>

      {/* Цены и журнал выписок — рядом с заправками, а не только по адресу: «почему нетто
          пустое» и «откуда эти строки» спрашивают, глядя именно на этот список. Ссылки
          хаба — своя задача. */}
      <MonthPicker month={month} currentMonth={today.slice(0, 7)} filter={filter} query={query} locale={locale} />

      {rows.length === 0 ? (
        // Пусто — это не «список закончился», а вопрос «а что теперь делать»: одно
        // действие рядом с объяснением (спек § 8).
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          {/* Обнулила поддержка — причина первой. Сброс с 230 уровня компании (топливо одно
              на фирму), поэтому подпись одна, без «в локации …». */}
          {reset && (
            <p className="text-sm text-muted-foreground">
              {t(locale, "fuelResetBanner").replace("{date}", formatDate(reset.at, tz, locale))}
            </p>
          )}
          {/* «Где-то в другой локации» с 230 не бывает: выписки всей фирмы видны отовсюду,
              и пусто здесь — значит пусто у фирмы. Загрузить можно из любой локации. */}
          <p className="text-sm text-muted-foreground">{t(locale, "fuelEmptyTransactions")}</p>
          {canEdit && (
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
                  href={transactionsHref(month, "unresolved")}
                  className="rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium tabular-nums text-warning"
                >
                  {t(locale, "fuelUnresolved")}: {totals.unresolved}
                </Link>
              )}
            </div>
          )}

          {totals.unpriced > 0 && (
            <p className="mt-2 text-xs leading-snug text-muted-foreground">
              {t(locale, "fuelNoPriceForPeriod")}
              {canEdit && (
                <span className={ACTION_ROW}>
                  <Link href="/fuel/prices" className={actionChipClasses()}>
                    {t(locale, "fuelPricesOpen")} ›
                  </Link>
                </span>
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

      {/* Поиск показываем и когда месяц пуст, но поиск в адресе есть: иначе человек,
          пришедший по ссылке с `q` на пустой месяц, видит пустоту без поля и без
          «Очистить» — выйти можно только сменой месяца. */}
      {(rows.length > 0 || query) && (
        <>
          {/* Поиск живёт в адресе рядом с месяцем и фильтром и ссылкой делится. Форма
              адрес ЗАМЕНЯЕТ (решение владельца 01.10): «назад» ведёт на прежний экран, а не
              на прежний запрос; без JS остаётся обычной GET-формой. Скрытые поля переносят
              месяц и чип: без них отправка формы молча увезла бы человека на текущий
              месяц. */}
          <ReplaceGetForm action="/fuel/transactions" className="flex gap-2">
            <input type="hidden" name="month" value={month} />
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
              {" "}
              <Link replace href={transactionsHref(month, filter)} className={actionChipClasses("ml-1 align-middle")}>
                ✕ {t(locale, "fuelSearchClear")}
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
                  href={transactionsHref(month, c.value, query)}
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
