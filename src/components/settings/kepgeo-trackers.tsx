"use client";

// Блок «Трекеры» в настройках телематики (спек 2026-09-26, этап 6, § 7):
// список трекеров фирмы (госномер, IMEI, модель, онлайн из точек), беды из
// `problems` (устройство без госномера), форма регистрации свободного трекера
// из склада хоста, правка паспорта на месте, «Сменить трекер» (номер машины
// `veh_N` сохраняется), «Вернуть хосту» с подтверждением. Каждый отказ
// Telematic — словами рядом с нажатой кнопкой; предел трекеров показывается,
// как только Telematic его назвал (в `/v1/vehicles` его нет).

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { AppIcon } from "@/components/ui/app-icon";
import { PlatePicker } from "@/components/kepgeo-shared/plate-picker";
import { agoParts } from "@/lib/telematics/ago";
import { KEPGEO_BRANDS, plateHintKey } from "@/lib/telematics/kepgeo-trackers";
import {
  listFirmTrackers,
  registerFirmTracker,
  releaseFirmTracker,
  replaceFirmTracker,
  updateFirmTracker,
  type FirmTrackerList,
  type FirmTrackerRow,
  type TrackerWriteResult,
} from "@/lib/actions/kepgeo-trackers";

const section = "space-y-3 rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm backdrop-blur";
const card = "space-y-2 rounded-xl border border-border/60 bg-muted/30 p-3";
const input = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
const btn = "min-h-10 rounded-full border border-border px-3.5 text-sm disabled:opacity-50";
const btnPrimary = "min-h-10 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50";
const btnDanger = "min-h-10 rounded-full border border-danger/40 px-3.5 text-sm text-danger hover:bg-danger/10 disabled:opacity-50";

type Note = { tone: "ok" | "err"; text: string } | null;
type Outcome = { err: string | null; unchanged: boolean };

export interface KepgeoTrackersProps {
  initial: FirmTrackerList | null;
  /** Ключ словаря, если список не загрузился при рендере страницы. */
  initialError: string | null;
  canEdit: boolean;
  serverNow: string;
}

