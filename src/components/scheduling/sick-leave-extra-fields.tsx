"use client";

// Поля больничного в форме «Добавить отсутствие» (13.10): скан Krankenschein,
// заметка и строка «у человека уже есть больничный без скана». Даты и сотрудник
// — общие поля формы; здесь только то, чего у отпуска нет.
//
// Компонент пересоздаётся при смене сотрудника (`key` у вызывающего): скан
// грузится в папку конкретного человека, и путь, загруженный под одного, для
// другого сервер не примет (`assertSickNotePath`). Незакреплённый скан при этом
// убирается — иначе данные о здоровье лежали бы в бакете без строки.
import Link from "next/link";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { useI18n } from "@/lib/i18n/context";
import { discardUploadedEmployeeFile } from "@/lib/actions/personnel";
import { Input, Label } from "@/components/ui/input";
import { FileField } from "@/components/ui/file-field";
import { DOCUMENT_FILE_ACCEPT, useDocumentUpload } from "@/components/personnel/use-document-upload";

export type SickExtraHandle = {
  /** Путь загруженного скана; null — не приложен. */
  path: () => string | null;
  uploading: () => boolean;
  /** Скан закреплён записью — убирать его больше нельзя. */
  commit: () => void;
  /** Поле скана снова пустое (файл закреплён или его уже нет в бакете). */
  reset: () => void;
};

export function SickLeaveExtraFields({
  orgId,
  employeeId,
  withoutScan,
  cardAccess,
  handle,
}: {
  orgId: string;
  employeeId: string;
  /** Недавние больничные человека без скана: приложить к ним, а не заводить новый. */
  withoutScan: { id: string; label: string }[];
  /** Карточка сотрудника открыта: «к больничному» ведёт в неё, иначе — под календарь. */
  cardAccess: boolean;
  handle: Ref<SickExtraHandle>;
}) {
  const { t, tf } = useI18n();
  const upload = useDocumentUpload(orgId, employeeId, null, "sick-notes");
  // Последний незакреплённый путь — для уборки при уходе с формы.
  const loose = useRef<string | null>(null);
  useEffect(() => {
    loose.current = upload.path;
  }, [upload.path]);
  useEffect(
    () => () => {
      if (loose.current) void discardUploadedEmployeeFile(loose.current);
    },
    [],
  );

  useImperativeHandle(handle, () => ({
    path: () => upload.path,
    uploading: () => upload.state === "uploading",
    commit: () => {
      loose.current = null;
      upload.commit();
    },
    reset: () => {
      loose.current = null;
      upload.reset();
    },
  }));

  return (
    <>
      <p className="text-[11px] text-muted-foreground">
        {t("sickUntilOpenHint")} {t("calendarSickWhere")}
      </p>
      {withoutScan.map((l) => (
        <p key={l.id} role="status" className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {tf("sickOpenWithoutScan", { date: l.label })}{" "}
          <Link
            href={cardAccess ? `/employees/${employeeId}?leave=${l.id}#leave-${l.id}` : `/scheduling#sick-${l.id}`}
            prefetch={false}
            className="font-medium underline"
          >
            {t("sickOpenWithoutScanLink")}
          </Link>
        </p>
      ))}
      <div>
        <Label htmlFor="sick_certificate">{t("sickCert")}</Label>
        <FileField key={upload.inputKey} id="sick_certificate" accept={DOCUMENT_FILE_ACCEPT} onChange={upload.onChange} />
        <p className="mt-1 text-[11px] text-muted-foreground">
          {upload.state === "error" ? (
            <span className="text-danger">{upload.error}</span>
          ) : (
            upload.statusText(t("sickCertLater"))
          )}
        </p>
      </div>
      <div>
        <Label htmlFor="sick_note">{t("note")}</Label>
        <Input id="sick_note" name="sick_note" placeholder={t("sickNoteHint")} />
      </div>
    </>
  );
}
