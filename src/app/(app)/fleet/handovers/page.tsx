// «История передач машин» (03.11, владелец: «смотреть все передачи авто, как с
// топливными картами»): подписанные акты выдачи и возврата за период прямо на экране, с
// поиском и итогом — по образцу /cards/handovers. Под итогом — «Скачать за этот период»
// (Excel и PDF, 12.11, просьба аудитора топлива): маршрут /api/fleet/handovers/export с тем
// же правом, что у экрана; строки в «Отчётах» нет. У каждой строки открывается её акт.
//
// Читаем как человек (RLS) — право то же, что у списка парка: «Автопарк» хотя бы на
// просмотр. Строки — те же акты, что в истории карточки машины и сотрудника
// (`handover-history.ts`), только за период и по всему парку локации.
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { isPickScope, pickHref } from "@/lib/auth/scope";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { addDays } from "@/lib/fuel-audit/period";
import { formatDate, intlLocale, todayIn } from "@/lib/i18n/datetime";
import { awayDay } from "@/lib/fleet/driver-away";
import { formatKm } from "@/lib/fleet/key-tiles";
import { loadVehicleHandoverJournal } from "@/lib/fleet/handover-journal-server";
import { handoverReasonBadge, summarizeVehicleHandovers, vehicleHandoverExportHref } from "@/lib/fleet/handover-journal";
import { handoverPeriodHref, parseHandoverPeriod, type HandoverPeriod } from "@/lib/cards/handover-period";
import { HandoverEventsList, type HandoverEventItem } from "@/components/ui/handover-events-list";
import { ReplaceGetForm } from "@/components/ui/replace-get-form";
import { Input, Label } from "@/components/ui/input";
import { DownloadLink } from "@/components/download/download-link";

const BASE = "/fleet/handovers";

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function FleetHandoversPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet")) redirect(homePath(session));
  // Общий режим «Все локации»: журнал работает по одному депо — «Выбери локацию»,
  // как ведомость использования машин.
  if (isPickScope(session)) redirect(pickHref(BASE));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  const today = todayIn(tz);
  const sp = await searchParams;
  const period = parseHandoverPeriod({ p: first(sp.p), from: first(sp.from), to: first(sp.to) }, today);
  // Форма своего отрезка открыта, когда выбран «Свой период» — даже пока дат ещё нет.
  const customOpen = first(sp.p) === "custom";

  const data = await loadVehicleHandoverJournal({
    orgId,
    orgIds: [...new Set([orgId, ...session.depots.map((d) => d.id)])],
    period,
    tz,
  });
  const events = data?.events ?? [];
  const sum = summarizeVehicleHandovers(events);

  // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" });
  const groupOf = (iso: string) =>
    iso === today
      ? t(locale, "fcHoToday")
      : iso === addDays(today, -1)
        ? t(locale, "fcHoYesterday")
        : `${weekday.format(new Date(`${iso}T12:00:00Z`))}, ${awayDay(iso, today, intlLocale(locale))}`;

  // Свежие сверху: человек заходит посмотреть, что было недавно.
  const items: HandoverEventItem[] = [...events].reverse().map((e) => {
    const plate = data?.vehicles.get(e.vehicleId) ?? "—";
    const who = e.employeeId ? (data?.employees.get(e.employeeId) ?? "—") : "";
    // Исправленный пробег (221): акт не меняется, рядом с числом акта — верное.
    const fix = data?.odometerFixes.get(e.id);
    const km =
      fix && fix.correctKm !== null
        ? `${e.odometerKm.toLocaleString(locale)} → ${formatKm(fix.correctKm, locale)}`
        : formatKm(e.odometerKm, locale);
    const author = e.recordedBy ? (data?.authors.get(e.recordedBy) || "—") : "—";
    return {
      key: e.id,
      group: groupOf(e.day),
      kind: e.kind,
      title: t(locale, e.kind === "issued" ? "vhHoIssued" : "vhHoReturned"),
      who,
      card: `${plate} · ${km}`,
      meta: tFormat(locale, "fcHoRecordedBy", { name: author }),
      badge: handoverReasonBadge(e, (k) => t(locale, k)),
      // Акт — когда его снимок сохранён; иначе строка ведёт в карточку машины.
      href: data?.reported.has(e.id) ? `/fleet/${e.vehicleId}/handover-report/${e.id}` : `/fleet/${e.vehicleId}`,
      haystack: [plate, plate.replace(/[\s-]+/g, ""), who, e.note, e.reasonNote].join(" ").toLowerCase(),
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
  const tiles = [
    { label: t(locale, "fcHoIssued"), value: sum.issued, tone: "text-success" },
    { label: t(locale, "fcHoReturned"), value: sum.returned, tone: "text-sky-600 dark:text-sky-400" },
    { label: t(locale, "vhHoVehicles"), value: sum.vehicles, tone: "" },
    { label: t(locale, "vhHoDrivers"), value: sum.drivers, tone: "" },
  ];

  const pill = "rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted";

  return (
    // На ПК — колонка не шире ~770 px по центру, как у истории карт.
    <div className="space-y-3 lg:mx-auto lg:w-full lg:max-w-3xl">
      <div>
        <h1 className="page-title">{t(locale, "vhHoTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "vhHoDesc")}</p>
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
          <DownloadLink href={vehicleHandoverExportHref(period, "xlsx", locale)} className={pill}>
            Excel
          </DownloadLink>
          <DownloadLink href={vehicleHandoverExportHref(period, "pdf", locale)} className={pill}>
            PDF
          </DownloadLink>
        </span>
      </div>

      {!data && (
        <p role="alert" className="rounded-xl bg-warning/10 p-3 text-xs text-warning">
          {t(locale, "vhHoIncomplete")}
        </p>
      )}

      {items.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground shadow-sm">{t(locale, "vhHoEmpty")}</p>
      ) : (
        <HandoverEventsList items={items} searchPlaceholder={t(locale, "vhHoSearch")} nothingFound={t(locale, "nothingFound")} />
      )}
    </div>
  );
}
