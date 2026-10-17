"use client";

// Поле файла и форма с прямой загрузкой в Storage — одна на все места, где
// человек прикладывает фото или PDF к записи: документ машины, файл полиса,
// файл штрафа (см. `direct-upload.ts`, почему мимо server action).
//
// Как устроено:
//   • у `<input type="file">` НЕТ атрибута name — сам файл в действие не уходит
//     никогда (лимит тела 2 МБ); уходят `file_path` и `file_name`;
//   • размер и тип проверяются сразу при выборе — человек узнаёт «больше 15 МБ»
//     до того, как нажал «Сохранить», а поле очищается;
//   • файл грузится при «Сохранить», а не при выборе: передумал и закрыл форму —
//     в бакете ничего не осталось; запись отказала — загруженный файл убирается
//     (`uploadThenSave` → `discardDirectUpload`), а введённые поля остаются.
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { uploadErrorKey, uploadThenSave } from "@/lib/storage/direct-upload";
import { checkUploadFile, UPLOAD_ACCEPT_ATTR, type UploadAccept } from "@/lib/storage/upload-rules";
import type { DirectUploadTarget } from "@/lib/actions/uploads";
import { FileField } from "@/components/ui/file-field";

/**
 * Выбор файла с проверкой на месте. Файл держится в состоянии, а не читается
 * из `<input>`: очистка поля — новый элемент (`inputKey`), браузер не даёт
 * сбросить выбранный файл иначе.
 */
export function useDirectFile(accept: UploadAccept, inputId: string) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setFileError(null);
    setChosen(null);
    if (!file) return;
    const problem = checkUploadFile(file, accept);
    if (problem) {
      setFileError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
      event.target.value = "";
      return;
    }
    setChosen(file);
  };

  // Файл, выбранный до гидратации (медленная сеть), в состояние не попал —
  // берём его из самого поля; проверку размера тогда сделает загрузчик.
  const file = (): File | null =>
    chosen ?? (document.getElementById(inputId) as HTMLInputElement | null)?.files?.[0] ?? null;
  const clear = () => {
    setChosen(null);
    setFileError(null);
    setInputKey((k) => k + 1);
  };

  return { onPick, fileError, hasFile: chosen !== null, file, clear, accept, inputKey };
}

export function DirectFileInput({
  id,
  label,
  hint,
  required = false,
  picker,
}: {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  picker: ReturnType<typeof useDirectFile>;
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      {/* Без name — намеренно: файл в действие не уходит, только его путь. */}
      <FileField
        key={picker.inputKey}
        id={id}
        accept={UPLOAD_ACCEPT_ATTR[picker.accept]}
        required={required}
        onChange={picker.onPick}
      />
      {picker.fileError ? (
        <p role="alert" className="mt-1 text-[11px] text-danger">
          {picker.fileError}
        </p>
      ) : hint ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Текст ошибки из отказа загрузчика или действия. */
export function useUploadErrorText() {
  const { t, tError } = useI18n();
  return (e: unknown) => {
    const key = uploadErrorKey(e);
    return key ? t(key) : tError(errorCode(e) ?? "error");
  };
}

export function DirectUploadForm({
  action,
  folder,
  target,
  entityId,
  accept = "image_or_pdf",
  fileId,
  fileLabel,
  fileHint,
  fileRequired = false,
  children,
  submitLabel,
  submitVariant = "primary",
  className = "space-y-3",
  successHref,
  resetOnSuccess = true,
}: {
  /** Действие записи: получает поля формы плюс `file_path` и `file_name`. */
  action: (formData: FormData) => Promise<unknown>;
  /** Папка сущности в бакете documents, `<org>/…/` — со слэшем на конце. */
  folder: string;
  target: DirectUploadTarget;
  entityId?: string | null;
  accept?: UploadAccept;
  fileId: string;
  fileLabel: string;
  fileHint?: string;
  fileRequired?: boolean;
  /** Остальные поля формы — идут перед полем файла. */
  children?: ReactNode;
  submitLabel: string;
  submitVariant?: "primary" | "secondary";
  className?: string;
  /** Куда уйти после записи; без него — обновить текущую страницу. */
  successHref?: string;
  /** Очистить поля после записи (новая запись); правке — `false`. */
  resetOnSuccess?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const picker = useDirectFile(accept, fileId);
  const errorText = useUploadErrorText();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, startTransition] = useTransition();
  // Залп тапов быстрее ре-рендера: без замка вторая запись ушла бы следом.
  const locked = useRef(false);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const file = picker.file();
    setError(null);
    setUploading(Boolean(file));
    startTransition(async () => {
      try {
        await uploadThenSave({
          file,
          folder,
          accept,
          target,
          entityId,
          onUploaded: () => setUploading(false),
          save: async (uploaded) => {
            if (uploaded) {
              formData.set("file_path", uploaded.path);
              formData.set("file_name", uploaded.name);
            }
            await action(formData);
          },
        });
        if (resetOnSuccess) form.reset();
        picker.clear();
        // Форма открыта отдельным экраном поверх карточки — шаг назад к ней, а не push:
        // иначе «Назад» с карточки снова открывал форму (17.10).
        if (successHref) leave.back(successHref, { refresh: true });
        else router.refresh();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setUploading(false);
        locked.current = false;
      }
    });
  };

  return (
    <form onSubmit={onSubmit} className={className}>
      {children}
      <DirectFileInput id={fileId} label={fileLabel} hint={fileHint} required={fileRequired} picker={picker} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" variant={submitVariant} className="w-full" loading={pending} disabled={pending}>
        {uploading ? t("docFileUploading") : submitLabel}
      </Button>
    </form>
  );
}
