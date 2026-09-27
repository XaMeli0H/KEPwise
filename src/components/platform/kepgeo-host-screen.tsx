"use client";

// Экран хост-управления KEPgeo (`/platform/kepgeo`, спек 2026-09-26 § 7):
// паспорт, три блока — Фирмы (комнаты ↔ организации), Трекеры (склад и
// раздача), Журнал (30 дней). Каждый отказ Telematic показывается словами из
// `reason`, не «Ошибка». Стиль — как у карточек `/platform`.
//
// Всё, что здесь нажимают, идёт в server actions `platform-kepgeo.ts`; ключ
// хоста в браузер не попадает. Данные экрана — снимок на момент рендера;
// после действия страница перечитывается (`revalidatePath`).
//
// Списки KEPgeo приходят `null`, если их вызов `/h1` упал (/qa 26.09, E1):
// «не загрузилось» говорится словами, а не пустым складом, «комнаты ещё нет»
// и нулями на вкладках. Кнопки блока гаснут по СВОЕМУ вызову: упавший паспорт
// не запирает действия с фирмами, если список комнат пришёл.

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { PlatePicker } from "@/components/kepgeo-shared/plate-picker";
import { useI18n } from "@/lib/i18n/context";
import { formatDateTime, formatTime } from "@/lib/i18n/datetime";
import { agoParts } from "@/lib/telematics/ago";
import {
  assignTracker,
  connectOrgKepgeo,
  deleteTracker,
  linkOrgRoom,
  registerTracker,
  rotateOrgKepgeoKey,
  setRoomEnabled,
  setRoomLimits,
  syncOrgRoomName,
  setTrackerPlate,
  unassignTracker,
  unblockTracker,
  unlinkOrgRoom,
  type KepgeoHostResult,
} from "@/lib/actions/platform-kepgeo";
import type { HostDevice, HostJournalEntry, HostPassport, HostRoom, HostUnknownDevice } from "@/lib/telematics/kepgeo-host";

export interface HostOrgRow {
  id: string;
  name: string;
  /** Флаг платформы `kepgeo_enabled` (180). */
  enabled: boolean;
  /** `organizations.kepgeo_room_id` (183). */
  roomId: number | null;
  /** В секрете фирмы лежит именно ключ KEPgeo. */
  hasKey: boolean;
  /** Подключение провайдера kepgeo включено. */
  connected: boolean;
  provider: string | null;
  syncStatus: string | null;
  syncMessage: string | null;
  syncErrorAt: string | null;
  syncedAt: string | null;
  vehicles: number;
  /** Номера машин компании (с депо) без трекера — подсказки при назначении. */
  freePlates: string[];
  /** Все номера автопарка компании — пометка «такой машины нет». */
  fleetPlates: string[];
}

export interface HostState {
  /** Ключ `KEPGEO_HOST_KEY` задан (кабинет или env). */
  configured: boolean;
  ok: boolean;
  error: string | null;
  reason: string | null;
  /** Последний удачный ответ `/h1` в этом процессе; null — связи ещё не было. */
  lastOkAt: string | null;
}

type Tab = "rooms" | "devices" | "journal";
type DeviceFilter = "all" | "free" | "offline" | `room:${number}`;

const TZ = "Europe/Berlin";
const card = "rounded-2xl bg-card p-4 shadow-sm";
const btn = "min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50";
const btnPrimary = "min-h-9 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50";
const btnDanger = "min-h-9 rounded-lg border border-danger/40 px-3 text-xs text-danger hover:bg-danger/10 disabled:opacity-50";
const input = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";
// Поле номера в формах трекера — под палец: рядом крупные кнопки подсказок.
const plateInput = "min-h-11 w-full rounded-lg border border-border bg-card px-2 text-sm sm:w-56";

