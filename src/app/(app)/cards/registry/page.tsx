// Реестр топливных карт: счётчик в шапке, фильтры (перерасход / истекают /
// блок) и карточки с полосой «факт против нормы».
import Link from "next/link";
import { parseMonthKey } from "@/lib/fuel-audit/month-actions";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getCards } from "@/lib/cards/query";
import { needsAttention } from "@/lib/cards/logic";
import { CardForm } from "@/components/cards/card-form";
import { SectionMenu } from "@/components/ui/section-menu";
import { AppIcon } from "@/components/ui/app-icon";
import { FocusScreen } from "@/components/ui/focus-screen";
import { CardLine } from "@/components/cards/card-line";
import { CardHandoverMenu } from "@/components/cards/card-handover-menu";
import { FleetSearchList } from "@/components/fleet/fleet-search-list";
import { MonthSwitcher } from "@/components/cards/month-switcher";
import { formatNumber, todayIn } from "@/lib/i18n/datetime";
import { FC_HEALTH_KEY } from "@/lib/cards/labels";
import { monthLabel } from "@/lib/fuel-audit/month-text";
import { canEditAnyCards, cardReadOrgIds, cardWriteOrgIds, cardsCompanyWide } from "@/lib/cards/scope-server";
import { depotLabel } from "@/lib/auth/active-org";
import { scopeGaps } from "@/lib/auth/scope";

type Filter = "all" | "overspend" | "expiring" | "blocked" | "archived";

