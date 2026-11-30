import Link from "next/link";
import { FinesTabs } from "@/components/incidents/fines-tabs";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { readAll } from "@/lib/supabase/paged";
import { inListScope, listPeriodWindow, listScopeFromSearch, listScopeQuery } from "@/lib/incidents/list-scope";
import { incidentsLookup, incidentsOrgIds } from "@/lib/incidents/lookup-server";
import { fineBucket, fineNeedsAmount, fineStatus, type FineBucket } from "@/lib/incidents/fine-status";
import { fineDeadlines, type FineDeadline } from "@/lib/incidents/fine-deadlines";
import { FINE_KIND_KEY, FINE_SOURCE_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";
import { depotLabel } from "@/lib/auth/active-org";
import { locationsOpenHref } from "@/lib/auth/scope";
import { DashLink } from "@/components/dashboard/dash-link";
import type { FineDriverSource, FineKind } from "@/types/database";

/**
 * Список штрафов. Состояние экрана целиком лежит в адресе (чип, машина,
 * водитель) — значит экраном делятся ссылкой, и ссылка из карточки машины
 * открывает ровно то, что обещала строка «Штрафы: N открытых».
 *
 * Карточки рисует сервер, в браузер уезжает только строка поиска: словарь шести
 * локалей в клиент не утекает (тот же приём, что в «Обходах»).
 */

/** Ровно те колонки, которые рисует строка и по которым считаются чипы. */
interface FineRow {
  id: string;
  organization_id: string;
  vehicle_id: string | null;
  plate_text: string;
  driver_name: string;
  secondary_kind: FineKind | null;
  location: string;
  estimated_dates: string[];
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  authority: string;
  case_number: string;
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  driver_unresolved: boolean;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  hearing_due_on: string | null;
  payment_due_on: string | null;
  voided_at: string | null;
  is_history: boolean;
}

const COLUMNS =
  "id, organization_id, vehicle_id, plate_text, driver_name, secondary_kind, location, estimated_dates, occurred_at, kind, amount, authority, case_number, driver_id, driver_source, " +
  "driver_unresolved, forwarded_on, paid_on, appealed_on, hearing_due_on, payment_due_on, voided_at, is_history";

const BUCKETS: FineBucket[] = ["needs_driver", "awaiting_authority", "to_pay", "closed"];

function isBucket(raw: string | undefined): raw is FineBucket {
  return BUCKETS.includes(raw as FineBucket);
}

/** Срок словами: «Ответить органу до 22.09 · осталось 2 дн.» */
function deadlineText(d: FineDeadline, locale: Locale, tz: string): string {
  const label = t(locale, d.kind === "hearing" ? "fineHearingDue" : "finePaymentDue");
  const when =
    d.daysLeft < 0
      ? tFormat(locale, "fineOverdueDays", { n: -d.daysLeft })
      : d.daysLeft === 0
        ? t(locale, "fineDueToday")
        : tFormat(locale, "fineDaysLeft", { n: d.daysLeft });
  return `${label} ${formatDate(d.date, tz, locale)} · ${when}`;
}

export default async function FinesPage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    vehicle?: string;
    driver?: string;
    name?: string;
    amount?: string;
    from?: string;
    to?: string;
    history?: string;
  }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const orgId = session.organization.id;
  const canEdit = canEditModule(session, "incidents");
  const supabase = await createClient();
  const sp = await searchParams;
  // Область экрана: машина, водитель и — из «По водителям» — период (QA 30.09,
  // F15). С периодом окно запроса к базе сужено на сутки шире, отсечку по дню в
  // поясе фирмы делает `inListScope`, тем же правилом, что и статистика.
  const scope = listScopeFromSearch(sp);
  const periodWindow = scope.period ? listPeriodWindow(scope.period) : null;
  // Штрафы всех локаций одним списком, всегда (решение владельца №259, 30.11): без
  // переключения локации. Набор депо — `incidentsOrgIds`, тот же, что у справочника
  // машин и людей: право «Происшествия» по членству, наблюдатель — только своё депо.
  // На RLS одной не полагаемся: платформенному админу она пропускает все организации.
  // «По водителям» считает тот же набор (решение №275), поэтому список по её
  // ссылке показывает ровно её число (F15).
  const companyOrgIds = await incidentsOrgIds(session);
  const multiDepot = companyOrgIds.length > 1;
  const headLabel = t(locale, "depotHead");
  const depotNames = new Map((session.depots ?? []).map((d) => [d.id, depotLabel(d, headLabel)]));

  // Одна волна: список штрафов и справочник машин и людей независимы, и ступенью
  // человек ждал бы их по очереди.
  const [finesRes, lookup] = await Promise.all([
    // `fines` — растущая таблица: PostgREST молча отдал бы первую тысячу строк,
    // и список выглядел бы полным, потеряв штрафы прошлого года.
    readAll<FineRow>((a, b) => {
      const q = supabase
        .from("fines")
        .select(COLUMNS)
        .in("organization_id", companyOrgIds)
        .order("occurred_at", { ascending: false })
        .order("id")
        .range(a, b);
      return (periodWindow ? q.gte("occurred_at", periodWindow.gte).lte("occurred_at", periodWindow.lte) : q).overrideTypes<
        FineRow[],
        { merge: false }
      >();
    }),
    incidentsLookup(session),
  ]);
  // Обрезанный список читается как «столько штрафов и есть» — молчать нельзя.
  if (finesRes.error) throw new Error(finesRes.error.message);

  const plateOf = new Map(lookup.vehicles.map((v) => [v.id, v.plate_number]));
  const nameOf = new Map(lookup.people.map((p) => [p.id, p.full_name]));

  // Сужение из карточки машины, карточки сотрудника и статистики по водителям.
  // Чипы его НЕ снимают: это область экрана, а не фильтр статуса, и счётчики
  // чипов считаются уже внутри неё — иначе «нужен водитель: 7» относилось бы ко
  // всей фирме, хотя человек пришёл смотреть одну машину.
  //
  // `driver=none` — строка «Водитель не установлен» из статистики: там у неё
  // нет идентификатора, и без отдельного значения её имя вело бы в полный
  // список, а человек решил бы, что нажал мимо.
  const { vehicleId, driverId, noDriver, name: driverNameParam, period } = scope;
  const amountMissing = sp.amount === "missing";
  const driverParam = noDriver ? "none" : driverId;
  const inScope = finesRes.data.filter((r) => inListScope(r, scope, tz));

  // История (276): перенесённые дела — не работа. Список показывает либо работу,
  // либо историю (`history=1`), и внутри каждой — те же корзины и счётчики:
  // бухгалтер находит неоплаченные среди 622 перенесённых тем же чипом «к оплате».
  // Исключение — период из «По водителям»: та статистика считает историю вместе с
  // работой, и список по её ссылке обязан показать то же число (F15).
  const historyOn = sp.history === "1";
  const historyCount = inScope.filter((r) => r.is_history).length;
  const scoped = period ? inScope : inScope.filter((r) => r.is_history === historyOn);

  const stateFilter = isBucket(sp.state) ? sp.state : null;
  // «Все» без «Переотправлен» (решение владельца №260, 30.11): штраф ушёл водителю
  // или органу, либо обжалован — с нашей стороны действий нет. Плитка с числом
  // остаётся, поиск по ней — нажатием. Период из «По водителям» — исключение: тот
  // список обязан показать ровно число статистики (F15).
  const hideForwarded = !stateFilter && !period;
  const byState = stateFilter
    ? scoped.filter((r) => fineBucket(r) === stateFilter)
    : hideForwarded
      ? scoped.filter((r) => fineBucket(r) !== "awaiting_authority")
      : scoped;
  // «Без суммы» — отдельный срез поверх чипов: штраф без суммы живёт в корзине
  // «к оплате», и чип сам по себе не отделяет его от тех, где сумма уже есть.
  const shown = amountMissing ? byState.filter((r) => fineNeedsAmount(r)) : byState;
  const noAmount = scoped.filter((r) => fineNeedsAmount(r)).length;

  // Счётчики сверху (спек § 4.2). «Просрочено» — хоть один красный срок;
  // «Anhörungsbogen ≤ 3 дн.» — живой срок ответа, который ещё не наступил.
  const deadlinesOf = new Map(scoped.map((r) => [r.id, fineDeadlines(r, today)]));
  const overdue = scoped.filter((r) => deadlinesOf.get(r.id)?.some((d) => d.severity === "red")).length;
  const hearingSoon = scoped.filter((r) =>
    deadlinesOf.get(r.id)?.some((d) => d.kind === "hearing" && d.daysLeft >= 0),
  ).length;

  const hrefWith = (state: FineBucket | null, history = historyOn) => {
    const q = listScopeQuery(scope);
    if (state) q.set("state", state);
    if (amountMissing) q.set("amount", "missing");
    if (history) q.set("history", "1");
    return q.size ? `/incidents/fines?${q}` : "/incidents/fines";
  };

  // Счётчик «Без суммы» ведёт на тот же список в области экрана, но без чипа:
  // штраф без суммы бывает только в «к оплате», и чип лишь сузил бы срез.
  const hrefWithAmountMissing = () => {
    const q = listScopeQuery(scope);
    q.set("amount", "missing");
    if (historyOn) q.set("history", "1");
    return `/incidents/fines?${q}`;
  };

  const chips: { key: FineBucket | null; label: string; n: number; cls: string }[] = [
    {
      key: null,
      label: t(locale, "all"),
      n: period ? scoped.length : scoped.filter((r) => fineBucket(r) !== "awaiting_authority").length,
      cls: "",
    },
    {
      key: "needs_driver",
      label: t(locale, "fineChipNeedsDriver"),
      n: scoped.filter((r) => fineBucket(r) === "needs_driver").length,
      cls: "text-warning",
    },
    {
      key: "awaiting_authority",
      label: t(locale, "fineChipAwaiting"),
      n: scoped.filter((r) => fineBucket(r) === "awaiting_authority").length,
      cls: "",
    },
    {
      key: "to_pay",
      label: t(locale, "fineChipToPay"),
      n: scoped.filter((r) => fineBucket(r) === "to_pay").length,
      cls: "text-danger",
    },
    {
      key: "closed",
      label: t(locale, "fineChipClosed"),
      n: scoped.filter((r) => fineBucket(r) === "closed").length,
      cls: "text-success",
    },
  ];
  // Переключатель «История» — под корзинами, не среди них: это другой набор
  // дел, а не ещё одна корзина. В периоде из «По водителям» его нет: там история
  // уже внутри. Нет истории и не в ней — переключателя тоже нет.
  const showHistoryToggle = !period && (historyCount > 0 || historyOn);

  const euro = (n: number) => `${formatNumber(n, locale, 2)} €`;

  const cards: FleetCard[] = shown.map((r) => {
    // Машины нет в парке — номер из письма (снимок `plate_text`).
    const plate = (r.vehicle_id ? plateOf.get(r.vehicle_id) : null) ?? (r.plate_text || "—");
    // Водитель не из списка — имя из письма, без пометки источника.
    const linkedName = r.driver_id ? (nameOf.get(r.driver_id) ?? null) : null;
    // Фирма в колонке «водитель» (driver_unresolved) — не водитель: показываем «не установлен».
    const driverName = linkedName ?? (!r.driver_unresolved && r.driver_name ? r.driver_name : null);
    const due = deadlinesOf.get(r.id)?.[0] ?? null;
    const status = fineStatus(r);
    const depot = multiDepot ? (depotNames.get(r.organization_id) ?? "") : "";
    const cardPath = `/incidents/fines/${r.id}`;
    // Карточка и действия штрафа живут в его локации: штраф соседней открываем
    // через `/locations/open` (переключает локацию). `DashLink` рисует такой адрес
    // обычной `<a>` — `<Link>` предзагрузкой молча переключил бы локацию.
    const foreign = r.organization_id !== orgId;
    const cardClass = `block rounded-2xl bg-card p-4 shadow-sm ${r.voided_at ? "opacity-60" : ""}`;
    return {
      key: r.id,
      // Ищут по тому, что лежит в письме: госномер, номер дела, имя
      // водителя и название органа (спек § 4.2). Номера парка нет (23.10).
      haystack: [plate, r.plate_text, r.case_number, driverName, r.driver_name, r.location, r.authority, depot]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      node: (
        <DashLink href={foreign ? locationsOpenHref(r.organization_id, cardPath) : cardPath} className={cardClass}>
          {/* Плашка статуса — внизу, а не справа (30.09): справа она отнимала ширину,
              сумма падала на свою строку, имя водителя обрезалось. */}
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-semibold">
                {plate}
                <span className="text-xs font-normal text-muted-foreground"> · {formatDate(r.occurred_at, tz, locale)}</span>
              </span>
              {fineNeedsAmount(r) ? (
                <span className="shrink-0 whitespace-nowrap text-xs font-medium text-warning">{t(locale, "fineNeedsAmount")}</span>
              ) : (
                r.amount != null && <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">{euro(r.amount)}</span>
              )}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {t(locale, FINE_KIND_KEY[r.kind])}
              {r.secondary_kind ? ` + ${t(locale, FINE_KIND_KEY[r.secondary_kind])}` : ""}
              {r.location ? ` · ${r.location}` : ""}
              {/* Имя без пометки источника выглядит увереннее, чем оно есть;
                  пустое поле читается как «мы не знаем», а не «никто не ехал». */}
              {driverName
                ? ` · ${driverName}${linkedName && r.driver_source ? ` (${t(locale, FINE_SOURCE_KEY[r.driver_source])})` : ""}`
                : r.driver_unresolved
                  ? ` · ${t(locale, "fineStDriverUnresolved")}`
                  : ` · ${t(locale, "noDriver")}`}
            </p>
            {due && (
              // Срок НЕ обрезаем: в обрезанной строке первым пропадает
              // «просрочено на 12 дн.» — то единственное, ради чего её читают.
              // Неразрывный пробел перед последним словом: «1» и «дн.» не расходятся по строкам.
              <p className={`text-xs leading-snug ${due.severity === "red" ? "text-danger" : "text-warning"}`}>
                {deadlineText(due, locale, tz).replace(/ (\S+)$/, "\u00a0$1")}
              </p>
            )}
            <span className="mt-1.5 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t(locale, FINE_STATUS_KEY[status])}
              {r.is_history ? ` · ${t(locale, "fineChipHistory")}` : ""}
            </span>
            {depot && (
              <span className="ml-1.5 mt-1.5 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {depot}
              </span>
            )}
          </div>
        </DashLink>
      ),
    };
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "incFines")}</h1>
        {canEdit && (
          <Link
            href="/incidents/fines/new"
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-blue-600 px-3 text-sm font-medium text-white"
          >
            ＋ {t(locale, "fineNew")}
          </Link>
        )}
      </div>
      <FinesTabs locale={locale} active="list" />

      {/* Пустой список под фильтром читается как «штрафов нет вообще» — поэтому
          видно, по кому он сужен и как его снять. */}
      {(vehicleId || driverParam || driverNameParam || period || amountMissing || historyOn) && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {historyOn && (
            <Link
              replace
              href={hrefWith(stateFilter, false)}
              aria-label={t(locale, "fineHistoryToWork")}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 hover:underline"
            >
              {t(locale, "fineChipHistory")}
              <span aria-hidden>✕</span>
            </Link>
          )}
          {vehicleId && (
            <span className="rounded-full bg-muted px-2 py-0.5">
              {t(locale, "fineFilterVehicle")}: {plateOf.get(vehicleId) ?? "—"}
            </span>
          )}
          {noDriver && <span className="rounded-full bg-muted px-2 py-0.5">{t(locale, "fineFilterNoDriver")}</span>}
          {driverNameParam && (
            <span className="rounded-full bg-muted px-2 py-0.5">
              {t(locale, "fineFilterDriver")}: {driverNameParam}
            </span>
          )}
          {amountMissing && (
            <Link
              replace
              href={(() => {
                const q = listScopeQuery(scope);
                if (stateFilter) q.set("state", stateFilter);
                if (historyOn) q.set("history", "1");
                return q.size ? `/incidents/fines?${q}` : "/incidents/fines";
              })()}
              aria-label={t(locale, "fineFilterAmountRemove")}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 hover:underline"
            >
              {t(locale, "fineNoAmountCount")}
              <span aria-hidden>✕</span>
            </Link>
          )}
          {driverId && (
            <span className="rounded-full bg-muted px-2 py-0.5">
              {t(locale, "fineFilterDriver")}: {nameOf.get(driverId) ?? "—"}
            </span>
          )}
          {/* Период приезжает из «По водителям» и снимается отдельно (✕): без него
              список показывает все дела водителя, включая ошибочные серыми. */}
          {period && (
            <Link
              replace
              href={(() => {
                const q = listScopeQuery(scope, "period");
                if (stateFilter) q.set("state", stateFilter);
                if (amountMissing) q.set("amount", "missing");
                if (historyOn) q.set("history", "1");
                return q.size ? `/incidents/fines?${q}` : "/incidents/fines";
              })()}
              aria-label={t(locale, "fineFilterPeriodRemove")}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 hover:underline"
            >
              {t(locale, "fineFilterPeriod")}: {formatDate(`${period.from}T12:00:00Z`, tz, locale)}–{formatDate(`${period.to}T12:00:00Z`, tz, locale)}
              <span aria-hidden>✕</span>
            </Link>
          )}
          <Link replace href="/incidents/fines" className="hover:underline">
            {t(locale, "fineFilterClear")}
          </Link>
        </p>
      )}

      {/* Сроки — одной строкой, а не двумя плитками: экран списка должен
          показывать список, а не шапку (до 20.09 первая строка штрафа начиналась
          на 830 px). Ненулевое число подсвечено, ноль — приглушён. */}
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t(locale, "fineOverdueCount")}:{" "}
          <span className={overdue ? "font-semibold text-danger" : ""}>{overdue}</span>
        </span>
        <span>
          {t(locale, "fineHearingSoon")}:{" "}
          <span className={hearingSoon ? "font-semibold text-warning" : ""}>{hearingSoon}</span>
        </span>
        <span>
          {t(locale, "fineNoAmountCount")}:{" "}
          {noAmount > 0 ? (
            <Link replace href={hrefWithAmountMissing()} className="font-semibold text-warning hover:underline">
              {noAmount}
            </Link>
          ) : (
            <span>0</span>
          )}
        </span>
      </p>

      {/* Пять корзин — плитками, как стадии в «Автопарке» (30.09, владелец): число
          сверху в цвете корзины, подпись под ним. Таблетки в ряд с прокруткой на
          телефоне раздувались и обрезались за краем. Сетка на 6: три плитки по 2
          колонки сверху, две по 3 снизу — без дыры во втором ряду. */}
      <div className="grid grid-cols-6 gap-2 text-center text-xs">
        {chips.map((c, i) => {
          const isActive = stateFilter === c.key;
          return (
            <Link replace
              key={c.key ?? "all"}
              href={hrefWith(isActive ? null : c.key)}
              aria-pressed={isActive}
              className={`${i < 3 ? "col-span-2" : "col-span-3"} min-w-0 rounded-xl p-2 shadow-sm ${
                isActive ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className={`text-base font-bold ${c.n > 0 ? c.cls : ""}`}>{c.n}</p>
              <p className="truncate text-muted-foreground">{c.label}</p>
            </Link>
          );
        })}
      </div>

      {showHistoryToggle && (
        <Link
          replace
          href={hrefWith(stateFilter, !historyOn)}
          aria-pressed={historyOn}
          className={`flex min-h-11 items-center justify-between rounded-xl px-3 text-sm shadow-sm ${
            historyOn ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
          }`}
        >
          <span>{t(locale, "fineChipHistory")}</span>
          <span className="tabular-nums text-muted-foreground">{historyCount}</span>
        </Link>
      )}

      <FleetSearchList
        cards={cards}
        placeholder={t(locale, "fineSearchHint")}
        // «Штрафов нет» — только когда их правда нет. Под фильтром пусто по
        // другой причине, и общий текст сбивал бы с толку.
        empty={
          stateFilter || vehicleId || driverParam || driverNameParam || period || amountMissing || historyOn
            ? t(locale, "fineNoneForFilter")
            : t(locale, "fineNone")
        }
        noResults={t(locale, "nothingFound")}
      />
    </div>
  );
}

