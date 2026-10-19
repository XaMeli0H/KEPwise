"use client";

// «Из файлов» (спек «Приход бумаги», п. 2; уточнения 4, 9, 12): очередь файлов →
// распознавание по одному (/api/warenschaden/document, ≤3 параллельно; картинки сжимаются
// до отправки — лимит провайдера 5 МБ) → группы по посылке → карточки-предложения →
// «Подтвердить» по одной и «Подтвердить все». Файлы живут в памяти браузера и уходят в
// бакет только при подтверждении — и один раз на файл (`onceById`), даже если «Подтвердить»
// и «Подтвердить все» нажаты разом. Логика групп и карточек — `lib/warenschaden/batch.ts`,
// сами карточки — `batch-claim-card.tsx` и `batch-attach-card.tsx`.
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadWarenschadenFile } from "@/lib/warenschaden/upload";
import { parcelFromFileName } from "@/lib/warenschaden/classify-document";
import {
  applyLink,
  buildWarenschadenInput,
  claimBlocked,
  confirmAllTargets,
  editCard,
  groupByParcel,
  linkKeyOf,
  onceById,
  placeGroups,
  sourceFilesOf,
  type BatchAttachCard,
  type BatchCard,
  type BatchCardData,
  type BatchClaimCard,
  type ExistingClaim,
  type FileRead,
} from "@/lib/warenschaden/batch";
import {
  addWarenschaden,
  previewWarenschadenDriver,
  previewWarenschadenLink,
  updateWarenschaden,
} from "@/lib/actions/warenschaden";
import type { ComplaintPerson } from "@/lib/complaints/people-server";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAiConsent } from "@/components/ai/ai-consent-provider";
import { ClaimCardView } from "./batch-claim-card";
import { AttachCardView } from "./batch-attach-card";

