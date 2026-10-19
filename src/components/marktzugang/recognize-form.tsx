"use client";

// «Распознать (ИИ)» — загрузка пакета документов Marktzugang (этап 3): один PDF
// (можно весь пакет из 20 страниц) или несколько фото — фото браузер склеивает в
// один PDF, иначе трёхстраничная справка с телефона стала бы тремя пакетами
// (прогулка этапа 3, п. 11). Файл кладётся в папку компании, распознаёт сервер
// (`/api/marktzugang/analyze`); итог — экран пакета.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import { compressImage } from "@/lib/fleet/photo-upload";
import { prepareUploadBody, uploadBody, uploadErrorKey } from "@/lib/storage/direct-upload";
import { checkUploadFile, isImageFile, storageObjectName, UPLOAD_ACCEPT_ATTR } from "@/lib/storage/upload-rules";
import { FileField } from "@/components/ui/file-field";
import { useAiConsent } from "@/components/ai/ai-consent-provider";

/** Больше фото за раз — это уже пакет, который лучше отсканировать в PDF. */
const MAX_PHOTOS = 10;
/**
 * Пакет-скан тяжёлый (BRO — 24 МБ на 20 страниц): для распознавания PDF до
 * 40 МБ — сервер сам режет его на куски под лимит запроса модели.
 */
const PACKAGE_PDF_MAX_BYTES = 40 * 1024 * 1024;

type Phase = "idle" | "uploading" | "analyzing";

async function photosToPdf(files: File[]): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  for (const f of files) {
    const jpeg = new Uint8Array(await (await compressImage(f)).arrayBuffer());
    const img = await doc.embedJpg(jpeg);
    const page = doc.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}

export function MaRecognizeForm({ companyId }: { companyId: string }) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const { ensure, reask } = useAiConsent();
  const [files, setFiles] = useState<File[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setDuplicate(null);
    const picked = Array.from(e.target.files ?? []);
    const pdfs = picked.filter((f) => !isImageFile(f));
    if (pdfs.length > 1 || (pdfs.length === 1 && picked.length > 1)) {
      setError(t("maAiOnePdfOrPhotos"));
      setFiles([]);
      e.target.value = "";
      return;
    }
    if (picked.length > MAX_PHOTOS) {
      setError(tf("maAiTooManyPhotos", { max: MAX_PHOTOS }));
      setFiles([]);
      e.target.value = "";
      return;
    }
    for (const f of picked) {
      const bigPdf = !isImageFile(f) && f.size <= PACKAGE_PDF_MAX_BYTES && (f.type === "application/pdf" || /\.pdf$/i.test(f.name));
      const problem = bigPdf ? null : checkUploadFile(f, "image_or_pdf");
      if (problem) {
        setError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
        setFiles([]);
        e.target.value = "";
        return;
      }
    }
    setFiles(picked);
  };

  async function submit() {
    if (files.length === 0 || phase !== "idle") return;
    setError(null);
    setDuplicate(null);
    // Согласие на ИИ (272) — до загрузки: весь пакет идёт к модели, «Nicht jetzt» — файлы
    // остаются выбранными, кнопка на месте.
    if (!(await ensure())) return;
    setPhase("uploading");
    let path: string;
    const name = files.length > 1 ? `${files[0].name.replace(/\.[^.]+$/, "")}.pdf` : files[0].name;
    try {
      const folder = `${companyId}/pq/`;
      if (files.length > 1) {
        const pdf = await photosToPdf(files);
        path = await uploadBody(folder, pdf, "fotos.pdf", "application/pdf");
      } else if (!isImageFile(files[0])) {
        // PDF как есть (до 40 МБ): общий загрузчик режет на 15 МБ.
        path = await uploadBody(folder, files[0], storageObjectName(files[0].name, false), "application/pdf");
      } else {
        const { body, objectName, contentType } = await prepareUploadBody(files[0], "image_or_pdf");
        path = await uploadBody(folder, body, objectName, contentType);
      }
    } catch (e) {
      setPhase("idle");
      setError(t(uploadErrorKey(e) ?? "errUploadFailed"));
      return;
    }
    setPhase("analyzing");
    try {
      const res = await fetch("/api/marktzugang/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, name }),
      });
      const json = (await res.json().catch(() => ({}))) as { batchId?: string; error?: string; max?: number };
      if (res.ok && json.batchId) {
        // Пачка вместо экрана загрузки: файл уже разобран, «Назад» из пачки не должен
        // возвращать к пустой загрузке (17.10).
        leave.to(`/marktzugang/batches/${json.batchId}`);
        router.refresh();
        return;
      }
      setPhase("idle");
      if (json.error === "aiConsentRequired") {
        // Отозвал в другой вкладке: диалог снова. Файл остался в `pq/` без пачки — его снимет
        // уборка `cleanupUploads` через сутки, как любой отказ до создания пачки.
        void reask();
        setError(t("aiConsentRequired"));
        return;
      }
      if (json.error === "maErrDuplicateFile" && json.batchId) setDuplicate(json.batchId);
      if (json.batchId && json.error !== "maErrDuplicateFile") {
        leave.to(`/marktzugang/batches/${json.batchId}`);
        return;
      }
      setError(json.error === "maAiTooManyPages" ? tf("maAiTooManyPages", { max: json.max ?? 40 }) : tError(json.error ?? "error"));
    } catch {
      // Связь оборвалась во время распознавания: сервер доведёт пакет сам,
      // итог (или «Повторить») — в реестре.
      setPhase("idle");
      setError(t("maAiConnectionLost"));
    }
  }

  const busy = phase !== "idle";
  return (
    <form
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div>
        <Label htmlFor="ma-ai-file">{t("maAiFileLabel")}</Label>
        <FileField
          id="ma-ai-file"
          multiple
          accept={UPLOAD_ACCEPT_ATTR.image_or_pdf}
          onChange={onPick}
          disabled={busy}
        />
        <p className="mt-1 text-[11px] text-muted-foreground">{t("maAiFileHint")}</p>
        {files.length > 1 && (
          <p className="mt-1 text-xs">{tf("maAiPhotosAsPdf", { count: files.length })}</p>
        )}
      </div>
      <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">{t("maAiHowItWorks")}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {duplicate && (
        <Link prefetch={false} href={`/marktzugang/batches/${duplicate}`} className="block text-sm font-medium text-accent hover:underline">
          {t("maErrDuplicateFile")} → {t("maAiOpenBatch")}
        </Link>
      )}
      <Button type="submit" className="w-full" loading={busy} disabled={busy || files.length === 0}>
        {phase === "uploading" ? t("maAiUploading") : phase === "analyzing" ? t("maAiAnalyzing") : t("maAiRecognize")}
      </Button>
      {phase === "analyzing" && <p className="text-center text-xs text-muted-foreground">{t("maAiAnalyzingHint")}</p>}
    </form>
  );
}
