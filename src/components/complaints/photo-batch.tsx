"use client";

// Пакетная загрузка жалоб по фото: очередь файлов → распознавание по одному
// (/api/assistant/complaint-photo, ≤3 параллельно) → редактируемые карточки →
// подтверждение КАЖДОЙ отдельно (фото в Storage + addComplaint).
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { errorCode } from "@/lib/i18n/action-errors";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadComplaintPhoto } from "@/lib/complaints/photo";
import { addComplaint, findComplaintDuplicates, previewDriver } from "@/lib/actions/complaints";
import { localToday } from "@/lib/i18n/local-date";
import { parcelBase, taskKey } from "@/lib/complaints/task-keys";
import {
  BATCH_KINDS,
  validateCard,
  batchDuplicates,
  buildComplaintInput,
  duplicateBlocksSave,
  cardFromExtraction,
  findSameComplaint,
  mergeExtractions,
  photoErrorKey,
  type BatchCardData,
} from "@/lib/complaints/batch";
import type { ComplaintKind } from "@/types/database";
import type { ComplaintPerson } from "@/lib/complaints/people-server";
import { AppIcon } from "@/components/ui/app-icon";
import { DateField } from "@/components/ui/date-field";
import { useAiConsent } from "@/components/ai/ai-consent-provider";

/** `consent` — согласия на ИИ нет (272): файл ждёт карточкой с кнопкой «Zustimmen». */
type CardStatus = "processing" | "ready" | "fail" | "saving" | "saved" | "consent";
type Card = {
  id: string;
  fileName: string;
  status: CardStatus;
  file?: File; // оригинал — для «Повторить»
  blobs: Blob[]; // сжатые файлы; у жалобы из двух бумаг их два
  previewUrls: string[]; // objectURL миниатюр (для PDF нет)
  weightKg?: number; // Gewicht с бумаги — сопоставление бумаг одной жалобы
  data?: BatchCardData;
  missing: string[]; // не распознанные поля (подсветка)
  errorKey?: string; // ключ i18n ошибки
  /** Водителя выбрал человек — автоопределение его не трогает. */
  driverManual?: boolean;
  /** Автоопределение просит проверить (догадка, по дате поступления, уволенный). */
  driverCheck?: boolean;
  /** Имя определённого водителя — если его нет в списке людей (другое депо). */
  driverName?: string;
  /** Что база уже знает о карточке (по номеру задачи / по посылке). */
  dupDb?: { taskId?: string; parcelId?: string };
};

const driverKeyOf = (d: BatchCardData) =>
  [d.tourNumber, d.extra.clientVehicleNo ?? "", d.extra.deliveredAt ?? "", d.extra.clientDriverName ?? "", d.occurredOn].join("|");
const dupKeyOf = (d: BatchCardData) =>
  [d.extra.clientTaskNo ?? "", d.parcelNumber, d.extra.carrierReason ?? ""].join("|");
const PARALLEL = 3;

/** Подгоняет высоту textarea под содержимое (ref-callback + onChange). */
function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}

