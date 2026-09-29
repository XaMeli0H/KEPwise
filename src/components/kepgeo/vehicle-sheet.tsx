"use client";

// Лист машины на карте KEPgeo (спек 2026-09-26, § 7, этап 2): телеметрия,
// адрес, команды (запросить позицию, блокировать/разблокировать), маршрут,
// «как далеко до меня», ссылка клиенту. Раскрывается под строкой списка.
//
// Правила, которые здесь держатся:
//  - без права «KEPgeo: изменять» кнопок команд нет, есть подпись, кто их
//    ставит; при read_only остаются только «убирающие» действия (уровень
//    `undo`): «Разблокировать», «Убрать график», список и отзыв ссылок клиенту
//    (решение 9 и его расширение владельцем 26.09). «Разблокировать» при
//    read_only видна ВСЕГДА: крон такую фирму не тянет, сохранённое реле
//    устарело, и «не заблокирована» было бы утверждением без данных (T3);
//  - наблюдатель платформы без сессии поддержки не спрашивает провайдера от
//    имени фирмы (адрес, «как далеко», ночной график) — вместо кнопок строка
//    «открой режим поддержки» (R1);
//  - блокировка — с подтверждением словами и ожиданием до 45 с; исход —
//    словами: заблокировано / в очереди / отказ: едет / не подтверждено;
//  - повтор команды раньше минуты — предупреждение, не вторая команда молча;
//  - адрес запрашивается по кнопке и помнится на сессию (кэш модуля): один
//    перекрёсток не должен стоить провайдеру запроса на каждое раскрытие;
//  - никакого Date.now() в рендере: «сейчас» приходит от экрана (react-hooks/purity).
import Link from "next/link";
import { useState, useTransition } from "react";
import {
  blockVehicle,
  createVehicleShare,
  listVehicleShares,
  refreshVehicle,
  revokeVehicleShare,
  unblockVehicle,
  vehicleAddress,
  vehicleEta,
} from "@/lib/actions/kepgeo";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { KepgeoBlockResult, KepgeoShare } from "@/lib/telematics/kepgeo";
import { canFuelText, canRows, cardOdometer, etaParts, isRepeatTooSoon, refusalKey, refusalTone, relayOpensAt, relayState, routeLinks, SHARE_HOUR_OPTIONS, unblockVisible, type CanRow } from "@/lib/telematics/kepgeo-card";
import { weekdayLabels, type NightSchedule } from "@/lib/telematics/kepgeo-events";
import type { MapPoint } from "@/lib/telematics/map";
import { AppIcon } from "@/components/ui/app-icon";
import { NightPlanBlock } from "./night-plan";

/** Адреса на сессию: ключ — машина и её точка с точностью ~10 м. */
const addressCache = new Map<string, string | null>();
/** Когда по машине последний раз уходила команда — переживает сворачивание листа. */
const lastCommandAt = new Map<string, number>();

const SHARE_LABEL: Record<number, string> = { 0.5: "kgShare30m", 1: "kgShare1h", 4: "kgShare4h", 24: "kgShare24h" };

type Busy = "address" | "refresh" | "block" | "unblock" | "eta" | "share" | "shares" | "revoke" | null;
// `info` — серое, без тревоги: молчащий на стоянке трекер и очередь команды (28.09).
type Note = { tone: "ok" | "info" | "warn" | "err"; text: string } | null;

