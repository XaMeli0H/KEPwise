"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setEmployeePhoto, removeEmployeePhoto } from "@/lib/actions/employee-photo";
import { Button } from "@/components/ui/button";
import { useUploadErrorText } from "@/components/ui/direct-upload-form";
import { PhotoImg } from "@/components/ui/photo-img";
import { useI18n } from "@/lib/i18n/context";
import { uploadThenSave } from "@/lib/storage/direct-upload";
import { checkUploadFile, UPLOAD_ACCEPT_ATTR } from "@/lib/storage/upload-rules";
import { cropPhotoToJpeg, photoPreviewUrl } from "@/lib/personnel/photo-crop-client";
import { FileField } from "@/components/ui/file-field";

function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

/**
 * Фото сотрудника: выбор файла → квадратное превью с двумя ползунками
 * (снизу — влево/вправо, справа — вверх/вниз) для кадрирования. Квадрат по
 * этой позиции вырезает сам браузер (совпадает с object-position превью),
 * ужимает до 400×400 JPEG и кладёт в бакет; действию уходит только путь —
 * у server action лимит тела 2 МБ, а фото с телефона весит 2–6 МБ.
 */
export function EmployeePhotoForm({
  orgId,
  employeeId,
  currentUrl,
  fullName,
}: {
  /** Организация — первый сегмент папки фото в бакете. */
  orgId: string;
  employeeId: string;
  currentUrl: string | null;
  fullName: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const errorText = useUploadErrorText();
  const [preview, setPreview] = useState<string | null>(null);
  // Сброс поля кодом не виден кнопке FileField — пересоздаём её вместе с полем.
  const [fileFieldKey, setFileFieldKey] = useState(0);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    let f = input.files?.[0] ?? null;
    setError(null);
    const problem = f ? checkUploadFile(f, "image") : null;
    if (problem) {
      setError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
      input.value = "";
      f = null;
    }
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    setX(50);
    setY(50);
    if (!f) return;
    const picked = f;
    setPreparing(true);
    photoPreviewUrl(picked)
      .then((url) => {
        // Пока готовилось, выбрали другой файл — это превью уже не нужно.
        if (input.files?.[0] !== picked) return URL.revokeObjectURL(url);
        setPreview(url);
      })
      .catch(() => {
        setError(t("errPhotoUnreadable"));
        input.value = "";
      })
      .finally(() => setPreparing(false));
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0] ?? null;
    if (!file || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        await uploadThenSave({
          file,
          folder: `${orgId}/employees/${employeeId}/`,
          accept: "image",
          target: "employee_photo",
          entityId: employeeId,
          prepare: async (f) => ({
            body: await cropPhotoToJpeg(f, x, y),
            objectName: "photo.jpg",
            contentType: "image/jpeg",
          }),
          save: async (uploaded) => {
            await setEmployeePhoto({ employee_id: employeeId, path: uploaded?.path ?? "" });
          },
        });
        if (fileRef.current) fileRef.current.value = "";
        setFileFieldKey((k) => k + 1);
        if (preview) URL.revokeObjectURL(preview);
        setPreview(null);
        router.refresh();
      } catch (e) {
        setError(errorText(e));
      }
    });
  }

  return (
    <div className="flex gap-3 border-b border-border pb-4">
      {currentUrl ? (
        <PhotoImg src={currentUrl} alt={fullName} loading="eager" className="size-16 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold text-muted-foreground">
          {initials(fullName)}
        </span>
      )}

      <div className="min-w-0 flex-1 space-y-3">
        <form onSubmit={onSubmit} className="space-y-3">
          {/* Без name — намеренно: сам файл в действие не уходит, только путь. */}
          <FileField
            key={fileFieldKey}
            ref={fileRef}
            accept={UPLOAD_ACCEPT_ATTR.image}
            required
            onChange={onPick}
            aria-label={t("uploadPhoto")}
          />

          {preparing && <p className="text-xs text-muted-foreground">{t("photoPreparing")}</p>}
          {preview && (
            <div className="space-y-1">
              <div className="flex items-stretch gap-1">
                <div className="relative size-40 overflow-hidden rounded-2xl border border-border bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={preview}
                    alt=""
                    className="size-full object-cover"
                    style={{ objectPosition: `${x}% ${y}%` }}
                  />
                </div>
                {/* вертикальный ползунок — вверх/вниз */}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={y}
                  onChange={(e) => setY(Number(e.target.value))}
                  aria-label="↕"
                  className="h-40 w-5 [writing-mode:vertical-lr] accent-accent"
                />
              </div>
              {/* горизонтальный ползунок — влево/вправо (ширина превью) */}
              <input
                type="range"
                min={0}
                max={100}
                value={x}
                onChange={(e) => setX(Number(e.target.value))}
                aria-label="↔"
                className="w-40 accent-accent"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="secondary" className="w-full" loading={pending} disabled={pending || preparing}>
            {t("uploadPhoto")}
          </Button>
        </form>

        {currentUrl && (
          <form action={removeEmployeePhoto}>
            <input type="hidden" name="employee_id" value={employeeId} />
            <button type="submit" className="text-xs text-muted-foreground hover:text-red-600">
              ✕ {t("removePhoto")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
