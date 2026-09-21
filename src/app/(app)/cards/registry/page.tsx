// Реестр топливных карт: счётчик в шапке, фильтры (перерасход / истекают /
// блок) и карточки с полосой «факт против нормы».
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getCards } from "@/lib/cards/query";
import { needsAttention, overspendPct } from "@/lib/cards/logic";
import { CardForm } from "@/components/cards/card-form";
import { FocusScreen } from "@/components/ui/focus-screen";
import { CardLine } from "@/components/cards/card-line";
import { CardHandoverMenu } from "@/components/cards/card-handover-menu";
import { FleetSearchList } from "@/components/fleet/fleet-search-list";
import { MonthSwitcher } from "@/components/cards/month-switcher";
import { formatNumber, todayIn } from "@/lib/i18n/datetime";
import { FC_HEALTH_KEY } from "@/lib/cards/labels";

type Filter = "all" | "overspend" | "expiring" | "blocked";

export default async function CardsRegistryPage({
  searchParams,
}: {
  // `new` — вход с предпросмотра выписки: `?new=1&number=…&label=…` (номер и метку
  // подставляет сама форма, читая адрес). `add` — кнопка «Добавить карту» в реестре.
  searchParams: Promise<{ f?: string; m?: string; add?: string; new?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect("/cards");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fuel");
  const today = todayIn(session.organization.timezone);

  const sp = await searchParams;
  const filter: Filter =
    sp.f === "overspend" || sp.f === "expiring" || sp.f === "blocked" ? sp.f : "all";
  // Месяц из адреса — только строгий «YYYY-MM», иначе текущий.
  const requested = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m : undefined;

  const { cards, months, month } = await getCards(session.organization.id, today, requested);
  const attention = cards.filter((c) => needsAttention(c.health)).length;
  const isOver = (c: (typeof cards)[number]) => {
    const pct = overspendPct(c.actualConsumption, c.consumption_norm);
    return pct != null && pct > 0;
  };

  const visible = cards.filter((c) => {
    if (filter === "overspend") return isOver(c);
    if (filter === "expiring") return c.health === "expiring" || c.health === "expired";
    if (filter === "blocked") return c.status === "blocked" || c.status === "lost";
    return c.status !== "archived";
  });

  const chip = (active: boolean) =>
    `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;
  // Месяц переживает смену фильтра — иначе выбор сбрасывался бы на каждый чип.
  const href = (f: Filter) =>
    `/cards/registry?${new URLSearchParams(f === "all" ? { m: month } : { f, m: month })}`;
  // Литры и кВт·ч не складываем: сумма по реестру — только жидкое топливо,
  // электро отдельной строкой.
  const monthLiters = visible.filter((c) => c.fuel_type !== "electric").reduce((sum, c) => sum + c.spentInMonth, 0);
  const monthKwh = visible.filter((c) => c.fuel_type === "electric").reduce((sum, c) => sum + c.spentInMonth, 0);

  // Новая карта — отдельным экраном: реестр остаётся на своей странице, а после
  // сохранения форма возвращает к нему, где карта уже в списке.
  if (canEdit && (sp.add || sp.new)) {
    return (
      <FocusScreen title={t(locale, "fcAdd")}>
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <CardForm returnTo="/cards/registry" />
        </div>
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "fcTitle")}</h1>
        <p className="text-sm text-muted-foreground">
          {tFormat(locale, "fcCardsCount", { count: String(cards.length) })}
          {attention > 0 && ` · ${tFormat(locale, "fcNeedAttention", { count: String(attention) })}`}
        </p>
      </div>

      {/* Действия сверху, в ряд: передача карт (меню как у машин) и синяя
          «Добавить карту». Внизу списка кнопки больше нет — неудобно. */}
      {canEdit && (
        <div className="grid grid-cols-2 gap-2">
          <CardHandoverMenu />
          <Link
            href="/cards/registry?add=1"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-3 text-center text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
          >
            ＋ {t(locale, "fcAdd")}
          </Link>
        </div>
      )}

      <MonthSwitcher months={months} current={month} filter={filter} locale={locale} />

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <Link replace href={href("all")} className={chip(filter === "all")}>
          {t(locale, "all")}
        </Link>
        <Link replace href={href("overspend")} className={chip(filter === "overspend")}>
          {t(locale, "fcFilterOverspend")}
        </Link>
        <Link replace href={href("expiring")} className={chip(filter === "expiring")}>
          {t(locale, "fcFilterExpiring")}
        </Link>
        <Link replace href={href("blocked")} className={chip(filter === "blocked")}>
          {t(locale, "fcFilterBlocked")}
        </Link>
      </div>

      {(monthLiters > 0 || monthKwh > 0) && (
        <p className="text-xs text-muted-foreground">
          {monthLiters > 0 && tFormat(locale, "fcMonthTotal", { liters: formatNumber(monthLiters, locale, 0) })}
          {monthLiters > 0 && monthKwh > 0 && " · "}
          {monthKwh > 0 && tFormat(locale, "fcMonthTotalKwh", { kwh: formatNumber(monthKwh, locale, 0) })}
        </p>
      )}

      <FleetSearchList
        cards={visible.map((c) => ({
          key: c.id,
          // Ищем по номеру, провайдеру, водителю, госномеру и статусу — как в парке.
          haystack: [
            c.card_number,
            c.provider,
            c.holderName ?? "",
            c.plateNumber ?? "",
            t(locale, FC_HEALTH_KEY[c.health]),
          ]
            .join(" ")
            .toLowerCase(),
          node: <CardLine card={c} locale={locale} today={today} />,
        }))}
        placeholder={t(locale, "search")}
        // «Карт пока нет» — только без фильтра: под чипом список пуст по другой
        // причине. Значение по умолчанию — "all", поэтому сравниваем явно.
        empty={filter === "all" ? t(locale, "fcNoCards") : t(locale, "fcNoCardsForFilter")}
        noResults={t(locale, "nothingFound")}
      />

      <p className="rounded-2xl border border-dashed border-border p-4 text-xs text-muted-foreground">
        {t(locale, "fcPinHint")}
      </p>
    </div>
  );
}
