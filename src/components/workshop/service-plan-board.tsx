"use client";

// Экран регламента (143): список пунктов по моделям + заполнение точек отсчёта.
//
// Правила экрана, все из прогулки и прогонов:
//  • охват виден числом («подходит 12 из 20», «Sprinter 316 — 6 машин мимо»,
//    «без года выпуска: 2»): «регламент заведён» и «регламент работает» — разные
//    вещи, а выглядят одинаково, если не показать;
//  • точка отсчёта сохраняется ПО СТРОКЕ: на телефоне одна отправка в конце
//    означает потерю шестидесяти введённых чисел;
//  • пункт исправляется на месте, а смена интервала показывает итог ДО
//    сохранения (спек § 8); удаление — архив с возвратом;
//  • без права записи экран только показывает (B3): отказ на уходе с поля
//    человек не увидел бы.
import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  saveServicePlanItem,
  setServicePlanItemArchived,
  setServicePoint,
  setServicePointSkipped,
} from "@/lib/actions/service-plan";
import {
  coverage,
  dueFor,
  itemAppliesTo,
  planKey,
  severityCounts,
  withoutStartingPoint,
  type VehicleLite,
} from "@/lib/workshop/service-plan";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { effectiveCurrent, pointSave, showTrackerButton } from "@/lib/workshop/point-field";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber, formatTime } from "@/lib/i18n/datetime";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import type { ServicePlanIcon, ServicePlanItem, VehicleServicePoint } from "@/types/database";

// Значок с подписью: по одной картинке человек не угадает, что такое «свеча»
// против «фильтра», а список коротких слов читается быстрее, чем восемь иконок.
const ICONS: { key: ServicePlanIcon; labelKey: string }[] = [
  { key: "belt", labelKey: "iconBelt" },
  { key: "oil", labelKey: "iconOil" },
  { key: "filter", labelKey: "iconFilter" },
  { key: "brake", labelKey: "iconBrake" },
  { key: "tire", labelKey: "iconTire" },
  { key: "coolant", labelKey: "iconCoolant" },
  { key: "spark", labelKey: "iconSpark" },
  { key: "wrench", labelKey: "iconWrench" },
];
const inputCls = "min-h-10 rounded-xl border border-border bg-card px-3 text-sm";

type Vehicle = VehicleLite & {
  fleet_number: string;
  /** Номер парка и депо (255) — мелко под госномером. */
  sub_label?: string;
  /** Показание трекера машины (только когда оно есть). */
  prefill?: OdometerPrefill;
};
type T = (key: string) => string;
type ActionResult = { ok: boolean; error?: string };

/** Поколение словами: «2013–2018», «2019+», «до 2018»; пусто — все годы. */
function yearsLabel(item: Pick<ServicePlanItem, "year_from" | "year_to">, t: T): string {
  const { year_from: from, year_to: to } = item;
  if (from == null && to == null) return "";
  if (from != null && to != null) return ` ${from}–${to}`;
  return from != null ? ` ${from}+` : ` ${t("servicePlanYearsUntil").replace("{year}", String(to))}`;
}

function intervalLabel(item: Pick<ServicePlanItem, "interval_km" | "interval_months">, t: T, locale: string): string {
  return (
    `${item.interval_km.toLocaleString(locale)} ${t("km")}` +
    (item.interval_months ? ` / ${t("servicePlanMonthsShort").replace("{n}", String(item.interval_months))}` : "")
  );
}

/**
 * Вызов действия с разбором ответа. Экшены регламента возвращают `{ ok, error }`,
 * но сеть или сессия могут и бросить — без `catch` это был бы тихий отказ.
 */
function useRunAction() {
  const { tError } = useI18n();
  return async (fn: () => Promise<ActionResult>): Promise<boolean> => {
    try {
      const r = await fn();
      if (!r.ok) {
        alert(tError(r.error));
        return false;
      }
      return true;
    } catch (e) {
      alert(tError(errorCode(e)));
      return false;
    }
  };
}

