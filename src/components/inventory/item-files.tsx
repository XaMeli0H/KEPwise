// Фото и чек на карточке вещи (спек 5.3, 6.1). Файл идёт браузер → хранилище
// (direct-upload, папка вещи), путь записывает setItemFile. Не записалось —
// загруженный файл убирается (uploadThenSave → discardDirectUpload).
//
// Чек (Beleg) — документ покупки: при замене прежний остаётся в хранилище,
// журнал на него ссылается (решение R8). Фото при замене снимается.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { setItemFile } from "@/lib/actions/inventory";
import { inventoryItemFolder } from "@/lib/inventory/paths";
import { uploadErrorKey, uploadThenSave } from "@/lib/storage/direct-upload";
import { checkUploadFile, UPLOAD_ACCEPT_ATTR, type UploadAccept } from "@/lib/storage/upload-rules";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/ui/confirm-dialog";

type Slot = "photo" | "receipt";

export function ItemFiles({
  itemId,
  orgId,
  hasPhoto,
  receiptUrl,
  hasReceipt,
  canEdit,
}: {
  itemId: string;
  orgId: string;
  hasPhoto: boolean;
  /** Временная ссылка на чек; null — чека нет или ссылку выдать не вышло. */
  receiptUrl: string | null;
  hasReceipt: boolean;
  canEdit: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [busy, setBusy] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = (slot: Slot, accept: UploadAccept) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file) return;
    const problem = checkUploadFile(file, accept);
    if (problem) {
      setError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
      return;
    }
    setError(null);
    setBusy(slot);
    start(async () => {
      try {
        await uploadThenSave({
          file,
          folder: inventoryItemFolder(orgId, itemId),
          accept,
          target: "inventory_file",
          entityId: itemId,
          save: async (u) => {
            if (u) await setItemFile(itemId, slot, u.path);
          },
        });
        router.refresh();
      } catch (err) {
        const key = uploadErrorKey(err);
        setError(key ? t(key) : tError(errorCode(err)));
      } finally {
        setBusy(null);
      }
    });
  };

  const clear = async (slot: Slot) => {
    if (!(await confirm(t(slot === "photo" ? "invPhotoRemoveConfirm" : "invReceiptRemoveConfirm"), t("delete")))) return;
    setError(null);
    setBusy(slot);
    start(async () => {
      try {
        await setItemFile(itemId, slot, null);
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      } finally {
        setBusy(null);
      }
    });
  };

  const chip =
    "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium";

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{t("invReceipt")}</p>
        <div className="flex flex-wrap items-center gap-2">
          {hasReceipt && receiptUrl && (
            <a href={receiptUrl} target="_blank" rel="noopener noreferrer" className={`${chip} text-accent`}>
              <AppIcon name="file" className="size-4" />
              {t("invReceiptOpen")}
            </a>
          )}
          {hasReceipt && !receiptUrl && <span className="text-xs text-muted-foreground">{t("invFileNoLink")}</span>}
          {!hasReceipt && !canEdit && <span className="text-sm text-muted-foreground">—</span>}
          {canEdit && (
            <label className={chip}>
              {busy === "receipt" ? <Spinner /> : <AppIcon name="paperclip" className="size-4" />}
              {t(hasReceipt ? "invReceiptReplace" : "invReceiptAdd")}
              <input
                type="file"
                accept={UPLOAD_ACCEPT_ATTR.image_or_pdf}
                className="hidden"
                disabled={pending}
                onChange={upload("receipt", "image_or_pdf")}
              />
            </label>
          )}
          {canEdit && hasReceipt && (
            <button type="button" onClick={() => clear("receipt")} disabled={pending} className={`${chip} text-muted-foreground`}>
              {t("invReceiptRemove")}
            </button>
          )}
        </div>
        {canEdit && hasReceipt && <p className="text-[11px] text-muted-foreground">{t("invReceiptKeptHint")}</p>}
      </div>

      {canEdit && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">{t("invPhoto")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className={chip}>
              {busy === "photo" ? <Spinner /> : <AppIcon name="camera" className="size-4" />}
              {t(hasPhoto ? "invPhotoRetake" : "photoCamera")}
              <input
                type="file"
                accept={UPLOAD_ACCEPT_ATTR.image}
                capture="environment"
                className="hidden"
                disabled={pending}
                onChange={upload("photo", "image")}
              />
            </label>
            <label className={chip}>
              <AppIcon name="image" className="size-4" />
              {t("photoGallery")}
              <input
                type="file"
                accept={UPLOAD_ACCEPT_ATTR.image}
                className="hidden"
                disabled={pending}
                onChange={upload("photo", "image")}
              />
            </label>
            {hasPhoto && (
              <button type="button" onClick={() => clear("photo")} disabled={pending} className={`${chip} text-muted-foreground`}>
                {t("invPhotoRemove")}
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
