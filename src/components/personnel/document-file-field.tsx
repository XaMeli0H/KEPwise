"use client";

// Поле «Файл» в форме документа сотрудника. Загружает в Storage сразу при
// выборе (см. document-upload.ts) и кладёт путь в скрытое поле `file_path`,
// которое уходит серверной формой вместе с остальными полями. Пока грузится —
// кнопка «Сохранить» заблокирована через `disabled` на скрытом состоянии.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Label } from "@/components/ui/input";
import { uploadEmployeeDocumentFile } from "@/lib/personnel/document-upload";

export function DocumentFileField({
  orgId,
  employeeId,
  currentPath = null,
  id = "doc_file",
}: {
  orgId: string;
  employeeId: string;
  /** Уже загруженный файл (правка): новый заменит путь, старый удалит сервер. */
  currentPath?: string | null;
  id?: string;
}) {
  const { t } = useI18n();
  const [path, setPath] = useState<string | null>(currentPath);
  const [state, setState] = useState<"idle" | "uploading" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const onChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setState("uploading");
    setError(null);
    try {
      const uploaded = await uploadEmployeeDocumentFile(orgId, employeeId, file);
      setPath(uploaded);
      setState("done");
    } catch (e) {
      const code = e instanceof Error ? e.message : "upload_failed";
      setError(
        code === "file_too_large"
          ? t("docFileTooLarge")
          : code === "file_type_unsupported"
            ? t("docFileUnsupported")
            : t("docFileFailed"),
      );
      setState("error");
      event.target.value = "";
    }
  };

  return (
    <div>
      <Label htmlFor={id}>{t("docFile")}</Label>
      <input
        id={id}
        type="file"
        accept="image/*,.heic,.heif,application/pdf,.pdf"
        onChange={onChange}
        className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground"
      />
      <input type="hidden" name="file_path" value={path ?? ""} />
      {/* Форма не должна уйти, пока файл летит: пустой путь потерял бы скан. */}
      <input type="hidden" name="file_uploading" value={state === "uploading" ? "1" : ""} />
      <p className="mt-1 text-[11px] text-muted-foreground">
        {state === "uploading"
          ? t("docFileUploading")
          : state === "done"
            ? t("docFileReady")
            : error
              ? <span className="text-danger">{error}</span>
              : currentPath
                ? `${t("docFileHint")} · ${t("docScanReplaceHint")}`
                : t("docFileHint")}
      </p>
    </div>
  );
}
