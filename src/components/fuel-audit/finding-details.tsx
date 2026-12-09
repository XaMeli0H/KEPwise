"use client";

// «Подробнее» в карточке находки (спек 2026-10-06, B1) и «Указать машину» (B3).
//
// Зачем прямо в карточке, а не переходом. Чтобы понять находку «заправки без привязки»,
// человек открывал заправку, потом карточку карты, потом сотрудника — и терял место в
// списке. Здесь те же ответы одним раскрытием: какие заправки, у кого была карта, на какой
// машине он ездил.
//
// Данные грузятся ТОЛЬКО при раскрытии и один раз: находок в списке сотни, раскрывают две-три.
// После «Указать машину» блок перечитывается — иначе строка осталась бы «без машины».
import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { ProductBadge } from "@/components/fuel-audit/product-badge";
import { overrideNoteText } from "@/lib/fuel-audit/finding-details";
import { assignFindingVehicle, getFindingDetails } from "@/lib/actions/fuel-audit";
import type { FindingDetailsView, HeldVehicleView, PersonView, VehicleView } from "@/lib/fuel-audit/finding-details-server";
import type { TimelineEvent, TimelineFocus } from "@/lib/fuel-audit/finding-timeline";
import type { VehicleStatus } from "@/types/database";
import { Button } from "@/components/ui/button";
import { RecomputeRetry } from "./recompute-retry";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { Input, Label, Select } from "@/components/ui/input";

type State =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "error"; text: string }
  | { kind: "ready"; data: FindingDetailsView };

/** Что привязываем: одну заправку или все строки находки без машины. */
type Scope = { kind: "one"; id: string; at: string } | { kind: "all"; n: number };

