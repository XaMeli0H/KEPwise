"use client";

// Пакетная загрузка жалоб по фото: очередь файлов → распознавание по одному
// (/api/assistant/complaint-photo, ≤3 параллельно) → редактируемые карточки →
// подтверждение КАЖДОЙ отдельно (фото в Storage + addComplaint).
import { useRef, useState } from "react";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadComplaintPhoto } from "@/lib/complaints/photo";
import { addComplaint } from "@/lib/actions/complaints";
import { validateCard, duplicateParcels, type BatchCardData } from "@/lib/complaints/batch";
import type { ComplaintType } from "@/types/database";

type CardStatus = "processing" | "ready" | "fail" | "saving" | "saved";
type Card = {
  id: string;
  fileName: string;
  status: CardStatus;
  file?: File; // оригинал — для «Повторить»
  blob?: Blob; // сжатый файл — для превью и Storage
  previewUrl?: string; // objectURL миниатюры (для PDF нет)
  data?: BatchCardData;
  missing: string[]; // не распознанные поля (подсветка)
  errorKey?: string; // ключ i18n ошибки
};

const TYPES: ComplaintType[] = ["damage", "loss", "delay", "other"];
const PARALLEL = 3;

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

  /** Один файл: сжать → распознать → карточка ready/fail. */
  async function processFile(card: Card, file: File) {
    try {
      let blob: Blob = file;
      if (file.type.startsWith("image/")) blob = await compressImage(file);
      patch(card.id, {
        blob,
        previewUrl: blob.type.startsWith("image/") ? URL.createObjectURL(blob) : undefined,
      });
      const fd = new FormData();
      fd.append("file", blob, blob.type === "application/pdf" ? file.name : "photo.jpg");
      const res = await fetch("/api/assistant/complaint-photo", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({ error: "failed" }));
      if (!res.ok || json.error) {
        patch(card.id, {
          status: "fail",
          errorKey: json.error === "ai_limit_reached" ? "aiLimitReached" : "cbatchFail",
        });
        return;
      }
      const p = json.proposal.payload as Record<string, unknown>;
      patch(card.id, {
        status: "ready",
        missing: (json.missing ?? []) as string[],
        data: {
          parcelNumber: String(p.parcelNumber ?? ""),
          occurredOn: String(p.occurredOn ?? ""),
          type: (TYPES.includes(p.type as ComplaintType) ? p.type : "other") as ComplaintType,
          description: String(p.description ?? ""),
          value: typeof p.value === "number" ? p.value : 0,
          driverId: (p.driverId as string | null) ?? null,
          comment: String(p.comment ?? ""),
        },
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

  /** Подтверждение ОДНОЙ карточки: фото в Storage → addComplaint. */
  async function confirmOne(card: Card) {
    if (!card.data || validateCard(card.data).length) return;
    patch(card.id, { status: "saving" });
    try {
      let path: string | null = null;
      if (card.blob) path = await uploadComplaintPhoto(orgId, card.blob);
      await addComplaint({
        parcelNumber: card.data.parcelNumber,
        driverId: card.data.driverId,
        occurredOn: card.data.occurredOn,
        type: card.data.type,
        description: card.data.description,
        glsStatus: "open",
        internalStatus: "open",
        value: card.data.value,
        comment: card.data.comment,
        sourcePhotoPath: path,
      });
      patch(card.id, { status: "saved" });
    } catch (e) {
      // фото не загрузилось или insert упал — жалобу НЕ записали
      patch(card.id, {
        status: "ready",
        errorKey:
          e instanceof Error && e.message.startsWith("storage") ? "cbatchPhotoFail" : "error",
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
          className="min-h-11 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          📷 {labels.cbatchPick}
        </button>
        {ready.length > 1 && (
          <button
            type="button"
            onClick={() => void confirmAll()}
            disabled={confirmable.length === 0}
            className="min-h-11 rounded-xl bg-muted px-4 text-sm font-medium disabled:opacity-50"
          >
            {labels.cbatchConfirmAll} ({confirmable.length})
          </button>
        )}
        {savedCount > 0 && (
          <span className="text-sm text-muted-foreground">
            ✓ {labels.cbatchSaved}: {savedCount} / {cards.length}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{labels.cbatchHint}</p>

      <div className="space-y-3">
        {cards.map((card) => (
          <div key={card.id} className="rounded-2xl bg-card p-3 shadow-sm">
            <div className="flex items-start gap-3">
              {card.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={card.previewUrl}
                  alt=""
                  className="size-16 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <div className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-muted text-xl">
                  📄
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{card.fileName}</span>
                  {card.status === "processing" && <span>⏳ {labels.cbatchProcessing}</span>}
                  {card.status === "saved" && (
                    <span className="text-success">✓ {labels.cbatchSaved}</span>
                  )}
                </div>
                {card.status === "fail" && (
                  <div className="flex items-center gap-2 text-sm text-danger">
                    <span>✕ {labels[card.errorKey ?? "cbatchFail"]}</span>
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
                  <p className="rounded-lg bg-warning/10 px-2 py-1 text-xs text-warning">
                    ⚠ {labels.cbatchDuplicate}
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
        onChange={(e) => onChange(card, "description", e.target.value)}
        rows={2}
        className={cls("description", "col-span-2")}
        disabled={disabled}
      />
    </div>
  );
}
