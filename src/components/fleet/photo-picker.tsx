"use client";

// Плитка снятых фото плюс кнопка камеры. Общий компонент: им пользуются мастер
// замены и мастер выдачи/возврата, и расходиться им незачем — фото передачи
// выглядят одинаково независимо от того, каким путём машина сменила руки.
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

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
  onAdd: (file: File) => void;
  onRemove: (path: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="mb-1 block text-sm text-muted-foreground">{t("handoverPhotosLabel")}</label>
      <div className="flex flex-wrap gap-2">
        {photos.map((p) => (
          <div key={p.path} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={p.previewUrl}
              alt=""
              className="size-16 rounded-lg border border-border object-cover"
            />
            <button
              type="button"
              onClick={() => onRemove(p.path)}
              className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-danger text-xs text-white"
              aria-label={t("delete")}
            >
              ✕
            </button>
          </div>
        ))}
        <label className="flex size-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground">
          {uploading ? "…" : <AppIcon name="camera" className="size-5" />}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onAdd(file);
              e.target.value = "";
            }}
          />
        </label>
      </div>
    </div>
  );
}