export function KepgeoHostScreen({
  locale,
  serverNow,
  host,
  passport,
  orgs,
  rooms,
  devices,
  unknown,
  journal,
}: {
  locale: string;
  serverNow: string;
  host: HostState;
  passport: HostPassport | null;
  orgs: HostOrgRow[];
  /** null — вызов `/h1` не удался: список не загружен (не «пусто»). */
  rooms: HostRoom[] | null;
  devices: HostDevice[] | null;
  unknown: HostUnknownDevice[] | null;
  journal: HostJournalEntry[] | null;
}) {
  const { t, tf, tError } = useI18n();
  const [tab, setTab] = useState<Tab>("rooms");
  const now = useMemo(() => new Date(serverNow), [serverNow]);

  /** Отказ словами: код словаря + сырая причина, если код общий. */
  const explain = (r: KepgeoHostResult): string | null => {
    if (r.ok) return null;
    const text = tError(r.error);
    const showReason = r.reason && (r.error === "kgHostRefused" || r.error === "error" || r.error === "kgHostBadInput");
    return showReason ? `${text} (${r.reason})` : text;
  };

  const ago = (iso: string | null): string => {
    const p = agoParts(iso, now);
    if (!p) return "—";
    return p.key === "kgAgoJustNow" ? t(p.key) : tf(p.key, { n: p.n });
  };

  // Счётчик не загруженного списка — «—», не 0.
  const tabs: [Tab, string, number | null][] = [
    ["rooms", t("kgHostTabFirms"), orgs.length],
    ["devices", t("kgHostTabTrackers"), devices?.length ?? null],
    ["journal", t("kgHostTabJournal"), journal?.length ?? null],
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">
          <AppIcon name="map" className="inline size-5 -translate-y-px" /> {t("kgHostTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("kgHostSubtitle")}</p>
      </div>

      {/* Связь с KEPgeo: без ключа — куда его вставить; без связи — с какого времени. */}
      {!host.configured ? (
        <div className="rounded-xl border border-warning/30 bg-warning/[.07] p-3 text-sm">
          <p className="font-medium">{t("kgHostNoKeyTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {t("kgHostNoKeyHint")}{" "}
            <Link href="/platform" className="text-accent hover:underline">{t("platform")}</Link>
          </p>
        </div>
      ) : !host.ok ? (
        <div className="rounded-xl border border-danger/25 bg-danger/[.07] p-3 text-sm">
          <p className="font-medium">
            {host.lastOkAt
              ? tf("kgHostDownSince", { time: formatTime(host.lastOkAt, TZ, locale) })
              : t("kgHostDownNever")}
          </p>
          <p className="text-xs text-muted-foreground">
            {host.error ? tError(host.error) : ""}
            {host.reason ? ` (${host.reason})` : ""}
          </p>
        </div>
      ) : null}

      {/* Паспорт */}
      {passport && (
        <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-5">
          {[
            { v: passport.version ?? "—", k: "kgHostPassVersion" },
            { v: passport.rooms ?? rooms?.length ?? "—", k: "kgHostPassRooms" },
            { v: passport.devices ?? devices?.length ?? "—", k: "kgHostPassDevices" },
            { v: passport.online ?? "—", k: "kgHostPassOnline" },
            {
              v: passport.scheduler.running == null ? "—" : passport.scheduler.running ? t("kgHostSchedulerOk") : t("kgHostSchedulerDown"),
              k: "kgHostPassScheduler",
              tone: passport.scheduler.running === false ? "text-danger" : passport.scheduler.running ? "text-success" : "",
            },
          ].map(({ v, k, tone }) => (
            <div key={k} className="rounded-xl bg-card p-3 shadow-sm">
              <p className={`font-semibold tabular-nums ${tone ?? ""}`}>{String(v)}</p>
              <p className="text-muted-foreground">{t(k)}</p>
            </div>
          ))}
        </div>
      )}
      {passport?.lastPositionAt && (
        <p className="text-xs text-muted-foreground">
          {tf("kgHostLastPosition", { time: formatDateTime(passport.lastPositionAt, TZ, locale) })}
          {passport.scheduler.lastRunAt && ` · ${tf("kgHostSchedulerLastRun", { time: formatTime(passport.scheduler.lastRunAt, TZ, locale) })}`}
        </p>
      )}

      {/* Вкладки */}
      <nav className="grid grid-cols-3 gap-1 rounded-2xl bg-card p-1 shadow-sm" aria-label={t("kgHostTitle")}>
        {tabs.map(([key, label, n]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-medium ${tab === key ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted"}`}
          >
            {label}
            <span className={`text-[11px] tabular-nums ${tab === key ? "opacity-80" : "text-muted-foreground"}`}>{n ?? "—"}</span>
          </button>
        ))}
      </nav>

      {tab === "rooms" && (
        <RoomsBlock orgs={orgs} rooms={rooms} devices={devices ?? []} hostOk={host.configured && rooms !== null} locale={locale} nowMs={now.getTime()} explain={explain} ago={ago} />
      )}
      {tab === "devices" && (
        <DevicesBlock orgs={orgs} rooms={rooms ?? []} devices={devices} unknown={unknown ?? []} hostOk={host.configured && devices !== null} locale={locale} explain={explain} ago={ago} />
      )}
      {tab === "journal" && <JournalBlock journal={journal} rooms={rooms ?? []} locale={locale} />}
    </div>
  );
}

// ─── Фирмы ──────────────────────────────────────────────────────────────────

function RoomsBlock({
  orgs,
  rooms: loadedRooms,
  devices,
  hostOk,
  locale,
  nowMs,
  explain,
  ago,
}: {
  orgs: HostOrgRow[];
  /** null — список комнат не загружен: ни «комнаты нет», ни формы создания. */
  rooms: HostRoom[] | null;
  devices: HostDevice[];
  hostOk: boolean;
  locale: string;
  /** Часы сервера на момент рендера: срок комнаты сравниваем с ними, не с часами браузера. */
  nowMs: number;
  explain: (r: KepgeoHostResult) => string | null;
  ago: (iso: string | null) => string;
}) {
  const { t, tf } = useI18n();
  const roomsLoaded = loadedRooms !== null;
  const rooms = loadedRooms ?? [];
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const roomByOrg = new Map<string, HostRoom>();
  for (const r of rooms) if (r.kepwiseOrgId) roomByOrg.set(r.kepwiseOrgId, r);
  const boundRoomIds = new Set<number>();
  for (const o of orgs) {
    const r = roomByOrg.get(o.id) ?? (o.roomId ? roomById.get(o.roomId) : undefined);
    if (r) boundRoomIds.add(r.id);
  }
  const orphanRooms = rooms.filter((r) => !boundRoomIds.has(r.id));
  const orgsWithoutRoom = orgs.filter((o) => !roomByOrg.has(o.id) && !(o.roomId && roomById.has(o.roomId)));

  return (
    <div className="space-y-3">
      {orgs.length === 0 && <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostNoFirms")}</p>}
      {orgs.map((o) => (
        <OrgCard
          key={o.id}
          org={o}
          room={roomByOrg.get(o.id) ?? (o.roomId ? roomById.get(o.roomId) ?? null : null)}
          roomDevices={devices.filter((d) => d.roomId != null && d.roomId === (roomByOrg.get(o.id)?.id ?? o.roomId))}
          roomsLoaded={roomsLoaded}
          hostOk={hostOk}
          locale={locale}
          nowMs={nowMs}
          explain={explain}
          ago={ago}
        />
      ))}

      {/* Комнаты без организации: «Привязать к…» (ключ при привязке не перевыпускается). */}
      {orphanRooms.length > 0 && (
        <section className={`${card} space-y-2`}>
          <p className="text-sm font-medium">{t("kgHostOrphanRooms")} · {orphanRooms.length}</p>
          <p className="text-xs text-muted-foreground">{t("kgHostOrphanHint")}</p>
          <ul className="divide-y divide-border">
            {orphanRooms.map((r) => (
              <OrphanRoomRow key={r.id} room={r} candidates={orgsWithoutRoom} hostOk={hostOk} explain={explain} ago={ago} />
            ))}
          </ul>
          {orgsWithoutRoom.length === 0 && <p className="text-xs text-muted-foreground">{tf("kgHostNoFreeFirms", { n: 0 })}</p>}
        </section>
      )}
    </div>
  );
}

function OrgCard({
  org,
  room,
  roomDevices,
  roomsLoaded,
  hostOk,
  locale,
  nowMs,
  explain,
  ago,
}: {
  org: HostOrgRow;
  room: HostRoom | null;
  roomDevices: HostDevice[];
  /** Список комнат пришёл из KEPgeo; нет — «комнаты нет» не утверждаем. */
  roomsLoaded: boolean;
  hostOk: boolean;
  locale: string;
  nowMs: number;
  explain: (r: KepgeoHostResult) => string | null;
  ago: (iso: string | null) => string;
}) {
  const { t, tf } = useI18n();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [deviceLimit, setDeviceLimit] = useState(String(Math.max(5, org.vehicles)));
  const [userLimit, setUserLimit] = useState("3");
  const [limitsOpen, setLimitsOpen] = useState(false);

  const otherProvider = org.provider && org.provider !== "kepgeo" && org.provider !== "none" ? org.provider : null;
  const blocked = roomDevices.filter((d) => d.relay === true).length;
  const scheduled = roomDevices.filter((d) => d.blockedByScheduleAt).length;

  const act = (fn: () => Promise<KepgeoHostResult>) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      const err = explain(r);
      if (err) setMsg({ tone: "err", text: err });
      else if (r.ok && r.info) setMsg({ tone: "ok", text: t(r.info) });
    });
  };

  const connect = async () => {
    if (otherProvider && !(await confirm(tf("orgKepgeoOtherProvider", { provider: otherProvider })))) return;
    act(() => connectOrgKepgeo(org.id, { deviceLimit: Number(deviceLimit) || 10, userLimit: Number(userLimit) || 3, replace: Boolean(otherProvider) }));
  };

  // Состояние строкой: подключено / включено, но фирма выключила / комната
  // выключена хостом / ключ отозван (401 у крона) / не подключено.
  const keyRevoked = org.syncStatus === "error" && /Schlüssel|ungültig|401/i.test(org.syncMessage ?? "");
  const state = room?.disabled
    ? { text: t("kgHostStateRoomDisabled"), tone: "text-danger" }
    : keyRevoked
      ? { text: t("kgHostStateKeyRevoked"), tone: "text-danger" }
      : org.enabled && org.connected
        ? { text: t("orgKepgeoOn"), tone: "text-success" }
        : org.enabled
          ? { text: t("orgKepgeoPaused"), tone: "text-warning" }
          : { text: t("orgKepgeoOff"), tone: "text-muted-foreground" };

  return (
    <details className={`group/card ${card} p-0`}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-1.5 font-semibold">
            <span className="truncate">{org.name}</span>
            <span className={`text-xs font-normal ${state.tone}`}>{state.text}</span>
          </p>
          <p className="flex flex-wrap items-center gap-x-3 text-xs tabular-nums text-muted-foreground">
            <span><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {org.vehicles}</span>
            {room ? (
              <>
                <span>{t("kgHostRoom")} #{room.id}{room.name !== org.name ? ` · ${room.name}` : ""}</span>
                <span>{t("kgHostTrackersN")}: {room.devices ?? roomDevices.length}{room.deviceLimit != null ? ` / ${room.deviceLimit}` : ""}</span>
                {room.lastSeen && <span>{t("kgHostLastSeen")}: {ago(room.lastSeen)}</span>}
              </>
            ) : !roomsLoaded ? (
              <span>{org.roomId ? `${t("kgHostRoom")} #${org.roomId} · ` : ""}{t("kgHostNotLoaded")}</span>
            ) : (
              <span>{t("kgHostNoRoomYet")}</span>
            )}
          </p>
        </div>
        <span className="shrink-0 text-[10px] text-muted-foreground transition group-open/card:rotate-180">▾</span>
      </summary>

      <div className="space-y-3 border-t border-border p-4">
        {/* Подключение в KEPwise: флаг, ключ, синк — то, что видит фирма. */}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">{t("kgHostKey")}</dt>
          <dd className={org.hasKey ? "text-success" : "text-muted-foreground"}>
            {org.hasKey ? t("orgKepgeoKeyKept") : t("kgHostKeyNone")}
            {room && room.keys.length > 0 && ` · ${tf("kgHostKeysInRoom", { n: room.keys.length })}`}
          </dd>
          <dt className="text-muted-foreground">{t("kgHostSync")}</dt>
          <dd>
            {org.syncStatus === "ok" && org.syncedAt
              ? `${t("telemLastSyncLabel")} · ${ago(org.syncedAt)}`
              : org.syncStatus === "error"
                ? <span className="text-danger">{org.syncMessage || t("kgHostSyncError")}{org.syncErrorAt ? ` · ${formatDateTime(org.syncErrorAt, TZ, locale)}` : ""}</span>
                : "—"}
          </dd>
          {room?.expiresAt && (
            <>
              <dt className="text-muted-foreground">{t("kgHostExpires")}</dt>
              <dd className={Date.parse(room.expiresAt) < nowMs ? "text-danger" : ""}>{formatDateTime(room.expiresAt, TZ, locale)}</dd>
            </>
          )}
          {(blocked > 0 || scheduled > 0) && (
            <>
              <dt className="text-muted-foreground">{t("kgHostRelays")}</dt>
              <dd>{tf("kgHostBlockedCounts", { blocked, scheduled })}</dd>
            </>
          )}
        </dl>

        {otherProvider && !org.connected && (
          <p className="text-xs text-warning">{tf("orgKepgeoOtherProvider", { provider: otherProvider })}</p>
        )}

        {/* Действия */}
        {!roomsLoaded ? (
          <p className="text-xs text-muted-foreground">{t("kgHostNotLoaded")}</p>
        ) : !room ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("kgHostCreateHint")}</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("kgHostDeviceLimit")}
                <input type="number" min={1} value={deviceLimit} onChange={(e) => setDeviceLimit(e.target.value)} className={`${input} w-20`} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("kgHostUserLimit")}
                <input type="number" min={1} value={userLimit} onChange={(e) => setUserLimit(e.target.value)} className={`${input} w-20`} />
              </label>
              <button type="button" disabled={pending || !hostOk} onClick={connect} className={btnPrimary}>
                <AppIcon name="plus" className="inline size-3.5 -translate-y-px" /> {t("kgHostCreateRoom")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {!org.enabled || !org.connected || room.disabled ? (
              <button type="button" disabled={pending || !hostOk} onClick={connect} className={btnPrimary}>
                {t("orgKepgeoEnable")}
              </button>
            ) : null}
            {org.enabled && (
              <button
                type="button"
                disabled={pending || !hostOk}
                onClick={async () => {
                  // Отключение реле не опускает: числа — в подтверждении, до нажатия.
                  if (!(await confirm(`${tf("kgHostDisableConfirm", { org: org.name })} ${tf("kgHostBlockedCounts", { blocked, scheduled })}`))) return;
                  act(() => setRoomEnabled(org.id, false));
                }}
                className={btnDanger}
              >
                {t("orgKepgeoDisable")}
              </button>
            )}
            <button
              type="button"
              disabled={pending || !hostOk}
              onClick={async () => {
                if (!(await confirm(tf("kgHostRotateConfirm", { org: org.name })))) return;
                act(() => rotateOrgKepgeoKey(org.id));
              }}
              className={btn}
            >
              <AppIcon name="key" className="inline size-3.5 -translate-y-px" /> {t("kgHostRotateKey")}
            </button>
            {/* Обратный путь «привязал не той фирме» (U1): связь рвётся с обеих
                сторон, доступ фирмы гасится, ключ стирается. Подтверждение
                называет и комнату, и фирму. */}
            <button
              type="button"
              disabled={pending || !hostOk}
              onClick={async () => {
                if (!(await confirm(tf("kgHostUnlinkConfirm", { room: `#${room.id} ${room.name}`, org: org.name })))) return;
                act(() => unlinkOrgRoom(org.id));
              }}
              className={btnDanger}
            >
              {t("kgHostUnlink")}
            </button>
            {/* Имя комнаты = имя фирмы (28.09). Кнопка видна, только пока они расходятся. */}
            {room.name.trim() !== org.name.trim() && (
              <button type="button" disabled={pending || !hostOk} onClick={() => act(() => syncOrgRoomName(org.id))} className={btn}>
                {t("kgHostSyncName")}
              </button>
            )}
            <button type="button" disabled={pending} onClick={() => setLimitsOpen((v) => !v)} className={btn}>
              {t("kgHostLimits")}
            </button>
            {limitsOpen && (
              <div className="flex w-full flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t("kgHostDeviceLimit")}
                  <input type="number" min={1} defaultValue={room.deviceLimit ?? 10} onChange={(e) => setDeviceLimit(e.target.value)} className={`${input} w-20`} />
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t("kgHostUserLimit")}
                  <input type="number" min={1} defaultValue={room.userLimit ?? 3} onChange={(e) => setUserLimit(e.target.value)} className={`${input} w-20`} />
                </label>
                <button
                  type="button"
                  disabled={pending || !hostOk}
                  onClick={() => act(() => setRoomLimits(org.id, { deviceLimit: Number(deviceLimit) || room.deviceLimit || 10, userLimit: Number(userLimit) || room.userLimit || 3 }))}
                  className={btn}
                >
                  {t("save")}
                </button>
              </div>
            )}
          </div>
        )}
        {msg && <p className={`text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>{msg.text}</p>}
        <p className="text-xs text-muted-foreground">
          {t("kgHostManualFallback")}{" "}
          <Link href="/platform" className="text-accent hover:underline">{t("platform")}</Link>
        </p>
      </div>
      {dialog}
    </details>
  );
}

function OrphanRoomRow({
  room,
  candidates,
  hostOk,
  explain,
  ago,
}: {
  room: HostRoom;
  candidates: HostOrgRow[];
  hostOk: boolean;
  explain: (r: KepgeoHostResult) => string | null;
  ago: (iso: string | null) => string;
}) {
  const { t, tf } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [orgId, setOrgId] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="min-w-0 flex-1">
        <span className="font-medium">#{room.id} {room.name}</span>
        <span className="ml-2 text-xs text-muted-foreground">
          {t("kgHostTrackersN")}: {room.devices ?? "—"}{room.deviceLimit != null ? ` / ${room.deviceLimit}` : ""}
          {room.lastSeen ? ` · ${ago(room.lastSeen)}` : ""}
          {room.disabled ? ` · ${t("kgHostStateRoomDisabled")}` : ""}
        </span>
      </span>
      <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={`${input} max-w-[200px]`}>
        <option value="">{t("kgHostLinkTo")}</option>
        {candidates.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending || !orgId || !hostOk}
        onClick={async () => {
          // Привязка открывает фирме трекеры комнаты — подтверждение называет обе стороны (U1).
          const target = candidates.find((o) => o.id === orgId);
          if (!target) return;
          // Привязка переименовывает комнату в имя фирмы (28.09) — говорим заранее
          // и что «Отвязать» вернёт прежнее имя (U2, /qa 28.09).
          const renames = target.name.trim() !== "" && room.name.trim() !== target.name.trim();
          const text = [
            tf("kgHostLinkConfirm", { room: `#${room.id} ${room.name}`, org: target.name }),
            renames ? tf("kgHostLinkRenameWarn", { name: room.name, org: target.name }) : "",
          ].filter(Boolean).join(" ");
          if (!(await confirm(text))) return;
          setMsg(null);
          start(async () => {
            const r = await linkOrgRoom(orgId, room.id);
            const err = explain(r);
            if (err) setMsg({ tone: "err", text: err });
            else if (r.ok && r.info) setMsg({ tone: "ok", text: t(r.info) });
          });
        }}
        className={btn}
      >
        {t("kgHostLink")}
      </button>
      {msg && <p className={`w-full text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      {dialog}
    </li>
  );
}

// ─── Трекеры ────────────────────────────────────────────────────────────────

/** Смысл реле в строке (спек § 7): по графику / вручную / не заблокирована. */
function relayText(d: HostDevice, t: (k: string) => string, tf: (k: string, p: Record<string, string | number>) => string, locale: string): { text: string; tone: string } {
  if (d.relay === true && d.blockedByScheduleAt) return { text: tf("kgHostRelaySchedule", { time: formatTime(d.blockedByScheduleAt, TZ, locale) }), tone: "text-warning" };
  if (d.relay === true) return { text: t("kgHostRelayManual"), tone: "text-danger" };
  if (d.relay === false) return { text: t("kgHostRelayOpen"), tone: "text-muted-foreground" };
  return { text: "—", tone: "text-muted-foreground" };
}

function DevicesBlock({
  orgs,
  rooms,
  devices: loadedDevices,
  unknown,
  hostOk,
  locale,
  explain,
  ago,
}: {
  orgs: HostOrgRow[];
  rooms: HostRoom[];
  /** null — склад не загружен (нет связи), а не пуст. */
  devices: HostDevice[] | null;
  unknown: HostUnknownDevice[];
  hostOk: boolean;
  locale: string;
  explain: (r: KepgeoHostResult) => string | null;
  ago: (iso: string | null) => string;
}) {
  const { t, tf } = useI18n();
  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [imei, setImei] = useState("");
  const [model, setModel] = useState("FMC150");
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Подсказка номеров — по фирме комнаты: машины без трекера.
  const orgByRoomId = new Map<number, HostOrgRow>();
  for (const r of rooms) {
    const o = orgs.find((x) => x.id === r.kepwiseOrgId) ?? orgs.find((x) => x.roomId === r.id);
    if (o) orgByRoomId.set(r.id, o);
  }

  const stockLoaded = loadedDevices !== null;
  const devices = loadedDevices ?? [];
  const shown = devices.filter((d) => {
    if (filter === "free") return d.roomId == null;
    if (filter === "offline") return d.status !== "online";
    if (filter.startsWith("room:")) return d.roomId === Number(filter.slice(5));
    return true;
  });
  const free = devices.filter((d) => d.roomId == null).length;
  const offline = devices.filter((d) => d.status !== "online").length;

  const register = () => {
    setMsg(null);
    start(async () => {
      const r = await registerTracker({ imei, model, name });
      const err = explain(r);
      if (err) setMsg({ tone: "err", text: err });
      else {
        setMsg({ tone: "ok", text: r.ok && r.info ? t(r.info) : t("save") });
        setImei("");
        setName("");
      }
    });
  };

  return (
    <div className="space-y-3">
      {/* Зарегистрировать IMEI */}
      <form ref={formRef} className={`${card} space-y-2`} onSubmit={(e) => { e.preventDefault(); register(); }}>
        <p className="text-sm font-medium"><AppIcon name="plus" className="inline size-4 -translate-y-px" /> {t("kgHostRegisterTitle")}</p>
        <p className="text-xs text-muted-foreground">{t("kgHostRegisterHint")}</p>
        {/* На телефоне поля в столбик: IMEI на 15 цифр не помещается в строку с моделью и именем. */}
        <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
          <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:flex-1">
            IMEI
            <input value={imei} onChange={(e) => setImei(e.target.value)} inputMode="numeric" placeholder="356307040000002" className={`${input} w-full`} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:w-24">
            {t("kgHostModel")}
            <input value={model} onChange={(e) => setModel(e.target.value)} className={`${input} w-full`} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:w-32">
            {t("kgHostName")}
            <input value={name} onChange={(e) => setName(e.target.value)} className={`${input} w-full`} />
          </label>
          <button type="submit" disabled={pending || !hostOk || !imei.trim()} className={`${btnPrimary} col-span-2 sm:col-span-1`}>{t("kgHostRegister")}</button>
        </div>
        {msg && <p className={`text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      </form>

      {/* Неизвестные IMEI — стучались в Traccar без записи */}
      {unknown.length > 0 && (
        <section className={`${card} space-y-2`}>
          <p className="text-sm font-medium"><AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t("kgHostUnknownTitle")} · {unknown.length}</p>
          <p className="text-xs text-muted-foreground">{t("kgHostUnknownHint")}</p>
          <ul className="divide-y divide-border text-sm">
            {unknown.map((u) => (
              <li key={u.imei} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-mono">{u.imei}</span>
                <span className="text-xs text-muted-foreground">
                  {u.protocol ? `${u.protocol} · ` : ""}{u.lastSeen ? ago(u.lastSeen) : ""}{u.hits != null ? ` · ×${u.hits}` : ""}
                </span>
                <span className="grow" />
                <button
                  type="button"
                  className={btn}
                  onClick={() => {
                    setImei(u.imei);
                    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  {t("kgHostRegister")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Фильтры — только у загруженного склада. */}
      {stockLoaded && <div className="flex flex-wrap items-center gap-1.5">
        {([
          ["all", t("kgHostFilterAll"), devices.length],
          ["free", t("kgHostFilterFree"), free],
          ["offline", t("kgHostFilterOffline"), offline],
        ] as [DeviceFilter, string, number][]).map(([key, label, n]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`min-h-8 rounded-full px-3 py-1 text-xs ${filter === key ? "bg-accent text-accent-foreground" : "border border-border"}`}
          >
            {label} <span className="tabular-nums opacity-70">{n}</span>
          </button>
        ))}
        <select
          value={filter.startsWith("room:") ? filter : ""}
          onChange={(e) => setFilter((e.target.value || "all") as DeviceFilter)}
          className={`${input} min-h-8 py-0 text-xs`}
        >
          <option value="">{t("kgHostFilterFirm")}</option>
          {rooms.map((r) => (
            <option key={r.id} value={`room:${r.id}`}>{roomOptionLabel(tf, r, orgByRoomId.get(r.id))}</option>
          ))}
        </select>
      </div>}

      {/* Склад */}
      {!stockLoaded ? (
        <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostNotLoaded")}</p>
      ) : devices.length === 0 ? (
        <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostStockEmpty")}</p>
      ) : shown.length === 0 ? (
        <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostFilterEmpty")}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((d) => (
            <DeviceCard
              key={d.id}
              device={d}
              rooms={rooms}
              orgByRoomId={orgByRoomId}
              hostOk={hostOk}
              locale={locale}
              explain={explain}
              ago={ago}
            />
          ))}
        </ul>
      )}
      {rooms.length > 0 && devices.length > 0 && free === devices.length && (
        <p className="text-xs text-muted-foreground">{tf("kgHostAssignHintAll", { n: free })}</p>
      )}
    </div>
  );
}

function DeviceCard({
  device: d,
  rooms,
  orgByRoomId,
  hostOk,
  locale,
  explain,
  ago,
}: {
  device: HostDevice;
  rooms: HostRoom[];
  orgByRoomId: Map<number, HostOrgRow>;
  hostOk: boolean;
  locale: string;
  explain: (r: KepgeoHostResult) => string | null;
  ago: (iso: string | null) => string;
}) {
  const { t, tf } = useI18n();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [mode, setMode] = useState<null | "assign" | "plate">(null);
  const [roomId, setRoomId] = useState<string>(d.roomId ? String(d.roomId) : "");
  const [plate, setPlate] = useState(d.plate ?? "");

  const act = (fn: () => Promise<KepgeoHostResult>) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      const err = explain(r);
      if (err) setMsg({ tone: "err", text: err });
      else {
        if (r.ok && r.info) setMsg({ tone: "ok", text: t(r.info) });
        setMode(null);
      }
    });
  };

  const online = d.status === "online";
  const relay = relayText(d, t, tf, locale);
  const firm = d.roomId != null ? orgByRoomId.get(d.roomId)?.name ?? d.roomName ?? `#${d.roomId}` : null;
  // Подсказки номеров — из автопарка фирмы, КУДА ставим (назначить/перенести),
  // и из текущей фирмы трекера, когда меняем только номер.
  const targetOrg = roomId ? orgByRoomId.get(Number(roomId)) : undefined;
  const currentOrg = d.roomId != null ? orgByRoomId.get(d.roomId) : undefined;

  return (
    <li className={`${card} space-y-2`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`inline-block size-2 rounded-full ${online ? "bg-success" : "bg-muted-foreground/50"}`} aria-hidden />
        <span className="font-mono text-sm">{d.imei}</span>
        {d.model && <span className="text-xs text-muted-foreground">{d.model}</span>}
        <span className="text-sm font-medium">{d.plate ?? <span className="text-muted-foreground">{t("kgHostNoPlate")}</span>}</span>
        <span className={`text-xs ${firm ? "" : "text-muted-foreground"}`}>{firm ?? t("kgHostInStock")}</span>
        <span className="grow" />
        <span className="text-xs tabular-nums text-muted-foreground">{online ? t("kgHostOnline") : t("kgHostOfflineLabel")} · {ago(d.lastUpdate)}</span>
      </div>
      <p className={`text-xs ${relay.tone}`}>{relay.text}{d.vehicleId ? <span className="text-muted-foreground"> · {d.vehicleId}</span> : null}</p>

      {/* Действия */}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pending || !hostOk} onClick={() => setMode(mode === "assign" ? null : "assign")} className={btn}>
          {d.roomId != null ? t("kgHostMoveTo") : t("kgHostAssignTo")}
        </button>
        {d.roomId != null && (
          <>
            <button
              type="button"
              disabled={pending || !hostOk}
              onClick={async () => {
                if (!(await confirm(tf("kgHostUnassignConfirm", { imei: d.imei, firm: firm ?? "" })))) return;
                act(() => unassignTracker(d.id));
              }}
              className={btn}
            >
              {t("kgHostUnassign")}
            </button>
            <button type="button" disabled={pending || !hostOk} onClick={() => setMode(mode === "plate" ? null : "plate")} className={btn}>
              {t("kgHostPlate")}
            </button>
          </>
        )}
        {d.relay === true && (
          <button
            type="button"
            disabled={pending || !hostOk}
            onClick={async () => {
              if (!(await confirm(tf("kgHostUnblockConfirm", { plate: d.plate ?? d.imei })))) return;
              act(() => unblockTracker(d.id));
            }}
            className={btnPrimary}
          >
            {t("kgHostUnblock")}
          </button>
        )}
        {d.roomId == null && (
          <button
            type="button"
            disabled={pending || !hostOk}
            onClick={async () => {
              if (!(await confirm(tf("kgHostDeleteConfirm", { imei: d.imei })))) return;
              act(() => deleteTracker(d.id));
            }}
            className={btnDanger}
          >
            {t("kgHostDelete")}
          </button>
        )}
      </div>

      {mode === "assign" && (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-muted/40 p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!roomId) return;
            act(() => assignTracker(d.id, Number(roomId), plate));
          }}
        >
          <label className="flex basis-full flex-col gap-1 text-xs text-muted-foreground sm:basis-auto">
            {t("kgHostFirm")}
            <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="min-h-11 w-full max-w-full rounded-lg border border-border bg-card px-2 text-sm sm:w-auto sm:max-w-[260px]">
              <option value="">—</option>
              {rooms.filter((r) => r.id !== d.roomId).map((r) => (
                <option key={r.id} value={String(r.id)}>{roomOptionLabel(tf, r, orgByRoomId.get(r.id))}{r.disabled ? ` (${t("kgHostStateRoomDisabled")})` : ""}</option>
              ))}
            </select>
          </label>
          <PlatePicker
            label={t("kgHostPlate")}
            value={plate}
            onChange={setPlate}
            suggestions={targetOrg?.freePlates ?? []}
            fleetPlates={targetOrg?.fleetPlates ?? null}
            placeholder="B-KW 1234"
            inputClassName={plateInput}
            className="basis-full"
          />
          <button type="submit" disabled={pending || !roomId || !plate.trim()} className={btnPrimary}>
            {d.roomId != null ? t("kgHostMove") : t("kgHostAssign")}
          </button>
          <p className="w-full text-xs text-muted-foreground">
            {d.roomId != null ? t("kgHostMoveHint") : targetOrg && targetOrg.freePlates.length > 0 ? tf("kgHostPlateHint", { n: targetOrg.freePlates.length }) : t("kgHostPlateHintNone")}
          </p>
        </form>
      )}

      {mode === "plate" && (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-muted/40 p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => setTrackerPlate(d.id, plate));
          }}
        >
          <PlatePicker
            label={t("kgHostPlate")}
            value={plate}
            onChange={setPlate}
            suggestions={currentOrg?.freePlates ?? []}
            fleetPlates={currentOrg?.fleetPlates ?? null}
            inputClassName={plateInput}
            className="basis-full"
          />
          <button type="submit" disabled={pending || !plate.trim()} className={btnPrimary}>{t("save")}</button>
        </form>
      )}

      {msg && <p className={`text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      {dialog}
    </li>
  );
}

// ─── Журнал ─────────────────────────────────────────────────────────────────

function JournalBlock({ journal, rooms, locale }: { journal: HostJournalEntry[] | null; rooms: HostRoom[]; locale: string }) {
  const { t } = useI18n();
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  if (journal === null) {
    return <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostNotLoaded")}</p>;
  }
  if (journal.length === 0) {
    return <p className={`${card} text-center text-sm text-muted-foreground`}>{t("kgHostJournalEmpty")}</p>;
  }
  return (
    <section className={card}>
      <p className="mb-2 text-xs text-muted-foreground">{t("kgHostJournalHint")}</p>
      <ul className="divide-y divide-border text-sm">
        {journal.map((e) => (
          <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{e.at ? formatDateTime(e.at, TZ, locale) : "—"}</span>
            <span className="font-medium">{e.action ?? "—"}</span>
            {e.roomId != null && <span className="text-xs text-muted-foreground">{roomName.get(e.roomId) ?? `#${e.roomId}`}</span>}
            {e.imei && <span className="font-mono text-xs text-muted-foreground">{e.imei}</span>}
            {e.message && <span className="text-xs">{e.message}</span>}
            {e.actor && <span className="ml-auto text-xs text-muted-foreground">{e.actor.replace(/^kepwise:/, "")}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// Номер комнаты виден всегда: у пустой комнаты, созданной KEPwise, имя
// совпадает с фирмой, и без номера и пометки «без фирмы» список показывал
// «одну фирму дважды» (27.09).
function roomOptionLabel(
  tf: (key: string, vars: Record<string, string | number>) => string,
  r: { id: number; name: string },
  o: HostOrgRow | undefined,
): string {
  return o ? tf("kgHostRoomOption", { name: o.name, id: r.id }) : tf("kgHostRoomOrphanOption", { name: r.name, id: r.id });
}
