// Реестр «Инвентаря» (спек 8, макет «Экран 1 · реестр»): вещи по местам, поиск,
// чипы. Пустая фирма — призыв с тремя способами заполнения (спек 6.1).
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { canEditInventory, inventoryImportEntry } from "@/lib/inventory/org";
import { formatDateTime } from "@/lib/i18n/datetime";
import { countScopeSummary } from "@/lib/inventory/count-roles";
import { loadPlaceLabels, loadRegister, type RegisterFilter } from "@/lib/inventory/query";
import { countScopeText } from "@/components/inventory/count-labels";
import { RegisterList } from "@/components/inventory/register-list";
import { RegisterFilters } from "@/components/inventory/register-filters";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { SectionMenu } from "@/components/ui/section-menu";
import { ITEM_CATEGORIES, type ItemCategory } from "@/types/inventory";

type SP = {
  q?: string;
  kind?: string;
  cat?: string;
  place?: string;
  low?: string;
  missing?: string;
  nolabel?: string;
  status?: string;
  deleted?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditInventory(session);
  // Импорт работает в одной локации: в «Все локации» — подсказка и выбор локации.
  const importEntry = inventoryImportEntry(session);

  const sp = await searchParams;
  const filter: RegisterFilter = {
    status: sp.status === "disposed" ? "disposed" : "working",
    kind: sp.kind === "piece" || sp.kind === "stock" ? sp.kind : null,
    category: ITEM_CATEGORIES.includes(sp.cat as ItemCategory) ? (sp.cat as ItemCategory) : null,
    placeId: sp.place && UUID_RE.test(sp.place) ? sp.place : null,
    low: sp.low === "1",
    missing: sp.missing === "1",
    noLabel: sp.nolabel === "1",
    q: sp.q?.slice(0, 80) ?? null,
  };

  const org = session as OrgSessionContext;
  const [view, placeLabels] = await Promise.all([loadRegister(org, filter), loadPlaceLabels(org)]);
  const activePlaces = view.places.filter((p) => !p.archived_at);
  const lowCount = view.items.filter((i) => i.belowMinimum).length;

  // Пересчёты, наклейки и выгрузка для Steuerberater — бумаги реестра; смотреть их
  // может и право просмотра (печать наклеек, Verzeichnis, протоколы).
  const menu = [
    { label: t(locale, "invPlaces"), href: "/inventory/places", icon: "map" as AppIconName },
    { label: t(locale, "invCounts"), href: "/inventory/counts", icon: "list" as AppIconName },
    { label: t(locale, "invLblTitle"), href: "/inventory/labels", icon: "grid" as AppIconName },
    { label: t(locale, "invExpTitle"), href: "/inventory/labels#inv-export", icon: "download" as AppIconName },
    ...(canEdit
      ? [
          {
            label: t(locale, importEntry.hintKey ?? "invImportExcel"),
            href: importEntry.href,
            icon: "import" as AppIconName,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t(locale, "toolsInventur")}</h1>
          {!view.isEmpty && (
            <p className="text-sm text-muted-foreground">
              {tFormat(locale, filter.status === "disposed" ? "invCountDisposed" : "invCountItems", {
                n: String(view.total),
              })}
              {view.places.length > 0 &&
                ` · ${tFormat(locale, "invCountPlaces", { n: String(activePlaces.length) })}`}
            </p>
          )}
        </div>
        <SectionMenu items={menu} />
      </div>

      {sp.deleted && (
        <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
          {t(locale, "invDeletedDone")}
        </p>
      )}

      {/* Inventursperre видна сразу: приход, расход и перемещения вещей из снимка заморожены. */}
      {view.openCount && (
        <Link
          prefetch={false}
          href={`/inventory/counts/${view.openCount.id}`}
          className="flex items-start gap-2 rounded-xl bg-warning/10 p-3 text-sm text-warning"
        >
          <AppIcon name="lock" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block">{tFormat(locale, "invOpenCountBanner", { title: view.openCount.title })}</span>
            {/* Номер, кто начал, когда и места: невидимые человеку не называются — «и ещё N». */}
            <span className="mt-0.5 block text-xs break-words opacity-90">
              {[
                tFormat(locale, "invCountNo", { n: String(view.openCount.countNo) }),
                tFormat(locale, "invCountStartedBy", {
                  name: view.openCount.startedByName,
                  date: formatDateTime(view.openCount.startedAt, session.organization.timezone, locale),
                }),
                countScopeText(
                  countScopeSummary(view.openCount.placeIds, placeLabels.rows, placeLabels.labels),
                  (k) => t(locale, k),
                  (k, v) => tFormat(locale, k, v),
                ),
              ].join(" · ")}
            </span>
          </span>
          <AppIcon name="chevron" className="mt-0.5 size-4 shrink-0 -rotate-90" />
        </Link>
      )}

      {view.isEmpty ? (
        <EmptyRegister canEdit={canEdit} locale={locale} importEntry={importEntry} />
      ) : (
        <>
          {canEdit && filter.status !== "disposed" && (
            <Link
              href="/inventory/new"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
            >
              <AppIcon name="plus" className="size-4" />
              {t(locale, "invAddItem")}
            </Link>
          )}

          <RegisterFilters places={activePlaces.map((p) => ({ id: p.id, name: p.name }))} />

          {lowCount > 0 && !filter.low && filter.status !== "disposed" && (
            <Link
              replace
              scroll={false}
              href={`/inventory?low=1`}
              className="block rounded-xl bg-warning/10 px-3 py-2 text-sm font-medium text-warning"
            >
              {tFormat(locale, "invLowBanner", { n: String(lowCount) })}
            </Link>
          )}

          {view.items.length === 0 ? (
            <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
              {view.total === 0 && filter.status === "disposed"
                ? t(locale, "invNoDisposed")
                : t(locale, "invNothingFound")}
            </p>
          ) : (
            <RegisterList items={view.items} locale={locale} />
          )}
        </>
      )}
    </div>
  );
}

/** Пустая фирма: три способа заполнить реестр (спек 6.1, 12 «пусто»). */
function EmptyRegister({
  canEdit,
  locale,
  importEntry,
}: {
  canEdit: boolean;
  locale: ReturnType<typeof resolveLocale>;
  importEntry: ReturnType<typeof inventoryImportEntry>;
}) {
  if (!canEdit) {
    return (
      <div className="rounded-2xl bg-card p-6 text-center shadow-sm">
        <p className="text-sm font-medium">{t(locale, "invEmptyTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "invEmptyViewOnly")}</p>
      </div>
    );
  }
  const ways: { href: string; icon: AppIconName; title: string; desc: string }[] = [
    { href: "/inventory/new", icon: "plus", title: t(locale, "invAddItem"), desc: t(locale, "invEmptyWayManual") },
    {
      href: importEntry.href,
      icon: "import",
      title: t(locale, "invImportExcel"),
      desc: t(locale, importEntry.hintKey ?? "invEmptyWayExcel"),
    },
    { href: "/inventory/counts/new", icon: "list", title: t(locale, "invStartFirstCount"), desc: t(locale, "invEmptyWayCount") },
  ];
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-card p-5 shadow-sm">
        <p className="text-base font-semibold">{t(locale, "invEmptyTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t(locale, "invEmptyIntro")}</p>
      </div>
      {ways.map((w) => (
        <Link
          key={w.href}
          prefetch={false}
          href={w.href}
          className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99]"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
            <AppIcon name={w.icon} className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{w.title}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{w.desc}</span>
          </span>
          <AppIcon name="chevron" className="size-4 -rotate-90 text-muted-foreground" />
        </Link>
      ))}
    </div>
  );
}
