"use client";

// «Из файлов» (спек «Приход бумаги», п. 2; уточнения 4, 9, 12): очередь файлов →
// распознавание по одному (/api/warenschaden/document, ≤3 параллельно; картинки сжимаются
// до отправки — лимит провайдера 5 МБ) → группы по посылке → карточки-предложения →
// «Подтвердить» по одной и «Подтвердить все». Файлы живут в памяти браузера и уходят в
// бакет только при подтверждении — и один раз: повтор после отказа берёт те же пути.
// Логика групп и карточек — `lib/warenschaden/batch.ts`.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadWarenschadenFile } from "@/lib/warenschaden/upload";
import { parcelFromFileName } from "@/lib/warenschaden/classify-document";
import { WARENSCHADEN_FILE_KINDS, WARENSCHADEN_KINDS } from "@/lib/warenschaden/status";
import {
  buildWarenschadenInput,
  cardFromGroup,
  fileErrorKey,
  groupByParcel,
  readSourceKey,
  sourceFilesOf,
  validateBatchCard,
  type BatchCardData,
  type ExistingClaim,
  type FileRead,
} from "@/lib/warenschaden/batch";
import {
  addWarenschaden,
  previewWarenschadenDriver,
  previewWarenschadenLink,
  updateWarenschaden,
  type WarenschadenLinkPreview,
} from "@/lib/actions/warenschaden";
import type { ComplaintPerson } from "@/lib/complaints/people-server";
import type { WarenschadenFileKind } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";
import { DateField } from "@/components/ui/date-field";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { LinkNotice } from "./link-notice";

const PARALLEL = 3;
const DEBOUNCE_MS = 400;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const AI_ERRORS = new Set(["ai_none_user", "ai_disabled", "not_configured", "ai_limit_reached", "provider_limit", "ai_unavailable"]);

type Status = "ready" | "saving" | "saved";

type ClaimCard = {
  key: string;
  type: "claim";
  data: BatchCardData;
  /** Ответы маршрута по файлам карточки (UHB первым) — имена, источник, отказ. */
  reads: FileRead[];
  status: Status;
  error?: string;
  /** Schaden-Nr. уже заведён (Mahnung, п. 12) — предлагаем приложить файлы к нему. */
  existsId?: string;
  savedId?: string;
  driverManual: boolean;
  driverName?: string;
  link: WarenschadenLinkPreview | null;
  linkFor: string | null;
};

type AttachCard = {
  key: string;
  type: "attach";
  parcelBase: string | null;
  reads: FileRead[];
  kinds: Record<string, WarenschadenFileKind>;
  existing: ExistingClaim | null;
  status: Status;
  error?: string;
};

type Card = ClaimCard | AttachCard;

const linkKeyOf = (d: BatchCardData) => `${d.parcelNumber.replace(/\s/g, "")}|${d.kind}`;
const driverKeyOf = (c: ClaimCard) =>
  [c.data.glsTourNo.trim(), c.data.receivedOn, c.link?.complaint?.delivered_at ?? ""].join("|");

