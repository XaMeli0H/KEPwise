import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { getInspectionOverview, type InspectionRow } from "@/lib/inspection/query";
import { FleetSearchList, type FleetCard } from "@/components/fleet/fleet-search-list";

/** Какие машины показывать. `due` — те, у кого обход просрочен или его не было. */
type StateFilter = "due" | "ok";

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

  const sp = await searchParams;
  const stateFilter: StateFilter | null = sp.state === "due" || sp.state === "ok" ? sp.state : null;
  // Сортировка «сначала худшие» — отдельный переключатель, а не третий фильтр:
  // человек хочет увидеть проблемные машины, не теряя из виду остальные.
  const worstFirst = sp.sort === "worst";

  const filtered = stateFilter ? rows.filter((r) => (stateFilter === "due" ? r.due : !r.due)) : rows;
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
  ];

  const cards: FleetCard[] = shown.map((r) => ({
    key: r.vehicleId,
    // Ищем по всему, что человек видит на карточке: госномер, парковый номер,
    // марка, модель и фамилия водителя — он чаще помнит человека, чем номер.
    haystack: [r.plateNumber, r.fleetNumber, r.make, r.model, r.driverName]
      .filter(Boolean)
      .join(" ")
      .toLowerCase(),
    node: (
      <Link
        href={`/inspection/${r.vehicleId}`}
        className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
      >
        <div className="min-w-0">
          <p className="font-semibold">
            {r.plateNumber}
            <span className="text-xs font-normal text-muted-foreground"> · {[r.make, r.model].filter(Boolean).join(" ")}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            № {r.fleetNumber}
            {r.driverName ? ` · ${r.driverName}` : ""}
            {r.lastInspectedOn
              ? ` · ${t(locale, "inspectionLast")}: ${formatDate(r.lastInspectedOn, null, locale)}`
              : ` · ${t(locale, "inspectionNever")}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          {r.condition != null && (
            <span className="rounded-full bg-muted px-2 py-0.5 font-semibold text-muted-foreground">
              {r.condition}/10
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
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "walkaround")}</h1>
        <span className="rounded-full bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
          {t(locale, "inspectionDue")}: <span className={dueCount ? "font-semibold text-danger" : ""}>{dueCount}</span>
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {tFormat(locale, "inspectionHint", { months: session.organization.inspection_interval_months ?? 2 })}
      </p>

      <div className="grid grid-cols-3 gap-2">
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
