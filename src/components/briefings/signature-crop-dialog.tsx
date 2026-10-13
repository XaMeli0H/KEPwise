"use client";

// Подпись на бумаге (13.10): из фото вырезается ТОЛЬКО подпись. Человек снимает
// лист как получится, наводит рамку на свой росчерк — и в ведомость уходит этот
// кусок, который встанет в клетку таблицы, как подпись пальцем.
//
// Рамка — единственное место, где ошибку исправляют бесследно: после
// «Сохранить» неверный кадр убирается только отменой подписи, а она навсегда
// остаётся в документе строкой «widerrufen» (прогулка 13.10, В3). У приёмной
// ведомости нет и этого: она закрывается тем же сохранением, и остаётся только
// аннулировать её целиком — об этом диалог предупреждает (`closesOnSave`).
// Поэтому в заголовке стоит имя человека, а на экране — ровно то, что
// сохранится.
//
// Отказ сервера («в рамке нет подписи») показывается ЗДЕСЬ, рамка и снимок
// остаются: текст велит «наведи и сохрани ещё раз», а закрытый диалог оставлял
// человека у строки «не подписал» без объяснения (/qa 13.10).
//
// Рамка свободная: ширина и высота — двумя ползунками (углы под палец на
// телефоне в перчатках не поймать), двигается она пальцем по фото. Стартует
// 3:1, под клетку ведомости, но подпись бывает высокой и узкой — в жёсткую
// рамку она влезала только вместе с фамилией, линиями бланка и печатью.
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import {
  PAPER_SIGNATURE_ASPECT,
  PAPER_SIGNATURE_ASPECT_MAX,
  PAPER_SIGNATURE_ASPECT_MIN,
} from "@/lib/briefings/paper-scan";
import { clampFrame, cropImageToDataUrl, type CropFrame } from "@/lib/briefings/image-shrink";
import { Spinner } from "@/components/ui/spinner";

/** Длинная сторона вырезки: клетке ведомости хватает 600 px, запас — на печать. */
const OUT_LONG = 900;
const RANGE = { min: PAPER_SIGNATURE_ASPECT_MIN, max: PAPER_SIGNATURE_ASPECT_MAX };