export default async function CardsRegistryPage({
  searchParams,
}: {
  // `new` — вход с предпросмотра выписки: `?new=1&number=…&label=…` (номер и метку
  // подставляет сама форма, читая адрес). `add` — кнопка «Добавить карту» в реестре.
  // `moved` (+ `labelDropped` / `labelRestored` / `labelKept`) — возврат после переноса карты в
  // другую локацию (198): карточки здесь больше нет, итог и судьбу метки говорит плашка.
  searchParams: Promise<{
    f?: string; m?: string; add?: string; new?: string;
    moved?: string; labelDropped?: string; labelRestored?: string; labelKept?: string;
  }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // Вся фирма (05.11): в «Hauptstandort» — карты всех депо с правом «Топливо»; править можно,
  // если право «изменять» есть хоть в одной (дальше действие сверит локацию карты).
  const canEdit = canEditModule(session, "fuel") || canEditAnyCards(session);
  const activeId = session.organization.id;
  const orgIds = [activeId, ...cardReadOrgIds(session).filter((id) => id !== activeId)];
  const companyWide = cardsCompanyWide(session);
  const headLabel = t(locale, "depotHead");
  const placeName = new Map(session.depots.map((d) => [d.id, depotLabel(d, headLabel)]));
  // Подпись локации — только у карт не активной (головной) локации: «своё» не подписываем.
  const placeOf = (orgId: string) => (companyWide && orgId !== activeId ? (placeName.get(orgId) ?? null) : null);
  const gaps = scopeGaps(session, "fuel");
  const today = todayIn(session.organization.timezone);

  const sp = await searchParams;
  const filter: Filter =
    sp.f === "overspend" || sp.f === "expiring" || sp.f === "blocked" || sp.f === "archived" ? sp.f : "all";
  // Месяц из адреса — только настоящий «ГГГГ-ММ» («2026-13» и «2026-00» — нет), иначе текущий.
  const requested = parseMonthKey(sp.m) ?? undefined;

  const { cards, months, month, consumptionMonth } = await getCards(orgIds, today, requested, session.organization.timezone);
  // Расход текущего месяца считается за прошлый (завершённый): подписываем его в строке карты.
  const consumptionNote = consumptionMonth !== month ? tFormat(locale, "fcConsumptionFor", { month: monthLabel(consumptionMonth, locale) }) : null;
  const attention = cards.filter((c) => needsAttention(c.health)).length;
  // Счётчик в шапке — без архивных: «Все» их не показывает, и число расходилось со списком.
  const liveCount = cards.filter((c) => c.status !== "archived").length;
  const archivedCount = cards.length - liveCount;

  const visible = cards.filter((c) => {
    // Перерасход — тем же порогом, что правило нормы в аудите (решение 32).
    if (filter === "overspend") return c.overspend && c.status !== "archived";
    if (filter === "expiring") return c.health === "expiring" || c.health === "expired";
    if (filter === "blocked") return c.status === "blocked" || c.status === "lost";
    // Архивные — своим чипом (ночной аудит 27.09): без него архивную карту было не
    // найти, и «Вернуть в работу» в её карточке был недостижим.
    if (filter === "archived") return c.status === "archived";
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
  // AdBlue — не топливо (решение 1): мочевину в литры дизеля не складываем.
  const monthLiters = visible
    .filter((c) => c.fuel_type !== "electric" && c.fuel_type !== "adblue")
    .reduce((sum, c) => sum + c.spentInMonth, 0);
  const monthKwh = visible.filter((c) => c.fuel_type === "electric").reduce((sum, c) => sum + c.spentInMonth, 0);

  // Новая карта — отдельным экраном: реестр остаётся на своей странице, а после
  // сохранения форма возвращает к нему, где карта уже в списке.
  if (canEdit && (sp.add || sp.new)) {
    return (
      <FocusScreen title={t(locale, "fcAdd")}>
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <CardForm
            returnTo="/cards/registry"
            places={(companyWide ? cardWriteOrgIds(session) : []).map((id) => ({ id, label: placeName.get(id) ?? "" }))}
          />
        </div>
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "fcTitle")}</h1>
          <p className="text-sm text-muted-foreground">
            {tFormat(locale, "fcCardsCount", { count: String(liveCount) })}
            {attention > 0 && ` · ${tFormat(locale, "fcNeedAttention", { count: String(attention) })}`}
          </p>
        </div>
        {/* «Реестр карт в PDF» жил на упразднённом хабе /cards — теперь в меню вкладки. */}
        <SectionMenu items={[{ label: t(locale, "listPdf"), href: "/api/lists/cards", icon: "download" }]} />
      </div>

      {/* Итог переноса карты (QA 28.09, U4): метку перенос не снимает и не возвращает молча.
          Текст из адреса — только имя локации и метка, обрезанные; вставляются как текст. */}
      {sp.moved && (
        <div className="space-y-1 rounded-xl bg-success/10 p-3 text-sm" role="status">
          <p>{tFormat(locale, "fcMoveDone", { to: sp.moved.slice(0, 80) })}</p>
          {sp.labelDropped && (
            <p className="text-warning">
              {tFormat(locale, "fcMoveLabelDropped", { label: sp.labelDropped.slice(0, 40), to: sp.moved.slice(0, 80) })}
            </p>
          )}
          {sp.labelRestored && (
            <p>{tFormat(locale, "fcMoveLabelRestored", { label: sp.labelRestored.slice(0, 40) })}</p>
          )}
          {sp.labelKept && (
            <p className="text-warning">
              {tFormat(locale, "fcMoveLabelNotRestored", { label: sp.labelKept.slice(0, 40), to: sp.moved.slice(0, 80) })}
            </p>
          )}
        </div>
      )}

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

      {/* История выдач и возвратов — всем, кто видит реестр, а не только с правом правки
          (спек 2026-10-11, § 4.1: «Карты: реестр; передачи — кнопкой внутри»). Раньше на экран
          вела одна ссылка из шага «Привязка» месяца, и та под условием. */}
      <Link
        href="/cards/handovers"
        className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-card px-3 text-sm font-medium shadow-sm transition-transform duration-100 active:scale-[0.98]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AppIcon name="card" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{t(locale, "fcHoTitle")}</span>
        </span>
        <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
      </Link>

      {/* Депо без права «Топливо» выпали из реестра — говорим об этом, а не молчим (05.11). */}
      {gaps.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {tFormat(locale, "fcPlaceGaps", { names: gaps.map((d) => depotLabel(d, headLabel)).join(", ") })}
        </p>
      )}

      <MonthSwitcher months={months} current={month} filter={filter} locale={locale} />

      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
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
        {(archivedCount > 0 || filter === "archived") && (
          <Link replace href={href("archived")} className={chip(filter === "archived")}>
            {t(locale, "fcFilterArchived")} · {archivedCount}
          </Link>
        )}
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
            // Метка «KURIER N» и локация: в «Hauptstandort» две «KURIER 2» из разных депо — норма.
            c.label ?? "",
            placeOf(c.organization_id) ?? "",
            t(locale, FC_HEALTH_KEY[c.health]),
          ]
            .join(" ")
            .toLowerCase(),
          node: <CardLine card={c} locale={locale} today={today} consumptionNote={consumptionNote} place={placeOf(c.organization_id)} />,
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
