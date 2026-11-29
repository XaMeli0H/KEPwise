// Документы покупки на карточке оборудования (256): инвойс, чек, гарантийный талон.
// Список видит каждый, кто видит мастерскую; ссылка берётся по нажатию (страница может быть
// открыта с утра — подписанная заранее ссылка к обеду была бы мёртвой). Файл не заменяют и
// не отменяют: ещё один документ прикладывают вторым; из работы убирают предмет целиком.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { openSigned, openSignedAfter, gestureStart } from "@/lib/download/client";
import { wantsInPageViewer } from "@/lib/viewer/where";
import { uploadDirect, uploadErrorKey } from "@/lib/storage/direct-upload";
import { useDirectFile } from "@/components/ui/direct-upload-form";
import { FileField } from "@/components/ui/file-field";
import { Spinner } from "@/components/ui/spinner";
import { UPLOAD_ACCEPT_ATTR } from "@/lib/storage/upload-rules";
import { equipmentFileFolder, type EquipmentFileRow } from "@/lib/workshop/equipment-files";
import {
  addEquipmentFile,
  discardEquipmentUpload,
  equipmentFileUrl,
} from "@/lib/actions/workshop-equipment-files";

export function EquipmentFiles({
  equipmentId,
  companyId,
  files,
  canEdit,
}: {
  equipmentId: string;
  companyId: string;
  files: EquipmentFileRow[];
  canEdit: boolean;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const inputId = `eq-file-${equipmentId}`;
  const picker = useDirectFile("image_or_pdf", inputId);
  const [pending, start] = useGuardedSubmit();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = async (file: EquipmentFileRow) => {
    if (opening) return;
    const startedAt = gestureStart();
    setError(null);
    if (wantsInPageViewer()) {
      // Телефон и приложение: просмотр открывается сразу («Открываю…», ✕), ссылку сервер
      // подписывает уже в нём — ✕ и новое нажатие во время ожидания отменяют показ (спек § 6.2).
      // Список не держим: закрыл просмотр — можно открыть другой файл.
      try {
        await openSignedAfter(file.name || t("wsFileUnnamed"), startedAt, async () => {
          const { url, name } = await equipmentFileUrl(file.id);
          // Свой ключ словаря: его покажет просмотр, а без просмотра на странице — строка ниже
          if (!url) throw new Error("invFileNoLink");
          return { url, name: name || file.name };
        });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
      return;
    }
    setOpening(file.id);
    try {
      const { url, name } = await equipmentFileUrl(file.id);
      if (!url) setError(t("invFileNoLink"));
      else await openSigned(url, name || file.name || undefined, startedAt);
    } catch (e) {
      setError(tError(errorCode(e)));
    } finally {
      setOpening(null);
    }
  };

  const save = () => {
    const file = picker.file();
    if (!file) {
      setError(t("wsFileChooseFirst"));
      return;
    }
    setError(null);
    start(async () => {
      let path: string | null = null;
      try {
        const uploaded = await uploadDirect(equipmentFileFolder(companyId, equipmentId), file);
        path = uploaded.path;
        const r = await addEquipmentFile({ equipmentId, path, fileName: uploaded.name });
        if (!r.ok) {
          // Запись отказала — загруженное убираем; выбранный файл остаётся в поле для повтора.
          void discardEquipmentUpload({ equipmentId, path }).catch(() => undefined);
          setError(tError(r.error));
          return;
        }
        picker.clear();
        router.refresh();
      } catch (e) {
        if (path) void discardEquipmentUpload({ equipmentId, path }).catch(() => undefined);
        // Ответ мог потеряться, а строка — записаться: показываем, что лежит на самом деле,
        // иначе повтор приложил бы тот же документ второй раз (а убрать файл нечем).
        router.refresh();
        const key = uploadErrorKey(e);
        setError(key ? t(key) : tError(errorCode(e)));
      }
    });
  };

  return (
    <details className="group mt-2">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent [&::-webkit-details-marker]:hidden">
        {t("wsFiles")} · {files.length}
        <span className="transition group-open:rotate-90">›</span>
      </summary>
      <div className="mt-2 space-y-2">
        {files.length === 0 && <p className="text-xs text-muted-foreground">{t("wsFilesEmpty")}</p>}
        {files.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <button
                  type="button"
                  onClick={() => open(f)}
                  disabled={opening !== null}
                  aria-busy={opening === f.id || undefined}
                  className="inline-flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-accent disabled:opacity-60"
                >
                  {opening === f.id && <Spinner />}
                  <span className="min-w-0 truncate">
                    {f.name || t("wsFileUnnamed")}
                  </span>
                </button>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatDate(f.on, null, locale)}
                  {f.authorName && ` · ${f.authorName}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <div className="space-y-2 rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground">{t("wsFileAddHint")}</p>
            <FileField
              key={picker.inputKey}
              id={inputId}
              accept={UPLOAD_ACCEPT_ATTR.image_or_pdf}
              onChange={picker.onPick}
              disabled={pending}
            />
            {picker.fileError && <p className="text-sm text-danger">{picker.fileError}</p>}
            <button
              type="button"
              onClick={save}
              disabled={pending}
              aria-busy={pending || undefined}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              {pending && <Spinner />}
              {t("wsFileAdd")}
            </button>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </details>
  );
}
