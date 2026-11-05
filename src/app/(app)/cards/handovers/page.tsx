// «Передачи карт» (05.10, владелец: «через отчёты неудобно — человек должен зайти и
// глянуть»): выдачи, возвраты и переносы топливных карт за период прямо на экране, с
// поиском, итогом и выгрузкой того же периода в Excel/PDF.
//
// Строки — те же, что в файле: один загрузчик (handover-report-server.ts) и одни события
// (handover-report.ts). Читаем как человек (RLS) — право то же, что у реестра карт:
// «Топливо» хотя бы на просмотр. Выгрузка в «Отчётах» остаётся для права «Отчёты».
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { addDays } from "@/lib/fuel-audit/period";
import { formatDate, intlLocale, todayIn } from "@/lib/i18n/datetime";
import { handoverOrgIds, loadCardHandoverData } from "@/lib/cards/handover-report-server";
import { awayDay } from "@/lib/fleet/driver-away";
import { collectHandoverEvents, summarizeHandoverEvents, type HandoverEvent } from "@/lib/cards/handover-report";
import { handoverExportHref, handoverPeriodHref, parseHandoverPeriod, type HandoverPeriod } from "@/lib/cards/handover-period";
import { HandoverEventsList, type HandoverEventItem } from "@/components/ui/handover-events-list";
import { ReplaceGetForm } from "@/components/ui/replace-get-form";
import { Input, Label } from "@/components/ui/input";
import { SectionMenu } from "@/components/ui/section-menu";
import { DownloadLink } from "@/components/download/download-link";

