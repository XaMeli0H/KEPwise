"use client";

// Сканы Krankenschein у заведённого больничного (186): приложить первичный или
// продление (Folgebescheinigung), открепить, отметить «Скана не будет».
//
// Больничный с 26.09 заводится и без скана (решение владельца): бумага от
// водителя приходит на день-два позже, и ждать её, чтобы записать больничный,
// значило оставлять Tourenplanung слепым. Скан прикладывают здесь, в строке
// больничного; из ленты напоминаний сюда ведёт ссылка ?leave=<id>, и тогда
// панель открыта сразу.
import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { attachSickNote, detachSickNote, setSickLeaveNoCertificate } from "@/lib/actions/personnel";
import {
  DOCUMENT_FILE_ACCEPT,
  DOCUMENT_FILE_INPUT_CLASS,
  useDocumentUpload,
} from "@/components/personnel/use-document-upload";
import { SICK_NO_CERT_REASONS, SICK_NO_CERT_REASON_KEY } from "@/lib/personnel/sick-certificate";
import type { SickCertificateKind, SickNoCertificateReason } from "@/types/database";

const small = "rounded-lg border border-border bg-background px-2 py-1 text-xs";
const linkBtn = "text-xs text-blue-600 hover:underline disabled:opacity-50";

/** «Открепить» у одного скана — с подтверждением. */
export function SickCertDetachButton({ certificateId }: { certificateId: string }) {
  const { t, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          if (!(await confirm(t("sickCertDetachConfirm")))) return;
          setError(null);
          start(async () => {
            try {
              await detachSickNote({ certificate_id: certificateId });
              refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="text-xs text-danger hover:underline disabled:opacity-50"
      >
        {t("sickCertDetach")}
      </button>
      {error && <span className="text-xs text-danger"> {error}</span>}
      {dialog}
    </>
  );
}

export function SickCertControls({
  orgId,
  employeeId,
  leaveId,
  hasCertificates,
  marked,
  defaultOpen,
}: {
  orgId: string;
  employeeId: string;
  leaveId: string;
  hasCertificates: boolean;
  /** Стоит отметка «Скана не будет». */
  marked: boolean;
  /** Открыть панель приложения сразу (переход из ленты напоминаний). */
  defaultOpen: boolean;
}) {
  const { t, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const [mode, setMode] = useState<"closed" | "attach" | "noCert">(defaultOpen ? "attach" : "closed");
  const [kind, setKind] = useState<SickCertificateKind>(hasCertificates ? "follow_up" : "initial");
  const [reason, setReason] = useState<SickNoCertificateReason>("eau");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const upload = useDocumentUpload(orgId, employeeId, null, "sick-notes");

  const run = (fn: () => Promise<unknown>, after?: () => void) => {
    setError(null);
    start(async () => {
      try {
        await fn();
        after?.();
        refresh();
      } catch (e) {
        const code = errorCode(e);
        if (code === "sickCertGone") upload.reset();
        setError(tError(code));
      }
    });
  };

  const attach = () => {
    if (upload.state === "uploading") return setError(t("docFileUploadingBlock"));
    if (!upload.path) return;
    const path = upload.path;
    run(
      () => attachSickNote({ sick_leave_id: leaveId, file_path: path, kind }),
      () => {
        // Скан закреплён строкой — убирать его как «незакреплённый» нельзя.
        upload.commit();
        upload.reset();
        setKind("follow_up");
        setMode("closed");
      },
    );
  };

  return (
    <div className="mt-2 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={linkBtn} disabled={pending} onClick={() => setMode(mode === "attach" ? "closed" : "attach")}>
          📎 {t("sickCertAttach")}
        </button>
        {!hasCertificates && !marked && (
          <button type="button" className={linkBtn} disabled={pending} onClick={() => setMode(mode === "noCert" ? "closed" : "noCert")}>
            {t("sickNoCert")}
          </button>
        )}
        {marked && (
          <button
            type="button"
            className={linkBtn}
            disabled={pending}
            onClick={() => run(() => setSickLeaveNoCertificate({ id: leaveId, employee_id: employeeId, reason: null }))}
          >
            {t("sickNoCertClear")}
          </button>
        )}
        {pending && <Spinner />}
      </div>

      {mode === "attach" && (
        <div className="space-y-2 rounded-xl bg-muted/50 p-2">
          <input
            key={upload.inputKey}
            type="file"
            accept={DOCUMENT_FILE_ACCEPT}
            onChange={upload.onChange}
            aria-label={t("sickCertAttach")}
            className={DOCUMENT_FILE_INPUT_CLASS}
          />
          <p className="text-[11px] text-muted-foreground">
            {upload.state === "error" ? <span className="text-danger">{upload.error}</span> : upload.statusText(t("docFileHint"))}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-muted-foreground" htmlFor={`kind-${leaveId}`}>
              {t("sickCertKind")}
            </label>
            <select
              id={`kind-${leaveId}`}
              value={kind}
              onChange={(e) => setKind(e.target.value as SickCertificateKind)}
              className={small}
            >
              <option value="initial">{t("sickCertInitial")}</option>
              <option value="follow_up">{t("sickCertFollowUp")}</option>
            </select>
            <button
              type="button"
              onClick={attach}
              disabled={pending || upload.state === "uploading" || !upload.path}
              className="ml-auto inline-flex min-h-9 items-center rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
            >
              {t("sickCertAttachSave")}
            </button>
          </div>
        </div>
      )}

      {mode === "noCert" && (
        <div className="space-y-2 rounded-xl bg-muted/50 p-2">
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value as SickNoCertificateReason)}
            aria-label={t("sickNoCert")}
            className={small}
          >
            {SICK_NO_CERT_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(SICK_NO_CERT_REASON_KEY[r])}
              </option>
            ))}
          </select>
          {reason === "other" && (
            <input
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("sickNoCertNoteLabel")}
              aria-label={t("sickNoCertNoteLabel")}
              className={`${small} w-full`}
            />
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(
                () =>
                  setSickLeaveNoCertificate({
                    id: leaveId,
                    employee_id: employeeId,
                    reason,
                    note: reason === "other" ? note : null,
                  }),
                () => setMode("closed"),
              )
            }
            className="inline-flex min-h-9 items-center rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("save")}
          </button>
        </div>
      )}
      {error && <p className="text-danger">{error}</p>}
    </div>
  );
}