export function KepgeoTrackers({ initial, initialError, canEdit, serverNow }: KepgeoTrackersProps) {
  const { t, tf, tError } = useI18n();
  const [list, setList] = useState<FirmTrackerList | null>(initial);
  const [listError, setListError] = useState<string | null>(initialError);
  // Предел фирмы известен только из отказа `device-limit` — запоминаем на сессию.
  const [limit, setLimit] = useState<number | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [adding, setAdding] = useState(Boolean(initial && initial.trackers.length === 0 && canEdit));
  // Итог возврата живёт у блока, не у карточки: карточка после возврата исчезает.
  const [sectionNote, setSectionNote] = useState<Note>(null);
  // «Сейчас» — от последнего пришедшего списка: после «Обновить» и записи
  // «N минут назад» считается от новых данных, а не от загрузки страницы.
  const now = new Date(list?.serverNow ?? serverNow);

  const ago = (iso: string | null): string => {
    const p = agoParts(iso, now);
    if (!p) return "—";
    return p.key === "kgAgoJustNow" ? t(p.key) : tf(p.key, { n: p.n });
  };

  /** Отказ → текст для человека; `null` — удалось. Предел из отказа запоминается. */
  const explain = (r: TrackerWriteResult): string | null => {
    if (r.ok) return null;
    if (r.error === "kgTrkLimitHit") {
      if (r.limit) setLimit(r.limit);
      return r.limit ? tf("kgTrkLimitHitN", { limit: r.limit }) : t("kgTrkLimitHit");
    }
    if (r.error === "kgTrkRefused") return tf("kgTrkRefused", { reason: r.reason ?? "" });
    return tError(r.error);
  };

  /** Общая обёртка записи: результат — новый список или текст отказа; `unchanged` — правка ничего не меняла. */
  const perform = async (fn: () => Promise<TrackerWriteResult>): Promise<Outcome> => {
    setSectionNote(null);
    try {
      const r = await fn();
      const err = explain(r);
      if (r.ok) {
        // Запись удалась, а список не перечитался (M4) — прежний список
        // остаётся, строка просит обновить; «Ошибка» здесь была бы враньём.
        if (r.list) {
          setList(r.list);
          setListError(null);
        } else setListError("kgTrkListStale");
      }
      return { err, unchanged: r.ok && Boolean(r.unchanged) };
    } catch (e) {
      return { err: tError(errorCode(e)), unchanged: false };
    }
  };

  const refresh = () =>
    startRefresh(async () => {
      try {
        setList(await listFirmTrackers());
        setListError(null);
      } catch (e) {
        setListError(errorCode(e) ?? "kgTrkListFailed");
      }
    });

  // Предел Telematic считает все устройства комнаты, в том числе без госномера
  // (`problems`), — и счётчик «N / лимит» считает так же, иначе «3 / 3» при
  // отказе «лимит исчерпан» выглядело бы как «2 / 3».
  const count = (list?.trackers.length ?? 0) + (list?.problems.length ?? 0);

  return (
    <section className={section}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t("kgTrkTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {limit ? tf("kgTrkCountLimit", { count, limit }) : tf("kgTrkCount", { count })}
          </p>
        </div>
        <button type="button" onClick={refresh} disabled={refreshing} aria-label={t("kgTrkRefresh")} className={`${btn} flex items-center gap-1.5`}>
          <AppIcon name="refresh" className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">{t("kgTrkRefresh")}</span>
        </button>
        {canEdit && (
          <button type="button" onClick={() => setAdding((v) => !v)} aria-expanded={adding} className={btnPrimary}>
            {t("kgTrkAdd")}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("kgTrkDesc")}</p>

      {listError && (
        <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">{tError(listError)}</p>
      )}
      {sectionNote && (
        <p className={`rounded-xl px-3 py-2 text-sm ${sectionNote.tone === "ok" ? "bg-success/10 text-success" : "bg-danger/10 text-danger"}`}>{sectionNote.text}</p>
      )}

      {canEdit && adding && (
        <AddForm
          freePlates={list?.freePlates ?? []}
          fleetPlates={list?.fleetPlates ?? null}
          onDone={() => setAdding(false)}
          perform={perform}
        />
      )}

      {list && list.trackers.length === 0 && !listError && (
        <p className="rounded-xl bg-muted/50 px-3 py-3 text-sm text-muted-foreground">{t("kgTrkEmpty")}</p>
      )}

      {list && list.trackers.length > 0 && (
        <ul className="space-y-2">
          {list.trackers.map((v) => (
            <TrackerCard
              key={v.id}
              v={v}
              canEdit={canEdit}
              freePlates={list.freePlates}
              fleetPlates={list.fleetPlates}
              ago={ago}
              perform={perform}
              onReleased={() => setSectionNote({ tone: "ok", text: t("kgTrkReleased") })}
            />
          ))}
        </ul>
      )}

      {/* Устройства комнаты, которых в `/v1` нет: без госномера карта их не увидит,
          а задать номер такому трекеру может только провайдер (у него нет veh_N). */}
      {list && list.problems.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <p className="font-medium">{t("kgTrkProblemsTitle")}</p>
          <ul className="mt-1 space-y-0.5">
            {list.problems.map((p, i) => (
              <li key={`${p.imei}-${i}`}>
                <span className="font-mono">{p.imei || p.name}</span>
                {p.name && p.imei ? ` (${p.name})` : ""} —{" "}
                {p.reason === "no-plate" ? t("telemProblemNoPlate") : p.reason === "no-fuel-model" ? t("telemProblemNoFuelModel") : p.reason}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-muted-foreground">{t("kgTrkProblemHint")}</p>
        </div>
      )}
    </section>
  );
}

function PassportFields({
  plate,
  setPlate,
  name,
  setName,
  brand,
  setBrand,
  model,
  setModel,
  freePlates,
  fleetPlates,
  editing = false,
}: {
  plate: string;
  setPlate: (v: string) => void;
  name: string;
  setName: (v: string) => void;
  brand: string;
  setBrand: (v: string) => void;
  model: string;
  setModel: (v: string) => void;
  freePlates: string[];
  /** Все номера автопарка фирмы; `null` — список не загружен, пометку не показываем. */
  fleetPlates: string[] | null;
  /** Правка: стереть заполненные название, марку и модель KEPgeo не даёт — «—» у марки закрыт, подпись под полями. */
  editing?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <PlatePicker
        label={t("kgTrkPlate")}
        value={plate}
        onChange={setPlate}
        suggestions={freePlates}
        fleetPlates={fleetPlates}
        required
        inputClassName={input}
        className="sm:col-span-2"
      />
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("kgTrkName")}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" className={input} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("kgTrkBrand")}
        <select value={brand} onChange={(e) => setBrand(e.target.value)} className={input}>
          <option value="" disabled={editing && Boolean(brand)}>—</option>
          {KEPGEO_BRANDS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("kgTrkModel")}
        <input value={model} onChange={(e) => setModel(e.target.value)} maxLength={40} autoComplete="off" className={input} />
      </label>
    </div>
    {editing && <p className="text-xs text-muted-foreground">{t("kgTrkNoClearHint")}</p>}
    </>
  );
}

function AddForm({
  freePlates,
  fleetPlates,
  onDone,
  perform,
}: {
  freePlates: string[];
  fleetPlates: string[] | null;
  onDone: () => void;
  perform: (fn: () => Promise<TrackerWriteResult>) => Promise<Outcome>;
}) {
  const { t } = useI18n();
  const [imei, setImei] = useState("");
  const [plate, setPlate] = useState("");
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [pending, start] = useTransition();
  const [note, setNote] = useState<Note>(null);

  return (
    <form
      className={`${card} bg-muted/40`}
      onSubmit={(e) => {
        e.preventDefault();
        setNote(null);
        start(async () => {
          const { err } = await perform(() => registerFirmTracker({ imei, plate, name, brand, model }));
          if (err) setNote({ tone: "err", text: err });
          else {
            setNote({ tone: "ok", text: t("kgTrkRegistered") });
            setImei("");
            setPlate("");
            setName("");
            setModel("");
          }
        });
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t("kgTrkImei")}
        <input
          value={imei}
          onChange={(e) => setImei(e.target.value)}
          inputMode="numeric"
          pattern="\d{15}"
          maxLength={15}
          autoComplete="off"
          required
          className={`${input} font-mono`}
        />
      </label>
      <PassportFields
        plate={plate}
        setPlate={setPlate}
        name={name}
        setName={setName}
        brand={brand}
        setBrand={setBrand}
        model={model}
        setModel={setModel}
        freePlates={freePlates}
        fleetPlates={fleetPlates}
      />
      {/* Подсказок нет — не пустой список под «подсказки», а напоминание сверить номер с парком (E2). */}
      <p className="text-xs text-muted-foreground">{t(plateHintKey(freePlates))}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending} className={btnPrimary}>
          {t("kgTrkRegister")}
        </button>
        <button type="button" disabled={pending} onClick={onDone} className={btn}>
          {t("cancel")}
        </button>
        {note && <span className={`min-w-0 break-words text-sm ${note.tone === "ok" ? "text-success" : "text-danger"}`}>{note.text}</span>}
      </div>
    </form>
  );
}

function TrackerCard({
  v,
  canEdit,
  freePlates,
  fleetPlates,
  ago,
  perform,
  onReleased,
}: {
  v: FirmTrackerRow;
  canEdit: boolean;
  freePlates: string[];
  fleetPlates: string[] | null;
  ago: (iso: string | null) => string;
  perform: (fn: () => Promise<TrackerWriteResult>) => Promise<Outcome>;
  /** Возврат удался — карточки больше нет, итог показывает блок. */
  onReleased: () => void;
}) {
  const { t, tf } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [mode, setMode] = useState<null | "edit" | "replace">(null);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<Note>(null);
  const [plate, setPlate] = useState(v.plate);
  const [name, setName] = useState(v.name);
  const [brand, setBrand] = useState(v.brand ?? "");
  const [model, setModel] = useState(v.vehicleModel ?? "");
  const [imei, setImei] = useState("");

  const act = (fn: () => Promise<TrackerWriteResult>, okText: string | null) => {
    setNote(null);
    start(async () => {
      const { err, unchanged } = await perform(fn);
      if (err) setNote({ tone: "err", text: err });
      else if (okText === null) onReleased();
      else {
        setNote({ tone: "ok", text: unchanged ? t("kgTrkUnchanged") : okText });
        setMode(null);
        setImei("");
      }
    });
  };

  const brandName = KEPGEO_BRANDS.find((b) => b.id === v.brand)?.name ?? v.brand;
  const live = v.live;
  const online = live?.online === true;
  const relayUp = live?.relay === true;

  return (
    <li className={card}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {/* Молчащий трекер — серый, не красный, и без слова «offline» (решение владельца
            28.09): на стоянке FMC150 не пишет по замыслу. */}
        <span
          className={`inline-block size-2 shrink-0 rounded-full ${online ? "bg-success" : "bg-muted-foreground/40"}`}
          aria-hidden
        />
        <span className="text-sm font-semibold">{v.plate || t("kgHostNoPlate")}</span>
        {/* Без названия Telematic зовёт устройство по IMEI — тот и так в строке ниже. */}
        {v.name && v.name !== v.plate && v.name !== v.imei && <span className="text-sm text-muted-foreground">{v.name}</span>}
        {(brandName || v.vehicleModel) && (
          <span className="text-xs text-muted-foreground">{[brandName, v.vehicleModel].filter(Boolean).join(" ")}</span>
        )}
        <span className="grow" />
        <span className="text-xs tabular-nums text-muted-foreground">
          {live ? (online ? t("kgTrkOnline") : live.online === false ? t("kgTrkQuiet") : t("kgTrkNoContact")) : t("kgTrkNoContact")}
          {live?.lastUpdateAt ? ` · ${ago(live.lastUpdateAt)}` : ""}
        </span>
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="font-mono">{v.imei}</span>
        {v.trackerModel && <span>{v.trackerModel}</span>}
        <span>{v.id}</span>
        {/* Объём бака, который знает KEPgeo: по нему он считает литры. Приезжает
            из карточки машины; вписанный в KEPgeo руками помечен — его заменит
            значение из карточки, как только оно там появится. */}
        {v.tankLiters != null && (
          <span>
            {tf("kgTrkTankV", { v: v.tankLiters })}
            {v.tankFrom === "manual" ? ` · ${t("kgTrkTankManual")}` : ""}
          </span>
        )}
      </p>
      {relayUp && <p className="text-xs text-warning">{t("kgTrkRelayUpNote")}</p>}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={pending} onClick={() => setMode(mode === "edit" ? null : "edit")} className={btn}>
            {t("edit")}
          </button>
          <button type="button" disabled={pending} onClick={() => setMode(mode === "replace" ? null : "replace")} className={btn}>
            {t("kgTrkReplace")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm(tf("kgTrkReleaseConfirm", { imei: v.imei, plate: v.plate })))) return;
              act(() => releaseFirmTracker(v.id), null);
            }}
            className={btnDanger}
          >
            {t("kgTrkRelease")}
          </button>
        </div>
      )}

      {mode === "edit" && (
        <form
          className="space-y-2 rounded-xl border border-border bg-card/60 p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => updateFirmTracker(v.id, { plate, name, brand, model }), t("kgTrkSaved"));
          }}
        >
          <PassportFields
            plate={plate}
            setPlate={setPlate}
            name={name}
            setName={setName}
            brand={brand}
            setBrand={setBrand}
            model={model}
            setModel={setModel}
            freePlates={freePlates}
            fleetPlates={fleetPlates}
            editing
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={pending} className={btnPrimary}>
              {t("save")}
            </button>
            <button type="button" disabled={pending} onClick={() => setMode(null)} className={btn}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}

      {mode === "replace" && (
        <form
          className="space-y-2 rounded-xl border border-border bg-card/60 p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => replaceFirmTracker(v.id, imei), t("kgTrkReplaced"));
          }}
        >
          <p className="text-xs text-muted-foreground">{t("kgTrkReplaceHint")}</p>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("kgTrkNewImei")}
            <input
              value={imei}
              onChange={(e) => setImei(e.target.value)}
              inputMode="numeric"
              pattern="\d{15}"
              maxLength={15}
              autoComplete="off"
              required
              className={`${input} font-mono`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={pending} className={btnPrimary}>
              {t("kgTrkReplace")}
            </button>
            <button type="button" disabled={pending} onClick={() => setMode(null)} className={btn}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}

      {note && <p className={`break-words text-sm ${note.tone === "ok" ? "text-success" : "text-danger"}`}>{note.text}</p>}
      {dialog}
    </li>
  );
}
