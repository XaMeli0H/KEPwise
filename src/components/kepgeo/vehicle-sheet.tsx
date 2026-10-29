"use client";

// Лист машины на карте KEPgeo (спек 2026-09-26, § 7, этап 2; переделка владельца
// 30.09): телеметрия и реле на виду, «обновить» — значком справа вверху, всё
// остальное — в меню ⋯ там же: блокировка, маршрут (Apple · Google · Waze),
// события и история этой машины, карточка машины. Ночного графика в листе нет
// (владелец 12.10): он задаётся только во вкладке «Блокировки»; лист лишь
// говорит строкой реле, что машина заперта по графику.
// Адрес, «как далеко до меня», ссылка клиенту и «последний замер» убраны
// (владелец 30.09: адрес не работал, остальное лишнее для диспетчера).
//
// Правила, которые здесь держатся:
//  - без права «KEPgeo: изменять» команд нет, есть подпись, кто их ставит; при
//    read_only остаются только «убирающие» действия (уровень `undo`):
//    «Разблокировать» (решение 9 и его расширение владельцем 26.09; «Убрать
//    график» — во вкладке «Блокировки»). «Разблокировать» при read_only видна ВСЕГДА: крон такую фирму не
//    тянет, сохранённое реле устарело, и «не заблокирована» было бы
//    утверждением без данных (T3);
//  - наблюдатель платформы без сессии поддержки не спрашивает провайдера от
//    имени фирмы (обновление) — строка «открой режим поддержки» (R1);
//  - блокировка — с подтверждением словами и ожиданием до 45 с; исход —
//    словами: заблокировано / в очереди / отказ: едет / не подтверждено;
//  - повтор команды раньше минуты — предупреждение, не вторая команда молча;
//  - никакого Date.now() в рендере (react-hooks/purity): часы читаются только в
//    обработчике нажатия.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import Link from "next/link";
import { locationsOpenHref } from "@/lib/auth/scope";
import { useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { blockVehicle, refreshVehicle, unblockVehicle } from "@/lib/actions/kepgeo";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { KepgeoBlockResult } from "@/lib/telematics/kepgeo";
import { canFuelText, canRows, cardOdometer, fuelNeedsTank, isRepeatTooSoon, refusalKey, refusalTone, relayState, routeLinks, unblockVisible, type CanRow } from "@/lib/telematics/kepgeo-card";
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import type { MapPoint } from "@/lib/telematics/map";
import { AppIcon } from "@/components/ui/app-icon";
import { lastCommandAt } from "@/lib/telematics/command-memory";
import { ZonePlace } from "./zone-kind";


type Busy = "refresh" | "block" | "unblock" | null;
// `info` — серое, без тревоги: молчащий на стоянке трекер и очередь команды (28.09).
type Note = { tone: "ok" | "info" | "warn" | "err"; text: string } | null;

export function VehicleSheet({
  p,
  zone,
  time,
  canCommand,
  canUnblock,
  readOnly,
  canQuery = true,
  canOpenVehicle,
  canEditVehicle = false,
  onOpenEvents,
  onOpenActions,
  onOpenHistory,
  activeOrgId,
  depotName,
}: {
  p: MapPoint;
  /**
   * Активная организация экрана. Машина другого депо (карта «Hauptstandort», 29.10)
   * открывается входом в её депо: карточка принадлежит одной локации.
   */
  activeOrgId?: string;
  /** Имя депо машины — только на карте из нескольких депо; иначе строки нет. */
  depotName?: string | null;
  /** Зона, в которой стоит машина (`zoneOfPoint`); null — вне зон или зон нет. */
  zone: KepgeoZone | null;
  time: (iso: string | null) => string;
  /** Право «изменять» + подписка пишет + не наблюдатель: все команды. */
  canCommand: boolean;
  /** Право «изменять» без биллинга: «убирающие» действия уровня `undo` (решение 9). */
  canUnblock: boolean;
  readOnly: boolean;
  /** Можно спрашивать провайдера от имени фирмы: не наблюдатель без сессии поддержки. */
  canQuery?: boolean;
  canOpenVehicle: boolean;
  /** Может править машины автопарка: только ему ссылка в правку карточки (объём бака). */
  canEditVehicle?: boolean;
  /** Лента событий этой машины — в той же шторке, без перехода. */
  onOpenEvents: (externalId: string) => void;
  /** «Действия» — журнал команд этой машины (30.09: вместо вкладки «Журнал»). */
  onOpenActions: (externalId: string) => void;
  /** История этой машины — в той же шторке, трек на той же карте. */
  onOpenHistory: (externalId: string) => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  // Машина другого депо — обычной ссылкой через `/locations/open` (GET меняет локацию;
  // `<Link>` предзагрузил бы его и молча переключил депо — сторож locations-open-links).
  const otherDepot = p.orgId && activeOrgId && p.orgId !== activeOrgId ? p.orgId : null;
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<Note>(null);
  const [confirm, setConfirm] = useState<"block" | "unblock" | null>(null);
  const [forceRepeat, setForceRepeat] = useState(false);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState<"closed" | "open" | "route">("closed");
  // Блок CAN: сначала главное, остальное — по «Mehr» (на телефоне лист и так длинный).
  const [canMore, setCanMore] = useState(false);
  const [, startTransition] = useTransition();

  const tm = p.telemetry;
  const relay = relayState(tm);
  const nf = new Intl.NumberFormat(locale);
  const dash = "—";
  const canRefresh = canCommand;
  const canBlock = canCommand;
  // При read_only реле в базе не обновляется (крон фирму не тянет) — кнопку не
  // прячем за устаревшим «не заблокирована»: провайдер ответит сам (T3).
  const relayStale = readOnly && !relay.blocked;
  // «Нет данных» о реле — «Разблокировать» видна рядом с «Блокировать» (M1).
  const canUnblockNow = canUnblock && unblockVisible(relay, readOnly);
  // Шина CAN (184): пробег со щитка сильнее плоского поля, топливо — литры и %.
  const odo = cardOdometer(tm);
  const canFuel = tm.can ? canFuelText(tm.can, nf, (v) => tf("kgCanLitersV", { v })) : null;
  const can = tm.can ? canRows(tm.can, locale, p.ignition) : null;
  const canValue = (r: CanRow) => ("text" in r.value ? r.value.text : tf(r.value.key, { v: r.value.v }));
  const onCopyVin = async (vin: string) => {
    try {
      await navigator.clipboard.writeText(vin);
      setCopied(true);
    } catch {
      setCopied(false);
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
    setMenu("closed");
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

  const links = routeLinks(p.lat, p.lon);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";
  const iconBtn = "grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.07] active:scale-95 disabled:opacity-50";
  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted disabled:opacity-50";
  const noteTone =
    note?.tone === "ok"
      ? "border-success/40 bg-success/10"
      : note?.tone === "err"
        ? "border-danger/40 bg-danger/10"
        : note?.tone === "info"
          ? "border-foreground/15 bg-foreground/[0.05]"
          : "border-warning/40 bg-warning/10";
  const close = () => setMenu("closed");
  const backdrop = useBackdropDismiss(close);
  const showVehicle = !p.unmatched && p.vehicleId && canOpenVehicle;

  return (
    <div className="mt-3 space-y-3 border-t border-foreground/10 pt-3" onClick={stop}>
      {/* Справа вверху карточки: «обновить» значком и меню ⋯ (владелец 30.09). */}
      <div className="absolute right-2 top-2 flex items-center gap-0.5">
        {canRefresh && (
          <button type="button" className={iconBtn} onClick={onRefresh} disabled={busy !== null} aria-label={t("kgRefreshPosition")} title={t("kgRefreshPosition")}>
            <AppIcon name="refresh" className={`size-4.5 ${busy === "refresh" ? "animate-spin" : ""}`} />
          </button>
        )}
        <div className="relative">
          <button
            type="button"
            className={iconBtn}
            onClick={() => setMenu((m) => (m === "closed" ? "open" : "closed"))}
            aria-haspopup="menu"
            aria-expanded={menu !== "closed"}
            aria-label={t("more")}
          >
            <AppIcon name="more" className="size-5" />
          </button>
          {/* Меню — снизу во весь экран поверх всего (как «Поделиться» в iOS): у раскрытой
              карточки на полувысоте шторки выпадающему меню не хватало места, нижние
              пункты уходили под навигацию. Портал — чтобы шторку не резала своя прокрутка. */}
          {menu !== "closed" &&
            createPortal(
              <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:pb-4" {...backdrop}>
                {/* Шириной колонки приложения: на компьютере меню во всю ширину окна
                    выглядело чужим (владелец 30.09) — там это плашка с отступом снизу. */}
                <div
                  role="menu"
                  aria-label={p.plate}
                  onClick={stop}
                  className="w-full max-w-lg rounded-t-3xl border-t border-border bg-[var(--card)] p-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:border sm:pb-2"
                >
                  <p className="px-3 pb-1 pt-2 text-sm font-semibold">{p.plate}</p>
                  {menu === "route" ? (
                    <>
                      <p className="px-3 pb-1 text-xs text-muted-foreground">{t("kgRouteBuild")}</p>
                      <a role="menuitem" href={links.apple} target="_blank" rel="noreferrer" className={item} onClick={close}>
                        <AppIcon name="map" className="size-4.5 shrink-0" /> {t("kgRouteApple")}
                      </a>
                      <a role="menuitem" href={links.google} target="_blank" rel="noreferrer" className={item} onClick={close}>
                        <AppIcon name="map" className="size-4.5 shrink-0" /> {t("kgRouteGoogle")}
                      </a>
                      <a role="menuitem" href={links.waze} target="_blank" rel="noreferrer" className={item} onClick={close}>
                        <AppIcon name="map" className="size-4.5 shrink-0" /> {t("kgRouteWaze")}
                      </a>
                    </>
                  ) : (
                    <>
                      {canUnblockNow && (
                        <button type="button" role="menuitem" className={`${item} text-success`} onClick={() => askCommand("unblock")} disabled={busy !== null}>
                          <AppIcon name="key" className="size-4.5 shrink-0" /> {t("kgUnblock")}
                        </button>
                      )}
                      {!relay.blocked && canBlock && (
                        <button type="button" role="menuitem" className={`${item} text-danger`} onClick={() => askCommand("block")} disabled={busy !== null}>
                          <AppIcon name="lock" className="size-4.5 shrink-0" /> {t("kgBlock")}
                        </button>
                      )}
                      <button type="button" role="menuitem" className={item} onClick={() => setMenu("route")}>
                        <AppIcon name="target" className="size-4.5 shrink-0" /> {t("kgRouteBuild")}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={item}
                        onClick={() => {
                          close();
                          onOpenEvents(p.externalId);
                        }}
                      >
                        <AppIcon name="bell" className="size-4.5 shrink-0" /> {t("kgEventsTitle")}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={item}
                        onClick={() => {
                          close();
                          onOpenActions(p.externalId);
                        }}
                      >
                        <AppIcon name="file" className="size-4.5 shrink-0" /> {t("kgActionsTitle")}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={item}
                        onClick={() => {
                          close();
                          onOpenHistory(p.externalId);
                        }}
                      >
                        <AppIcon name="clock" className="size-4.5 shrink-0" /> {t("kgHistTitle")}
                      </button>
                      {/* Без права на автопарк ссылка вела бы на редирект обратно сюда. */}
                      {showVehicle && (
                        otherDepot ? (
                          <a role="menuitem" href={locationsOpenHref(otherDepot, `/fleet/${p.vehicleId}`)} className={`${item} border-t border-border`} onClick={close}>
                            <AppIcon name="truck" className="size-4.5 shrink-0" /> {t("kgOpenVehicle")}
                          </a>
                        ) : (
                          <Link role="menuitem" href={`/fleet/${p.vehicleId}`} prefetch={false} className={`${item} border-t border-border`} onClick={close}>
                            <AppIcon name="truck" className="size-4.5 shrink-0" /> {t("kgOpenVehicle")}
                          </Link>
                        )
                      )}
                    </>
                  )}
                  <button type="button" className={`${item} mt-1 justify-center border-t border-border text-muted-foreground`} onClick={close}>
                    {t("cancel")}
                  </button>
                </div>
              </div>,
              document.body,
            )}
        </div>
      </div>

      {/* Телеметрия: две колонки, «—» там, где провайдер не знает. */}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
        {depotName && <Row className="col-span-2" label={t("kgRowDepot")} value={depotName} />}
        {/* «Место» (спек 2026-10-27, § 3.5): значок и имя зоны цветом типа; вне
            зон — серое «вне зон». Во всю ширину: пары строк ниже не сдвигаются. */}
        <Row
          className="col-span-2"
          label={t("kgRowPlace")}
          node={zone ? <ZonePlace zone={zone} className="max-w-full font-medium" /> : <span className="text-muted-foreground">{t("kgOutsideZones")}</span>}
        />
        <Row label={t("kgRowSpeed")} value={p.speedKmh != null ? tf("kgSpeed", { v: Math.round(p.speedKmh) }) : dash} />
        <Row label={t(odo?.labelKey ?? "kgRowOdometer")} value={odo ? `${nf.format(odo.km)} km` : dash} />
        {tm.chargePercent != null || (tm.fuelPercent == null && tm.charging != null) ? (
          <Row label={t("kgRowCharge")} value={`${tm.chargePercent != null ? `${nf.format(tm.chargePercent)} %` : dash}${tm.charging ? ` · ${t("kgCharging")}` : ""}`} />
        ) : (
          <Row label={t("kgRowFuel")} value={canFuel ?? (tm.fuelPercent != null ? `${nf.format(tm.fuelPercent)} %` : dash)} />
        )}
        {/* Процент есть, а литров нет: KEPgeo не знает объём бака и литры не
            считает. Говорим причину, а не оставляем человека гадать, почему у
            MAN литры есть, а у Sprinter нет; кто может править машину — сразу
            в правку карточки, где объём и вписывают. Тому, кто машину только
            видит, ссылку не даём: правки для него там нет, это был бы тупик. */}
        {fuelNeedsTank(tm.can) && (
          <p className="col-span-2 text-xs text-muted-foreground">
            {t("kgFuelNoTank")}
            {showVehicle && canEditVehicle && (
              <>
                {" "}
                {otherDepot ? (
                  <a href={locationsOpenHref(otherDepot, `/fleet/${p.vehicleId}?edit=1`)} className="underline underline-offset-2">
                    {t("kgFuelNoTankFix")}
                  </a>
                ) : (
                  <Link href={`/fleet/${p.vehicleId}?edit=1`} prefetch={false} className="underline underline-offset-2">
                    {t("kgFuelNoTankFix")}
                  </Link>
                )}
              </>
            )}
          </p>
        )}
        <Row label={t("kgRowPower")} value={tm.powerV != null ? `${nf.format(tm.powerV)} V` : dash} />
        <Row label={t("kgRowIgnition")} value={p.ignition === null ? dash : t(p.ignition ? "kgIgnitionOn" : "kgIgnitionOff")} />
        {/* «Обновлено» — последний контакт трекера; «последний замер» убран (владелец
            30.09): два времени рядом путали. Строки «Связь» нет (решение 28.09). */}
        <Row label={t("kgRowUpdated")} value={tm.lastUpdateAt ? time(tm.lastUpdateAt) : p.at ? time(p.at) : dash} />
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
                        {copied ? t("copied") : t("kgCanCopyVin")}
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
          {/* Сам график лист не читает (12.10): «с какого времени» — из пометки трекера,
              окно и дни — во вкладке «Блокировки». */}
          {relay.key === "kgRelayScheduled"
            ? tf("kgRelayScheduled", { time: time(relay.since) })
            : relayStale
              ? t("kgRelayReadOnlyStale")
              : t(relay.key)}
        </span>
      </p>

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

      {/* Почему нет команд — словами (права и подписка), а не пустым местом. */}
      {!canQuery ? (
        <p className="text-xs text-muted-foreground">{t("kgObserverSupportOnly")}</p>
      ) : !(canCommand || canUnblock) ? (
        <p className="text-xs text-muted-foreground">{t("kgCommandsNoRight")}</p>
      ) : null}
      {readOnly && canUnblock && <p className="text-xs text-muted-foreground">{t("kgCommandsReadOnly")}</p>}
    </div>
  );
}

function Row({ label, value, node, className }: { label: string; className?: string } & ({ value: string; node?: never } | { node: ReactNode; value?: never })) {
  return (
    <div className={`min-w-0 ${className ?? ""}`}>
      <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
      <dd className="truncate text-foreground">{node ?? value}</dd>
    </div>
  );
}
