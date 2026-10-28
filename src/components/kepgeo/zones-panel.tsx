"use client";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5): список кругов, создание с
// выбором центра на карте и ползунком радиуса, правка имени и радиуса,
// удаление с подтверждением на месте. С 28.09 (решение владельца) зона
// действует для всех машин компании — выбора машин нет, у каждой зоны строка
// «Все машины компании»; связки «машина — зона» ставит Telematic сам.
//
// Правила:
//  - зоны живут у провайдера: после каждой записи экран перечитывает список
//    (`onReload` → `listZones`), а не правит его в памяти вслепую;
//  - без права «KEPgeo: изменять» экран только показывает — кнопок нет, есть
//    подпись, кто меняет зоны; при read_only подписки — своя подпись;
//  - проверка ввода (имя, центр, радиус 50 м – 100 км) — та же функция, что на
//    сервере, поэтому отказ виден до отправки и словами;
//  - никакого Date.now() в рендере (react-hooks/purity).
//
// С 27.09 — вкладка шторки над картой (/kepgeo?tab=zones), своей карты у
// вкладки нет: круги, черновик и выбор центра рисует общая карта раздела
// (слой `ZonesOverlay` в live-map.tsx). Панель отдаёт наверх черновик
// (`onOverlay`), и получает оттуда нажатие на карту (`pickedAt`).
//
// С 27.10 (спек 2026-10-27, § 3.6, § 5.3–5.4) — тип места:
//  - список зон держит экран (он нужен карте с первого кадра): панель получает
//    `zones`, `loadError` и `onReload`, сама провайдера не спрашивает; после
//    каждой записи и по «Повторить» зовёт `onReload`;
//  - в форме — шесть плиток «Что это за место», у новой зоны — «Другое»;
//    «Дом» при нетронутом радиусе ставит 60 м (тронул радиус — не меняем; у
//    правки радиус уже задан человеком и считается тронутым);
//  - поменял только тип — действие к провайдеру не ходит, примечание «Тип
//    сохранён»; тип не записался (`kindSaved:false`) — зона есть, форма
//    закрыта, предупреждение «открой правку и выбери снова»;
//  - зона без строки типа (`kind === null`) у того, кто может править, —
//    подсказка «Укажи тип места», ведёт в правку; осознанное «Другое» — без неё.
//
// С 27.10 (278) у «Другого» под плитками — «Значок» (11) и «Цвет» (7): ушёл с
// «Другого» — ряды скрыты и выбор не сохраняется; правка «Другого» открывается
// с его значком и цветом; смена только вида — тот же путь, что смена типа.
import { useEffect, useState, useTransition } from "react";
import { createZone, deleteZone, updateZone } from "@/lib/actions/kepgeo-zones";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { useDarkTheme } from "@/lib/maps/mapkit-client";
import {
  HOME_RADIUS_DEFAULT_M,
  KEPGEO_ZONE_KINDS,
  radiusFromSlider,
  radiusLabel,
  RADIUS_SLIDER_MAX,
  sliderFromRadius,
  validateZoneInput,
  ZONE_KIND_LABEL_KEY,
  ZONE_NAME_MAX,
  ZONE_RADIUS_DEFAULT_M,
  ZONE_RADIUS_MAX_M,
  ZONE_RADIUS_MIN_M,
  zoneGeometryChanged,
  zoneKindOf,
  sameZoneLook,
  ZONE_OTHER_COLOR_DEFAULT,
  ZONE_OTHER_COLOR_KEYS,
  ZONE_OTHER_COLOR_LABEL_KEY,
  ZONE_OTHER_COLORS,
  ZONE_OTHER_ICON_DEFAULT,
  ZONE_OTHER_ICON_LABEL_KEY,
  ZONE_OTHER_ICONS,
  type KepgeoZone,
  type KepgeoZoneKind,
  type ZoneOtherColor,
  type ZoneOtherIcon,
} from "@/lib/telematics/kepgeo-zones";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import type { ZonesDraftOverlay } from "./live-map";
import { ZoneIcon, zoneColor } from "./zone-kind";

interface Form {
  id: string | null;
  name: string;
  kind: KepgeoZoneKind;
  /** Значок и цвет «Другого» (278); у других типов в форме держатся, но не уходят. */
  icon: ZoneOtherIcon;
  color: ZoneOtherColor;
  radiusM: number;
  /** Радиус трогали (ползунок или число) — «Дом» его больше не меняет. */
  radiusTouched: boolean;
  lat: number | null;
  lon: number | null;
}