export function FindingDetails({
  findingId,
  tz,
  readOnly = false,
  children,
}: {
  findingId: string;
  /** Месяц только на чтение (до начала аудита): «Указать машину» не предлагаем. */
  readOnly?: boolean;
  /** Пояс организации: время заправок показываем в нём, а не в поясе браузера. */
  tz: string;
  /** Кнопки-переходы карточки (машина, журнал карты, заправка) — в одном ряду с «Подробнее». */
  children?: ReactNode;
}) {
  const { t, tError } = useI18n();
  const [state, setState] = useState<State>({ kind: "closed" });
  const [open, setOpen] = useState(false);
  const [pending, run] = useGuardedSubmit();
  const panelId = useId();

  const load = () =>
    run(async () => {
      setState((s) => (s.kind === "ready" ? s : { kind: "loading" }));
      try {
        const r = await getFindingDetails(findingId);
        const data = r.ok && r.data ? (readOnly ? { ...r.data, assign: null, reassign: null } : r.data) : null;
        setState(data ? { kind: "ready", data } : { kind: "error", text: tError(r.error) });
      } catch (e) {
        setState({ kind: "error", text: tError(errorCode(e)) });
      }
    });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && (state.kind === "closed" || state.kind === "error")) load();
  };

  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="px-3 text-xs"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
          {t(open ? "auditDetailsHide" : "auditDetailsShow")}
        </Button>
        {children}
      </div>
      {open && (
        <div id={panelId} className="mt-2 space-y-3 rounded-xl border border-border p-3">
          {state.kind === "loading" || (state.kind === "closed" && pending) ? (
            <p role="status" className="text-xs text-muted-foreground">{t("auditDetailsLoading")}</p>
          ) : state.kind === "error" ? (
            <p role="alert" className="text-xs text-danger">{state.text}</p>
          ) : state.kind === "ready" ? (
            <DetailsBody findingId={findingId} data={state.data} tz={tz} onChanged={load} />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Имя другой локации; у основной без своего имени — «Основная» (как depotLabel). */
function placeName(name: string, t: (key: string) => string): string {
  return name || t("depotHead");
}

function VehicleText({ v }: { v: VehicleView }) {
  const { t, tf } = useI18n();
  return (
    <span>
      {/* Номер по программе не показываем (07.10): кто ездил — видно в строках водителей рядом. */}
      <span className="font-medium">{v.plate}</span>
      {v.location !== null && <span className="text-muted-foreground"> · {tf("auditInLocation", { name: placeName(v.location, t) })}</span>}
    </span>
  );
}

/** Машина держателя и границы закрепления днём в поясе организации. */
function HeldVehicleText({ v, tz }: { v: HeldVehicleView; tz: string }) {
  const { tf, locale } = useI18n();
  return (
    <span>
      <VehicleText v={v} />
      <span className="text-muted-foreground tabular-nums">
        {v.from && ` · ${tf("auditSince", { date: formatDate(v.from, tz, locale) })}`}
        {v.until && ` · ${tf("auditUntil", { date: formatDate(v.until, tz, locale) })}`}
      </span>
    </span>
  );
}

function DetailsBody({
  findingId,
  data,
  tz,
  onChanged,
}: {
  findingId: string;
  data: FindingDetailsView;
  tz: string;
  onChanged: () => void;
}) {
  const { t, tf, locale } = useI18n();
  const [scope, setScope] = useState<Scope | null>(null);
  const canAssign = data.assign !== null;
  const assignable = new Set(data.assign?.ids ?? []);
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const money = (n: number) => formatNumber(n, locale, 2);

  return (
    <>
      <section>
        <h3 className="text-xs font-semibold">{t("fuelTransactionsTitle")}</h3>
        {data.refuels.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">{t("auditDetailsEmpty")}</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {data.refuels.map((r) => (
              <li key={r.id} className={`py-2 text-xs ${r.voided ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {/* Строка ведёт в карточку заправки — тихой ссылкой, а не синей: главное
                        здесь читается, а не нажимается. */}
                    <Link
                      prefetch={false}
                      href={`/fuel/transactions/${r.id}`}
                      className={`block tabular-nums hover:underline ${r.voided ? "line-through" : ""}`}
                    >
                      {formatDateTime(r.occurredAt, tz, locale)}
                    </Link>
                    {r.station && <span className="block truncate text-muted-foreground">{r.station}</span>}
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <span className="block font-semibold">
                      {formatNumber(r.liters, locale, 1)} {t(productUnitKey(r.product))}
                    </span>
                    {r.net !== null ? (
                      <span className="block">{tf("auditAmountNet", { amount: money(r.net) })}</span>
                    ) : r.gross !== null ? (
                      <span className="block">{tf("auditAmountGross", { amount: money(r.gross) })}</span>
                    ) : (
                      <span className="block text-warning">{t("fuelNoPrice")}</span>
                    )}
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ProductBadge product={r.product} label={t(productLabelKey(r.product))} />
                  {/* Вид заправки «без привязки»: спокойные строки видны рядом с настоящими (№625). */}
                  {(r.a9Kind === "journal" || r.a9Kind === "flex") && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                      {t(r.a9Kind === "journal" ? "auditRowKindJournal" : "auditRowKindFlex")}
                    </span>
                  )}
                  {r.vehicle ? (
                    <VehicleText v={r.vehicle} />
                  ) : (
                    <span className="font-medium text-warning">{t("auditNoVehicle")}</span>
                  )}
                  {r.voided && <span className="text-danger">{t("fuelTxVoided")}</span>}
                  {r.overrideNote !== null && (
                    <span className="text-muted-foreground">· {overrideNoteText(r.overrideNote, t)}</span>
                  )}
                  {canAssign && assignable.has(r.id) && scope === null && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setScope({ kind: "one", id: r.id, at: r.occurredAt })}
                      className="min-h-8 px-2.5 py-1 text-xs"
                    >
                      {t("auditAssignVehicle")}
                    </Button>
                  )}
                </div>
                {scope?.kind === "one" && scope.id === r.id && data.assign && (
                  <AssignForm
                    findingId={findingId}
                    scope={scope}
                    tz={tz}
                    vehicles={data.assign.vehicles}
                    onDone={() => {
                      setScope(null);
                      onChanged();
                    }}
                    onCancel={() => setScope(null)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {/* «Для всех» — только когда строк без машины больше одной: иначе это та же кнопка
            у единственной строки, и две одинаковые кнопки рядом сбивают. */}
        {data.assign && data.assign.ids.length > 1 && scope === null && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setScope({ kind: "all", n: data.assign?.ids.length ?? 0 })}
            className="mt-1 px-3 text-xs"
          >
            {tf("auditAssignAll", { n: data.assign.ids.length })}
          </Button>
        )}
        {scope?.kind === "all" && data.assign && (
          <AssignForm
            findingId={findingId}
            scope={scope}
            tz={tz}
            vehicles={data.assign.vehicles}
            onDone={() => {
              setScope(null);
              onChanged();
            }}
            onCancel={() => setScope(null)}
          />
        )}
      </section>

      {data.card && (
        <section>
          <h3 className="text-xs font-semibold">{t("auditHoldersTitle")}</h3>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
            {data.card.number}
            {data.card.location !== null && ` · ${tf("auditInLocation", { name: placeName(data.card.location, t) })}`}
          </p>
          {!data.card.known ? (
            <p className="mt-1 text-xs text-warning">{t("auditCardNotInRegistry")}</p>
          ) : data.holders && data.holders.during.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {data.holders.during.map((p, i) => (
                <PersonLine key={`d-${i}`} p={p} day={day} tz={tz} />
              ))}
            </ul>
          ) : (
            <>
              <p className="mt-1 text-xs text-warning">{t("auditHolderNone")}</p>
              {(data.holders?.before || data.holders?.after) && (
                <ul className="mt-1 space-y-1">
                  {data.holders?.before && <PersonLine p={data.holders.before} day={day} tz={tz} label={t("auditHolderBefore")} />}
                  {data.holders?.after && <PersonLine p={data.holders.after} day={day} tz={tz} label={t("auditHolderAfter")} />}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {data.drivers && (
        <section>
          <h3 className="text-xs font-semibold">{t("auditDriversTitle")}</h3>
          {data.drivers.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">{t("auditDriversNone")}</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {data.drivers.map((d, i) => (
                <li key={i} className="text-xs">
                  <span className="font-medium">{d.name || "—"}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {/* Границы закрепления — моменты, показываем их днём в поясе организации. */}
                    {d.from && ` · ${tf("auditSince", { date: formatDate(d.from, tz, locale) })}`}
                    {d.until && ` · ${tf("auditUntil", { date: formatDate(d.until, tz, locale) })}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data.timeline && <Timeline events={data.timeline} focus={data.timelineFocus} tz={tz} />}
    </>
  );
}

const STATUS_KEY: Record<VehicleStatus, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

const STAGE_KEY: Record<string, string> = {
  new: "repairStageNew",
  in_progress: "repairStageInProgress",
  done: "repairStageDone",
  cancelled: "repairStageCancelled",
};

/**
 * Хронология (задача №6): события по порядку, заправки находки — жирным, пробел в данных —
 * предупреждением. Строки «раньше» — положение на начало: последний статус и акт до окна.
 */
/** Цвет кружка ленты по виду события: красное — причина находки, жёлтое — пробел в данных. */
const TL_LOOK: Record<TimelineEvent["kind"], { badge: string }> = {
  refuel: { badge: "bg-accent/15 text-accent" },
  gap: { badge: "bg-warning text-white" },
  status: { badge: "bg-muted text-foreground" },
  handover: { badge: "bg-accent/15 text-accent" },
  repair: { badge: "bg-muted text-foreground" },
  assigned: { badge: "bg-accent/15 text-accent" },
  released: { badge: "bg-muted text-muted-foreground" },
  cardIssued: { badge: "bg-accent/15 text-accent" },
  cardReturned: { badge: "bg-muted text-muted-foreground" },
  absent: { badge: "bg-muted text-muted-foreground" },
  reading: { badge: "bg-muted text-foreground" },
};

/** «На что смотреть» — одна строка над лентой: свой вопрос у каждого вида нарушения. */
const FOCUS_HINT: Record<TimelineFocus, string> = {
  drivers: "auditTlFocusDrivers",
  workday: "auditTlFocusWorkday",
  offroad: "auditTlFocusOffroad",
  handover: "auditTlFocusHandover",
  odometer: "auditTlFocusOdometer",
  month: "auditTlFocusMonth",
  price: "auditTlFocusPrice",
  all: "auditTimelineHint",
};

/** Значок события: что произошло — видно раньше, чем прочитан текст. */
function tlIcon(e: TimelineEvent): AppIconName {
  switch (e.kind) {
    case "refuel": return "fuel";
    case "gap": return "warn";
    case "status": return "truck";
    case "handover": return e.from && e.to ? "swap" : e.to ? "arrowOut" : "arrowIn";
    case "repair": return e.stage === "done" ? "ok" : "wrench";
    case "assigned": case "released": return "user";
    case "cardIssued": case "cardReturned": return "card";
    case "absent": return "calendar";
    case "reading": return "gauge";
  }
}

function Timeline({ events, focus, tz }: { events: TimelineEvent[] | "failed"; focus: TimelineFocus; tz: string }) {
  const { t, tf, locale } = useI18n();
  const status = (s: VehicleStatus) => t(STATUS_KEY[s]);
  const when = (e: TimelineEvent) => (e.allDay ? formatDate(e.at, tz, locale) : formatDateTime(e.at, tz, locale));

  const text = (e: TimelineEvent): string => {
    switch (e.kind) {
      case "refuel":
        return tf("auditTlRefuel", { amount: `${formatNumber(e.liters, locale, 1)} ${t(productUnitKey(e.product))}`, station: e.station });
      case "status":
        return e.from ? tf("auditTlStatus", { from: status(e.from), to: status(e.to) }) : tf("auditTlStatusSet", { to: status(e.to) });
      case "handover":
        return e.from && e.to ? tf("auditTlPass", { from: e.from, to: e.to })
          : e.to ? tf("auditTlIssue", { to: e.to })
          : tf("auditTlReturn", { from: e.from ?? "—" });
      case "repair": {
        // Что чинили — после основного текста: два ремонта подряд иначе не различить.
        const what = e.title ? ` · ${e.title}` : "";
        if (e.byHandover) return t("auditTlRepairByHandover") + what;
        if (e.stage === "deleted") return t("auditTlRepairDeleted") + what;
        return tf("auditTlRepair", { stage: t(STAGE_KEY[e.stage]) }) + what;
      }
      case "assigned":
        return tf("auditTlAssigned", { name: e.name || "—" });
      case "released":
        return tf("auditTlReleased", { name: e.name || "—" });
      case "cardIssued":
        return tf("auditTlCardIssued", { name: e.name || "—" });
      case "cardReturned":
        return tf("auditTlCardReturned", { name: e.name || "—" });
      case "absent":
        return e.until
          ? tf("auditTlAbsent", { name: e.name || "—", from: formatDate(e.at, tz, locale), to: formatDate(e.until, tz, locale) })
          : tf("auditTlAbsentOpen", { name: e.name || "—", from: formatDate(e.at, tz, locale) });
      case "reading":
        return tf("auditTlReading", { km: formatNumber(e.km, locale, 0) });
      case "gap":
        return e.returnedAt
          ? tf("auditTlGapLater", { since: formatDate(e.since, tz, locale), back: formatDate(e.returnedAt, tz, locale) })
          : tf("auditTlGapOpen", { since: formatDate(e.since, tz, locale) });
    }
  };

  return (
    <section>
      <h3 className="text-xs font-semibold">{t("auditTimelineTitle")}</h3>
      <p className="mt-1 flex items-start gap-1.5 rounded-md bg-muted px-2 py-1.5 text-xs">
        <AppIcon name="eye" className="mt-px size-3.5 shrink-0" strokeWidth={2} />
        <span>{t(FOCUS_HINT[focus])}</span>
      </p>
      {events === "failed" ? (
        <p className="mt-1 text-xs text-warning">{t("auditTlFailed")}</p>
      ) : events.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("auditTlEmpty")}</p>
      ) : (
        <ol className="mt-2">
          {events.map((e, i) => {
            const look = TL_LOOK[e.kind];
            const cause = e.cause;
            const last = i === events.length - 1;
            return (
              <li key={i} className="relative flex gap-2.5 pb-2.5">
                {/* Линия ленты: от кружка вниз к следующему событию. */}
                {!last && <span aria-hidden className="absolute left-3 top-6 bottom-0 w-px bg-border" />}
                <span
                  aria-hidden
                  className={`relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full ${cause ? "bg-danger text-white" : look.badge}`}
                >
                  <AppIcon name={tlIcon(e)} className="size-3.5" strokeWidth={2} />
                </span>
                <div
                  className={
                    cause ? "min-w-0 flex-1 rounded-md border-2 border-danger bg-danger/5 px-2 py-1"
                      : e.kind === "gap" ? "min-w-0 flex-1 rounded-md border border-warning bg-warning/10 px-2 py-1"
                      : `min-w-0 flex-1 pt-0.5 ${e.earlier ? "opacity-70" : ""}`
                  }
                >
                  {cause && <p className="text-[11px] font-semibold uppercase tracking-wide text-danger">{t("auditTlCause")}</p>}
                  {e.kind !== "gap" && (
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {when(e)}
                      {e.earlier && (
                        <span className="ml-1.5 rounded bg-muted px-1 py-px">{t("auditTlEarlier")}</span>
                      )}
                    </p>
                  )}
                  <p className={`text-xs leading-snug ${cause ? "font-semibold" : ""} ${e.kind === "gap" ? "text-warning" : ""}`}>
                    {e.plate && <span className="font-medium">{e.plate} · </span>}
                    {text(e)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function PersonLine({ p, day, tz, label }: { p: PersonView; day: (iso: string) => string; tz: string; label?: string }) {
  const { t, tf } = useI18n();
  // Отрезок держания: с дня выдачи по день следующей записи журнала (возврат или передача).
  const span =
    p.from && p.until ? `${day(p.from)} – ${day(p.until)}`
      : p.from ? tf("auditSince", { date: day(p.from) })
      : p.until ? tf("auditUntil", { date: day(p.until) })
      : "";
  return (
    <li className="text-xs leading-snug">
      {label && <span className="block text-muted-foreground">{label}</span>}
      <span className="font-medium">{p.name || "—"}</span>
      {span && <span className="text-muted-foreground tabular-nums"> · {span}</span>}
      <span className="block">
        {t("vehicle")}:{" "}
        {p.vehicles.length === 0 ? (
          <span className="text-warning">{t("auditNoVehicle")}</span>
        ) : (
          p.vehicles.map((v, i) => (
            <span key={v.id}>
              {i > 0 && ", "}
              <HeldVehicleText v={v} tz={tz} />
            </span>
          ))
        )}
      </span>
    </li>
  );
}

function AssignForm({
  findingId,
  scope,
  tz,
  vehicles,
  onDone,
  onCancel,
}: {
  findingId: string;
  scope: Scope;
  tz: string;
  vehicles: NonNullable<FindingDetailsView["assign"]>["vehicles"];
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [vehicleId, setVehicleId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [pending, run] = useGuardedSubmit();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleId) {
      setError(t("pickVehicleTitle"));
      return;
    }
    run(async () => {
      setError(null);
      setPartial(false);
      try {
        const r = await assignFindingVehicle(findingId, scope.kind === "one" ? [scope.id] : null, vehicleId, note);
        if (!r.ok) {
          setError(tError(r.error));
          // Отказ часто значит, что экран устарел (месяц закрыли, заправки уже привязали).
          router.refresh();
          return;
        }
        // Привязка записана, а нетто пересчитать не удалось — скажем прямо, иначе человек
        // решит, что цена не подставилась вовсе (как на карточке заправки).
        if (r.recomputed === false) setPartial(true);
        router.refresh();
        if (r.recomputed !== false) onDone();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          onCancel();
        }
      }}
      className="mt-2 space-y-2 rounded-xl bg-muted/50 p-3"
    >
      <p className="text-xs font-medium">
        {scope.kind === "one"
          ? tf("auditAssignScopeOne", { date: formatDateTime(scope.at, tz, locale) })
          : tf("auditAssignScopeAll", { n: scope.n })}
      </p>
      <div>
        <Label htmlFor={`${uid}-vehicle`}>{t("vehicle")}</Label>
        <Select id={`${uid}-vehicle`} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} autoFocus required>
          <option value="">{t("pickVehicleTitle")}</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.plate_number}
              {v.location ? ` · ${v.location}` : ""}
              {/* Ушла в архив после даты заправки (230): выбрать можно, но видно, что она не в парке. */}
              {v.is_archived ? ` · ${t("archivedLabel")}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${uid}-note`}>{t("note")}</Label>
        {/* Заметка необязательна (решение прогулки 4): без неё в журнал пишется «Указано в
            аудите» — на языке того, кто потом откроет заправку. */}
        <Input
          id={`${uid}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          placeholder={t("auditAssignNoteHint")}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {partial && <RecomputeRetry className="text-xs" />}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending} className="shrink-0 px-3 text-xs">
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
          {t("auditAssignVehicle")}
        </Button>
      </div>
    </form>
  );
}
