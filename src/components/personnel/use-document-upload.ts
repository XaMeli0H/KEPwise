"use client";

// Загрузка файла документа сотрудника с состоянием для формы: грузится / готово /
// ошибка. Общая для поля «Файл» в документах, для скана при увольнении и для
// Krankenschein — перевод кодов ошибок загрузки в текст живёт только здесь.
//
// Два правила с 25.09 (ревью обратимости):
// - две загрузки подряд не обгоняют друг друга: побеждает ПОСЛЕДНИЙ выбор, а не
//   тот, что долетел последним (номер запроса);
// - файл, который человек загрузил и заменил другим, убирается сервером
//   (discardUploadedEmployeeFile) — иначе скан здоровья лежал бы в бакете без
//   строки. Файл, пришедший из базы (currentPath), не трогаем никогда.
import { useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { uploadEmployeeDocumentFile, type EmployeeFilePrefix } from "@/lib/personnel/document-upload";
import { discardUploadedEmployeeFile } from "@/lib/actions/personnel";

export type DocumentUploadState = "idle" | "uploading" | "done" | "error";

export function useDocumentUpload(
  orgId: string,
  employeeId: string,
  currentPath: string | null = null,
  prefix: EmployeeFilePrefix = "employee-docs",
) {
  const { t } = useI18n();
  const [path, setPath] = useState<string | null>(currentPath);
  const [state, setState] = useState<DocumentUploadState>("idle");
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const [inputKey, setInputKey] = useState(0);
  // Пути, загруженные в этой форме и ещё не сохранённые строкой.
  const uploadedHere = useRef<string | null>(null);

  const onChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const my = ++seq.current;
    setState("uploading");
    setError(null);
    try {
      const uploaded = await uploadEmployeeDocumentFile(orgId, employeeId, file, prefix);
      if (my !== seq.current) {
        // Человек уже выбрал другой файл — этот результат устарел, убираем его.
        void discardUploadedEmployeeFile(uploaded);
        return;
      }
      const previous = uploadedHere.current;
      uploadedHere.current = uploaded;
      setPath(uploaded);
      setState("done");
      if (previous && previous !== uploaded) void discardUploadedEmployeeFile(previous);
    } catch (e) {
      if (my !== seq.current) return;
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

  /** Строка сохранена — файл больше не «наш незакреплённый», убирать его нельзя. */
  const commit = () => {
    uploadedHere.current = null;
  };

  /**
   * Поле снова пустое: путь, статус и само `<input type="file">` (через
   * `inputKey` — браузер не даёт сбросить выбранный файл иначе, чем новым
   * элементом). Файл при этом НЕ убирается: сюда приходят, когда он уже
   * закреплён строкой (сохранили — следующей записи нужен новый скан) или его
   * уже нет в бакете (QA 26.09, T2/R4). Незакреплённый файл убирает `onChange`.
   */
  const reset = () => {
    seq.current += 1;
    uploadedHere.current = null;
    setPath(null);
    setState("idle");
    setError(null);
    setInputKey((k) => k + 1);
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

  return { path, state, error, onChange, statusText, commit, reset, inputKey };
}

export const DOCUMENT_FILE_ACCEPT = "image/*,.heic,.heif,application/pdf,.pdf";
export const DOCUMENT_FILE_INPUT_CLASS =
  "block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground";