const PARALLEL = 3;
const DEBOUNCE_MS = 400;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const driverKeyOf = (c: BatchClaimCard) =>
  [c.data.clientTourNo.trim(), c.data.receivedOn, c.link?.complaint?.delivered_at ?? ""].join("|");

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
  // Согласие на ИИ (272) — server-first: маршрут решает про ИИ только после чтения
  // текстового слоя, поэтому до загрузки не спрашиваем; причина `ai_consent_required`
  // приходит в ответе, и карточка предлагает «Zustimmen» → диалог → переобработка файла.
  const { ensure } = useAiConsent();
  const [cards, setCardsState] = useState<BatchCard[]>([]);
  // Текущие карточки для действий: снимок из замыкания мог устареть (статус уже «saving»).
  const cardsRef = useRef<BatchCard[]>([]);
  const [processing, setProcessing] = useState<{ id: string; fileName: string }[]>([]);
  const [rejected, setRejected] = useState<{ id: string; fileName: string; text: string }[]>([]);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Синхронный замок карточки: два клика в один тик проходят мимо `status`, но не мимо него.
  const busy = useRef(new Set<string>());
  // Файл в памяти (сжатый) и его загрузка в бакет — по id файла. Не state: не перерисовывают экран.
  const blobs = useRef(new Map<string, Blob>());
  // Оригиналы по id файла — для переобработки после «Zustimmen» (272).
  const originals = useRef(new Map<string, File>());
  const uploads = useRef(new Map<string, Promise<string>>());
  const asked = useRef(new Map<string, string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const setCards = (fn: (cur: BatchCard[]) => BatchCard[]) =>
    setCardsState((cur) => {
      const next = fn(cur);
      cardsRef.current = next;
      return next;
    });
  const patch = (key: string, p: Partial<BatchClaimCard> | Partial<BatchAttachCard>) =>
    setCards((cur) => cur.map((c) => (c.key === key ? ({ ...c, ...p } as BatchCard) : c)));
  const current = (key: string) => cardsRef.current.find((c) => c.key === key);

  /** Один файл: сжать картинку → маршрут → ответ. Сбой сети — пустая карточка «не распознано». */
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
        // 403 — отказ права или подписки с причиной (`editRefusalCode`): «Все локации», read-only…
        const text =
          res.status === 400
            ? t("uhbErrBadFile")
            : json.error === "allLocPickToEdit"
              ? t("allLocPickToEdit")
              : tError(json.error);
        setRejected((cur) => [...cur, { id, fileName: file.name, text }]);
        blobs.current.delete(id);
        return null;
      }
      if (!res.ok) return empty("failed");
      // Битый файл (повреждён, под паролем): ни карточки, ни загрузки в бакет — отказом в
      // списке пачки. Прочитать его не сможет и человек, прикладывать к требованию нечего.
      if (json.error === "unreadable") {
        setRejected((cur) => [...cur, { id, fileName: file.name, text: t("uhbErrUnreadable") }]);
        blobs.current.delete(id);
        return null;
      }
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
    for (const i of items) originals.current.set(i.id, i.file);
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
    const groups = groupByParcel(reads, fallbackParcel || undefined);
    const today = localToday();
    setCards((cur) => placeGroups(cur, groups, { today, existing, newKey: () => crypto.randomUUID() }));
  }

  /**
   * «Zustimmen» на карточке (272): диалог согласия, затем файлы карточки, которым нужен
   * ИИ, читаются заново и раскладываются по посылкам как при выборе; прежняя карточка
   * уходит (её поля построены по пустому ответу). Карточку с ручными правками до
   * согласия это перезапишет распознанным — человек жмёт кнопку именно за этим.
   */
  async function consentAndReread(key: string) {
    const c = current(key);
    if (!c || c.status !== "ready" || busy.current.has(key)) return;
    if (!(await ensure())) return;
    const pending = c.reads.filter((r) => r.error === "ai_consent_required" && originals.current.has(r.id));
    if (!pending.length) return;
    busy.current.add(key);
    setProcessing((cur) => [...cur, ...pending.map((r) => ({ id: r.id, fileName: r.fileName }))]);
    try {
      const reread = new Map<string, FileRead | null>();
      await Promise.all(
        pending.map(async (r) => {
          reread.set(r.id, await readFile(r.id, originals.current.get(r.id)!));
          setProcessing((cur) => cur.filter((p) => p.id !== r.id));
        }),
      );
      const reads = c.reads
        .map((r) => (reread.has(r.id) ? reread.get(r.id) : r))
        .filter((r): r is FileRead => Boolean(r));
      const groups = groupByParcel(reads, fallbackParcel || undefined);
      const today = localToday();
      setCards((cur) => placeGroups(cur.filter((x) => x.key !== key), groups, { today, existing, newKey: () => crypto.randomUUID() }));
    } finally {
      busy.current.delete(key);
    }
  }

  // Автопроверка по жалобам и водитель по плану — по готовым карточкам, с задержкой после
  // правки номера (п. 4) или тура; устаревший ответ не перезаписывает новый.
  useEffect(() => {
    for (const c of cards) {
      if (c.type !== "claim" || c.status !== "ready") continue;
      const lk = linkKeyOf(c.data);
      const parcel = c.data.parcelNumber.replace(/\s/g, "");
      const linkAsk = `link:${c.key}`;
      if (parcel && asked.current.get(linkAsk) !== lk) {
        asked.current.set(linkAsk, lk);
        clearTimeout(timers.current.get(linkAsk));
        timers.current.set(
          linkAsk,
          setTimeout(() => {
            previewWarenschadenLink({ parcelNumbers: [parcel], kind: c.data.kind })
              .then((r) =>
                setCards((cur) =>
                  cur.map((x) =>
                    x.key === c.key && x.type === "claim" && asked.current.get(linkAsk) === lk ? applyLink(x, r, lk) : x,
                  ),
                ),
              )
              .catch(() =>
                setCards((cur) =>
                  cur.map((x) =>
                    x.key === c.key && x.type === "claim" && asked.current.get(linkAsk) === lk
                      ? { ...x, link: null, linkFor: lk }
                      : x,
                  ),
                ),
              );
          }, DEBOUNCE_MS),
        );
      }

      // Водитель по плану: жалоба водителя не дала, тур назван, человек не выбрал сам.
      const dk = driverKeyOf(c);
      const drvAsk = `drv:${c.key}`;
      const tour = c.data.clientTourNo.trim();
      if (
        !c.driverManual &&
        !c.link?.complaint?.driver_id &&
        c.linkFor === lk &&
        tour &&
        isDate(c.data.receivedOn) &&
        asked.current.get(drvAsk) !== dk
      ) {
        asked.current.set(drvAsk, dk);
        clearTimeout(timers.current.get(drvAsk));
        timers.current.set(
          drvAsk,
          setTimeout(() => {
            previewWarenschadenDriver({
              deliveredAt: c.link?.complaint?.delivered_at ?? null,
              receivedOn: c.data.receivedOn,
              tourNumbers: [tour],
            })
              .then((r) =>
                setCards((cur) =>
                  cur.map((x) =>
                    x.key === c.key && x.type === "claim" && !x.driverManual && asked.current.get(drvAsk) === dk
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

  /** Файлы карточки → бакет; загруженный или загружающийся файл второй раз не грузится. */
  async function uploadFiles(ids: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const id of ids) {
      const blob = blobs.current.get(id);
      if (!blob && !uploads.current.has(id)) continue;
      out[id] = await onceById(uploads.current, id, () => uploadWarenschadenFile(orgId, blob!));
    }
    return out;
  }

  /** Сохранено или убрано: файлы из памяти больше не нужны (превью-URL у пачки нет). */
  const release = (ids: string[], forget = false) => {
    for (const id of ids) {
      blobs.current.delete(id);
      originals.current.delete(id);
      if (forget) uploads.current.delete(id);
    }
  };

  const failText = (e: unknown) => {
    const code = errorCode(e) ?? "";
    return code.startsWith("storage") ? t("cbatchPhotoFail") : tError(code);
  };

  /** Одна карточка требования. Статус — текущий, не из снимка; замок — синхронный. */
  async function confirmClaim(key: string) {
    const c = current(key);
    if (!c || c.type !== "claim" || c.status !== "ready" || claimBlocked(c) || busy.current.has(key)) return;
    busy.current.add(key);
    patch(key, { status: "saving", error: undefined });
    const ids = c.data.files.map((f) => f.id);
    try {
      const paths = await uploadFiles(ids);
      const { id } = await addWarenschaden(buildWarenschadenInput(c.data, paths));
      patch(key, { status: "saved", savedId: id });
      release(ids);
    } catch (e) {
      const code = errorCode(e) ?? "";
      if (code.startsWith("warenschaden_exists:")) {
        patch(key, { status: "ready", existsId: code.slice("warenschaden_exists:".length), error: tError(code) });
      } else {
        patch(key, { status: "ready", error: failText(e) });
      }
    } finally {
      busy.current.delete(key);
    }
  }

  /** Дубль Schaden-Nr. или группа без UHB: файлы — к существующему требованию. */
  async function attachTo(key: string) {
    const c = current(key);
    if (!c || c.status !== "ready" || busy.current.has(key)) return;
    const claimId = c.type === "claim" ? c.existsId : c.existing?.id;
    if (!claimId) return;
    const files = c.type === "claim" ? c.data.files : c.reads.map((f) => ({ id: f.id, kind: c.kinds[f.id] ?? "other" }));
    busy.current.add(key);
    patch(key, { status: "saving", error: undefined });
    const ids = files.map((f) => f.id);
    try {
      const paths = await uploadFiles(ids);
      await updateWarenschaden({ id: claimId, addSourceFiles: sourceFilesOf(files, paths) });
      patch(key, c.type === "claim" ? { status: "saved", savedId: claimId } : { status: "saved" });
      release(ids);
    } catch (e) {
      patch(key, { status: "ready", error: failText(e) });
    } finally {
      busy.current.delete(key);
    }
  }

  const confirmable = confirmAllTargets(cards);

  /** «Подтвердить все»: те же одиночные подтверждения по очереди; закрытие жалоб — с вопросом (п. 4). */
  async function confirmAll() {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      const list = confirmAllTargets(cardsRef.current);
      const closing = list.filter((c) => c.type === "claim" && c.link?.closeComplaintAsLost).length;
      if (closing > 0 && !(await confirm(tf("uhbConfirmAllClose", { n: closing }), t("uhbBatchConfirmAll")))) return;
      for (const c of list) {
        if (c.type === "claim") await confirmClaim(c.key);
        else await attachTo(c.key);
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }

  const dismiss = (key: string) => {
    const c = current(key);
    if (!c || c.status === "saving" || busy.current.has(key)) return;
    release(
      c.reads.map((r) => r.id),
      true,
    );
    setCards((cur) => cur.filter((x) => x.key !== key));
  };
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
            disabled={running || confirmable.length === 0}
            aria-busy={running}
            className="min-h-11 rounded-full bg-muted px-4 text-sm font-medium disabled:opacity-50"
          >
            {running ? t("uhbSaving") : `${t("uhbBatchConfirmAll")} (${confirmable.length})`}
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
            <li key={r.id} className="space-y-0.5 text-danger">
              <p className="flex min-w-0 items-center gap-2">
                <AppIcon name="fail" className="size-3.5 shrink-0" />
                <span className="min-w-0 break-all">{r.fileName}</span>
              </p>
              <p className="text-xs">{r.text}</p>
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
              checking={c.linkFor !== linkKeyOf(c.data)}
              busy={running}
              onData={(p: Partial<BatchCardData>, manual?: boolean) =>
                setCards((cur) =>
                  cur.map((x) => (x.key === c.key && x.type === "claim" && x.status === "ready" ? editCard(x, p, manual) : x)),
                )
              }
              onConfirm={() => void confirmClaim(c.key)}
              onAttach={() => void attachTo(c.key)}
              onDismiss={() => dismiss(c.key)}
              onConsent={() => void consentAndReread(c.key)}
            />
          ) : (
            <AttachCardView
              key={c.key}
              card={c}
              busy={running}
              onConsent={() => void consentAndReread(c.key)}
              onKind={(id, kind) =>
                setCards((cur) =>
                  cur.map((x) => (x.key === c.key && x.type === "attach" ? { ...x, kinds: { ...x.kinds, [id]: kind } } : x)),
                )
              }
              onAttach={() => void attachTo(c.key)}
              onDismiss={() => dismiss(c.key)}
            />
          ),
        )}
      </div>
      {dialog}
    </div>
  );
}
