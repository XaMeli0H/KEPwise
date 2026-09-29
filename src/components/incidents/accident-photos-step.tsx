"use client";

// Шаг «Фото» — ОБЯЗАТЕЛЬНЫЙ для бланка (решение владельца 26.09, миграция 185):
// пока у ДТП нет хотя бы одного снимка или отметки «Фото нет» с причиной,
// Unfallbericht не собирается. Подписи от фото НЕ зависят (решение владельца
// 26.09). Фото меток акта повреждений сюда не считаются — они показывают
// только нашу машину, а страховой нужны место, чужая машина, её номер.
//
// «ФОТО НЕТ» — второй способ закрыть шаг, по образцу «своих повреждений нет»:
// виновник скрылся, телефон разбит, галерея стёрта. Причина обязательна и
// печатается в бланке вместо приложения со снимками.
//
// КАК ГРУЗИТСЯ. Браузер сжимает снимок (`compressImage`: HEIC с iPhone, ≤ 500 КБ)
// и кладёт его в бакет сам — у server action лимит тела 2 МБ. Потом на КАЖДЫЙ
// файл отдельно зовётся `addAccidentPhoto`: сеть на обочине рвётся, и удачные
// снимки должны оказаться в деле сразу, а не «после всей пачки». Упавший
// показывается числом и причиной, остальные уже сохранены.
//
// ВРЕМЯ СЪЁМКИ читается из EXIF ИСХОДНОГО файла, до сжатия — сжатие через
// canvas его стирает (находка прогулки A2). Нет EXIF — время неизвестно, и
// бланк честно пишет «hochgeladen».
//
// Вид снимка выбирается ДО выбора файлов и ложится на всю пачку: на обочине
// выбирать категорию у каждого кадра — повод не снимать вовсе. Поправить вид
// можно, пока снимок не вшит в бланк.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/fleet/photo-upload";
import { EXIF_HEAD_BYTES, readExifMoment } from "@/lib/incidents/exif-time";
import {
  ACCIDENT_PHOTO_KINDS,
  ACCIDENT_PHOTO_KIND_KEY,
  MAX_NO_PHOTOS_REASON,
  MAX_PHOTOS_PER_UPLOAD,
  accidentPhotoPrefix,
  isAccidentPhotoKind,
} from "@/lib/incidents/accident-photos";
import {
  addAccidentPhoto,
  clearAccidentNoPhotos,
  deleteAccidentPhoto,
  setAccidentNoPhotos,
  setAccidentPhotoKind,
} from "@/lib/actions/accidents";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { StepCard } from "@/components/incidents/accident-steps";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { AccidentPhotoKind } from "@/types/database";

/** Снимок глазами карточки: ссылку подписал сервер, время — в поясе фирмы. */
export interface AccidentPhotoView {
  id: string;
  /** Подписанная ссылка на миниатюру; `null` — файл не нашёлся в хранилище. */
  url: string | null;
  kind: AccidentPhotoKind | null;
  /** «снято 26.09.2026 08:41» или «загружено …» — собрал сервер. */
  timeLabel: string;
  /** Вшит в собранный бланк — улика: не удаляется и не правится. */
  inReport: boolean;
}

interface UploadState {
  total: number;
  done: number;
  failed: number;
  lastError: string | null;
}

function isImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name);
}

