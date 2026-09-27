"use client";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5): список кругов, создание с
// выбором центра на карте и ползунком радиуса, правка имени и радиуса,
// удаление с подтверждением на месте, привязка машин чипами.
//
// Правила:
//  - зоны живут у провайдера: после каждой записи список перечитывается
//    действием `listZones`, а не правится в памяти вслепую;
//  - без права «KEPgeo: изменять» экран только показывает — кнопок нет, есть
//    подпись, кто меняет зоны; при read_only подписки — своя подпись;
//  - проверка ввода (имя, центр, радиус 50 м – 100 км) — та же функция, что на
//    сервере, поэтому отказ виден до отправки и словами;
//  - никакого Date.now() в рендере (react-hooks/purity).
//
// С 27.09 — вкладка шторки над картой (/kepgeo?tab=zones), своей карты у
// вкладки нет: круги, черновик и выбор центра рисует общая карта раздела
// (слой `ZonesOverlay` в live-map.tsx). Панель отдаёт наверх, что рисовать
// (`onOverlay`), и получает оттуда нажатие на карту (`pickedAt`). Список зон
// читается действием при первом открытии вкладки (раньше — страницей).
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { attachZoneVehicle, createZone, deleteZone, detachZoneVehicle, listZones, updateZone } from "@/lib/actions/kepgeo-zones";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import {
  radiusFromSlider,
  radiusLabel,
  RADIUS_SLIDER_MAX,
  sliderFromRadius,
  validateZoneInput,
  ZONE_NAME_MAX,
  ZONE_RADIUS_DEFAULT_M,
  ZONE_RADIUS_MAX_M,
  ZONE_RADIUS_MIN_M,
  type KepgeoZone,
} from "@/lib/telematics/kepgeo-zones";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import type { ZonesOverlay } from "./live-map";

export interface ZoneVehicle {
  externalId: string;
  plate: string;
}

interface Form {
  id: string | null;
  name: string;
  radiusM: number;
  lat: number | null;
  lon: number | null;
}

type Note = { tone: "ok" | "err"; text: string } | null;

const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

