"use client";

// Загрузка файла документа сотрудника с состоянием для формы: грузится / готово /
// ошибка. Общая для поля «Файл» в документах и для скана при увольнении —
// перевод кодов ошибок загрузки в текст живёт только здесь.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { uploadEmployeeDocumentFile } from "@/lib/personnel/document-upload";

export type DocumentUploadState = "idle" | "uploading" | "done" | "error";

export function useDocumentUpload(orgId: string, employeeId: string, currentPath: string | null = null) {
  const { t } = useI18n();
  const [path, setPath] = useState<string | null>(currentPath);
  const [state, setState] = useState<DocumentUploadState>("idle");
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

  /**
   * Подсказка под полем: статус загрузки, ошибка или общая подсказка. `readyText` —
   * когда «теперь сохрани» не к месту (при увольнении кнопка называется иначе).
   */
  const statusText = (idleHint: string, readyText?: string) =>
    state === "uploading"
      ? t("docFileUploading")
      : state === "done"
        ? (readyText ?? t("docFileReady"))
        : (error ?? idleHint);

  return { path, state, error, onChange, statusText };
}

export const DOCUMENT_FILE_ACCEPT = "image/*,.heic,.heif,application/pdf,.pdf";
export const DOCUMENT_FILE_INPUT_CLASS =
  "block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground";