export function ServicePlanBoard({
  items,
  vehicles,
  points,
  today,
  locale,
  timezone,
  canEdit,
  canOpenFleet = false,
}: {
  items: ServicePlanItem[];
  vehicles: Vehicle[];
  points: VehicleServicePoint[];
  /** Сегодня в поясе фирмы, с сервера: UTC ночью по Берлину — это вчера. */
  today: string;
  locale: string;
  /** Часовой пояс фирмы — для времени показания трекера. */
  timezone?: string | null;
  /** Право записи на мастерскую. Без него — только просмотр. */
  canEdit: boolean;
  /** Человеку открыт «Автопарк»: пустой список марок может вести туда ссылкой. */
  canOpenFleet?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const run = useRunAction();
  const { confirm, dialog } = useConfirm();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [pending, start] = useTransition();

  const live = items.filter((i) => !i.archived_at);
  const archived = items.filter((i) => i.archived_at);
  const pointOf = useMemo(() => {
    const m = new Map<string, VehicleServicePoint>();
    for (const p of points) m.set(`${p.vehicle_id}:${p.item_id}`, p);
    return m;
  }, [points]);

  return (
    <div className="space-y-3">
      {live.length === 0 && !adding && (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">
          {t("servicePlanEmpty")}
        </p>
      )}

      {live.map((item) => {
        if (editingId === item.id) {
          return (
            <ItemForm
              key={item.id}
              initial={item}
              vehicles={vehicles}
              points={points}
              today={today}
              onDone={() => { setEditingId(null); router.refresh(); }}
              onCancel={() => setEditingId(null)}
              canOpenFleet={canOpenFleet}
            />
          );
        }
        const c = coverage(item, vehicles);
        const missing = withoutStartingPoint(item, vehicles, points);
        const mine = vehicles.filter((v) => itemAppliesTo(item, v));
        return (
          <section key={item.id} className="rounded-2xl bg-card p-4 shadow-sm">
            <div className="flex items-start gap-3">
              <AppIcon name={item.icon as AppIconName} className="mt-0.5 size-5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.title}</p>
                <p className="text-xs text-muted-foreground">
                  {item.make} {item.model}
                  {yearsLabel(item, t)}
                  {" · "}
                  {intervalLabel(item, t, locale)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("servicePlanCoverage")
                    .replace("{n}", String(c.matched))
                    .replace("{total}", String(c.sameMake))}
                  {missing > 0 && (
                    <span className="ml-2 text-warning">
                      {t("servicePlanNoStart").replace("{n}", String(missing))}
                    </span>
                  )}
                </p>
                {c.withoutYear > 0 && (
                  <p className="mt-1 text-xs text-warning">
                    {t("servicePlanNoYear").replace("{n}", String(c.withoutYear))}
                  </p>
                )}
                {c.otherSpellings.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("servicePlanOtherSpelling")}:{" "}
                    {c.otherSpellings.map((o) => `${o.model} — ${o.count}`).join(", ")}
                  </p>
                )}
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => { setEditingId(item.id); setAdding(false); }}
                  aria-label={t("edit")}
                  className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-xs"
                >
                  <AppIcon name="pencil" className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpenItem(openItem === item.id ? null : item.id)}
                className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs"
              >
                {openItem === item.id ? "▴" : "▾"}
              </button>
            </div>

            {openItem === item.id && (
              <div className="mt-3 space-y-1.5 border-t border-border pt-3">
                {mine.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("servicePlanNotSet")}</p>
                ) : (
                  // Сначала незаполненные: их и надо закрыть.
                  [...mine]
                    .sort((a, b) => {
                      const pa = pointOf.get(`${a.id}:${item.id}`);
                      const pb = pointOf.get(`${b.id}:${item.id}`);
                      const ra = pa?.skipped_at ? 2 : pa?.last_done_odometer != null ? 1 : 0;
                      const rb = pb?.skipped_at ? 2 : pb?.last_done_odometer != null ? 1 : 0;
                      return ra - rb || a.fleet_number.localeCompare(b.fleet_number);
                    })
                    .map((v) => (
                      <PointRow
                        key={v.id}
                        item={item}
                        vehicle={v}
                        point={pointOf.get(`${v.id}:${item.id}`) ?? null}
                        today={today}
                        locale={locale}
                        timezone={timezone}
                        canEdit={canEdit}
                        confirm={confirm}
                      />
                    ))
                )}
                {canEdit && (
                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={async () => {
                        // Архив, не удаление: точки отсчёта парка остаются при
                        // пункте, и возврат из архива отдаёт их обратно (E3).
                        if (!(await confirm(t("servicePlanArchiveConfirm")))) return;
                        start(async () => {
                          if (await run(() => setServicePlanItemArchived(item.id, true))) router.refresh();
                        });
                      }}
                      className="rounded-lg px-2 py-1 text-xs text-danger hover:underline disabled:opacity-50"
                    >
                      <AppIcon name="archive" className="inline size-3.5 -translate-y-px" /> {t("servicePlanArchive")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}

      {canEdit &&
        (adding ? (
          <ItemForm
            vehicles={vehicles}
            points={points}
            today={today}
            onDone={() => { setAdding(false); router.refresh(); }}
            onCancel={() => setAdding(false)}
            canOpenFleet={canOpenFleet}
          />
        ) : (
          <button
            type="button"
            onClick={() => { setAdding(true); setEditingId(null); }}
            className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
          >
            ＋ {t("servicePlanAdd")}
          </button>
        ))}

      {archived.length > 0 && (
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowArchived((s) => !s)}
            className="text-xs text-muted-foreground hover:underline"
          >
            {t("showArchived")} · {archived.length} {showArchived ? "▴" : "▾"}
          </button>
          {showArchived && (
            <ul className="mt-2 space-y-1.5">
              {archived.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm"
                >
                  <AppIcon name={item.icon as AppIconName} className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{item.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {item.make} {item.model}
                      {yearsLabel(item, t)} · {intervalLabel(item, t, locale)}
                    </span>
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          if (await run(() => setServicePlanItemArchived(item.id, false))) router.refresh();
                        })
                      }
                      className="rounded-lg border border-border px-2.5 py-1 text-xs disabled:opacity-50"
                    >
                      {t("restoreEmployee")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}

/** Одна машина в пункте: пробег последней замены, сохранение по строке. */
function PointRow({
  item,
  vehicle,
  point,
  today,
  locale,
  timezone,
  canEdit,
  confirm,
}: {
  item: ServicePlanItem;
  vehicle: Vehicle;
  point: VehicleServicePoint | null;
  today: string;
  locale: string;
  timezone?: string | null;
  canEdit: boolean;
  confirm: (message: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const run = useRunAction();
  const stored = point?.last_done_odometer?.toString() ?? "";
  const [value, setValue] = useState(stored);
  // Число трекера подставляет только кнопка (как в месячном обходе), не само.
  const [used, setUsed] = useState(false);
  // Поле следует за базой: после обновления страницы (или чужой правки) оно не
  // должно показывать прежнее число. Подстройка состояния во время рендера —
  // штатный приём React вместо эффекта.
  const [syncedFrom, setSyncedFrom] = useState(stored);
  if (stored !== syncedFrom) {
    setSyncedFrom(stored);
    setValue(stored);
    setUsed(false);
  }
  const [saved, setSaved] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const due = dueFor(item, point, effectiveCurrent(vehicle.current_odometer, vehicle.prefill), today);

  const tone =
    due.state === "ahead"
      ? "text-warning"
      : due.state !== "due"
        ? "text-muted-foreground"
        : due.severity === "red"
          ? "text-danger"
          : due.severity === "yellow"
            ? "text-warning"
            : "text-success";

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border py-2 first:border-t-0">
      <span className="min-w-16 text-sm font-medium">
        {vehicle.fleet_number}
        {vehicle.sub_label && (
          <span className="block text-xs font-normal text-muted-foreground">{vehicle.sub_label}</span>
        )}
      </span>
      <span className={`min-w-28 text-xs ${tone}`}>
        {due.state === "skipped"
          ? t("servicePlanSkip")
          : due.state === "not_set"
            ? t("servicePlanNotSet")
            : due.state === "ahead"
              ? t("servicePlanAhead")
              : due.kmLeft! >= 0
                ? t("servicePlanDue").replace("{n}", due.kmLeft!.toLocaleString(locale))
                : t("servicePlanOverdue").replace("{n}", Math.abs(due.kmLeft!).toLocaleString(locale))}
      </span>
      <input
        ref={inputRef}
        type="number"
        min={0}
        inputMode="numeric"
        value={value}
        placeholder={t("servicePlanStartPoint")}
        onChange={(e) => { setValue(e.target.value); setSaved(false); }}
        onBlur={() => {
          if (!canEdit) return;
          const save = pointSave(value, point?.last_done_odometer ?? null, vehicle.prefill, used);
          if (!save) return;
          start(async () => {
            const ok = await run(() => setServicePoint({ vehicleId: vehicle.id, itemId: item.id, ...save }));
            if (ok) { setSaved(true); router.refresh(); }
            // Отказ: вернуть сохранённое, иначе поле показывает число, которого в базе нет.
            else setValue(stored);
          });
        }}
        className={`${inputCls} w-28`}
        disabled={!canEdit || pending || Boolean(point?.skipped_at)}
      />
      {saved && <span className="text-xs text-success">✓</span>}
      {canEdit && !point?.skipped_at && showTrackerButton(vehicle.prefill, stored) && (
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            // Число подставлено, сохранит уход с поля (как при ручном вводе).
            setValue(String(vehicle.prefill!.km));
            setUsed(true);
            setSaved(false);
            inputRef.current?.focus();
          }}
          className="min-h-10 rounded-lg border border-border px-2 text-xs text-muted-foreground hover:bg-muted"
        >
          {interpolate(t("odoTrackerUse"), {
            km: formatNumber(vehicle.prefill!.km, locale),
            time: formatTime(vehicle.prefill!.at, timezone, locale),
          })}
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            const skipping = !point?.skipped_at;
            // Ошибочное нажатие не должно проходить молча: пункт замолкает у машины.
            if (skipping && !(await confirm(t("servicePlanSkipConfirm")))) return;
            start(async () => {
              const ok = await run(() =>
                setServicePointSkipped({ vehicleId: vehicle.id, itemId: item.id, skipped: skipping }),
              );
              if (ok) router.refresh();
            });
          }}
          className="ml-auto rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted-foreground disabled:opacity-50"
        >
          {point?.skipped_at ? "↺" : t("servicePlanSkip")}
        </button>
      )}
      {canEdit && used && vehicle.prefill && (
        <div className="basis-full">
          <TrackerOdometerNote
            prefill={vehicle.prefill}
            value={value}
            currentOdometer={vehicle.current_odometer}
            eventDate={null}
            today={today}
            timezone={timezone}
          />
        </div>
      )}
    </div>
  );
}

function ItemForm({
  initial,
  vehicles,
  points,
  today,
  onDone,
  onCancel,
  canOpenFleet,
}: {
  /** Задан — правка пункта (тот же идентификатор, точки остаются). */
  initial?: ServicePlanItem;
  vehicles: Vehicle[];
  points: VehicleServicePoint[];
  today: string;
  onDone: () => void;
  onCancel: () => void;
  canOpenFleet: boolean;
}) {
  const { t } = useI18n();
  const run = useRunAction();
  const { confirm, dialog } = useConfirm();
  const [pair, setPair] = useState(initial ? `${initial.make}|${initial.model}` : "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [icon, setIcon] = useState<ServicePlanIcon>(initial?.icon ?? "wrench");
  const [yearFrom, setYearFrom] = useState(initial?.year_from != null ? String(initial.year_from) : "");
  const [yearTo, setYearTo] = useState(initial?.year_to != null ? String(initial.year_to) : "");
  const [km, setKm] = useState(initial ? String(initial.interval_km) : "");
  const [months, setMonths] = useState(initial?.interval_months != null ? String(initial.interval_months) : "");
  const [pending, start] = useTransition();

  // Марку и модель не набирают руками: опечатка рвёт связь с парком молча.
  // Берём живые сочетания из автопарка с числом машин и годами.
  const pairs = useMemo(() => {
    const m = new Map<string, { make: string; model: string; count: number; minY?: number; maxY?: number }>();
    for (const v of vehicles) {
      const make = (v.make ?? "").trim();
      const model = (v.model ?? "").trim();
      if (!make || !model) continue;
      const k = `${make}|${model}`;
      const cur = m.get(k) ?? { make, model, count: 0 };
      cur.count += 1;
      if (v.year) {
        cur.minY = Math.min(cur.minY ?? v.year, v.year);
        cur.maxY = Math.max(cur.maxY ?? v.year, v.year);
      }
      m.set(k, cur);
    }
    // Правка пункта, чьей модели в живом парке уже нет: пара остаётся в списке,
    // иначе селект молча сбросился бы на «—».
    if (initial && !m.has(`${initial.make}|${initial.model}`)) {
      m.set(`${initial.make}|${initial.model}`, { make: initial.make, model: initial.model, count: 0 });
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.model.localeCompare(b.model));
  }, [vehicles, initial]);
  const chosen = pairs.find((p) => `${p.make}|${p.model}` === pair);
  // Годы выпуска — тоже из автопарка, не руками: год, которого в парке нет,
  // ни одну машину не отберёт. Список: год → сколько машин этой модели.
  const years = useMemo(() => {
    const m = new Map<number, number>();
    if (!chosen) return [] as { year: number; count: number }[];
    for (const v of vehicles) {
      if ((v.make ?? "").trim() !== chosen.make || (v.model ?? "").trim() !== chosen.model || !v.year) continue;
      m.set(v.year, (m.get(v.year) ?? 0) + 1);
    }
    for (const y of [initial?.year_from, initial?.year_to]) if (y != null && !m.has(y)) m.set(y, 0);
    return [...m].map(([year, count]) => ({ year, count })).sort((a, b) => a.year - b.year);
  }, [vehicles, chosen, initial]);
  const yearOptions = (blank: string, filter: (y: number) => boolean) => (
    <>
      <option value="">{blank}</option>
      {years.filter((y) => filter(y.year)).map((y) => (
        <option key={y.year} value={String(y.year)}>{y.year} · {y.count}</option>
      ))}
    </>
  );

  // Предпросмотр смены правила (§ 8): пересчёт от тех же точек отсчёта, до
  // сохранения. Одно поле в справочнике иначе рождает стену красного назавтра.
  const kmNum = Number(km);
  const monthsNum = months === "" ? null : Number(months);
  const draft: ServicePlanItem | null =
    initial && chosen && kmNum > 0
      ? {
          ...initial,
          make: chosen.make,
          model: chosen.model,
          make_key: planKey(chosen.make),
          model_key: planKey(chosen.model),
          year_from: yearFrom === "" ? null : Number(yearFrom),
          year_to: yearTo === "" ? null : Number(yearTo),
          interval_km: Math.round(kmNum),
          interval_months: monthsNum != null && monthsNum > 0 ? Math.round(monthsNum) : null,
        }
      : null;
  const ruleChanged =
    initial != null &&
    draft != null &&
    (draft.interval_km !== initial.interval_km ||
      draft.interval_months !== initial.interval_months ||
      draft.year_from !== initial.year_from ||
      draft.year_to !== initial.year_to ||
      draft.make_key !== initial.make_key ||
      draft.model_key !== initial.model_key);
  const now = initial ? severityCounts(initial, vehicles, points, today) : null;
  const next = draft && ruleChanged ? severityCounts(draft, vehicles, points, today) : null;
  const previewText =
    now && next
      ? t("servicePlanIntervalPreview")
          .replace("{red}", String(next.red))
          .replace("{redNow}", String(now.red))
          .replace("{yellow}", String(next.yellow))
          .replace("{yellowNow}", String(now.yellow))
      : null;

  // Пустой парк марок и моделей: обязательный селект без вариантов — тупик без
  // объяснения. Говорим, откуда берутся марки, и ведём туда.
  if (pairs.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
        <p className="text-muted-foreground">{t("servicePlanNoModels")}</p>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
            {t("cancel")}
          </button>
          {/* Марки и модели задают в карточках машин. Мастеру без права на автопарк ссылку
              не показываем: она увела бы его на главную, а не туда, куда зовёт подпись. */}
          {canOpenFleet && (
            <Link
              href="/fleet"
              className="flex-1 rounded-full bg-accent px-3 py-2 text-center text-sm font-medium text-accent-foreground"
            >
              {t("fleet")}
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!chosen) return;
        if (previewText && next && now && (next.red > now.red || next.yellow > now.yellow)) {
          if (!(await confirm(previewText))) return;
        }
        start(async () => {
          const ok = await run(() =>
            saveServicePlanItem({
              id: initial?.id,
              make: chosen.make,
              model: chosen.model,
              title,
              icon,
              yearFrom: yearFrom === "" ? null : Number(yearFrom),
              yearTo: yearTo === "" ? null : Number(yearTo),
              intervalKm: Number(km) || 0,
              intervalMonths: months === "" ? null : Number(months),
            }),
          );
          if (ok) onDone();
        });
      }}
    >
      <label className="block">
        <span className="mb-1 block text-xs text-muted-foreground">{t("servicePlanPickFleet")}</span>
        <select className={`${inputCls} w-full`} value={pair} onChange={(e) => { setPair(e.target.value); setYearFrom(""); setYearTo(""); }} required>
          <option value="">—</option>
          {pairs.map((p) => (
            <option key={`${p.make}|${p.model}`} value={`${p.make}|${p.model}`}>
              {p.make} {p.model} · {p.count}
              {p.minY ? ` · ${p.minY}–${p.maxY}` : ""}
            </option>
          ))}
        </select>
      </label>

      <input className={`${inputCls} w-full`} placeholder={t("servicePlanWhat")} value={title} onChange={(e) => setTitle(e.target.value)} required />

      {/* Значки с подписями: по одной картинке «свечу» от «фильтра» не отличить. */}
      <div className="grid grid-cols-4 gap-1.5">
        {ICONS.map((i) => (
          <button
            key={i.key}
            type="button"
            onClick={() => setIcon(i.key)}
            className={`flex flex-col items-center gap-0.5 rounded-xl border px-1 py-1.5 text-[11px] ${
              icon === i.key ? "border-accent text-accent" : "border-border text-muted-foreground"
            }`}
          >
            <AppIcon name={i.key as AppIconName} className="size-5" />
            <span className="truncate">{t(i.labelKey)}</span>
          </button>
        ))}
      </div>

      <label className="block">
        <span className="mb-1 block text-xs text-muted-foreground">{t("servicePlanYears")}</span>
        <div className="flex items-center gap-2">
          <select aria-label={t("servicePlanYearFrom")} className={`${inputCls} flex-1`} value={yearFrom} disabled={!chosen} onChange={(e) => setYearFrom(e.target.value)}>
            {yearOptions(t("servicePlanYearFrom"), (y) => yearTo === "" || y <= Number(yearTo))}
          </select>
          <span className="text-muted-foreground">—</span>
          <select aria-label={t("servicePlanYearTo")} className={`${inputCls} flex-1`} value={yearTo} disabled={!chosen} onChange={(e) => setYearTo(e.target.value)}>
            {yearOptions(t("servicePlanYearTo"), (y) => yearFrom === "" || y >= Number(yearFrom))}
          </select>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t("servicePlanYearsHint")}</p>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <input type="number" min={1} inputMode="numeric" className={`${inputCls} w-32`} placeholder={t("servicePlanEveryKm")} value={km} onChange={(e) => setKm(e.target.value)} required />
        <input type="number" min={1} inputMode="numeric" className={`${inputCls} w-32`} placeholder={t("servicePlanEveryMonths")} value={months} onChange={(e) => setMonths(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t("servicePlanMonthsHint")}</p>
      {previewText && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-xs text-warning">{previewText}</p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
          {t("cancel")}
        </button>
        <button type="submit" disabled={pending} className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
          {t("save")}
        </button>
      </div>
      {dialog}
    </form>
  );
}
