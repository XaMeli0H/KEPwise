"use client";

// Плитка снятых фото плюс кнопки «Камера» и «Галерея». Общий компонент: им пользуются
// мастер замены и мастер выдачи/возврата, и расходиться им незачем — фото передачи
// выглядят одинаково независимо от того, каким путём машина сменила руки.
//
// С 05.10 (владелец): нажатие на миниатюру открывает фото на весь экран — показать
// водителю, что именно сняли, — и фото можно взять из галереи, а не только снять сейчас.
// У «Камеры» `capture` открывает камеру сразу; у «Галереи» его нет, и телефон даёт выбрать
// снимки из медиатеки, сразу несколько.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { HANDOVER_MAX_PHOTOS } from "@/lib/fleet/handover";

/** Уже загруженное фото: путь в Storage и локальная ссылка для показа. */
export interface PendingPhoto {
  path: string;
  previewUrl: string;
}

export function PhotoPicker({
  photos,
  uploading,
  onAdd,
  onRemove,
}: {
  photos: PendingPhoto[];
  uploading: boolean;
  /** Одно фото за вызов; несколько из галереи грузятся по очереди. */
  onAdd: (file: File) => void | Promise<void>;
  onRemove: (path: string) => void;
}) {
  const { t, tf } = useI18n();
  const [viewing, setViewing] = useState<number | null>(null);
  // Сколько снимков из галереи не взяли сверх потолка — сказать словами (QA 05.10, U1).
  const [skipped, setSkipped] = useState(0);
  const full = photos.length >= HANDOVER_MAX_PHOTOS;

  async function addAll(files: FileList | null) {
    // Копия до сброса value: FileList живой и опустеет вместе с полем. Сверх потолка не
    // грузим вовсе: файл в хранилище без акта никто потом не уберёт.
    const list = Array.from(files ?? []);
    const room = Math.max(HANDOVER_MAX_PHOTOS - photos.length, 0);
    setSkipped(Math.max(list.length - room, 0));
    for (const file of list.slice(0, room)) await onAdd(file);
  }

  const tile =
    "flex size-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border text-[10px] text-muted-foreground";
  return (
    <div>
      <label className="mb-1 block text-sm text-muted-foreground">{t("handoverPhotosLabel")}</label>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <div key={p.path} className="relative">
            <button type="button" onClick={() => setViewing(i)} aria-label={t("photoOpen")} className="block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.previewUrl} alt="" className="size-16 rounded-lg border border-border object-cover" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSkipped(0);
                onRemove(p.path);
              }}
              className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-danger text-xs text-white"
              aria-label={t("delete")}
            >
              ✕
            </button>
          </div>
        ))}
        {full ? null : uploading ? (
          <span className={tile} aria-live="polite">
            …
          </span>
        ) : (
          <>
            <label className={`${tile} cursor-pointer`}>
              <AppIcon name="camera" className="size-5" />
              {t("photoCamera")}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void addAll(files).finally(() => (e.target.value = ""));
                }}
              />
            </label>
            <label className={`${tile} cursor-pointer`}>
              <AppIcon name="image" className="size-5" />
              {t("photoGallery")}
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void addAll(files).finally(() => (e.target.value = ""));
                }}
              />
            </label>
          </>
        )}
      </div>
      {(full || skipped > 0) && (
        <p className={`mt-1 text-xs ${skipped > 0 ? "text-warning" : "text-muted-foreground"}`}>
          {skipped > 0
            ? tf("handoverPhotosSkipped", { max: String(HANDOVER_MAX_PHOTOS), n: String(skipped) })
            : tf("handoverPhotosLimit", { max: String(HANDOVER_MAX_PHOTOS) })}
        </p>
      )}
      {viewing != null && photos.length > 0 && (
        <PhotoViewer urls={photos.map((p) => p.previewUrl)} startIndex={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}