function addressKey(p: MapPoint): string {
  return `${p.externalId}:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
}

export function VehicleSheet({
  p,
  now,
  time,
  canCommand,
  canUnblock,
  readOnly,
  canQuery = true,
  canOpenVehicle,
  onOpenEvents,
  onOpenHistory,
}: {
  p: MapPoint;
  /** «Сейчас» по часам сервера — от экрана, не Date.now(). */
  now: number;
  time: (iso: string | null) => string;
  /** Право «изменять» + подписка пишет + не наблюдатель: все команды. */
  canCommand: boolean;
  /** Право «изменять» без биллинга: «убирающие» действия уровня `undo` (решение 9). */
  canUnblock: boolean;
  readOnly: boolean;
  /** Можно спрашивать провайдера от имени фирмы: не наблюдатель без сессии поддержки. */
  canQuery?: boolean;
  canOpenVehicle: boolean;
  /** Лента событий этой машины — вкладка той же шторки (27.09), без перехода. */
  onOpenEvents: (externalId: string) => void;
  /** История этой машины — в той же шторке, трек на той же карте. */
  onOpenHistory: (externalId: string) => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<Note>(null);
  const [confirm, setConfirm] = useState<"block" | "unblock" | null>(null);
  const [forceRepeat, setForceRepeat] = useState(false);
  const [shares, setShares] = useState<KepgeoShare[] | null>(null);
  const [sharesOpen, setSharesOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  // Блок CAN: сначала главное, остальное — по «Mehr» (на телефоне лист и так длинный).
  const [canMore, setCanMore] = useState(false);
  const [, startTransition] = useTransition();
  // Адрес — состояние из пропсов: машина уехала (ключ сменился) — адрес
  // сбрасывается на кэш новой точки, без эффекта.
  const key = addressKey(p);
  const [addr, setAddr] = useState<{ key: string; value: string | null | undefined }>({ key, value: addressCache.get(key) });
  if (addr.key !== key) setAddr({ key, value: addressCache.get(key) });

  const tm = p.telemetry;
  const relay = relayState(tm);
  // Ночной график (этап 4) известен после кнопки «Ночной график»: с ним «по
  // графику» говорит время открытия (§ 7 «откроется в HH:MM»).
  const [plan, setPlan] = useState<NightSchedule | null>(null);
  // Открытие — начало ближайшей смены в поясе графика: в выходные машина
  // заперта весь день, поэтому «пт вечером» → «откроется в пн в 06:00».
  const opensAt = relayOpensAt(relay.key, plan, new Date(now));
  const nf = new Intl.NumberFormat(locale);
  const dash = "—";
  const canRefresh = canCommand;
  const canBlock = canCommand;
  // При read_only реле в базе не обновляется (крон фирму не тянет) — кнопку не
  // прячем за устаревшим «не заблокирована»: провайдер ответит сам (T3).
  const relayStale = readOnly && !relay.blocked;
  // «Нет данных» о реле — «Разблокировать» видна рядом с «Блокировать» (M1).
  const canUnblockNow = canUnblock && unblockVisible(relay, readOnly);
  // Ссылки клиенту: смотреть и отзывать — `undo` (и при read_only), выпускать — только с биллингом.
  const canSeeShares = canUnblock;
  // Шина CAN (184): пробег со щитка сильнее плоского поля, топливо — литры и %.
  const odo = cardOdometer(tm);
  const canFuel = tm.can ? canFuelText(tm.can, nf, (v) => tf("kgCanLitersV", { v })) : null;
  const can = tm.can ? canRows(tm.can, locale, p.ignition) : null;
  const canValue = (r: CanRow) => ("text" in r.value ? r.value.text : tf(r.value.key, { v: r.value.v }));
  const onCopyVin = async (vin: string) => {
    try {
      await navigator.clipboard.writeText(vin);
      setCopied("vin");
    } catch {
      setCopied(null);
    }
  };

  const run = (what: Exclude<Busy, null>, job: () => Promise<void>) => {
    setBusy(what);
    startTransition(async () => {
      try {
        await job();
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      } finally {
        setBusy(null);
      }
    });
  };

  const onAddress = () =>
    run("address", async () => {
      const value = await vehicleAddress(p.externalId);
      addressCache.set(key, value);
      setAddr({ key, value });
    });

  const onRefresh = () =>
    run("refresh", async () => {
      const r = await refreshVehicle(p.externalId);
      if (r.ok) setNote({ tone: "ok", text: t("kgRefreshSent") });
      else if (r.reason === "cooldown") setNote({ tone: "warn", text: tf("kgRefuseCooldown", { s: r.retryAfterS ?? 60 }) });
      else setNote({ tone: refusalTone(r.reason), text: t(refusalKey(r.reason)) });
    });

  const relayOutcome = (r: KepgeoBlockResult, cmd: "block" | "unblock"): Note => {
    switch (r.outcome) {
      case "ok":
        if (cmd === "unblock") return { tone: "ok", text: t(tm.blockedByScheduleAt ? "kgUnblockedNight" : "kgUnblocked") };
        return { tone: "ok", text: t("kgBlocked") };
      case "queued":
        return { tone: "info", text: t("kgQueued") };
      case "refused":
        return { tone: refusalTone(r.reason), text: t(refusalKey(r.reason)) };
      case "unconfirmed":
        return { tone: "warn", text: t("kgUnconfirmed") };
    }
  };

  // Первое нажатие — подтверждение словами; повтор раньше минуты — ещё одно
  // предупреждение. Команда уходит только со второго (третьего) нажатия.
  const askCommand = (cmd: "block" | "unblock") => {
    setNote(null);
    setForceRepeat(false);
    setConfirm(cmd);
  };
  const sendCommand = (cmd: "block" | "unblock") => {
    // Интервал меряется ОДНИМИ часами — телефона, в обработчике нажатия (не в
    // рендере): раньше отметка ставилась по часам телефона, а сравнивалась с
    // `now` сервера, и телефон, отстающий на пару минут, не предупреждал о
    // повторе никогда, а спешащий — всегда (аудит 27.09).
    const clickedAt = Date.now();
    if (!forceRepeat && isRepeatTooSoon(lastCommandAt.get(p.externalId) ?? null, clickedAt)) {
      setForceRepeat(true);
      return;
    }
    setConfirm(null);
    setForceRepeat(false);
    lastCommandAt.set(p.externalId, clickedAt);
    setNote({ tone: "warn", text: t("kgWaitingRelay") });
    run(cmd, async () => {
      const r = await (cmd === "block" ? blockVehicle(p.externalId) : unblockVehicle(p.externalId));
      setNote(relayOutcome(r, cmd));
    });
  };

  const onEta = () => {
    if (!("geolocation" in navigator)) {
      setNote({ tone: "warn", text: t("kgEtaNoGeo") });
      return;
    }
    setBusy("eta");
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        run("eta", async () => {
          const { seconds } = await vehicleEta(p.externalId, pos.coords.latitude, pos.coords.longitude);
          if (seconds === null) setNote({ tone: "warn", text: t("kgEtaMapsOff") });
          else {
            const { h, m } = etaParts(seconds);
            setNote({ tone: "ok", text: h > 0 ? tf("kgEtaHours", { h, m }) : tf("kgEtaMinutes", { m }) });
          }
        }),
      () => {
        setBusy(null);
        setNote({ tone: "warn", text: t("kgEtaNoGeo") });
      },
      { enableHighAccuracy: true, timeout: 8_000 },
    );
  };

  const openShares = () => {
    setSharesOpen((v) => !v);
    if (shares === null) run("shares", async () => setShares(await listVehicleShares(p.externalId)));
  };
  const onShare = (hours: number) =>
    run("share", async () => {
      const s = await createVehicleShare(p.externalId, hours);
      setShares((cur) => [s, ...(cur ?? [])]);
      setNote({ tone: "ok", text: t("kgShareCreated") });
    });
  const onRevoke = (k: string) =>
    run("revoke", async () => {
      await revokeVehicleShare(p.externalId, k);
      setShares((cur) => (cur ?? []).filter((s) => s.key !== k));
    });
  const onCopy = async (s: KepgeoShare) => {
    try {
      await navigator.clipboard.writeText(s.url);
      setCopied(s.key);
    } catch {
      setCopied(null);
    }
  };

  const links = routeLinks(p.lat, p.lon);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";
  const noteTone =
    note?.tone === "ok"
      ? "border-success/40 bg-success/10"
      : note?.tone === "err"
        ? "border-danger/40 bg-danger/10"
        : note?.tone === "info"
          ? "border-foreground/15 bg-foreground/[0.05]"
          : "border-warning/40 bg-warning/10";

  return (
    <div className="mt-3 space-y-3 border-t border-foreground/10 pt-3" onClick={stop}>
      {/* Телеметрия: две колонки, «—» там, где провайдер не знает. */}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
        <Row label={t("kgRowSpeed")} value={p.speedKmh != null ? tf("kgSpeed", { v: Math.round(p.speedKmh) }) : dash} />
        <Row label={t(odo?.labelKey ?? "kgRowOdometer")} value={odo ? `${nf.format(odo.km)} km` : dash} />
        {tm.chargePercent != null || (tm.fuelPercent == null && tm.charging != null) ? (
          <Row label={t("kgRowCharge")} value={`${tm.chargePercent != null ? `${nf.format(tm.chargePercent)} %` : dash}${tm.charging ? ` · ${t("kgCharging")}` : ""}`} />
        ) : (
          <Row label={t("kgRowFuel")} value={canFuel ?? (tm.fuelPercent != null ? `${nf.format(tm.fuelPercent)} %` : dash)} />
        )}
        <Row label={t("kgRowPower")} value={tm.powerV != null ? `${nf.format(tm.powerV)} V` : dash} />
        <Row label={t("kgRowIgnition")} value={p.ignition === null ? dash : t(p.ignition ? "kgIgnitionOn" : "kgIgnitionOff")} />
        {/* Строки «Связь» (online/offline по Traccar) нет — решение владельца 28.09:
            трекер на стоянке молчит по замыслу, а «нет связи» пугало. Давность
            видна по «Последнему контакту». */}
        <Row label={t("kgRowFix")} value={time(p.at)} />
        <Row label={t("kgRowLastUpdate")} value={tm.lastUpdateAt ? time(tm.lastUpdateAt) : dash} />
      </dl>

      {/* Шина CAN (184): главное сразу, остальное — по «Mehr». Молчит шина —
          одна строка тем, кто может это исправить (право «изменять»). */}
      {can && (can.main.length > 0 || can.more.length > 0) ? (
        <div className="rounded-xl border border-foreground/10 px-3 py-2">
          <p className="mb-1.5 text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{t("kgCanTitle")}</p>
          {can.main.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
              {can.main.map((r) => <Row key={r.labelKey} label={t(r.labelKey)} value={canValue(r)} />)}
            </dl>
          )}
          {canMore && can.more.length > 0 && (
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
              {can.more.map((r) =>
                r.copy ? (
                  <div key={r.labelKey} className="col-span-2 min-w-0">
                    <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{t(r.labelKey)}</dt>
                    <dd className="flex items-center gap-2 text-foreground">
                      <span className="truncate font-mono text-[12.5px]">{canValue(r)}</span>
                      <button type="button" className="text-xs text-accent underline" onClick={() => onCopyVin(r.copy!)} aria-label={t("kgCanCopyVin")}>
                        {copied === "vin" ? t("copied") : t("kgCanCopyVin")}
                      </button>
                    </dd>
                  </div>
                ) : (
                  <Row key={r.labelKey} label={t(r.labelKey)} value={canValue(r)} />
                ),
              )}
            </dl>
          )}
          {can.more.length > 0 && (
            <button type="button" className="mt-1.5 text-xs text-accent underline" onClick={() => setCanMore((v) => !v)} aria-expanded={canMore}>
              {canMore ? t("kgCanLess") : t("kgCanMore")}
            </button>
          )}
        </div>
      ) : !tm.can && (canCommand || canUnblock) ? (
        <p className="text-xs text-muted-foreground">{t("kgCanMissing")}</p>
      ) : null}

      {/* Реле — отдельной строкой: это то, из-за чего лист вообще открывают. */}
      <p className={`flex items-start gap-2 text-[13px] ${relay.blocked ? "text-danger" : relay.key === "kgRelayUnknown" || relayStale ? "text-muted-foreground" : "text-success"}`}>
        <AppIcon name="lock" className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="text-muted-foreground">{t("kgRowRelay")}: </span>
          {relay.key === "kgRelayScheduled"
            ? opensAt
              ? opensAt.weekday
                ? tf("kgRelayOpensOn", { day: weekdayLabels(locale, plan?.tz)[opensAt.weekday], time: opensAt.time })
                : tf("kgRelayOpensAt", { time: opensAt.time })
              : tf("kgRelayScheduled", { time: time(relay.since) })
            : relayStale
              ? t("kgRelayReadOnlyStale")
              : t(relay.key)}
        </span>
      </p>

      {/* Адрес: по кнопке, потом текстом. Наблюдатель без поддержки — строкой, почему нет. */}
      <div className="text-[13px]">
        {!canQuery ? (
          <p className="text-xs text-muted-foreground">{t("kgObserverSupportOnly")}</p>
        ) : addr.value === undefined ? (
          <button type="button" className={btn} onClick={onAddress} disabled={busy !== null}>
            <AppIcon name="map" className={`size-4 ${busy === "address" ? "animate-pulse" : ""}`} />
            {t("kgAddress")}
          </button>
        ) : (
          <p className="text-foreground">
            <span className="text-muted-foreground">{t("kgAddress")}: </span>
            {addr.value ?? t("kgAddressNone")}
          </p>
        )}
      </div>

      {note && <p className={`rounded-xl border px-3 py-2 text-xs text-foreground ${noteTone}`}>{note.text}</p>}

      {/* Подтверждение команды — на месте, без диалога браузера. */}
      {confirm && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <p className="text-foreground">
            {forceRepeat
              ? t("kgRepeatSoon")
              : confirm === "unblock"
                ? t("kgUnblockConfirm")
                : t(p.state === "moving" || p.ignition === true ? "kgBlockConfirmActive" : "kgBlockConfirm")}
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={`${btn} !border-accent/60 !bg-accent/20`} onClick={() => sendCommand(confirm)} disabled={busy !== null}>
              {t("kgConfirmSend")}
            </button>
            <button type="button" className={btn} onClick={() => setConfirm(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {/* Команды. */}
      {(canCommand || canUnblock) ? (
        <div className="flex flex-wrap gap-2">
          {canRefresh && (
            <button type="button" className={btn} onClick={onRefresh} disabled={busy !== null}>
              <AppIcon name="refresh" className={`size-4 ${busy === "refresh" ? "animate-spin" : ""}`} />
              {t("kgRefreshVehicle")}
            </button>
          )}
          {canUnblockNow && (
            <button type="button" className={`${btn} !border-success/50 !bg-success/15`} onClick={() => askCommand("unblock")} disabled={busy !== null}>
              <AppIcon name="key" className={`size-4 ${busy === "unblock" ? "animate-pulse" : ""}`} />
              {t("kgUnblock")}
            </button>
          )}
          {!relay.blocked && canBlock && (
            <button type="button" className={`${btn} !border-danger/50 !bg-danger/15`} onClick={() => askCommand("block")} disabled={busy !== null}>
              <AppIcon name="lock" className={`size-4 ${busy === "block" ? "animate-pulse" : ""}`} />
              {t("kgBlock")}
            </button>
          )}
          {canSeeShares && (
            <button type="button" className={btn} onClick={openShares} disabled={busy !== null} aria-expanded={sharesOpen}>
              <AppIcon name="globe" className="size-4" />
              {t("kgShare")}
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("kgCommandsNoRight")}</p>
      )}
      {readOnly && canUnblock && <p className="text-xs text-muted-foreground">{t("kgCommandsReadOnly")}</p>}

      {/* Ссылка клиенту: срок, активные, отозвать. */}
      {sharesOpen && canSeeShares && (
        <div className="space-y-2 rounded-xl border border-foreground/10 bg-background/40 p-3 text-[13px]">
          {/* Выпуск новой ссылки — только с пишущей подпиской; при read_only — список и отзыв. */}
          {canCommand && (
            <>
              <p className="text-muted-foreground">{t("kgShareFor")}</p>
              <div className="flex flex-wrap gap-2">
                {SHARE_HOUR_OPTIONS.map((h) => (
                  <button key={h} type="button" className={btn} onClick={() => onShare(h)} disabled={busy !== null}>
                    {t(SHARE_LABEL[h])}
                  </button>
                ))}
              </div>
            </>
          )}
          <p className="pt-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">{t("kgShareActive")}</p>
          {shares === null ? (
            <p className="text-muted-foreground">…</p>
          ) : shares.length === 0 ? (
            <p className="text-muted-foreground">{t("kgShareNone")}</p>
          ) : (
            <ul className="space-y-2">
              {shares.map((s) => (
                <li key={s.key} className="flex flex-wrap items-center gap-2">
                  <a href={s.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-accent underline">
                    {s.url}
                  </a>
                  <span className="text-xs text-muted-foreground">{tf("kgShareUntil", { time: time(s.expiresAt) })}</span>
                  <button type="button" className={btn} onClick={() => onCopy(s)}>
                    {copied === s.key ? t("copied") : t("kgShareCopy")}
                  </button>
                  <button type="button" className={btn} onClick={() => onRevoke(s.key)} disabled={busy !== null}>
                    {t("kgShareRevoke")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Ночной график (этап 4): чтение — всем с правом на карту, запись — как команды. */}
      <NightPlanBlock externalId={p.externalId} canRead={canQuery} canEdit={canCommand} canClear={canUnblock} onSchedule={setPlan} />

      {/* Маршрут и «как далеко до меня» — чтение, доступно всем с правом на карту. */}
      <div className="flex flex-wrap gap-2">
        <a href={links.apple} target="_blank" rel="noreferrer" className={btn}>
          <AppIcon name="target" className="size-4" />
          {t("kgRoute")} · {t("kgRouteApple")}
        </a>
        <a href={links.google} target="_blank" rel="noreferrer" className={btn}>
          {t("kgRouteGoogle")}
        </a>
        {canQuery && (
          <button type="button" className={btn} onClick={onEta} disabled={busy !== null}>
            <AppIcon name="clock" className={`size-4 ${busy === "eta" ? "animate-pulse" : ""}`} />
            {t("kgEta")}
          </button>
        )}
        {/* Лента событий этой машины (этап 4). */}
        <button type="button" onClick={() => onOpenEvents(p.externalId)} className={btn}>
          <AppIcon name="bell" className="size-4" />
          {t("kgEventsTitle")}
        </button>
      </div>

      <div className="flex flex-wrap gap-3 text-sm">
        {/* Без права на автопарк ссылка вела бы на редирект обратно сюда. */}
        {!p.unmatched && p.vehicleId && canOpenVehicle && (
          <Link href={`/fleet/${p.vehicleId}`} prefetch={false} className="text-accent underline">
            {t("kgOpenVehicle")}
          </Link>
        )}
        {/* История (этап 3) — по veh_N точки, поэтому есть и у точки без машины в парке. */}
        <button type="button" onClick={() => onOpenHistory(p.externalId)} className="text-accent underline">
          {t("kgHistTitle")}
        </button>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
      <dd className="truncate text-foreground">{value}</dd>
    </div>
  );
}
