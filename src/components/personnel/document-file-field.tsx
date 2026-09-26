"use client";

// Поле «Файл» в форме документа сотрудника. Загружает в Storage сразу при
// выборе (см. document-upload.ts) и кладёт путь в скрытое поле `file_path`,
// которое уходит серверной формой вместе с остальными полями. Пока грузится —
// кнопка «Сохранить» заблокирована через `disabled` на скрытом состоянии.
import { useI18n } from "@/lib/i18n/context";
import { Label } from "@/components/ui/input";
import {
  DOCUMENT_FILE_ACCEPT,
  DOCUMENT_FILE_INPUT_CLASS,
  useDocumentUpload,
} from "@/components/personnel/use-document-upload";
import type { EmployeeFilePrefix } from "@/lib/personnel/document-upload";

export function DocumentFileField({
  orgId,
  employeeId,
  currentPath = null,
  id = "doc_file",
  prefix = "employee-docs",
  name = "file_path",
  label,
  required = false,
}: {
  orgId: string;
  employeeId: string;
  /** Уже загруженный файл (правка): новый заменит путь, старый удалит сервер. */
  currentPath?: string | null;
  id?: string;
  /** Папка в бакете: документы сотрудника или сканы Krankenschein (182). */
  prefix?: EmployeeFilePrefix;
  /** Имя скрытого поля с путём — форма читает его по этому имени. */
  name?: string;
  /** Подпись поля; по умолчанию «Файл (Foto oder PDF)». */
  label?: string;
  /** Без файла форма не уходит — браузер держит кнопку, сервер проверяет ещё раз. */
  required?: boolean;
}) {
  const { t } = useI18n();
  const upload = useDocumentUpload(orgId, employeeId, currentPath, prefix);
  const idleHint = currentPath ? `${t("docFileHint")} · ${t("docScanReplaceHint")}` : t("docFileHint");

  return (
    <div>
      <Label htmlFor={id}>{label ?? t("docFile")}</Label>
      <input
        id={id}
        type="file"
        accept={DOCUMENT_FILE_ACCEPT}
        onChange={upload.onChange}
        className={DOCUMENT_FILE_INPUT_CLASS}
        required={required}
      />
      <input type="hidden" name={name} value={upload.path ?? ""} />
      {/* Форма не должна уйти, пока файл летит: пустой путь потерял бы скан. */}
      <input type="hidden" name="file_uploading" value={upload.state === "uploading" ? "1" : ""} />
      <p className="mt-1 text-[11px] text-muted-foreground">
        {upload.state === "error" ? <span className="text-danger">{upload.error}</span> : upload.statusText(idleHint)}
      </p>
    </div>
  );
}
