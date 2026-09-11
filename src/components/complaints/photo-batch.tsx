"use client";

// Пакетная загрузка жалоб по фото: очередь файлов → распознавание по одному
// (/api/assistant/complaint-photo, ≤3 параллельно) → редактируемые карточки →
// подтверждение КАЖДОЙ отдельно (фото в Storage + addComplaint).
import { useRef, useState } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadComplaintPhoto } from "@/lib/complaints/photo";
import { addComplaint } from "@/lib/actions/complaints";
import {
  validateCard,
  duplicateParcels,
  findSameComplaint,
  mergeExtractions,
  type BatchCardData,
} from "@/lib/complaints/batch";
import type { ComplaintType } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";

type CardStatus = "processing" | "ready" | "fail" | "saving" | "saved";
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
};

const TYPES: ComplaintType[] = ["damage", "loss", "delay", "other"];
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
  existingParcels,
  labels,
}: {
  orgId: string;
  drivers: { id: string; full_name: string }[];
  existingParcels: string[];
  labels: Record<string, string>; // серверная страница передаёт готовые переводы
}) {
  const [cards, setCards] = useState<Card[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const existing = new Set(existingParcels);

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
      if (!res.ok || json.error) {
        patch(card.id, {
          status: "fail",
          errorKey:
            json.error === "ai_limit_reached"
              ? "aiLimitReached"
              : json.error === "provider_limit"
                ? "aiProviderLimit"
                : "cbatchFail",
        });
        return;
      }
      const p = json.proposal.payload as Record<string, unknown>;
      const data: BatchCardData = {
        parcelNumber: String(p.parcelNumber ?? ""),
        occurredOn: String(p.occurredOn ?? ""),
        type: (TYPES.includes(p.type as ComplaintType) ? p.type : "other") as ComplaintType,
        description: String(p.description ?? ""),
        value: typeof p.value === "number" ? p.value : 0,
        driverId: (p.driverId as string | null) ?? null,
        tourNumber: String(p.tourNumber ?? ""),
        comment: String(p.comment ?? ""),
      };
      const missing = (json.missing ?? []) as string[];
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

  /** Выбор файлов: создаём карточки и обрабатываем пул-ом по 3. */
  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    const items = [...files].map((f) => ({
      card: {
        id: crypto.randomUUID(),
        fileName: f.name,
        status: "processing" as const,
        file: f,
        blobs: [] as Blob[],
        previewUrls: [] as string[],
        missing: [] as string[],
      },
      file: f,
    }));
    setCards((cur) => [...cur, ...items.map((i) => i.card)]);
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

  /** Подтверждение ОДНОЙ карточки: все её фото в Storage → addComplaint. */
  async function confirmOne(card: Card) {
    if (!card.data || validateCard(card.data).length) return;
    patch(card.id, { status: "saving" });
    try {
      const paths: string[] = [];
      for (const blob of card.blobs) {
        paths.push(await uploadComplaintPhoto(orgId, blob));
      }
      await addComplaint({
        parcelNumber: card.data.parcelNumber,
        driverId: card.data.driverId,
        occurredOn: card.data.occurredOn,
        type: card.data.type,
        description: card.data.description,
        glsStatus: "open",
        internalStatus: "open",
        value: card.data.value,
        tourNumber: card.data.tourNumber || null,
        comment: card.data.comment,
        sourcePhotoPaths: paths,
      });
      patch(card.id, { status: "saved" });
    } catch (e) {
      // фото не загрузилось или insert упал — жалобу НЕ записали
      patch(card.id, {
        status: "ready",
        errorKey:
          (errorCode(e) ?? "").startsWith("storage") ? "cbatchPhotoFail" : "error",
      });
    }
  }

  const ready = cards.filter((c) => c.status === "ready" && c.data);
  const dup = duplicateParcels(
    ready.map((c) => ({ id: c.id, parcelNumber: c.data!.parcelNumber })),
    existing,
  );

  /** «Внести все»: те же одиночные подтверждения, последовательно. */
  async function confirmAll() {
    for (const c of cards) {
      if (c.status === "ready" && c.data && !validateCard(c.data).length && !dup.has(c.id)) {
        await confirmOne(c);
      }
    }
  }

  const savedCount = cards.filter((c) => c.status === "saved").length;
  const confirmable = ready.filter((c) => !dup.has(c.id) && !validateCard(c.data!).length);
  const setField = (card: Card, field: keyof BatchCardData, v: string | number | null) =>
    patch(card.id, { data: { ...card.data!, [field]: v } as BatchCardData });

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
                {dup.has(card.id) && card.status === "ready" && (
                  <p className="flex items-center gap-1.5 rounded-lg bg-warning/10 px-2 py-1 text-xs text-warning">
                    <AppIcon name="warn" className="size-3.5 shrink-0" /> {labels.cbatchDuplicate}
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
  drivers: { id: string; full_name: string }[];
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
      <input
        value={d.parcelNumber}
        onChange={(e) => onChange(card, "parcelNumber", e.target.value)}
        placeholder={labels.complaintParcel}
        className={cls("parcelNumber")}
        disabled={disabled}
      />
      <input
        type="date"
        value={d.occurredOn}
        onChange={(e) => onChange(card, "occurredOn", e.target.value)}
        className={cls("occurredOn")}
        disabled={disabled}
      />
      <select
        value={d.type}
        onChange={(e) => onChange(card, "type", e.target.value)}
        className={cls("type")}
        disabled={disabled}
      >
        {TYPES.map((tp) => (
          <option key={tp} value={tp}>
            {labels[`ctype_${tp}`]}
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
      <select
        value={d.driverId ?? ""}
        onChange={(e) => onChange(card, "driverId", e.target.value || null)}
        className={cls("driverId")}
        disabled={disabled}
      >
        <option value="">—</option>
        {drivers.map((dr) => (
          <option key={dr.id} value={dr.id}>
            {dr.full_name}
          </option>
        ))}
      </select>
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