export function PhotoBatch({
  orgId,
  drivers,
  labels,
}: {
  orgId: string;
  /** Все люди для жалоб (complaint_people): уволенные тоже — автоопределение может выбрать и их. */
  drivers: ComplaintPerson[];
  labels: Record<string, string>; // серверная страница передаёт готовые переводы
}) {
  const [cards, setCards] = useState<Card[]>([]);
  // Текущие карточки для «Zustimmen»: после диалога снимок из замыкания устарел бы.
  const cardsRef = useRef<Card[]>([]);
  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  const { ensure, reask } = useAiConsent();
  const fileRef = useRef<HTMLInputElement>(null);
  // Для каких входных данных уже спрошены водитель и дубли (по id карточки) — не state:
  // эффект не должен перерисовывать сам себя.
  const driverAsked = useRef(new Map<string, string>());
  const dupAsked = useRef(new Map<string, string>());

  const patch = (id: string, p: Partial<Card>) =>
    setCards((cur) => cur.map((c) => (c.id === id ? { ...c, ...p } : c)));

  /**
   * Один файл: сжать → распознать → карточка ready/fail. Если среди готовых
   * уже есть бумага той же жалобы (тот же Referenz-Nr, вес совпадает или
   * неизвестен) — склеиваем в одну карточку: данные объединяются, фото — оба.
   */
  async function processFile(card: Card, file: File) {
    try {
      let blob: Blob = file;
      if (file.type.startsWith("image/")) blob = await compressImage(file);
      patch(card.id, {
        blobs: [blob],
        previewUrls: blob.type.startsWith("image/") ? [URL.createObjectURL(blob)] : [],
      });
      const fd = new FormData();
      fd.append("file", blob, blob.type === "application/pdf" ? file.name : "photo.jpg");
      const res = await fetch("/api/assistant/complaint-photo", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({ error: "failed" }));
      // Согласие отозвано в другой вкладке (272): фото остаётся карточкой с «Zustimmen».
      if (json.error === "aiConsentRequired") {
        patch(card.id, { status: "consent", errorKey: undefined });
        void reask();
        return;
      }
      // Номер посылки не прочитался, но остальное — да: карточка строится, номер вписывает человек.
      const noParcel = json.error === "parcel_not_read" && json.extraction;
      if (!noParcel && (!res.ok || json.error)) {
        patch(card.id, {
          status: "fail",
          errorKey: photoErrorKey(json.error),
        });
        return;
      }
      const data = cardFromExtraction(json.extraction ?? {}, localToday());
      const missing = [...new Set([...((json.missing ?? []) as string[]), ...(noParcel ? ["parcelNumber"] : [])])];
      const weightKg = typeof json.weightKg === "number" ? json.weightKg : undefined;

      // Функциональный апдейт: две бумаги могут распознаться одновременно.
      setCards((cur) => {
        const self = cur.find((c) => c.id === card.id);
        if (!self) return cur;
        const partners = cur
          .filter((c) => c.id !== card.id && c.status === "ready" && c.data)
          .map((c) => ({ card: c, parcelNumber: c.data!.parcelNumber, weightKg: c.weightKg }));
        const partner = findSameComplaint(partners, { parcelNumber: data.parcelNumber, weightKg });
        if (!partner) {
          return cur.map((c) =>
            c.id === card.id ? { ...c, status: "ready" as const, data, missing, weightKg } : c,
          );
        }
        // Склейка: партнёр получает объединённые данные и оба фото, эта карточка исчезает.
        const merged = mergeExtractions(
          { data: partner.card.data!, missing: partner.card.missing },
          { data, missing },
        );
        return cur
          .map((c) =>
            c.id === partner.card.id
              ? {
                  ...c,
                  data: merged.data,
                  missing: merged.missing,
                  blobs: [...c.blobs, ...self.blobs],
                  previewUrls: [...c.previewUrls, ...self.previewUrls],
                  weightKg: c.weightKg ?? weightKg,
                  fileName: `${c.fileName} + ${self.fileName}`,
                }
              : c,
          )
          .filter((c) => c.id !== card.id);
      });
    } catch {
      patch(card.id, { status: "fail", errorKey: "cbatchFail" });
    }
  }

  /** Пул по 3: файлы идут параллельно. */
  async function processAll(items: { card: Card; file: File }[]) {
    let next = 0;
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < items.length) {
          const i = items[next++];
          await processFile(i.card, i.file);
        }
      }),
    );
  }

  /** Выбор файлов: создаём карточки и обрабатываем пул-ом по 3. */
  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    // Согласие на ИИ (272) — ОДИН раз на всю пачку, до первого запроса: файлы идут
    // параллельно, N диалогов и гонка недопустимы. «Nicht jetzt» фото не теряет: они
    // остаются карточками с кнопкой «Zustimmen».
    const ok = await ensure();
    const items = [...files].map((f) => ({
      card: {
        id: crypto.randomUUID(),
        fileName: f.name,
        status: ok ? ("processing" as const) : ("consent" as const),
        file: f,
        blobs: [] as Blob[],
        previewUrls: [] as string[],
        missing: [] as string[],
      },
      file: f,
    }));
    setCards((cur) => [...cur, ...items.map((i) => i.card)]);
    if (ok) await processAll(items);
  }

  /** «Zustimmen» на карточке: диалог один, после согласия обрабатываются все ждущие файлы. */
  async function agreeAndProcess() {
    if (!(await ensure())) return;
    const items = cardsRef.current
      .filter((c): c is Card & { file: File } => c.status === "consent" && Boolean(c.file))
      .map((c) => ({ card: c, file: c.file }));
    for (const i of items) patch(i.card.id, { status: "processing" });
    await processAll(items);
  }

  /** Подтверждение ОДНОЙ карточки: все её фото в Storage → addComplaint. */
  async function confirmOne(card: Card) {
    if (!card.data || validateCard(card.data).length) return;
    patch(card.id, { status: "saving" });
    try {
      const paths: string[] = [];
      for (const blob of card.blobs) {
        paths.push(await uploadComplaintPhoto(orgId, blob));
      }
      await addComplaint(buildComplaintInput(card.data, paths));
      patch(card.id, { status: "saved" });
    } catch (e) {
      // фото не загрузилось или insert упал — жалобу НЕ записали
      const code = errorCode(e) ?? "";
      // Задачу успел завести кто-то другой — покажем ссылку на неё, а не общую ошибку.
      const taskId = code.startsWith("complaint_task_exists:") ? code.split(":")[1] : undefined;
      patch(card.id, {
        status: "ready",
        ...(taskId ? { dupDb: { ...card.dupDb, taskId }, errorKey: undefined } : {}),
        ...(taskId ? {} : { errorKey: code.startsWith("storage") ? "cbatchPhotoFail" : "error" }),
      });
    }
  }

  const ready = cards.filter((c) => c.status === "ready" && c.data);

  // Водитель (по Tour-Nr/Fahrzeug-Nr и дню доставки) и дубли против базы — по готовым
  // карточкам, заново при смене входных данных (слияние двух бумаг, правка даты).
  useEffect(() => {
    for (const c of cards) {
      if (c.status !== "ready" || !c.data) continue;
      const d = c.data;
      const dk = driverKeyOf(d);
      if (!c.driverManual && driverAsked.current.get(c.id) !== dk) {
        driverAsked.current.set(c.id, dk);
        const tours = [d.tourNumber, d.extra.clientVehicleNo ?? ""].filter(Boolean);
        if ((tours.length || d.extra.clientDriverName) && /^\d{4}-\d{2}-\d{2}$/.test(d.occurredOn)) {
          previewDriver({
            deliveredAt: d.extra.deliveredAt,
            receivedOn: d.occurredOn,
            tourNumbers: tours,
            clientName: d.extra.clientDriverName,
          })
            .then((r) =>
              setCards((cur) =>
                cur.map((x) =>
                  x.id === c.id && driverAsked.current.get(x.id) === dk && !x.driverManual && x.data
                    ? {
                        ...x,
                        driverCheck: Boolean(r.driverId && (r.needsCheck || !x.data.extra.deliveredAt)),
                        driverName: r.candidates.find((cand) => cand.employeeId === r.driverId)?.fullName,
                        data: {
                          ...x.data,
                          driverId: r.driverId,
                          extra: {
                            ...x.data.extra,
                            driverSource: r.source,
                            driverByReceivedDate: !x.data.extra.deliveredAt,
                          },
                        },
                      }
                    : x,
                ),
              ),
            )
            .catch(() => {});
        }
      }
      const uk = dupKeyOf(d);
      if (dupAsked.current.get(c.id) !== uk) {
        dupAsked.current.set(c.id, uk);
        if (d.extra.clientTaskNo || d.parcelNumber) {
          findComplaintDuplicates({
            clientTaskNo: d.extra.clientTaskNo,
            parcelNumbers: [d.parcelNumber].filter(Boolean),
            carrierReason: d.extra.carrierReason,
          })
            .then((r) =>
              setCards((cur) =>
                cur.map((x) =>
                  x.id === c.id && dupAsked.current.get(x.id) === uk
                    ? { ...x, dupDb: { taskId: r.byTask?.id, parcelId: r.byParcel[0]?.id } }
                    : x,
                ),
              ),
            )
            .catch(() => {});
        }
      }
    }
  }, [cards]);

  const dbTasks = new Set<string>();
  const dbParcels = new Set<string>();
  for (const c of ready) {
    if (c.dupDb?.taskId && c.data!.extra.clientTaskNo) dbTasks.add(taskKey(c.data!.extra.clientTaskNo));
    if (c.dupDb?.parcelId) dbParcels.add(parcelBase(c.data!.parcelNumber));
  }
  const dup = batchDuplicates(
    ready.map((c) => ({
      id: c.id,
      clientTaskNo: c.data!.extra.clientTaskNo,
      parcelNumber: c.data!.parcelNumber,
      carrierReason: c.data!.extra.carrierReason,
    })),
    { tasks: dbTasks, parcels: dbParcels },
  );

  // Записать нельзя только ту же задачу Auftraggeber; та же посылка с той же причиной — предупреждение.
  const blocked = (c: Card) => duplicateBlocksSave(dup.get(c.id)) || Boolean(c.dupDb?.taskId);

  /** «Внести все»: те же одиночные подтверждения, последовательно. */
  async function confirmAll() {
    for (const c of cards) {
      if (c.status === "ready" && c.data && !validateCard(c.data).length && !blocked(c)) {
        await confirmOne(c);
      }
    }
  }

  const savedCount = cards.filter((c) => c.status === "saved").length;
  const confirmable = ready.filter((c) => !blocked(c) && !validateCard(c.data!).length);
  const setField = (card: Card, field: keyof BatchCardData, v: string | number | null) => {
    if (field === "driverId") {
      // Ручной выбор: источник «вручную», автоопределение больше не перезаписывает.
      patch(card.id, {
        driverManual: true,
        driverCheck: false,
        data: {
          ...card.data!,
          driverId: (v as string | null) || null,
          extra: { ...card.data!.extra, driverSource: v ? "manual" : null, driverByReceivedDate: false },
        },
      });
      return;
    }
    patch(card.id, { data: { ...card.data!, [field]: v } as BatchCardData });
  };

  return (
    <div className="space-y-4">
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="image/*,application/pdf"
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
          <AppIcon name="camera" className="inline size-4 -translate-y-px" /> {labels.cbatchPick}
        </button>
        {ready.length > 1 && (
          <button
            type="button"
            onClick={() => void confirmAll()}
            disabled={confirmable.length === 0}
            className="min-h-11 rounded-full bg-muted px-4 text-sm font-medium disabled:opacity-50"
          >
            {labels.cbatchConfirmAll} ({confirmable.length})
          </button>
        )}
        {savedCount > 0 && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <AppIcon name="ok" className="size-4 text-success" /> {labels.cbatchSaved}: {savedCount} / {cards.length}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{labels.cbatchHint}</p>

      <div className="space-y-3">
        {cards.map((card) => (
          <div key={card.id} className="rounded-2xl bg-card p-3 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="flex shrink-0 flex-col gap-1">
                {card.previewUrls.length > 0 ? (
                  card.previewUrls.map((url) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={url} src={url} alt="" className="size-16 rounded-lg object-cover" />
                  ))
                ) : (
                  <div className="flex size-16 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <AppIcon name="file" className="size-6" />
                  </div>
                )}
                {card.blobs.length > 1 && (
                  <span className="rounded-md bg-accent/15 px-1 text-center text-[10px] font-semibold text-accent">
                    {labels.cbatchPapers}: {card.blobs.length}
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{card.fileName}</span>
                  {card.status === "processing" && (
                    <span className="flex items-center gap-1">
                      <AppIcon name="clock" className="size-3.5" /> {labels.cbatchProcessing}
                    </span>
                  )}
                  {card.status === "saved" && (
                    <span className="flex items-center gap-1 text-success">
                      <AppIcon name="ok" className="size-3.5" /> {labels.cbatchSaved}
                    </span>
                  )}
                </div>
                {card.status === "consent" && (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span>{labels.aiConsentRequired}</span>
                    <button
                      type="button"
                      onClick={() => void agreeAndProcess()}
                      className="rounded-lg bg-accent px-2 py-1 text-xs font-medium text-accent-foreground"
                    >
                      {labels.aiConsentAgree}
                    </button>
                  </div>
                )}
                {card.status === "fail" && (
                  <div className="flex items-center gap-2 text-sm text-danger">
                    <span className="flex items-center gap-1">
                      <AppIcon name="fail" className="size-4 shrink-0" />
                      {labels[card.errorKey ?? "cbatchFail"]}
                    </span>
                    {card.file && (
                      <button
                        type="button"
                        onClick={() => {
                          patch(card.id, { status: "processing", errorKey: undefined });
                          void processFile(card, card.file!);
                        }}
                        className="rounded-lg bg-muted px-2 py-1 text-xs text-foreground"
                      >
                        ↻ {labels.cbatchRetry}
                      </button>
                    )}
                  </div>
                )}
                {card.status === "ready" && (card.dupDb?.taskId || dup.has(card.id)) && (
                  <p className="flex flex-wrap items-center gap-1.5 rounded-lg bg-warning/10 px-2 py-1 text-xs text-warning">
                    <AppIcon name="warn" className="size-3.5 shrink-0" />
                    {card.dupDb?.taskId
                      ? labels.cbatchTaskExists
                      : card.dupDb?.parcelId && dup.get(card.id) === "parcel"
                        ? labels.cbatchParcelExists
                        : labels.cbatchDuplicate}
                    {(card.dupDb?.taskId ?? card.dupDb?.parcelId) && (
                      <Link
                        prefetch={false}
                        href={`/complaints/${card.dupDb?.taskId ?? card.dupDb?.parcelId}`}
                        className="font-medium underline"
                      >
                        {labels.cbatchOpenExisting}
                      </Link>
                    )}
                  </p>
                )}
                {card.errorKey && card.status === "ready" && (
                  <p className="text-xs text-danger">{labels[card.errorKey]}</p>
                )}
                {(card.status === "ready" || card.status === "saving") && card.data && (
                  <CardFields
                    card={card}
                    drivers={drivers}
                    labels={labels}
                    disabled={card.status === "saving"}
                    onChange={setField}
                    onConfirm={() => void confirmOne(card)}
                  />
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Редактируемые поля карточки + кнопка «Внести» (фиксация одной жалобы). */
function CardFields({
  card,
  drivers,
  labels,
  disabled,
  onChange,
  onConfirm,
}: {
  card: Card;
  drivers: ComplaintPerson[];
  labels: Record<string, string>;
  disabled: boolean;
  onChange: (card: Card, field: keyof BatchCardData, v: string | number | null) => void;
  onConfirm: () => void;
}) {
  const d = card.data!;
  const bad = new Set(validateCard(d));
  const cls = (field: keyof BatchCardData, extra = "") =>
    `min-h-10 w-full rounded-lg border bg-background px-2 text-sm ${
      bad.has(field) || card.missing.includes(field) ? "border-warning" : "border-border"
    } ${extra}`;
  return (
    <div className="grid grid-cols-2 gap-2">
      {card.missing.includes("parcelNumber") && !d.parcelNumber.trim() && (
        <p className="col-span-2 text-xs text-warning">{labels.cbatchNoParcel}</p>
      )}
      <input
        value={d.parcelNumber}
        onChange={(e) => onChange(card, "parcelNumber", e.target.value)}
        placeholder={labels.complaintParcel}
        className={cls("parcelNumber")}
        disabled={disabled}
      />
      <DateField
        value={d.occurredOn}
        onChange={(e) => onChange(card, "occurredOn", e.target.value)}
        className={cls("occurredOn")}
        disabled={disabled}
      />
      <select
        value={d.kind}
        onChange={(e) => onChange(card, "kind", e.target.value)}
        className={cls("kind")}
        disabled={disabled}
      >
        {BATCH_KINDS.map((k: ComplaintKind) => (
          <option key={k} value={k}>
            {labels[`ckind_${k}`]}
          </option>
        ))}
      </select>
      <div className="relative">
        <input
          type="number"
          min="0"
          step="0.01"
          value={d.value}
          onChange={(e) => onChange(card, "value", Number(e.target.value))}
          className={cls("value", "pr-6")}
          disabled={disabled}
        />
        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          €
        </span>
      </div>
      <div className="space-y-1">
        <select
          value={d.driverId ?? ""}
          onChange={(e) => onChange(card, "driverId", e.target.value || null)}
          className={cls("driverId", card.driverCheck ? "border-warning" : "")}
          disabled={disabled}
        >
          <option value="">—</option>
          {/* Определённый водитель вне списка (другое депо) — всё равно виден, а не «—». */}
          {d.driverId && !drivers.some((dr) => dr.id === d.driverId) && (
            <option value={d.driverId}>{card.driverName || d.driverId}</option>
          )}
          {drivers.map((dr) => (
            <option key={dr.id} value={dr.id}>
              {dr.is_active ? dr.full_name : `${dr.full_name} (${labels.cformDismissed})`}
            </option>
          ))}
        </select>
        {card.driverCheck && d.driverId && (
          <span className="inline-block rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
            {labels.cformDriverCheck}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onConfirm}
        disabled={disabled || bad.size > 0}
        className="min-h-10 rounded-lg bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {disabled ? "…" : `✓ ${labels.cbatchConfirm}`}
      </button>
      <textarea
        value={d.description}
        // Авторост под содержимое: весь распознанный текст виден сразу,
        // при наборе поле растёт (field-sizing ещё не везде, поэтому JS).
        ref={autoGrow}
        onChange={(e) => {
          onChange(card, "description", e.target.value);
          autoGrow(e.target);
        }}
        rows={2}
        className={cls("description", "col-span-2 resize-none overflow-hidden")}
        disabled={disabled}
      />
    </div>
  );
}