type Note = { tone: "ok" | "err"; text: string } | null;

const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

export function ZonesPanel({
  locale,
  hasEditRight,
  canEdit,
  readOnly,
  canRead = true,
  depot = false,
  zones: zonesProp,
  loadError: loadErrorProp,
  onReload,
  pickedAt,
  onOverlay,
  onFocusZone,
  onPickMode,
}: {
  locale: Locale;
  /** «KEPgeo: изменять» — без биллинга: решает, какая подпись под списком. */
  hasEditRight: boolean;
  /** Право + подписка пишет + не депо + не наблюдатель: кнопки создать/править/удалить. */
  canEdit: boolean;
  readOnly: boolean;
  /** Можно спрашивать провайдера от имени фирмы (не наблюдатель без поддержки, R1). */
  canRead?: boolean;
  /** Активная организация — депо: зоны только смотрит (их меняет компания). */
  depot?: boolean;
  /** Зоны экрана; null — список ещё не пришёл. */
  zones: KepgeoZone[] | null;
  /** Код отказа последнего чтения списка (тогда `zones` — прежние или пусто). */
  loadError: string | null;
  /** Перечитать список у провайдера (экран; сам не бросает). */
  onReload: () => Promise<void>;
  /** Нажатие на общую карту в режиме выбора центра; меняется `at` — новое нажатие. */
  pickedAt: { lat: number; lon: number; at: number } | null;
  /** Черновик и режим выбора для общей карты (сами зоны экран рисует сам). */
  onOverlay: (overlay: ZonesDraftOverlay) => void;
  /** Подлететь к зоне на общей карте. */
  onFocusZone: (zone: KepgeoZone) => void;
  /** Режим «укажи на карте» включили/выключили — экран опускает шторку. */
  onPickMode?: (on: boolean) => void;
}) {
  const { t, tf, tError } = useI18n();
  const dark = useDarkTheme();
  // Наблюдатель без поддержки не спрашивает вовсе: пустой список и своя строка.
  const zones = canRead ? zonesProp : [];
  const loadError = canRead ? loadErrorProp : "kgObserverSupportOnly";
  const [form, setForm] = useState<Form | null>(null);
  const [pick, setPick] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, startBusy] = useTransition();
  const num = (n: number, digits: number) => formatNumber(n, locale, digits);

  // Нажатие на карту в режиме выбора — центр черновика (состояние из пропсов, без эффекта).
  const [seenPick, setSeenPick] = useState(pickedAt);
  if (pickedAt !== seenPick) {
    setSeenPick(pickedAt);
    if (pickedAt && pick && form) {
      setForm({ ...form, lat: pickedAt.lat, lon: pickedAt.lon });
      setPick(false);
    }
  }

  // Отказ чтения — строка и «Повторить» (аудит 27.09); перечитывает экран.
  const retryLoad = () => {
    setNote(null);
    startBusy(async () => {
      await onReload();
    });
  };

  // Что рисует общая карта: черновик цветом выбранного типа и режим выбора.
  const draftLat = form?.lat ?? null;
  const draftLon = form?.lon ?? null;
  const draftR = form?.radiusM ?? null;
  const draftKind = form?.kind ?? "other";
  const draftIcon = form?.icon ?? null;
  const draftColor = form?.color ?? null;
  const pickOn = pick && canEdit && form !== null;
  useEffect(() => {
    onOverlay({
      draft:
        draftR === null
          ? null
          : { lat: draftLat ?? Number.NaN, lon: draftLon ?? Number.NaN, radiusM: draftR, kind: draftKind, icon: draftIcon, color: draftColor },
      pick: pickOn,
    });
  }, [draftLat, draftLon, draftR, draftKind, draftIcon, draftColor, pickOn, onOverlay]);

  useEffect(() => {
    onPickMode?.(pickOn);
  }, [pickOn, onPickMode]);

  // Работа отдаёт примечание; после неё (и после отказа) список перечитывает экран.
  const run = (work: () => Promise<NonNullable<Note>>) => {
    startBusy(async () => {
      try {
        setNote(await work());
        await onReload();
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      }
    });
  };

  const startCreate = () => {
    setForm({ id: null, name: "", kind: "other", icon: ZONE_OTHER_ICON_DEFAULT, color: ZONE_OTHER_COLOR_DEFAULT, radiusM: ZONE_RADIUS_DEFAULT_M, radiusTouched: false, lat: null, lon: null });
    setPick(true);
    setNote(null);
  };
  const startEdit = (z: KepgeoZone) => {
    // Радиус провайдера бывает дробным (312,4 м) — в поле целые метры, как и пишем.
    setForm({
      id: z.id,
      name: z.name,
      kind: zoneKindOf(z),
      icon: z.icon ?? ZONE_OTHER_ICON_DEFAULT,
      color: z.color ?? ZONE_OTHER_COLOR_DEFAULT,
      radiusM: Math.round(z.radiusM), radiusTouched: true, lat: z.lat, lon: z.lon });
    setPick(false);
    onFocusZone(z);
    setNote(null);
  };
  const cancelForm = () => {
    setForm(null);
    setPick(false);
  };

  const submit = () => {
    if (!form) return;
    if (form.lat === null || form.lon === null) {
      setNote({ tone: "err", text: t("kgZoneNoCenter") });
      return;
    }
    // Значок и цвет validateZoneInput оставит только у «Другого».
    const v = validateZoneInput({ name: form.name, kind: form.kind, icon: form.icon, color: form.color, lat: form.lat, lon: form.lon, radiusM: form.radiusM });
    if (!v.ok) {
      setNote({ tone: "err", text: t(v.code) });
      return;
    }
    const id = form.id;
    // prev — зона, как её отдал провайдер: по ней действие решает, ходить ли с PUT.
    // Зоны в списке уже нет (удалили в вебе) — считаем, что менялось всё.
    const editing = id ? zones?.find((z) => z.id === id) : undefined;
    const prev = editing ?? { name: "", lat: Number.NaN, lon: Number.NaN, radiusM: Number.NaN };
    run(async () => {
      if (id) {
        const r = await updateZone(id, v.value, prev);
        setPick(false);
        // Геометрия записана, вид — нет: форма остаётся открытой с выбранным видом,
        // повтор — одним «Сохранить» (ночное ревью 28.10); своя строка, не «создана».
        if (!r.kindSaved) return { tone: "err", text: t("kgZoneKindNotSaved") };
        setForm(null);
        // Поменялся только вид (тип, значок, цвет) — «Тип сохранён».
        const onlyKind = !zoneGeometryChanged(prev, v.value) && editing !== undefined && !sameZoneLook(editing, v.value);
        return { tone: "ok", text: t(onlyKind ? "kgZoneKindSaved" : "kgZoneSaved") };
      }
      const r = await createZone(v.value);
      setPick(false);
      if (r.kindSaved || !r.zone.id) {
        setForm(null);
        return r.kindSaved ? { tone: "ok", text: t("kgZoneCreated") } : { tone: "err", text: t("kgZoneKindFailed") };
      }
      // Зона у провайдера есть, вид не записался: форма переоткрывается правкой этой
      // зоны с выбранным видом — повторное «Сохранить» запишет только вид, а не
      // создаст вторую зону.
      setForm({ id: r.zone.id, name: v.value.name, kind: v.value.kind, icon: form.icon, color: form.color, radiusM: v.value.radiusM, radiusTouched: true, lat: v.value.lat, lon: v.value.lon });
      return { tone: "err", text: t("kgZoneKindFailed") };
    });
  };

  const remove = (z: KepgeoZone) => {
    setConfirmDelete(null);
    run(async () => {
      await deleteZone(z.id);
      if (form?.id === z.id) cancelForm();
      return { tone: "ok", text: t("kgZoneDeleted") };
    });
  };

  // «Дом» при нетронутом радиусе — 60 м (§ 3.6); остальные типы радиус не трогают.
  const pickKind = (kind: KepgeoZoneKind) =>
    setForm((f) => (f ? { ...f, kind, radiusM: kind === "home" && !f.radiusTouched ? HOME_RADIUS_DEFAULT_M : f.radiusM } : f));

  return (
    <div className="space-y-3 px-1 pt-1">
      <p className="text-xs text-muted-foreground">{t("kgZonesHint")}</p>

      {note && (
        <p
          role="status"
          className={`rounded-xl border px-3 py-2 text-sm ${note.tone === "ok" ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10"}`}
        >
          {note.text}
        </p>
      )}
      {loadError && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{tError(loadError)}</p>
      )}

      {/* Форма зоны: имя, тип места, радиус (ползунок + точное число), центр с карты. */}
      {form && canEdit && (
        <form
          className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="text-sm font-semibold">{form.id ? t("edit") : t("kgZoneNew")}</p>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{t("name")}</span>
            <input
              name="zoneName"
              value={form.name}
              maxLength={ZONE_NAME_MAX}
              placeholder={t("kgZoneNamePlaceholder")}
              onChange={(e) => setForm((f) => (f ? { ...f, name: e.target.value } : f))}
              className={field}
              autoComplete="off"
            />
          </label>
          <div className="space-y-1.5">
            <span className="block text-xs text-muted-foreground">{t("kgZoneKind")}</span>
            <div className="grid grid-cols-3 gap-1.5 lg:grid-cols-6">
              {KEPGEO_ZONE_KINDS.map((k) => {
                const on = form.kind === k;
                // Плитка «Другое» — уже в выбранном виде.
                const look = k === "other" ? { kind: k, icon: form.icon, color: form.color } : { kind: k, icon: null, color: null };
                const color = zoneColor(look, dark);
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickKind(k)}
                    className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-xs ${on ? "font-semibold" : "border-border bg-background"}`}
                    style={on ? { borderColor: color, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` } : undefined}
                  >
                    <span style={{ color }} aria-hidden>
                      <ZoneIcon zone={look} className="size-4" />
                    </span>
                    <span className="leading-tight">{t(ZONE_KIND_LABEL_KEY[k])}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{t("kgZoneKindHint")}</p>
          </div>
          {/* Вид «Другого» (278): значок и цвет — только у этого типа. */}
          {form.kind === "other" && (
            <>
              <div className="space-y-1.5" role="group" aria-label={t("kgZoneIcon")}>
                <span className="block text-xs text-muted-foreground">{t("kgZoneIcon")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {ZONE_OTHER_ICONS.map((ic) => {
                    const on = form.icon === ic;
                    const color = ZONE_OTHER_COLORS[form.color][dark ? "dark" : "light"];
                    return (
                      <button
                        key={ic}
                        type="button"
                        aria-pressed={on}
                        aria-label={t(ZONE_OTHER_ICON_LABEL_KEY[ic])}
                        title={t(ZONE_OTHER_ICON_LABEL_KEY[ic])}
                        onClick={() => setForm((f) => (f ? { ...f, icon: ic } : f))}
                        className={`grid size-11 place-items-center rounded-xl border ${on ? "border-2" : "border-border bg-background"}`}
                        style={on ? { borderColor: color, color, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` } : undefined}
                      >
                        <ZoneIcon zone={{ kind: "other", icon: ic, color: form.color }} className="size-5" />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5" role="group" aria-label={t("kgZoneColor")}>
                <span className="block text-xs text-muted-foreground">{t("kgZoneColor")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {ZONE_OTHER_COLOR_KEYS.map((c) => {
                    const on = form.color === c;
                    const color = ZONE_OTHER_COLORS[c][dark ? "dark" : "light"];
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        aria-label={t(ZONE_OTHER_COLOR_LABEL_KEY[c])}
                        title={t(ZONE_OTHER_COLOR_LABEL_KEY[c])}
                        onClick={() => setForm((f) => (f ? { ...f, color: c } : f))}
                        className={`grid size-11 place-items-center rounded-full border-2 ${on ? "border-foreground" : "border-transparent"}`}
                      >
                        <span aria-hidden className="size-7 rounded-full" style={{ backgroundColor: color }} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("kgZoneRadius")}</span>
              <b className="text-sm font-semibold tabular-nums text-foreground">{radiusLabel(form.radiusM, num)}</b>
            </div>
            <input
              type="range"
              name="zoneRadiusSlider"
              min={0}
              max={RADIUS_SLIDER_MAX}
              value={sliderFromRadius(form.radiusM)}
              onChange={(e) => setForm((f) => (f ? { ...f, radiusM: radiusFromSlider(Number(e.target.value)), radiusTouched: true } : f))}
              className="w-full accent-blue-500"
              aria-label={t("kgZoneRadius")}
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                name="zoneRadiusM"
                inputMode="numeric"
                min={ZONE_RADIUS_MIN_M}
                max={ZONE_RADIUS_MAX_M}
                // Шаг 1, не 10: радиус зоны из веба провайдера (312 м) иначе не
                // проходит проверку браузера, и «Сохранить» молча не срабатывает.
                step={1}
                value={form.radiusM}
                onChange={(e) => setForm((f) => (f ? { ...f, radiusM: Number(e.target.value), radiusTouched: true } : f))}
                className={`${field} max-w-36`}
                aria-label={t("kgZoneRadius")}
              />
              <span className="text-sm text-muted-foreground">m · {t("kgZoneBadRadius")}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{t("kgZoneCenter")}:</span>
            <span className="text-sm tabular-nums">
              {form.lat !== null && form.lon !== null ? `${num(form.lat, 5)}, ${num(form.lon, 5)}` : "—"}
            </span>
            <button
              type="button"
              onClick={() => setPick((p) => !p)}
              aria-pressed={pick}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${pick ? "border-success/60 bg-success/15" : "border-border bg-background"}`}
            >
              <AppIcon name="target" className="size-4" />
              {pick ? t("kgZonePickHint") : form.lat !== null ? t("kgZonePickDone") : t("kgZonePick")}
            </button>
          </div>
          <div className="flex gap-2">
            <Button type="submit" loading={busy}>
              {t("save")}
            </Button>
            <Button type="button" variant="secondary" onClick={cancelForm} disabled={busy}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      )}

      {canEdit && !form && (
        <Button type="button" onClick={startCreate} disabled={busy}>
          <AppIcon name="plus" className="size-4" /> {t("kgZoneNew")}
        </Button>
      )}

      {zones === null && <p className="py-4 text-center text-sm text-muted-foreground">{t("kgHistLoading")}</p>}
      {canRead && loadError && (
        <Button type="button" variant="secondary" onClick={retryLoad} loading={busy}>
          <AppIcon name="refresh" className="size-4" /> {t("errorBoundaryRetry")}
        </Button>
      )}

      {zones !== null && zones.length === 0 && !loadError && (
        <div className="rounded-2xl bg-card p-4 text-center">
          <p className="text-sm font-medium">{t("kgZonesEmpty")}</p>
          {canEdit && <p className="mt-1 text-xs text-muted-foreground">{t("kgZonesEmptyHint")}</p>}
        </div>
      )}

      <ul className="space-y-2">
        {(zones ?? []).map((z) => {
          const kind = zoneKindOf(z);
          const color = zoneColor(z, dark);
          return (
            <li key={z.id} data-zone={z.id} className="space-y-2 rounded-2xl bg-card p-3">
              <div className="flex items-start gap-2">
                {/* Значок типа в круге его цвета; под именем — тип · радиус · все машины (28.09). */}
                <span
                  aria-hidden
                  className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full"
                  style={{ color, backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }}
                >
                  <ZoneIcon zone={z} className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <button type="button" className="block w-full min-w-0 text-left" onClick={() => onFocusZone(z)}>
                    <span className="block truncate text-[15.5px] font-semibold">{z.name || "—"}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {`${t(ZONE_KIND_LABEL_KEY[kind])} · ${radiusLabel(z.radiusM, num)} · ${t("kgZoneAllVehicles")}`}
                    </span>
                  </button>
                  {/* Строки типа нет (зона старая или из веба KEPgeo) — подсказка тому, кто может править. */}
                  {z.kind === null && canEdit && (
                    <button
                      type="button"
                      onClick={() => startEdit(z)}
                      disabled={busy}
                      className="mt-1 inline-flex min-h-8 items-center text-xs font-medium text-accent underline underline-offset-2"
                    >
                      {t("kgZoneKindMissing")}
                    </button>
                  )}
                </div>
                {canEdit && (
                  <span className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => startEdit(z)} disabled={busy} aria-label={t("edit")} className="grid size-9 place-items-center rounded-full hover:bg-foreground/10">
                      <AppIcon name="pencil" className="size-4" />
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(z.id)} disabled={busy} aria-label={t("delete")} className="grid size-9 place-items-center rounded-full text-danger hover:bg-foreground/10">
                      <AppIcon name="trash" className="size-4" />
                    </button>
                  </span>
                )}
              </div>

              {confirmDelete === z.id && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
                  <span className="flex-1">{tf("kgZoneDeleteConfirm", { name: z.name })}</span>
                  <Button type="button" variant="danger" className="min-h-9 px-3" onClick={() => remove(z)} loading={busy}>
                    {t("delete")}
                  </Button>
                  <Button type="button" variant="secondary" className="min-h-9 px-3" onClick={() => setConfirmDelete(null)}>
                    {t("cancel")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {depot ? (
        <p className="text-xs text-muted-foreground">{t("kgZonesDepotReadOnly")}</p>
      ) : !hasEditRight ? (
        <p className="text-xs text-muted-foreground">{t("kgZonesNoRight")}</p>
      ) : readOnly ? (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{t("kgZonesReadOnly")}</p>
      ) : null}
    </div>
  );
}
