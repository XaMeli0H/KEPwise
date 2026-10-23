import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { getInspectionOverview, type InspectionRow } from "@/lib/inspection/query";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";

/**
 * Какие машины показывать. `due` — те, у кого обход просрочен или его не было;
 * `no_km` — те, у кого за текущий месяц нет показания одометра.
 *
 * `no_km` стоит рядом с «нужен обход», а не отдельным экраном, потому что это одна и та
 * же работа: с 21.09 показание снимают на обходе (решение владельца — отдельного экрана
 * «Обход одометра» больше нет), и список обходов обязан отвечать на вопрос «к какой
 * машине идти». Он не делит парк пополам вместе с `due`/`ok`, а пересекается с обоими:
 * машина может быть проверена месяц назад и всё равно ждать показания этого месяца.
 */
type StateFilter = "due" | "ok" | "no_km";

export default async function InspectionPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; sort?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "inspection") && !hasModuleAccess(session, "fleet")) {
    redirect(homePath(session));
  }
  const locale = resolveLocale(session.profile?.locale);
  const rows = await getInspectionOverview(session.organization.id, session.organization.timezone);
  const dueCount = rows.filter((r) => r.due).length;
  const noKmCount = rows.filter((r) => !r.mileageThisMonth).length;

  const sp = await searchParams;
  const stateFilter: StateFilter | null =
    sp.state === "due" || sp.state === "ok" || sp.state === "no_km" ? sp.state : null;
  // Сортировка «сначала худшие» — отдельный переключатель, а не третий фильтр:
  // человек хочет увидеть проблемные машины, не теряя из виду остальные.
  const worstFirst = sp.sort === "worst";

  const matches = (r: InspectionRow, f: StateFilter) =>
    f === "due" ? r.due : f === "ok" ? !r.due : !r.mileageThisMonth;
  const filtered = stateFilter ? rows.filter((r) => matches(r, stateFilter)) : rows;
  const shown = worstFirst ? sortWorstFirst(filtered) : filtered;

  // Чип ведёт на себя же без параметра — повторное нажатие снимает фильтр, как в
  // «Сотрудниках». Адрес несёт состояние целиком, поэтому экран делится ссылкой.
  const hrefWith = (next: Partial<{ state: StateFilter | null; sort: "worst" | null }>) => {
    const state = next.state !== undefined ? next.state : stateFilter;
    const sort = next.sort !== undefined ? next.sort : worstFirst ? "worst" : null;
    const q = new URLSearchParams();
    if (state) q.set("state", state);
    if (sort) q.set("sort", sort);
    return q.size ? `/inspection?${q}` : "/inspection";
  };

  const chips: { key: StateFilter | null; label: string; n: number; cls: string }[] = [
    { key: null, label: t(locale, "all"), n: rows.length, cls: "" },
    { key: "due", label: t(locale, "inspectionDueShort"), n: dueCount, cls: "text-danger" },
    { key: "ok", label: t(locale, "inspectionOk"), n: rows.length - dueCount, cls: "text-success" },
    // Четвёртый чип, а не строка под списком: пробел по пробегу закрывают тем же
    // проходом по стоянке, и число «сколько осталось» должно стоять рядом с числом
    // «сколько обходов» — иначе за машиной идут дважды.
    { key: "no_km", label: t(locale, "inspNoKm"), n: noKmCount, cls: noKmCount ? "text-warning" : "" },
  ];

  const cards: FleetCard[] = shown.map((r) => ({
    key: r.vehicleId,
    // Ищем по всему, что человек видит на карточке: госномер, марка, модель и
    // фамилия водителя — он чаще помнит человека, чем номер. Номера парка на
    // экране нет (решение владельца 23.10) — и в поиске его нет.
    haystack: [r.plateNumber, r.make, r.model, r.driverName]
      .filter(Boolean)
      .join(" ")
      .toLowerCase(),
    node: (
      <Link prefetch={false}
        href={`/inspection/${r.vehicleId}`}
        className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
      >
        <div className="min-w-0">
          <p className="font-semibold">
            {r.plateNumber}
            <span className="text-xs font-normal text-muted-foreground"> · {[r.make, r.model].filter(Boolean).join(" ")}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {[
              r.driverName,
              r.lastInspectedOn
                ? `${t(locale, "inspectionLast")}: ${formatDate(r.lastInspectedOn, null, locale)}`
                : t(locale, "inspectionNever"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 text-xs">
          {r.condition != null && (
            <span className="rounded-full bg-muted px-2 py-0.5 font-semibold text-muted-foreground">
              {r.condition}/10
            </span>
          )}
          {/* Плашка на карточке, а не только счётчик сверху: человек листает список и
              решает, к какой машине идти, — под фильтром «все» без плашки он этого не
              видит вовсе. */}
          {!r.mileageThisMonth && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 font-medium text-warning">
              {t(locale, "inspNoKm")}
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              r.due ? "bg-danger/15 text-danger" : "bg-success/15 text-success"
            }`}
          >
            {r.due ? t(locale, "inspectionDueShort") : t(locale, "inspectionOk")}
          </span>
        </div>
      </Link>
    ),
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h1 className="page-title">{t(locale, "walkaround")}</h1>
        <span className="ml-auto rounded-full bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
          {t(locale, "inspectionDue")}: <span className={dueCount ? "font-semibold text-danger" : ""}>{dueCount}</span>
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {tFormat(locale, "inspectionHint", { months: session.organization.inspection_interval_months ?? 2 })}
      </p>

      {/* Где теперь снимают пробег — сказано на самом экране: отдельного «Обхода
          одометра» больше нет, и человек, искавший его в «Топливе», должен узнать
          это здесь, а не догадаться. */}
      <p className="text-xs leading-snug text-muted-foreground">{t(locale, "inspNoKmHint")}</p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {chips.map((c) => {
          const isActive = stateFilter === c.key;
          return (
            <Link replace
              key={c.key ?? "all"}
              href={hrefWith({ state: isActive ? null : c.key })}
              aria-pressed={isActive}
              className={`rounded-2xl p-3 text-center shadow-sm ${
                isActive ? "bg-accent/10 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className={`text-2xl font-semibold ${c.cls}`}>{c.n}</p>
              <p className="text-xs text-muted-foreground">{c.label}</p>
            </Link>
          );
        })}
      </div>

      <Link replace
        href={hrefWith({ sort: worstFirst ? null : "worst" })}
        aria-pressed={worstFirst}
        className={`inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium shadow-sm ${
          worstFirst ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground"
        }`}
      >
        {t(locale, "inspSortWorst")}
      </Link>

      <FleetSearchList
        cards={cards}
        placeholder={t(locale, "search")}
        // «Машин нет» — только когда их правда нет. Под фильтром список пуст по
        // другой причине, и общий текст читался бы как «парк пропал».
        empty={stateFilter ? t(locale, "noVehiclesForFilter") : t(locale, "noVehicles")}
        noResults={t(locale, "nothingFound")}
      />
    </div>
  );
}

/**
 * Сначала худшие: меньшая оценка выше. Машины без оценки (обхода не было) — в
 * конец, а не наверх: «нет числа» это не «ноль из десяти», и поставить их первыми
 * значило бы объявить худшими те машины, которые никто ещё не смотрел.
 * Внутри равных оценок порядок парковых номеров сохраняется — список пришёл
 * отсортированным, и перестановка равных сбивала бы взгляд при каждом заходе.
 */
function sortWorstFirst(rows: InspectionRow[]): InspectionRow[] {
  return [...rows].sort((a, b) => {
    if (a.condition == null && b.condition == null) return 0;
    if (a.condition == null) return 1;
    if (b.condition == null) return -1;
    return a.condition - b.condition;
  });
}
