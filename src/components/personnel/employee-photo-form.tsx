"use client";

import { useRef, useState } from "react";
import { setEmployeePhoto, removeEmployeePhoto } from "@/lib/actions/employee-photo";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";

function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

/**
 * Фото сотрудника: выбор файла → квадратное превью с двумя ползунками
 * (снизу — влево/вправо, справа — вверх/вниз) для кадрирования. Позиция уезжает
 * на сервер как focus_x/focus_y и совпадает с object-position превью.
 */
export function EmployeePhotoForm({
  employeeId,
  currentUrl,
  fullName,
}: {
  employeeId: string;
  currentUrl: string | null;
  fullName: string;
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<string | null>(null);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const fileRef = useRef<HTMLInputElement>(null);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    if (preview) URL.revokeObjectURL(preview);
    setPreview(f ? URL.createObjectURL(f) : null);
    setX(50);
    setY(50);
  }

  return (
    <div className="flex gap-3 border-b border-border pb-4">
      {currentUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={currentUrl} alt={fullName} className="size-16 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold text-muted-foreground">
          {initials(fullName)}
        </span>
      )}

      <div className="min-w-0 flex-1 space-y-3">
        <form action={setEmployeePhoto} className="space-y-3">
          <input type="hidden" name="employee_id" value={employeeId} />
          <input type="hidden" name="focus_x" value={x} />
          <input type="hidden" name="focus_y" value={y} />
          <input
            ref={fileRef}
            type="file"
            name="photo"
            accept="image/*,.heic,.heif"
            required
            onChange={onPick}
            className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
          />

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

          <Button type="submit" variant="secondary" className="w-full">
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