export function SignatureCropDialog({
  file,
  name,
  busy,
  error,
  closesOnSave,
  onSave,
  onRetake,
  onCancel,
}: {
  file: File;
  /** Чья подпись — в заголовке, чтобы не сохранить её другому человеку. */
  name: string;
  busy: boolean;
  /** Отказ последней попытки сохранить — словами, внутри диалога. */
  error?: string | null;
  /** Сохранение закроет ведомость (приёмная): отменить подпись будет нельзя. */
  closesOnSave?: boolean;
  onSave: (cropDataUrl: string) => void;
  onRetake: () => void;
  onCancel: () => void;
}) {
  const { t, tf } = useI18n();
  const img = useRef<HTMLImageElement>(null);
  // Адрес снимка в памяти — один на диалог (родитель пересоздаёт его на каждый
  // файл через `key`); отзываем, когда картинка уже загружена.
  const [url] = useState(() => URL.createObjectURL(file));
  /** Пропорция кадра (ширина к высоте); null — картинка ещё не загрузилась. */
  const [imageAspect, setImageAspect] = useState<number | null>(null);
  const [frame, setFrame] = useState<CropFrame>({ x: 0.25, y: 0.4, w: 0.5, h: 0.2 });
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const shown = imageAspect ? clampFrame(frame, imageAspect, RANGE) : null;

  // В <body>, а не в строку обхода: у оболочки есть слой с transform, и
  // `fixed` внутри него сжимается до колонки (тот же случай, что у листа подписи).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tf("briefingCropTitle", { name })}
      className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/60 p-3 sm:items-center"
    >
      <div className="flex max-h-full w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg">
        <div>
          <p className="text-sm font-semibold">{tf("briefingCropTitle", { name })}</p>
          <p className="text-xs text-muted-foreground">{t("briefingCropHint")}</p>
        </div>
        <div className="flex justify-center">
          <div className="relative inline-block touch-none select-none overflow-hidden rounded-xl bg-muted">
            {
              // eslint-disable-next-line @next/next/no-img-element -- локальный снимок из памяти, не ресурс сайта
              <img
                ref={img}
                src={url}
                alt=""
                draggable={false}
                className="block max-h-[52dvh] w-auto max-w-full"
                onLoad={(e) => {
                  const el = e.currentTarget;
                  URL.revokeObjectURL(url);
                  const ia = el.naturalWidth / el.naturalHeight;
                  setImageAspect(ia);
                  // Стартовая рамка — по центру, на половину ширины, 3:1: на снимке
                  // листа подпись занимает немного, и рамку остаётся подвинуть.
                  const w = Math.min(0.5, PAPER_SIGNATURE_ASPECT / ia);
                  const h = (w * ia) / PAPER_SIGNATURE_ASPECT;
                  setFrame(clampFrame({ w, h, x: (1 - w) / 2, y: (1 - h) / 2 }, ia, RANGE));
                }}
                onError={() => {
                  URL.revokeObjectURL(url);
                  setFailed(true);
                }}
              />
            }
            {shown && imageAspect && (
              <div
                data-testid="crop-frame"
                className="absolute cursor-move rounded-md border-2 border-accent shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
                style={{
                  left: `${shown.x * 100}%`,
                  top: `${shown.y * 100}%`,
                  width: `${shown.w * 100}%`,
                  height: `${shown.h * 100}%`,
                }}
                onPointerDown={(e) => {
                  // Захват — чтобы рамка шла за пальцем и за её краем; без него
                  // (старый браузер) она всё равно двигается, пока палец на ней.
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {}
                  drag.current = { px: e.clientX, py: e.clientY, x: shown.x, y: shown.y };
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  const box = img.current?.getBoundingClientRect();
                  if (!d || !box || box.width === 0) return;
                  setFrame(
                    clampFrame(
                      { w: shown.w, h: shown.h, x: d.x + (e.clientX - d.px) / box.width, y: d.y + (e.clientY - d.py) / box.height },
                      imageAspect,
                      RANGE,
                    ),
                  );
                }}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
              />
            )}
          </div>
        </div>
        {failed && <p role="alert" className="text-sm text-danger">{t("briefingSignatureInvalid")}</p>}
        {error && !failed && <p role="alert" className="text-sm text-danger">{error}</p>}
        {closesOnSave && (
          <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {t("briefingCropAutoClose")}
          </p>
        )}
        {shown &&
          imageAspect &&
          (["w", "h"] as const).map((side) => (
            <label key={side} className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="w-16 shrink-0">{t(side === "w" ? "briefingCropWidth" : "briefingCropHeight")}</span>
              <input
                type="range"
                min={side === "w" ? 8 : 4}
                max={100}
                value={Math.round(shown[side] * 100)}
                className="min-h-11 flex-1"
                onChange={(e) => {
                  // Тянем от центра: рамка растёт вокруг подписи, а не уезжает с неё.
                  const next = clampFrame({ ...shown, [side]: Number(e.target.value) / 100 }, imageAspect, RANGE, side);
                  setFrame(
                    clampFrame(
                      { ...next, x: shown.x + (shown.w - next.w) / 2, y: shown.y + (shown.h - next.h) / 2 },
                      imageAspect,
                      RANGE,
                      side,
                    ),
                  );
                }}
              />
            </label>
          ))}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRetake}
            className="min-h-11 rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
          >
            {t("briefingCropRetake")}
          </button>
          <button
            type="button"
            disabled={busy || !shown || failed}
            aria-busy={busy || undefined}
            onClick={() => {
              if (!img.current || !shown) return;
              try {
                onSave(cropImageToDataUrl(img.current, shown, OUT_LONG));
              } catch {
                setFailed(true);
              }
            }}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {busy && <Spinner />}
            {t("save")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
