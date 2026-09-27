"use client";

// Форма «Krankmeldung erfassen» — клиентская с 25.09. До этого была серверной
// `<form action>`: брошенная ошибка (файл ещё летит, «до» раньше «с») уходила в
// границу ошибок страницы, даты пропадали, скан оставался сиротой (ревью
// обратимости 25.09). Здесь кнопка заперта, пока файл грузится, а отказ
// показывается словами на месте.
//
// С 26.09 (186) скан необязателен: больничный записывают в тот же час, когда
// водитель позвонил, а Krankenschein прикладывают потом — в строке больничного.
// Над формой — записи этого человека без скана: второй больничный на те же дни
// почти всегда дубль «скан пришёл — завели заново» (прогулка 26.09, B1), и
// сервер его всё равно отобьёт (`sickLeaveOverlap`).
import Link from "next/link";
import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addSickLeave } from "@/lib/actions/personnel";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import {
  DOCUMENT_FILE_ACCEPT,
  DOCUMENT_FILE_INPUT_CLASS,
  useDocumentUpload,
} from "@/components/personnel/use-document-upload";

export function SickLeaveAddForm({
  orgId,
  employeeId,
  returnTo,
  showTitle,
  withoutScan = [],
}: {
  orgId: string;
  employeeId: string;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  showTitle: boolean;
  /** Недавние больничные человека без скана: приложить к ним, а не заводить новый. */
  withoutScan?: { id: string; label: string }[];
}) {
  const { t, tf, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const [pending, start] = useTransition();
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const upload = useDocumentUpload(orgId, employeeId, null, "sick-notes");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!startsOn) return setError(t("errFieldMissing"));
    if (endsOn && endsOn < startsOn) return setError(t("errDatesConflict"));
    if (upload.state === "uploading") return setError(t("docFileUploadingBlock"));
    const path = upload.path;
    start(async () => {
      try {
        await addSickLeave({
          employee_id: employeeId,
          starts_on: startsOn,
          ends_on: endsOn || null,
          note: note.trim(),
          certificate_path: path ?? null,
        });
        // Скан закреплён строкой — и поле пустеет: второй больничный подряд из
        // той же формы требует НОВЫЙ скан, а не тот же путь (QA 26.09, R4).
        upload.commit();
        upload.reset();
        refresh(returnTo);
        setStartsOn("");
        setEndsOn("");
        setNote("");
      } catch (err) {
        const code = errorCode(err);
        if (code === "sickCertAlreadyUsed") {
          // Чаще всего — повтор после потерянного ответа: запись уже есть.
          // Скан закреплён ею, убирать его нельзя; страница подтянет запись.
          upload.commit();
          upload.reset();
          refresh();
        } else if (code === "sickLeaveOverlap") {
          // Повтор после потерянного ответа (или дубль): запись на эти дни уже
          // есть — страница подтянет её, а список над формой предложит её.
          refresh();
        } else if (code === "sickCertGone") {
          // Скан снят ночной уборкой (форма была открыта больше суток) —
          // поле пустеет, человек прикладывает файл заново.
          upload.reset();
        }
        setError(tError(code));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      {showTitle && <p className="text-xs font-semibold text-muted-foreground">{t("addSickLeave")}</p>}
      {withoutScan.map((l) => (
        <p key={l.id} role="status" className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {tf("sickOpenWithoutScan", { date: l.label })}{" "}
          <Link href={`/employees/${employeeId}?leave=${l.id}#leave-${l.id}`} prefetch={false} className="font-medium underline">
            {t("sickOpenWithoutScanLink")}
          </Link>
        </p>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="starts_on">{t("sickFrom")}</Label>
          <Input id="starts_on" name="starts_on" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor="ends_on">{t("sickUntil")}</Label>
          <Input id="ends_on" name="ends_on" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="sick_certificate">{t("sickCert")}</Label>
        <input
          key={upload.inputKey}
          id="sick_certificate"
          type="file"
          accept={DOCUMENT_FILE_ACCEPT}
          onChange={upload.onChange}
          className={DOCUMENT_FILE_INPUT_CLASS}
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          {upload.state === "error" ? (
            <span className="text-danger">{upload.error}</span>
          ) : (
            upload.statusText(t("sickCertLater"))
          )}
        </p>
      </div>
      <div>
        <Label htmlFor="note">{t("note")}</Label>
        <Input id="note" name="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("sickNoteHint")} />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending || upload.state === "uploading"}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("save")}
      </button>
    </form>
  );
}