export function AccidentPhotosStep({
  accidentId,
  orgId,
  photos,
  canEdit,
  active,
  noPhotos,
}: {
  accidentId: string;
  orgId: string;
  photos: AccidentPhotoView[];
  canEdit: boolean;
  active: boolean;
  /** Отметка «Фото нет»: когда поставлена (пояс фирмы) и причина словами. */
  noPhotos: { dateLabel: string; reason: string } | null;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [kind, setKind] = useState<AccidentPhotoKind | "">("");
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [markOpen, setMarkOpen] = useState(false);
  const [reason, setReason] = useState("");

  // Шаг закрыт снимком ИЛИ отметкой — то же правило, что photoStepDone.
  const stepDone = photos.length > 0 || noPhotos !== null;
  const uploading = upload !== null && upload.done + upload.failed < upload.total;
  const anyInReport = photos.some((p) => p.inReport);

  /** Один файл: EXIF → сжатие → бакет → строка. Отказ — строкой счёта, не обрывом пачки. */
  async function uploadOne(file: File, packKind: AccidentPhotoKind | null) {
    const head = await file.slice(0, EXIF_HEAD_BYTES).arrayBuffer();
    const moment = readExifMoment(head);
    const blob = await compressImage(file);
    const path = `${accidentPhotoPrefix(orgId, accidentId)}${Date.now()}-${crypto.randomUUID()}.jpg`;
    const { error: upErr } = await createClient()
      .storage.from("documents")
      .upload(path, blob, { contentType: "image/jpeg", upsert: false });
    if (upErr) throw new Error("upload_failed");
    await addAccidentPhoto(accidentId, {
      path,
      kind: packKind,
      takenLocal: moment?.local ?? null,
      takenOffset: moment?.offset ?? null,
    });
  }

  async function onPick(list: FileList | null) {
    const files = [...(list ?? [])].filter(isImage).slice(0, MAX_PHOTOS_PER_UPLOAD);
    if (!files.length) return;
    const packKind = isAccidentPhotoKind(kind) ? kind : null;
    setError(null);
    setSaved(false);
    setUpload({ total: files.length, done: 0, failed: 0, lastError: null });
    // По одному, а не пачкой: на слабой сети параллельные загрузки делят канал и
    // падают все вместе, а по одному хотя бы первые снимки успевают в дело.
    for (const file of files) {
      try {
        await uploadOne(file, packKind);
        setUpload((u) => (u ? { ...u, done: u.done + 1 } : u));
      } catch (e) {
        // Сбой бакета или сжатия (сеть, не картинка) — «не удалось сохранить,
        // попробуй ещё раз»; отказ действия — его собственная причина.
        const raw = e instanceof Error ? e.message : "";
        const code =
          raw === "compress_failed" ? "errPhotoUnreadable" : raw === "upload_failed" ? "errUploadFailed" : (errorCode(e) ?? "error");
        setUpload((u) => (u ? { ...u, failed: u.failed + 1, lastError: code } : u));
      }
    }
    setSaved(true);
    router.refresh();
  }

  const run = (tag: string, fn: () => Promise<void>) => {
    setError(null);
    setBusy(tag);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(errorCode(e) ?? "error");
      } finally {
        setBusy(null);
      }
    });
  };

  return (
    <StepCard
      step="photos"
      active={active}
      title={`${t("accPhotos")}${photos.length ? ` · ${photos.length}` : ""}`}
    >
      {/* Состояние шага — первой строкой, как у «Повреждений»: человек видит,
          чего от него ждут, ДО того как упрётся в выключенную кнопку бланка. */}
      <p className={`text-xs leading-snug ${stepDone ? "text-success" : "text-warning"}`}>
        {stepDone ? t("accPhotoStepDone") : t("accPhotoStepOpen")}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground">{t("accPhotoWhat")}</p>

      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id} className="space-y-1 rounded-xl border border-border p-1.5">
              {p.url ? (
                <a href={p.url} target="_blank" rel="noopener" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- подписанная ссылка приватного бакета, оптимизатору Next она недоступна */}
                  <img
                    src={p.url}
                    alt={p.kind ? t(ACCIDENT_PHOTO_KIND_KEY[p.kind]) : t("accPhotos")}
                    loading="lazy"
                    className="aspect-[4/3] w-full rounded-lg bg-muted object-cover"
                  />
                </a>
              ) : (
                <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg bg-muted text-xs text-muted-foreground">
                  {t("accPhotoMissing")}
                </div>
              )}
              {canEdit && !p.inReport ? (
                <select
                  aria-label={t("accPhotoKind")}
                  value={p.kind ?? ""}
                  disabled={busy !== null}
                  onChange={(e) => {
                    const v = e.target.value;
                    run(`kind-${p.id}`, () =>
                      setAccidentPhotoKind(accidentId, p.id, isAccidentPhotoKind(v) ? v : null),
                    );
                  }}
                  className="min-h-9 w-full rounded-lg border border-border bg-card px-2 text-xs"
                >
                  <option value="">{t("accPhotoKindNone")}</option>
                  {ACCIDENT_PHOTO_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(ACCIDENT_PHOTO_KIND_KEY[k])}
                    </option>
                  ))}
                </select>
              ) : p.kind ? (
                <span className="inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                  {t(ACCIDENT_PHOTO_KIND_KEY[p.kind])}
                </span>
              ) : null}
              <p className="text-[11px] leading-snug text-muted-foreground">{p.timeLabel}</p>
              {p.inReport ? (
                <p className="text-[11px] leading-snug text-muted-foreground">🔒 {t("accPhotoInReport")}</p>
              ) : canEdit ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    if (!(await confirm(t("accPhotoDeleteConfirm")))) return;
                    run(`del-${p.id}`, () => deleteAccidentPhoto(accidentId, p.id));
                  }}
                  className="min-h-9 text-xs text-muted-foreground hover:text-danger disabled:opacity-50"
                >
                  {busy === `del-${p.id}` ? "…" : t("delete")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("accPhotoNone")}</p>
      )}

      {/* Вшитый снимок не удалить — и сразу сказано, что делать вместо этого. */}
      {anyInReport && canEdit && (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("accPhotoInReportHint")}</p>
      )}

      {canEdit && (
        <div className="space-y-2 border-t border-border pt-3">
          <label className="block text-xs text-muted-foreground" htmlFor="acc-photo-kind">
            {t("accPhotoKindForUpload")}
          </label>
          <select
            id="acc-photo-kind"
            value={kind}
            disabled={uploading}
            onChange={(e) => setKind(isAccidentPhotoKind(e.target.value) ? e.target.value : "")}
            className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
          >
            <option value="">{t("accPhotoKindNone")}</option>
            {ACCIDENT_PHOTO_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(ACCIDENT_PHOTO_KIND_KEY[k])}
              </option>
            ))}
          </select>
          {/* `capture` не навязываем: снимали обычной камерой ещё до того, как
              открыли программу, и галерея нужна не меньше камеры. */}
          <label
            className={`inline-flex min-h-11 cursor-pointer items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white ${
              uploading ? "pointer-events-none opacity-60" : ""
            }`}
          >
            <AppIcon name="camera" className="mr-1.5 size-4" />
            {t("accPhotoAdd")}
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                const files = e.target.files;
                void onPick(files);
                // Тот же файл можно выбрать снова (повтор после сбоя сети).
                e.target.value = "";
              }}
            />
          </label>
          <p className="text-[11px] leading-snug text-muted-foreground">
            {tf("accPhotoAddHint", { n: MAX_PHOTOS_PER_UPLOAD })}
          </p>
          {upload && (
            <p className="text-xs" role="status">
              {tf("accPhotoProgress", { done: upload.done, total: upload.total })}
              {upload.failed > 0 && (
                <span className="text-danger">
                  {" · "}
                  {tf("accPhotoFailed", { n: upload.failed })}
                  {upload.lastError ? ` — ${tError(upload.lastError)}` : ""}
                </span>
              )}
            </p>
          )}
          {saved && !uploading && upload && upload.failed === 0 && (
            <span className="text-xs text-muted-foreground">{t("accSaved")} ✓</span>
          )}
        </div>
      )}

      {/* Второй способ закрыть шаг. Отметка — утверждение человека с причиной,
          и снять её можно: снимки иногда присылают через день. */}
      <div className="space-y-2 border-t border-border pt-3">
        {noPhotos ? (
          <>
            <p className="text-sm">{tf("accNoPhotosOn", { date: noPhotos.dateLabel })}</p>
            <p className="text-sm text-muted-foreground">{tf("accNoPhotosReasonShow", { reason: noPhotos.reason })}</p>
            {canEdit && (
              <Button
                type="button"
                variant="secondary"
                loading={busy === "no-photos"}
                disabled={busy !== null}
                onClick={() => run("no-photos", () => clearAccidentNoPhotos(accidentId))}
              >
                {t("accNoOwnDamageClear")}
              </Button>
            )}
          </>
        ) : photos.length === 0 && canEdit ? (
          markOpen ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const text = reason.trim();
                if (!text || busy !== null) return;
                run("no-photos", async () => {
                  await setAccidentNoPhotos(accidentId, text);
                  setMarkOpen(false);
                  setReason("");
                });
              }}
            >
              <div>
                <Label htmlFor={`acc-no-photos-${accidentId}`}>{t("accNoPhotosReason")}</Label>
                <Input
                  autoFocus
                  id={`acc-no-photos-${accidentId}`}
                  value={reason}
                  maxLength={MAX_NO_PHOTOS_REASON}
                  placeholder={t("accNoPhotosReasonPh")}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0"
                  disabled={busy !== null}
                  onClick={() => setMarkOpen(false)}
                >
                  {t("cancel")}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  className="flex-1"
                  loading={busy === "no-photos"}
                  disabled={!reason.trim() || busy !== null}
                >
                  {t("accNoPhotosMark")}
                </Button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-[11px] leading-snug text-muted-foreground">{t("accNoPhotosHint")}</p>
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setMarkOpen(true)}>
                {t("accNoPhotosMark")}
              </Button>
            </>
          )
        ) : null}
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
      {dialog}
    </StepCard>
  );
}