export function FileBatch({
  orgId,
  people,
  existing,
  fallbackParcel,
}: {
  orgId: string;
  /** Все люди для жалоб, уволенные с пометкой: связь с жалобой может дать и уволенного. */
  people: ComplaintPerson[];
  /** Требования организации по `parcel_base` — для групп без UHB. */
  existing: Record<string, ExistingClaim>;
  /** Номер из «Бумага пришла» (`?parcel=`) — для файлов, у которых его не прочиталось. */
  fallbackParcel: string;
}) {
  const { t, tf, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [cards, setCards] = useState<Card[]>([]);
  const [processing, setProcessing] = useState<{ id: string; fileName: string }[]>([]);
  const [rejected, setRejected] = useState<{ id: string; fileName: string; errorKey: string }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  // Файл в памяти (сжатый) и путь в бакете после загрузки — по id файла. Не state: загрузка
  // не перерисовывает экран, а повторное подтверждение не грузит файл второй раз.
  const blobs = useRef(new Map<string, Blob>());
  const uploaded = useRef(new Map<string, string>());
  const asked = useRef(new Map<string, string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const patch = (key: string, p: Partial<ClaimCard> | Partial<AttachCard>) =>
    setCards((cur) => cur.map((c) => (c.key === key ? ({ ...c, ...p } as Card) : c)));

  /** Один файл: сжать картинку → маршрут → ответ. Сбой сети — пустая карточка с «Не распозналось». */
  async function readFile(id: string, file: File): Promise<FileRead | null> {
    let blob: Blob = file;
    let name = file.name;
    if (file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name)) {
      try {
        blob = await compressImage(file);
        name = `${file.name.replace(/\.[^.]+$/, "")}.jpg`;
      } catch {
        // Браузер не декодировал картинку — отправляем как есть, маршрут скажет, подходит ли.
      }
    }
    blobs.current.set(id, blob);
    const empty = (error: string): FileRead => ({
      id,
      fileName: file.name,
      kind: "unknown",
      source: "none",
      parcelNumber: parcelFromFileName(file.name),
      error,
    });
    try {
      const fd = new FormData();
      fd.append("file", blob, name);
      const res = await fetch("/api/warenschaden/document", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({ error: "failed" }));
      if (res.status === 400 || res.status === 403) {
        setRejected((cur) => [...cur, { id, fileName: file.name, errorKey: res.status === 403 ? "forbidden" : "uhbErrBadFile" }]);
        blobs.current.delete(id);
        return null;
      }
      if (!res.ok) return empty("failed");
      return {
        id,
        fileName: file.name,
        kind: json.kind ?? "unknown",
        source: json.source ?? "none",
        parcelNumber: json.parcelNumber ?? parcelFromFileName(file.name),
        extraction: json.extraction,
        error: json.error,
      };
    } catch {
      return empty("failed");
    }
  }

  /** Выбор файлов: распознать пулом по 3, затем сложить по посылкам в карточки. */
  async function onPick(list: FileList | null) {
    if (!list?.length) return;
    const items = [...list].map((file) => ({ id: crypto.randomUUID(), file }));
    setProcessing((cur) => [...cur, ...items.map((i) => ({ id: i.id, fileName: i.file.name }))]);
    const reads: FileRead[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < items.length) {
          const item = items[next++];
          const read = await readFile(item.id, item.file);
          if (read) reads.push(read);
          setProcessing((cur) => cur.filter((p) => p.id !== item.id));
        }
      }),
    );
    // Порядок выбора, а не порядок ответов: карточки не прыгают от скорости сети.
    const order = new Map(items.map((i, n) => [i.id, n]));
    reads.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const today = localToday();
    const fresh: Card[] = groupByParcel(reads, fallbackParcel || undefined).map((g) => {
      const data = cardFromGroup(g, today);
      const groupReads = g.uhb ? [g.uhb, ...g.others] : g.others;
      if (data) {
        return {
          key: crypto.randomUUID(),
          type: "claim",
          data,
          reads: groupReads,
          status: "ready",
          driverManual: false,
          link: null,
          linkFor: null,
        };
      }
      return {
        key: crypto.randomUUID(),
        type: "attach",
        parcelBase: g.parcelBase,
        reads: groupReads,
        kinds: Object.fromEntries(g.others.map((f) => [f.id, f.kind === "unknown" ? "other" : f.kind])),
        existing: g.parcelBase ? (existing[g.parcelBase] ?? null) : null,
        status: "ready",
      };
    });
    setCards((cur) => [...cur, ...fresh]);
  }

  // Автопроверка по жалобам и водитель по плану — по готовым карточкам, с задержкой после
  // правки номера (п. 4) или тура; устаревший ответ не перезаписывает новый.
  useEffect(() => {
    for (const c of cards) {
      if (c.type !== "claim" || c.status !== "ready") continue;
      const lk = linkKeyOf(c.data);
      const parcel = c.data.parcelNumber.replace(/\s/g, "");
      if (parcel && asked.current.get(`link:${c.key}`) !== lk) {
        asked.current.set(`link:${c.key}`, lk);
        clearTimeout(timers.current.get(`link:${c.key}`));
        timers.current.set(
          `link:${c.key}`,
          setTimeout(() => {
            previewWarenschadenLink({ parcelNumbers: [parcel], kind: c.data.kind })
              .then((r) =>
                setCards((cur) =>
                  cur.map((x) => {
                    if (x.key !== c.key || x.type !== "claim" || asked.current.get(`link:${c.key}`) !== lk) return x;
                    const fromComplaint = r.complaint;
                    const data = { ...x.data };
                    let driverName = x.driverName;
                    if (fromComplaint) {
                      if (!data.glsTourNo.trim()) data.glsTourNo = fromComplaint.gls_tour_no;
                      if (!x.driverManual && fromComplaint.driver_id) {
                        data.driverId = fromComplaint.driver_id;
                        data.driverSource = "complaint";
                        driverName = fromComplaint.driverName;
                      }
                    }
                    return { ...x, link: r, linkFor: lk, data, driverName };
                  }),
                ),
              )
              .catch(() => patch(c.key, { link: null, linkFor: lk }));
          }, DEBOUNCE_MS),
        );
      }

      // Водитель по плану: жалоба водителя не дала, тур назван, человек не выбрал сам.
      const dk = driverKeyOf(c);
      const tour = c.data.glsTourNo.trim();
      const complaintDriver = c.link?.complaint?.driver_id ?? null;
      if (
        !c.driverManual &&
        !complaintDriver &&
        c.linkFor === lk &&
        tour &&
        isDate(c.data.receivedOn) &&
        asked.current.get(`drv:${c.key}`) !== dk
      ) {
        asked.current.set(`drv:${c.key}`, dk);
        clearTimeout(timers.current.get(`drv:${c.key}`));
        timers.current.set(
          `drv:${c.key}`,
          setTimeout(() => {
            previewWarenschadenDriver({
              deliveredAt: c.link?.complaint?.delivered_at ?? null,
              receivedOn: c.data.receivedOn,
              tourNumbers: [tour],
            })
              .then((r) =>
                setCards((cur) =>
                  cur.map((x) =>
                    x.key === c.key && x.type === "claim" && !x.driverManual && asked.current.get(`drv:${c.key}`) === dk
                      ? {
                          ...x,
                          driverName: r.candidates.find((cand) => cand.employeeId === r.driverId)?.fullName,
                          data: { ...x.data, driverId: r.driverId ?? "", driverSource: r.driverId ? "plan" : null },
                        }
                      : x,
                  ),
                ),
              )
              .catch(() => {});
          }, DEBOUNCE_MS),
        );
      }
    }
  }, [cards]);

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((tm) => clearTimeout(tm));
  }, []);

  /** Файлы карточки → бакет; уже загруженные не грузятся второй раз. */
  async function uploadFiles(ids: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const id of ids) {
      let path = uploaded.current.get(id);
      const blob = blobs.current.get(id);
      if (!path && blob) {
        path = await uploadWarenschadenFile(orgId, blob);
        uploaded.current.set(id, path);
      }
      if (path) out[id] = path;
    }
    return out;
  }

  const failText = (e: unknown) => {
    const code = errorCode(e) ?? "";
    return code.startsWith("storage") ? t("cbatchPhotoFail") : tError(code);
  };

  const linkChecking = (c: ClaimCard) => c.linkFor !== linkKeyOf(c.data);
  const claimBlocked = (c: ClaimCard) =>
    validateBatchCard(c.data).length > 0 || linkChecking(c) || c.link?.tone === "other_depot" || Boolean(c.existsId);

  async function confirmClaim(c: ClaimCard) {
    if (claimBlocked(c)) return;
    patch(c.key, { status: "saving", error: undefined });
    try {
      const paths = await uploadFiles(c.data.files.map((f) => f.id));
      const { id } = await addWarenschaden(buildWarenschadenInput(c.data, paths));
      patch(c.key, { status: "saved", savedId: id });
    } catch (e) {
      const code = errorCode(e) ?? "";
      if (code.startsWith("warenschaden_exists:")) {
        patch(c.key, { status: "ready", existsId: code.slice("warenschaden_exists:".length), error: tError(code) });
      } else {
        patch(c.key, { status: "ready", error: failText(e) });
      }
    }
  }

  /** Дубль Schaden-Nr. или группа без UHB: файлы — к существующему требованию. */
  async function attachTo(key: string, claimId: string, files: BatchCardData["files"]) {
    patch(key, { status: "saving", error: undefined });
    try {
      const paths = await uploadFiles(files.map((f) => f.id));
      await updateWarenschaden({ id: claimId, addSourceFiles: sourceFilesOf(files, paths) });
      patch(key, { status: "saved", ...({ savedId: claimId } as Partial<ClaimCard>) });
    } catch (e) {
      patch(key, { status: "ready", error: failText(e) });
    }
  }

  const attachFiles = (c: AttachCard) => c.reads.map((f) => ({ id: f.id, kind: c.kinds[f.id] ?? "other" }));
  const confirmable = cards.filter((c) =>
    c.status !== "ready" ? false : c.type === "claim" ? !claimBlocked(c) : Boolean(c.existing),
  );

  /** «Подтвердить все»: те же одиночные подтверждения по очереди; закрытие жалоб — с вопросом (п. 4). */
  async function confirmAll() {
    const list = confirmable;
    const closing = list.filter((c) => c.type === "claim" && c.link?.closeComplaintAsLost).length;
    if (closing > 0 && !(await confirm(tf("uhbConfirmAllClose", { n: closing }), t("uhbBatchConfirmAll")))) return;
    for (const c of list) {
      if (c.type === "claim") await confirmClaim(c);
      else if (c.existing) await attachTo(c.key, c.existing.id, attachFiles(c));
    }
  }

  const dismiss = (key: string) => setCards((cur) => cur.filter((c) => c.key !== key));
  const savedCount = cards.filter((c) => c.status === "saved").length;

  return (
    <div className="space-y-4">
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="image/*,application/pdf,.heic,.heif"
        className="hidden"
        onChange={(e) => {
          void onPick(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          <AppIcon name="file" className="inline size-4 -translate-y-px" /> {t("uhbBatchPick")}
        </button>
        {cards.length > 1 && (
          <button
            type="button"
            onClick={() => void confirmAll()}
            disabled={confirmable.length === 0}
            className="min-h-11 rounded-full bg-muted px-4 text-sm font-medium disabled:opacity-50"
          >
            {t("uhbBatchConfirmAll")} ({confirmable.length})
          </button>
        )}
        {savedCount > 0 && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <AppIcon name="ok" className="size-4 text-success" /> {t("uhbBatchSaved")}: {savedCount} / {cards.length}
          </span>
        )}
      </div>
      {fallbackParcel && <p className="text-sm font-medium">{tf("uhbBatchForParcel", { parcel: fallbackParcel })}</p>}
      <p className="text-sm text-muted-foreground">{t("uhbBatchHint")}</p>

      {(processing.length > 0 || rejected.length > 0) && (
        <ul className="space-y-1 rounded-2xl bg-card p-3 text-sm shadow-sm">
          {processing.map((p) => (
            <li key={p.id} className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <AppIcon name="clock" className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{p.fileName}</span>
              <span className="shrink-0">{t("cbatchProcessing")}</span>
            </li>
          ))}
          {rejected.map((r) => (
            <li key={r.id} className="flex min-w-0 items-center gap-2 text-danger">
              <AppIcon name="fail" className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{r.fileName}</span>
              <span className="shrink-0">· {r.errorKey === "forbidden" ? tError("forbidden") : t(r.errorKey)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-3">
        {cards.map((c) =>
          c.type === "claim" ? (
            <ClaimCardView
              key={c.key}
              card={c}
              people={people}
              checking={linkChecking(c)}
              onData={(p, manual) =>
                setCards((cur) =>
                  cur.map((x) =>
                    x.key === c.key && x.type === "claim"
                      ? { ...x, data: { ...x.data, ...p }, ...(manual ? { driverManual: true, driverName: undefined } : {}) }
                      : x,
                  ),
                )
              }
              onConfirm={() => void confirmClaim(c)}
              onAttach={() => c.existsId && void attachTo(c.key, c.existsId, c.data.files)}
              onDismiss={() => dismiss(c.key)}
            />
          ) : (
            <AttachCardView
              key={c.key}
              card={c}
              onKind={(id, kind) => patch(c.key, { kinds: { ...c.kinds, [id]: kind } })}
              onAttach={() => c.existing && void attachTo(c.key, c.existing.id, attachFiles(c))}
              onDismiss={() => dismiss(c.key)}
            />
          ),
        )}
      </div>
      {dialog}
    </div>
  );
}

const field = "min-h-11 w-full min-w-0 rounded-xl border bg-card px-3 text-sm text-foreground";
const label = "block min-w-0 space-y-1 text-xs text-muted-foreground";

/** Строка файла: имя, откуда поля, отказ распознавания — по коду маршрута. */
function FileLine({ read, children }: { read: FileRead; children?: React.ReactNode }) {
  const { t } = useI18n();
  const errKey = fileErrorKey(read.error);
  const tone = read.source === "text" ? "text-success" : "text-warning";
  return (
    <li className="space-y-1 text-xs">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2">
        <AppIcon name="file" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 break-all">{read.fileName}</span>
        <span className={`font-medium ${tone}`}>{t(readSourceKey(read.source))}</span>
      </p>
      {errKey && <p className="text-danger">{t(errKey)}</p>}
      {children}
    </li>
  );
}

function ClaimCardView({
  card,
  people,
  checking,
  onData,
  onConfirm,
  onAttach,
  onDismiss,
}: {
  card: ClaimCard;
  people: ComplaintPerson[];
  checking: boolean;
  onData: (p: Partial<BatchCardData>, manualDriver?: boolean) => void;
  onConfirm: () => void;
  onAttach: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const d = card.data;
  const bad = new Set(validateBatchCard(d));
  const locked = card.status !== "ready";
  const border = (k: keyof BatchCardData, warn = false) =>
    bad.has(k) ? "border-danger" : warn ? "border-warning" : "border-border";
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const uhbRead = card.reads[0];
  const aiRefused = uhbRead?.source === "none" && AI_ERRORS.has(uhbRead.error ?? "");
  const fileRead = new Map(card.reads.map((r) => [r.id, r]));

  if (card.status === "saved") {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-card p-3 text-sm shadow-sm">
        <AppIcon name="ok" className="size-4 text-success" />
        <span className="font-mono">{d.parcelNumber}</span>
        <span className="text-success">{t("uhbBatchSaved")}</span>
        {card.savedId && (
          <Link prefetch={false} href={`/warenschaden/${card.savedId}`} className="font-medium underline">
            {t("cbatchOpenExisting")}
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl bg-card p-3 shadow-sm">
      <label className={label}>
        {t("complaintParcel")} *
        <input
          value={d.parcelNumber}
          onChange={(e) => onData({ parcelNumber: e.target.value })}
          inputMode="numeric"
          disabled={locked}
          className={`${field} font-mono ${border("parcelNumber")}`}
        />
      </label>
      {d.parcelNumber.trim() && !card.existsId && <LinkNotice link={checking ? null : card.link} checking={checking} />}
      {aiRefused && (
        <p className="text-xs text-muted-foreground">
          <Link prefetch={false} href="/warenschaden/new" className="font-medium underline">
            {t("uhbEnterManually")}
          </Link>
        </p>
      )}
      {d.amountMismatch && (
        <p className="flex items-center gap-1.5 rounded-lg bg-warning/10 px-2 py-1.5 text-xs font-medium text-warning">
          <AppIcon name="warn" className="size-3.5 shrink-0" />
          {t("uhbAmountMismatch")}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("uhbClaimNo")}
          <input
            value={d.glsClaimNo}
            onChange={(e) => onData({ glsClaimNo: e.target.value })}
            disabled={locked}
            className={`${field} ${border("glsClaimNo")}`}
          />
        </label>
        <label className={label}>
          {t("uhbAmount")}, €
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={d.amountEur ?? ""}
            onChange={(e) => onData({ amountEur: num(e.target.value) })}
            disabled={locked}
            className={`${field} ${border("amountEur", d.amountEur === null)}`}
          />
        </label>
        <label className={label}>
          {t("uhbReceivedOn")} *
          <DateField
            value={d.receivedOn}
            onChange={(e) => onData({ receivedOn: e.target.value })}
            disabled={locked}
            className={`${field} ${border("receivedOn")}`}
          />
        </label>
        <label className={label}>
          {t("uhbKindOnPaper")}
          <select
            value={d.kind}
            onChange={(e) => onData({ kind: e.target.value as BatchCardData["kind"] })}
            disabled={locked}
            className={`${field} border-border`}
          >
            {WARENSCHADEN_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`uhbKind_${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <details className="group rounded-xl border border-border p-3">
        <summary className="cursor-pointer list-none text-sm font-medium">
          <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span>{" "}
          {t("uhbFormPaper")}
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className={label}>
            {t("uhbLetterDate")}
            <DateField value={d.letterDate} onChange={(e) => onData({ letterDate: e.target.value })} disabled={locked} className={`${field} border-border`} />
          </label>
          <label className={label}>
            {t("uhbAplDate")}
            <DateField value={d.aplDate} onChange={(e) => onData({ aplDate: e.target.value })} disabled={locked} className={`${field} border-border`} />
          </label>
          <label className={label}>
            {t("uhbWeight")}
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={d.weightKg ?? ""}
              onChange={(e) => onData({ weightKg: num(e.target.value) })}
              disabled={locked}
              className={`${field} ${border("weightKg")}`}
            />
          </label>
          <label className={label}>
            {t("uhbDepot")}
            <input value={d.depotCode} onChange={(e) => onData({ depotCode: e.target.value })} disabled={locked} className={`${field} border-border`} />
          </label>
          <label className={`${label} col-span-2`}>
            {t("uhbDeliveryAddress")}
            <textarea
              value={d.deliveryAddress}
              onChange={(e) => onData({ deliveryAddress: e.target.value })}
              disabled={locked}
              rows={2}
              className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
            />
          </label>
          <label className={`${label} col-span-2`}>
            {t("uhbAddressee")}
            <textarea
              value={d.addressee}
              onChange={(e) => onData({ addressee: e.target.value })}
              disabled={locked}
              rows={2}
              className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
            />
          </label>
          <label className={label}>
            {t("uhbCreditorNo")}
            <input value={d.creditorNo} onChange={(e) => onData({ creditorNo: e.target.value })} disabled={locked} className={`${field} border-border`} />
          </label>
          <label className={label}>
            {t("uhbInvoiceNote")}
            <input value={d.invoiceNote} onChange={(e) => onData({ invoiceNote: e.target.value })} disabled={locked} className={`${field} border-border`} />
          </label>
        </div>
      </details>

      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("cformTourNo")}
          <input
            value={d.glsTourNo}
            onChange={(e) => onData({ glsTourNo: e.target.value })}
            inputMode="numeric"
            disabled={locked}
            className={`${field} border-border`}
          />
        </label>
        <label className={label}>
          {t("complaintDriver")}
          <select
            value={d.driverId}
            onChange={(e) => onData({ driverId: e.target.value, driverSource: e.target.value ? "manual" : null }, true)}
            disabled={locked}
            className={`${field} border-border`}
          >
            <option value="">—</option>
            {/* Водитель из жалобы или плана вне списка (другое депо) — виден, а не «—». */}
            {d.driverId && !people.some((p) => p.id === d.driverId) && (
              <option value={d.driverId}>{card.driverName || t("cdrvUnknown")}</option>
            )}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.is_active ? p.full_name : `${p.full_name} (${t("cformDismissed")})`}
              </option>
            ))}
          </select>
        </label>
      </div>
      {d.driverId && d.driverSource && <p className="text-xs text-muted-foreground">{t(`uhbDrvsrc_${d.driverSource}`)}</p>}

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{t("uhbFiles")}</p>
        <ul className="space-y-2">
          {d.files.map((f, i) => {
            const read = fileRead.get(f.id);
            if (!read) return null;
            return (
              <FileLine key={f.id} read={read}>
                <select
                  value={f.kind}
                  aria-label={t("uhbFileKind")}
                  disabled={locked}
                  onChange={(e) =>
                    onData({
                      files: d.files.map((x, j) => (j === i ? { ...x, kind: e.target.value as WarenschadenFileKind } : x)),
                    })
                  }
                  className={`${field} border-border`}
                >
                  {WARENSCHADEN_FILE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`uhbFile_${k}`)}
                    </option>
                  ))}
                </select>
              </FileLine>
            );
          })}
        </ul>
      </div>

      {card.error && (
        <p role="alert" className="text-xs text-danger">
          {card.error}
          {card.existsId && (
            <>
              {" "}
              <Link prefetch={false} href={`/warenschaden/${card.existsId}`} className="font-medium underline">
                {t("cbatchOpenExisting")}
              </Link>
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {card.existsId ? (
          <button
            type="button"
            onClick={onAttach}
            disabled={locked}
            className="min-h-11 basis-full rounded-full bg-accent px-4 sm:basis-0 sm:flex-1 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {locked ? "…" : t("uhbBatchAttach")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onConfirm}
            disabled={locked || bad.size > 0 || checking || card.link?.tone === "other_depot"}
            className="min-h-11 basis-full rounded-full bg-accent px-4 sm:basis-0 sm:flex-1 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {locked ? "…" : `✓ ${t("uhbBatchConfirm")}`}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          disabled={locked}
          className="min-h-11 flex-1 rounded-full border border-border px-4 text-sm disabled:opacity-50 sm:flex-none"
        >
          {t("uhbBatchDismiss")}
        </button>
      </div>
    </div>
  );
}

/** Группа без UHB: приложить к требованию по посылке, если оно есть; иначе файлы не сохраняются. */
function AttachCardView({
  card,
  onKind,
  onAttach,
  onDismiss,
}: {
  card: AttachCard;
  onKind: (id: string, kind: WarenschadenFileKind) => void;
  onAttach: () => void;
  onDismiss: () => void;
}) {
  const { t, tf } = useI18n();
  const locked = card.status !== "ready";
  return (
    <div className="space-y-3 rounded-2xl bg-card p-3 shadow-sm">
      <p className="flex items-start gap-1.5 text-sm font-medium">
        <AppIcon name="warn" className="mt-0.5 size-4 shrink-0 text-warning" />
        <span className="min-w-0 break-words">{card.parcelBase ? tf("uhbBatchNoUhb", { parcel: card.parcelBase }) : t("uhbBatchNoParcel")}</span>
      </p>
      <ul className="space-y-2">
        {card.reads.map((r) => (
          <FileLine key={r.id} read={r}>
            {card.existing && card.status === "ready" && (
              <select
                value={card.kinds[r.id] ?? "other"}
                aria-label={t("uhbFileKind")}
                onChange={(e) => onKind(r.id, e.target.value as WarenschadenFileKind)}
                className={`${field} border-border`}
              >
                {WARENSCHADEN_FILE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`uhbFile_${k}`)}
                  </option>
                ))}
              </select>
            )}
          </FileLine>
        ))}
      </ul>
      {card.status === "saved" && card.existing ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <AppIcon name="ok" className="size-4 text-success" />
          <span className="text-success">{t("uhbBatchSaved")}</span>
          <Link prefetch={false} href={`/warenschaden/${card.existing.id}`} className="font-medium underline">
            {t("cbatchOpenExisting")}
          </Link>
        </p>
      ) : card.existing ? (
        <>
          <p className="text-xs text-muted-foreground">
            <Link prefetch={false} href={`/warenschaden/${card.existing.id}`} className="font-medium underline">
              {t("uhbTitle")} · {t(`uhbStatus_${card.existing.status}`)}
            </Link>
          </p>
          {card.error && (
            <p role="alert" className="text-xs text-danger">
              {card.error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onAttach}
              disabled={locked}
              className="min-h-11 basis-full rounded-full bg-accent px-4 sm:basis-0 sm:flex-1 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {locked ? "…" : t("uhbBatchAttach")}
            </button>
            <button
              type="button"
              onClick={onDismiss}
              disabled={locked}
              className="min-h-11 flex-1 rounded-full border border-border px-4 text-sm disabled:opacity-50 sm:flex-none"
            >
              {t("uhbBatchDismiss")}
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {card.parcelBase && <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("uhbBatchNotSaved")}</p>}
          <button type="button" onClick={onDismiss} className="min-h-11 rounded-full border border-border px-4 text-sm">
            {t("uhbBatchDismiss")}
          </button>
        </div>
      )}
    </div>
  );
}