export function ZonesPanel({
  locale,
  vehicles,
  hasEditRight,
  canEdit,
  readOnly,
  canRead = true,
  depot = false,
  pickedAt,
  onOverlay,
  onFocusZone,
  onPickMode,
}: {
  locale: Locale;
  /** Машины в поле зрения (компания — все её организации, депо — свои): чипы привязки. */
  vehicles: ZoneVehicle[];
  /** «KEPgeo: изменять» — без биллинга: решает, какая подпись под списком. */
  hasEditRight: boolean;
  /** Право + подписка пишет + не депо + не наблюдатель: кнопки создать/править/удалить/привязать. */
  canEdit: boolean;
  readOnly: boolean;
  /** Можно спрашивать провайдера от имени фирмы (не наблюдатель без поддержки, R1). */
  canRead?: boolean;
  /** Активная организация — депо: зоны только смотрит (их меняет компания). */
  depot?: boolean;
  /** Нажатие на общую карту в режиме выбора центра; меняется `at` — новое нажатие. */
  pickedAt: { lat: number; lon: number; at: number } | null;
  /** Что рисовать на общей карте. */
  onOverlay: (overlay: ZonesOverlay) => void;
  /** Подлететь к зоне на общей карте. */
  onFocusZone: (zone: KepgeoZone) => void;
  /** Режим «укажи на карте» включили/выключили — экран опускает шторку. */
  onPickMode?: (on: boolean) => void;
}) {
  const { t, tf, tError } = useI18n();
  // null — список ещё не пришёл. Наблюдатель без поддержки не спрашивает вовсе.
  const [zones, setZones] = useState<KepgeoZone[] | null>(canRead ? null : []);
  const [loadError, setLoadError] = useState<string | null>(canRead ? null : "kgObserverSupportOnly");
  const [form, setForm] = useState<Form | null>(null);
  const [pick, setPick] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(canRead ? null : { tone: "err", text: tError("kgObserverSupportOnly") });
  const [busy, startBusy] = useTransition();
  const num = (n: number, digits: number) => formatNumber(n, locale, digits);
  const plateOf = new Map(vehicles.map((v) => [v.externalId, v.plate]));

  // Нажатие на карту в режиме выбора — центр черновика (состояние из пропсов, без эффекта).
  const [seenPick, setSeenPick] = useState(pickedAt);
  if (pickedAt !== seenPick) {
    setSeenPick(pickedAt);
    if (pickedAt && pick && form) {
      setForm({ ...form, lat: pickedAt.lat, lon: pickedAt.lon });
      setPick(false);
    }
  }

  // Первое открытие вкладки — список у провайдера (один раз; дальше — после
  // записей). Отказ — строка и «Повторить» (аудит 27.09): раньше вкладка
  // оставалась пустой до перезагрузки страницы.
  const load = useCallback(() => {
    listZones().then(
      (list) => {
        setZones(list);
        setLoadError(null);
      },
      (e: unknown) => {
        const code = errorCode(e) ?? "kgErrProvider";
        setZones([]);
        setLoadError(code);
        setNote({ tone: "err", text: tError(code) });
      },
    );
  }, [tError]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !canRead) return;
    started.current = true;
    load();
  }, [canRead, load]);
  const retryLoad = () => {
    setZones(null);
    setLoadError(null);
    setNote(null);
    load();
  };

  // Что рисует общая карта: круги, черновик, режим выбора.
  const draftLat = form?.lat ?? null;
  const draftLon = form?.lon ?? null;
  const draftR = form?.radiusM ?? null;
  const pickOn = pick && canEdit && form !== null;
  useEffect(() => {
    onOverlay({
      zones: zones ?? [],
      draft: draftR === null ? null : { lat: draftLat ?? Number.NaN, lon: draftLon ?? Number.NaN, radiusM: draftR },
      pick: pickOn,
    });
  }, [zones, draftLat, draftLon, draftR, pickOn, onOverlay]);

  useEffect(() => {
    onPickMode?.(pickOn);
  }, [pickOn, onPickMode]);

  const reload = async () => {
    try {
      setZones(await listZones());
    } catch (e) {
      setNote({ tone: "err", text: tError(errorCode(e)) });
    }
  };

  const run = (work: () => Promise<string>) => {
    startBusy(async () => {
      try {
        const okText = await work();
        setNote({ tone: "ok", text: okText });
        await reload();
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      }
    });
  };

  const startCreate = () => {
    setForm({ id: null, name: "", radiusM: ZONE_RADIUS_DEFAULT_M, lat: null, lon: null });
    setPick(true);
    setNote(null);
  };
  const startEdit = (z: KepgeoZone) => {
    setForm({ id: z.id, name: z.name, radiusM: z.radiusM, lat: z.lat, lon: z.lon });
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
    const v = validateZoneInput({ name: form.name, lat: form.lat, lon: form.lon, radiusM: form.radiusM });
    if (!v.ok) {
      setNote({ tone: "err", text: t(v.code) });
      return;
    }
    const id = form.id;
    run(async () => {
      if (id) {
        await updateZone(id, v.value);
        setForm(null);
        setPick(false);
        return t("kgZoneSaved");
      }
      await createZone(v.value);
      setForm(null);
      setPick(false);
      return t("kgZoneCreated");
    });
  };

  const remove = (z: KepgeoZone) => {
    setConfirmDelete(null);
    run(async () => {
      await deleteZone(z.id);
      if (form?.id === z.id) cancelForm();
      return t("kgZoneDeleted");
    });
  };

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

      {/* Форма зоны: имя, радиус (ползунок + точное число), центр с карты. */}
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
              onChange={(e) => setForm((f) => (f ? { ...f, radiusM: radiusFromSlider(Number(e.target.value)) } : f))}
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
                step={10}
                value={form.radiusM}
                onChange={(e) => setForm((f) => (f ? { ...f, radiusM: Number(e.target.value) } : f))}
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
        <Button type="button" variant="secondary" onClick={retryLoad}>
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
          const attached = z.vehicleIds;
          const free = vehicles.filter((v) => !attached.includes(v.externalId));
          return (
            <li key={z.id} data-zone={z.id} className="space-y-2 rounded-2xl bg-card p-3">
              <button type="button" className="block w-full text-left" onClick={() => onFocusZone(z)}>
                <div className="flex items-baseline gap-2">
                  <span className="text-[15.5px] font-semibold">{z.name || "—"}</span>
                  <span className="rounded-md border border-foreground/15 px-1.5 font-mono text-[10.5px] text-muted-foreground">{radiusLabel(z.radiusM, num)}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{tf("kgZoneVehiclesN", { n: attached.length })}</span>
                </div>
              </button>

              <div className="flex flex-wrap gap-1.5">
                {attached.length === 0 && <span className="text-xs text-muted-foreground">{t("kgZoneNoVehicles")}</span>}
                {attached.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full border border-accent/50 bg-accent/15 px-2.5 py-1 text-[13px]">
                    {plateOf.get(id) ?? id}
                    {canEdit && (
                      <button
                        type="button"
                        aria-label={`${t("delete")} ${plateOf.get(id) ?? id}`}
                        disabled={busy}
                        onClick={() => run(async () => { await detachZoneVehicle(z.id, id); return t("kgZoneSaved"); })}
                        className="-mr-1 grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>

              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  {free.length > 0 ? (
                    <select
                      aria-label={t("kgZoneAttach")}
                      value=""
                      disabled={busy}
                      onChange={(e) => {
                        const ext = e.target.value;
                        if (ext) run(async () => { await attachZoneVehicle(z.id, ext); return t("kgZoneSaved"); });
                      }}
                      className="min-h-9 rounded-xl border border-border bg-background px-2 text-sm"
                    >
                      <option value="">{t("kgZoneAttach")}…</option>
                      {free.map((v) => (
                        <option key={v.externalId} value={v.externalId}>
                          {v.plate}
                        </option>
                      ))}
                    </select>
                  ) : (
                    vehicles.length > 0 && <span className="text-xs text-muted-foreground">{t("kgZoneAttachAll")}</span>
                  )}
                  <span className="ml-auto flex gap-1">
                    <button type="button" onClick={() => startEdit(z)} disabled={busy} aria-label={t("edit")} className="grid size-9 place-items-center rounded-full hover:bg-foreground/10">
                      <AppIcon name="pencil" className="size-4" />
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(z.id)} disabled={busy} aria-label={t("delete")} className="grid size-9 place-items-center rounded-full text-danger hover:bg-foreground/10">
                      <AppIcon name="trash" className="size-4" />
                    </button>
                  </span>
                </div>
              )}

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