const BASE = "/cards/handovers";

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function CardHandoversPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  const today = todayIn(tz);
  const sp = await searchParams;
  const period = parseHandoverPeriod({ p: first(sp.p), from: first(sp.from), to: first(sp.to) }, today);
  // Форма своего отрезка открыта, когда выбран «Свой период» — даже пока дат ещё нет.
  const customOpen = first(sp.p) === "custom";

  // Вся фирма (05.11): журналы всех депо с правом «Топливо» — те же, что у выгрузки.
  const orgIds = handoverOrgIds(session, orgId);
  const data = await loadCardHandoverData({ session, db: await createClient(), reader: "user", orgId, orgIds, period, tz });
  const events = data ? collectHandoverEvents(data.handovers, data.moves) : [];
  const sum = summarizeHandoverEvents(events);

  // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" });
  const groupOf = (iso: string) =>
    iso === today
      ? t(locale, "fcHoToday")
      : iso === addDays(today, -1)
        ? t(locale, "fcHoYesterday")
        : `${weekday.format(new Date(`${iso}T12:00:00Z`))}, ${awayDay(iso, today, intlLocale(locale))}`;
  const place = (name: string) => name || t(locale, "depotHead");
  const author = (e: HandoverEvent) => {
    if (e.system) return t(locale, "cardHandoverBySystem");
    const a = e.recordedBy ? data?.authors.get(e.recordedBy) : undefined;
    return a?.support ? t(locale, "authorKepwiseSupport") : a?.name || "—";
  };

  // Свежие сверху: человек заходит посмотреть, что было недавно.
  const items: HandoverEventItem[] = [...events].reverse().map((e) => {
    const card = data?.cards.get(e.cardId);
    const cardLine = card
      ? [`${card.provider} ···· ${card.card_number.replace(/\s+/g, "").slice(-4)}`, card.label].filter(Boolean).join(" · ")
      : "—";
    const who = e.employeeId ? (data?.employees.get(e.employeeId) ?? "—") : "";
    const title =
      e.kind === "move"
        ? tFormat(locale, "fcEvMoved", { from: place(e.fromName), to: place(e.toName) })
        : t(locale, e.kind === "issued" ? "fcEvIssued" : "fcEvReturned");
    return {
      key: `${e.kind}:${e.id}`,
      group: groupOf(e.day),
      kind: e.kind,
      title,
      who,
      card: cardLine,
      meta: tFormat(locale, "fcHoRecordedBy", { name: author(e) }),
      badge: e.replace ? t(locale, "fcRptReplace") : undefined,
      voided: e.voidReason !== null ? tFormat(locale, "fcEvVoided", { reason: e.voidReason }) : undefined,
      // Карточка открывается для карты любой локации вида (05.11); уехавшей из вида — нет, вела бы в 404.
      href: card && orgIds.includes(card.organizationId) ? `/cards/registry/${e.cardId}` : undefined,
      haystack: [card?.card_number, card?.card_number.replace(/\s+/g, ""), card?.label, card?.provider, who].join(" ").toLowerCase(),
    };
  });

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;
  const presets: { key: HandoverPeriod["preset"]; label: string; href: string }[] = [
    { key: "this", label: t(locale, "fcHoThisMonth"), href: BASE },
    { key: "prev", label: t(locale, "fcHoPrevMonth"), href: `${BASE}?p=prev` },
    { key: "custom", label: t(locale, "fcHoCustom"), href: handoverPeriodHref(BASE, { ...period, preset: "custom" }) },
  ];
  const activePreset = customOpen ? "custom" : period.preset;
  // Итог одной карточкой в четыре колонки, цвет — у числа, как у значков строк ниже:
  // отдельные плитки с точкой на телефоне обрезали «Возвращено».
  const tiles = [
    { label: t(locale, "fcHoIssued"), value: sum.issued, tone: "text-success" },
    { label: t(locale, "fcHoReturned"), value: sum.returned, tone: "text-sky-600 dark:text-sky-400" },
    { label: t(locale, "fcHoMoved"), value: sum.moved, tone: "text-muted-foreground" },
    { label: t(locale, "fcHoCards"), value: sum.cards, tone: "" },
  ];
  const pill = "rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted";

  return (
    // На ПК — колонка не шире ~770 px по центру, как обзоры разделов: строки журнала на всю
    // ширину экрана читались бы с другого конца комнаты.
    <div className="space-y-3 lg:mx-auto lg:w-full lg:max-w-3xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "fcHoTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "fcHoDesc")}</p>
        </div>
        <SectionMenu items={[{ label: t(locale, "listPdf"), href: "/api/lists/cards", icon: "download" }]} />
      </div>

      {/* Период: чипы меняют адрес без записи в историю — «назад» ведёт с экрана, а не по фильтрам. */}
      <div className="space-y-2">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {presets.map((p) => (
            <Link replace key={p.key} href={p.href} scroll={false} className={chip(activePreset === p.key)}>
              {p.label}
            </Link>
          ))}
        </div>
        {customOpen && (
          <ReplaceGetForm action={BASE} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <input type="hidden" name="p" value="custom" />
            <div className="min-w-0">
              <Label htmlFor="ho-from">{t(locale, "rptDateFrom")}</Label>
              <Input id="ho-from" name="from" type="date" defaultValue={period.from} required range={{ with: "to", role: "start" }} />
            </div>
            <div className="min-w-0">
              <Label htmlFor="ho-to">{t(locale, "rptDateTo")}</Label>
              <Input id="ho-to" name="to" type="date" defaultValue={period.to} required range={{ with: "from", role: "end" }} />
            </div>
            <button type="submit" className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground">
              {t(locale, "fcHoShow")}
            </button>
          </ReplaceGetForm>
        )}
        <p className="px-1 text-xs tabular-nums text-muted-foreground">
          {day(period.from)} – {day(period.to)}
        </p>
      </div>

      {/* Итог периода — без отменённых записей, как в файле. */}
      <div className="grid grid-cols-4 divide-x divide-border/60 rounded-2xl bg-card py-3 shadow-sm">
        {tiles.map((x) => (
          <div key={x.label} className="min-w-0 px-1 text-center">
            <p className={`text-xl font-bold tabular-nums ${x.tone}`}>{x.value}</p>
            <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{x.label}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span className="text-xs text-muted-foreground">{t(locale, "fcHoDownload")}</span>
        <span className="flex gap-2">
          <DownloadLink href={handoverExportHref(period, "xlsx", locale)} className={pill}>
            Excel
          </DownloadLink>
          <DownloadLink href={handoverExportHref(period, "pdf", locale)} className={pill}>
            PDF
          </DownloadLink>
        </span>
      </div>

      {!data && (
        <p role="alert" className="rounded-xl bg-warning/10 p-3 text-xs text-warning">
          {t(locale, "fcHistoryIncomplete")}
        </p>
      )}

      {items.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">{t(locale, "fcRptEmpty")}</p>
      ) : (
        <HandoverEventsList items={items} searchPlaceholder={t(locale, "fcHoSearch")} nothingFound={t(locale, "nothingFound")} />
      )}
      {/* Сноской под списком: переносы в чужие читателю локации RLS не отдаёт (QA 05.10, R4). */}
      {data?.movesPartial && <p className="px-1 text-[11px] text-muted-foreground">{t(locale, "fcRptMovesPartial")}</p>}
    </div>
  );
}
