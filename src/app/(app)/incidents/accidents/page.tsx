import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { depotLabel } from "@/lib/auth/active-org";
import { locationsOpenHref } from "@/lib/auth/scope";
import { DashLink } from "@/components/dashboard/dash-link";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { dateIn, formatDate, formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { readAll } from "@/lib/supabase/paged";
import { inListScope, listPeriodWindow, listScopeFromSearch, listScopeQuery } from "@/lib/incidents/list-scope";
import { incidentsLookup, incidentsOrgIds } from "@/lib/incidents/lookup-server";
import { accidentBucket, accidentStatus, type AccidentBucket } from "@/lib/incidents/accident-status";
import { accidentDeadlines, type AccidentDeadline } from "@/lib/incidents/accident-deadlines";
import {
  ACCIDENT_BUCKET_KEY,
  ACCIDENT_FAULT_KEY,
  ACCIDENT_STATUS_KEY,
} from "@/lib/incidents/accident-labels";
import { FINE_SOURCE_KEY } from "@/lib/incidents/fine-labels";
import { accidentPhotoBadge } from "@/lib/incidents/accident-photos";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";
import { AppIcon } from "@/components/ui/app-icon";
import { FinesTabs } from "@/components/incidents/fines-tabs";
import type { AccidentFault, FineDriverSource } from "@/types/database";

/**
 * Список ДТП — тот же экран по устройству, что список штрафов: состояние целиком
 * в адресе, карточки рисует сервер, в браузер уезжает одна строка поиска.
 *
 * Две разницы против штрафов, и обе продуманы:
 *   • у ДТП показываем ВРЕМЯ, а не только дату: «в 08:40» отвечает на половину
 *     вопросов страховой, а у штрафа время в письме и так есть;
 *   • в поиске лежит госномер ВТОРОЙ СТОРОНЫ — через полгода звонит страховая и
 *     называет именно его, а не наш номер и не место.
 */

/** Ровно те колонки, которые рисует строка, чипы и поиск. */
interface AccidentRow {
  id: string;
  organization_id: string;
  vehicle_id: string;
  occurred_at: string;
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  location_text: string;
  other_plate: string;
  fault: AccidentFault;
  police_called: boolean;
  insurer_reported_on: string | null;
  settled_on: string | null;
  report_path: string | null;
  voided_at: string | null;
  no_photos_at: string | null;
}

const COLUMNS =
  "id, organization_id, vehicle_id, occurred_at, driver_id, driver_source, location_text, other_plate, fault, " +
  "police_called, insurer_reported_on, settled_on, report_path, voided_at, no_photos_at";

const BUCKETS: AccidentBucket[] = ["to_report", "in_progress", "closed"];

function isBucket(raw: string | undefined): raw is AccidentBucket {
  return BUCKETS.includes(raw as AccidentBucket);
}

/** Срок словами: «Сообщить страховой до 27.09 · осталось 2 дн.» */
function deadlineText(d: AccidentDeadline, locale: Locale, tz: string): string {
  const when =
    d.daysLeft < 0
      ? tFormat(locale, "fineOverdueDays", { n: -d.daysLeft })
      : d.daysLeft === 0
        ? t(locale, "fineDueToday")
        : tFormat(locale, "fineDaysLeft", { n: d.daysLeft });
  return `${t(locale, "accInsurerDue")} ${formatDate(d.date, tz, locale)} · ${when}`;
}

export default async function AccidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; vehicle?: string; driver?: string; from?: string; to?: string }>;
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
  // ДТП всех локаций одним списком, как штрафы (решение владельца №275, 30.11).
  // Набор депо — `incidentsOrgIds`: право «Происшествия» по членству, наблюдатель —
  // только своё депо; на RLS одной не полагаемся (платформенному админу она
  // пропускает все организации).
  const companyOrgIds = await incidentsOrgIds(session);
  const multiDepot = companyOrgIds.length > 1;
  const headLabel = t(locale, "depotHead");
  const depotNames = new Map((session.depots ?? []).map((d) => [d.id, depotLabel(d, headLabel)]));

  // Одна волна: сами ДТП, их снимки и справочник машин с людьми независимы.
  const [accRes, lookup, photoRes] = await Promise.all([
    // `accidents` — растущая таблица: без readAll PostgREST молча отдал бы
    // первую тысячу строк, и список выглядел бы полным.
    readAll<AccidentRow>((a, b) => {
      const q = supabase
        .from("accidents")
        .select(COLUMNS)
        .in("organization_id", companyOrgIds)
        .order("occurred_at", { ascending: false })
        .order("id")
        .range(a, b);
      return (periodWindow ? q.gte("occurred_at", periodWindow.gte).lte("occurred_at", periodWindow.lte) : q).overrideTypes<
        AccidentRow[],
        { merge: false }
      >();
    }),
    incidentsLookup(session),
    // Снимки ДТП (185) — только id дела, ради числа в строке. Таблица растёт
    // с каждым ДТП, поэтому тоже readAll: обрезка на тысяче показала бы «без
    // фото» у дела, где снимки есть.
    readAll<{ accident_id: string }>((a, b) =>
      supabase
        .from("accident_photos")
        .select("accident_id")
        .in("organization_id", companyOrgIds)
        .order("id")
        .range(a, b)
        .overrideTypes<{ accident_id: string }[], { merge: false }>(),
    ),
  ]);
  // Обрезанный список читается как «столько ДТП и есть» — молчать нельзя.
  if (accRes.error) throw new Error(accRes.error.message);
  // Сбой чтения снимков — не «без фото»: предупреждение соврало бы у каждого дела.
  if (photoRes.error) throw new Error(photoRes.error.message);
  const photosOf = new Map<string, number>();
  for (const p of photoRes.data) photosOf.set(p.accident_id, (photosOf.get(p.accident_id) ?? 0) + 1);

  const plateOf = new Map(lookup.vehicles.map((v) => [v.id, v.plate_number]));
  const nameOf = new Map(lookup.people.map((p) => [p.id, p.full_name]));

  // Сужение по машине (из карточки машины). Чипы его НЕ снимают: это область
  // экрана, а не фильтр статуса, и счётчики считаются уже внутри неё.
  const { vehicleId, driverId, noDriver, period } = scope;
  const driverParam = noDriver ? "none" : driverId;
  const scoped = accRes.data.filter((r) => inListScope(r, scope, tz));

  const stateFilter = isBucket(sp.state) ? sp.state : null;
  const shown = stateFilter ? scoped.filter((r) => accidentBucket(r) === stateFilter) : scoped;

  // День ДТП — в поясе фирмы: столкновение в 23:50 по Берлину принадлежит
  // берлинскому дню, а не следующему по UTC.
  const deadlinesOf = new Map(
    scoped.map((r) => [
      r.id,
      accidentDeadlines(
        {
          occurredDay: dateIn(r.occurred_at, tz),
          insurer_reported_on: r.insurer_reported_on,
          voided_at: r.voided_at,
        },
        today,
      ),
    ]),
  );
  const overdue = scoped.filter((r) => deadlinesOf.get(r.id)?.some((d) => d.severity === "red")).length;

  const hrefWith = (state: AccidentBucket | null) => {
    const q = listScopeQuery(scope);
    if (state) q.set("state", state);
    return q.size ? `/incidents/accidents?${q}` : "/incidents/accidents";
  };

  // Корзина у ДТП ровно одна, поэтому числа на чипах складываются в число строк.
  const chips: { key: AccidentBucket | null; label: string; n: number; cls: string }[] = [
    { key: null, label: t(locale, "all"), n: scoped.length, cls: "" },
    {
      key: "to_report",
      label: t(locale, ACCIDENT_BUCKET_KEY.to_report),
      n: scoped.filter((r) => accidentBucket(r) === "to_report").length,
      cls: "text-warning",
    },
    {
      key: "in_progress",
      label: t(locale, ACCIDENT_BUCKET_KEY.in_progress),
      n: scoped.filter((r) => accidentBucket(r) === "in_progress").length,
      cls: "",
    },
    {
      key: "closed",
      label: t(locale, ACCIDENT_BUCKET_KEY.closed),
      n: scoped.filter((r) => accidentBucket(r) === "closed").length,
      cls: "text-success",
    },
  ];

  const cards: FleetCard[] = shown.map((r) => {
    const plate = plateOf.get(r.vehicle_id) ?? "—";
    const driverName = r.driver_id ? (nameOf.get(r.driver_id) ?? null) : null;
    const due = deadlinesOf.get(r.id)?.[0] ?? null;
    const status = accidentStatus(r);
    const photos = photosOf.get(r.id) ?? 0;
    const depot = multiDepot ? (depotNames.get(r.organization_id) ?? "") : "";
    const cardPath = `/incidents/accidents/${r.id}`;
    // Карточка ДТП привязана к активной локации: ДТП соседней открываем с
    // переключением в неё (обычной <a> через DashLink).
    const foreign = r.organization_id !== orgId;
    const photoBadge = accidentPhotoBadge({
      photos,
      noPhotos: Boolean(r.no_photos_at),
      voided: Boolean(r.voided_at),
      settled: Boolean(r.settled_on),
    });
    return {
      key: r.id,
      // Госномер второй стороны — не украшение: через полгода звонит страховая и
      // называет именно его.
      haystack: [
        plate,
        driverName,
        r.location_text,
        r.other_plate,
        depot,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      node: (
        <DashLink
          href={foreign ? locationsOpenHref(r.organization_id, cardPath) : cardPath}
          className={`block rounded-2xl bg-card p-4 shadow-sm ${r.voided_at ? "opacity-60" : ""}`}
        >
          {/* Статус и фото — внизу, а не колонкой справа (30.09, как у штрафов):
              справа они отнимали ширину, и место и имя обрезались. */}
          <div className="min-w-0 space-y-0.5">
            <p className="min-w-0 truncate font-semibold">
              {plate}
              <span className="text-xs font-normal text-muted-foreground">
                {" · "}
                {/* Время, а не только дата: у ДТП «в 08:40» — половина ответа
                    страховой, и терять его в списке нельзя. */}
                {formatDateTime(r.occurred_at, tz, locale)}
              </span>
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {/* Пустое место — «мы не записали», а не «места не было»: серым и
                  словами, чтобы это было видно прямо из списка. */}
              {r.location_text || (
                <span className="italic">{t(locale, "accNoPlace")}</span>
              )}
            </p>
            {/* Вина — рядом с водителем, а не в строке места: длинный адрес
                обрезал её на каждой карточке (30.09). */}
            <p className="truncate text-xs text-muted-foreground">
              {t(locale, ACCIDENT_FAULT_KEY[r.fault])}
              {" · "}
              {/* Имя без пометки источника выглядит увереннее, чем оно есть. */}
              {driverName
                ? `${driverName}${r.driver_source ? ` (${t(locale, FINE_SOURCE_KEY[r.driver_source])})` : ""}`
                : t(locale, "noDriver")}
            </p>
            {due && (
              // Срок НЕ обрезаем: первым пропало бы «просрочено на 3 дн.» — то
              // единственное, ради чего строку читают.
              <p className={`text-xs leading-snug ${due.severity === "red" ? "text-danger" : "text-warning"}`}>
                {deadlineText(due, locale, tz).replace(/ (\S+)$/, "\u00a0$1")}
              </p>
            )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t(locale, ACCIDENT_STATUS_KEY[status])}
            </span>
            {/* Фото — обязательный шаг бланка (185): дело без снимков видно прямо
                из списка, пока машины ещё можно доснять. Отметка «Фото нет» с
                причиной — нейтрально, это решение человека; у ошибочного и
                урегулированного ДТП предупреждать не о чем (QA 26.09, T6). */}
            {photoBadge === "count" ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-label={tFormat(locale, "accPhotoCount", { n: photos })}>
                <AppIcon name="camera" className="size-3.5" />
                {photos}
              </span>
            ) : photoBadge === "no_photos_mark" ? (
              <span className="text-xs text-muted-foreground">{t(locale, "accNoPhotosBadge")}</span>
            ) : photoBadge === "missing" ? (
              <span className="text-xs font-medium text-warning">{t(locale, "accNoPhotos")}</span>
            ) : null}
            {depot && (
              <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {depot}
              </span>
            )}
          </div>
          </div>
        </DashLink>
      ),
    };
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "incAccidents")}</h1>
        {canEdit && (
          <Link
            href="/incidents/accidents/new"
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-blue-600 px-3 text-sm font-medium text-white"
          >
            ＋ {t(locale, "accNew")}
          </Link>
        )}
      </div>
      <FinesTabs locale={locale} active="list" section="accidents" />

      {/* Пустой список под фильтром читается как «ДТП нет вообще» — поэтому
          видно, по кому он сужен и как его снять. */}
      {(vehicleId || driverParam || period) && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {vehicleId && (
            <span className="rounded-full bg-muted px-2 py-0.5">
              {t(locale, "fineFilterVehicle")}: {plateOf.get(vehicleId) ?? "—"}
            </span>
          )}
          {noDriver && <span className="rounded-full bg-muted px-2 py-0.5">{t(locale, "fineFilterNoDriver")}</span>}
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
                return q.size ? `/incidents/accidents?${q}` : "/incidents/accidents";
              })()}
              aria-label={t(locale, "fineFilterPeriodRemove")}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 hover:underline"
            >
              {t(locale, "fineFilterPeriod")}: {formatDate(`${period.from}T12:00:00Z`, tz, locale)}–{formatDate(`${period.to}T12:00:00Z`, tz, locale)}
              <span aria-hidden>✕</span>
            </Link>
          )}
          <Link replace href="/incidents/accidents" className="hover:underline">
            {t(locale, "fineFilterClear")}
          </Link>
        </p>
      )}

      {/* Срок один, и счётчик один — строкой, а не плиткой: экран списка должен
          показывать список, а не шапку. */}
      <p className="text-xs text-muted-foreground">
        {t(locale, "fineOverdueCount")}:{" "}
        <span className={overdue ? "font-semibold text-danger" : ""}>{overdue}</span>
      </p>

      {/* Корзины — плитками 2×2, как у штрафов (30.09): число сверху в цвете
          корзины, подпись под ним. */}
      <div className="grid grid-cols-2 gap-2 text-center text-xs">
        {chips.map((c) => {
          const isActive = stateFilter === c.key;
          return (
            <Link replace
              key={c.key ?? "all"}
              href={hrefWith(isActive ? null : c.key)}
              aria-pressed={isActive}
              className={`min-w-0 rounded-xl p-2 shadow-sm ${isActive ? "bg-accent/15 ring-1 ring-accent" : "bg-card"}`}
            >
              <p className={`text-base font-bold ${c.n > 0 ? c.cls : ""}`}>{c.n}</p>
              <p className="truncate text-muted-foreground">{c.label}</p>
            </Link>
          );
        })}
      </div>

      <FleetSearchList
        cards={cards}
        placeholder={t(locale, "accSearchHint")}
        // «ДТП нет» — только когда их правда нет: под фильтром пусто по другой
        // причине, и общий текст сбивал бы с толку.
        empty={stateFilter || vehicleId || driverParam || period ? t(locale, "accNoneForFilter") : t(locale, "accNone")}
        noResults={t(locale, "nothingFound")}
      />
    </div>
  );
}
