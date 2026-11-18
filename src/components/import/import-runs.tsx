"use client";

// Список загрузок импорта: скачать исходник и откатить запись.
//
// Числа для диалога отката считает сервер в момент нажатия, а не сервер при
// отрисовке страницы: «правили руками N записей» стареет мгновенно, а решение
// человек принимает по нему. Показать вчерашнее число здесь хуже, чем показать
// спиннер на полсекунды.

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import {
  importFileUrl,
  previewRollback,
  rollbackImport,
  type RollbackPreview,
} from "@/lib/actions/import-archive";
import type { ImportSheet } from "@/types/database";
import type { RollbackBlock } from "@/lib/import/rollback";
import { downloadSigned, gestureStart } from "@/lib/download/client";

export interface RunView {
  id: string;
  sheet: ImportSheet;
  fileName: string;
  uploadedBy: string;
  createdAt: string;
  expiresAt: string;
  fileAvailable: boolean;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  rolledBackAt: string | null;
  block: RollbackBlock;
}

const SHEET_KEY: Record<string, string> = {
  employees: "importSecEmployees",
  vehicles: "importSecVehicles",
  cards: "importSecCards",
  inventory: "invImportSheet",
  fines: "importSecFines",
  mixed: "importSheetMixed",
};

/** Подпись листа загрузки. Смешанная книга с 225 — `mixed_<листы>`: «Несколько листов». */
function sheetKey(sheet: ImportSheet): string {
  return SHEET_KEY[sheet] ?? (sheet.startsWith("mixed_") ? "importSheetMixed" : sheet);
}

export function ImportRunsList({ runs }: { runs: RunView[] }) {
  const { t, tf, tError } = useI18n();
  const [asking, setAsking] = useState<{ run: RunView; preview: RollbackPreview } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!runs.length) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">{t("importRunsEmpty")}</p>;
  }

  const download = async (run: RunView) => {
    setBusy(run.id);
    setMessage(null);
    // Ни новой вкладки, ни перехода (02.10): файл забирает downloadSigned. На
    // iPhone с экрана «Домой» и то и другое запирало человека в просмотрщике без
    // «назад»; протухший жест downloadSigned переживает плашкой «Файл готов».
    const started = gestureStart();
    try {
      await downloadSigned(await importFileUrl(run.id), run.fileName, started);
    } catch (e) {
      setMessage(tError(errorCode(e)));
    } finally {
      setBusy(null);
    }
  };

  const ask = async (run: RunView) => {
    setBusy(run.id);
    setMessage(null);
    try {
      setAsking({ run, preview: await previewRollback(run.id) });
    } catch (e) {
      setMessage(tError(errorCode(e)));
    } finally {
      setBusy(null);
    }
  };

  const apply = (run: RunView) => {
    setAsking(null);
    startTransition(async () => {
      try {
        const result = await rollbackImport(run.id);
        setMessage(
          result.errors.length
            // В errors лежат ключи объяснений, а не текст базы: переводим. Через tError —
            // у ключа бывает деталь (`lnkErr_transferred_record_locked:Beta GmbH`: машина
            // передана в связанную фирму, откат её не оживит), её надо подставить в текст.
            ? `${t("importRollbackFailed")}. ${tError(result.errors[0])}`
            : `${t("importRollbackDone")} — ${result.restored + result.archived}` +
              // Вещи с историей откат не удаляет — и говорит, сколько их осталось.
              (result.kept ? `. ${tf("invImpRollbackKept", { count: result.kept })}` : "") +
              (result.inCount ? `. ${tf("invImpRollbackInCount", { count: result.inCount })}` : "") +
              (result.statusKept ? `. ${tf("importRollbackStatusKept", { count: result.statusKept })}` : "") +
              // Люди с закреплённой машиной остаются в штате (17.10): машина — только актом.
              (result.keptWithVehicle ? `. ${tf("importRollbackKeptVehicle", { count: result.keptWithVehicle })}` : "") +
              // Сотрудники с аккаунтом тоже остаются: доступ выдан через карточку, откат его не трогает.
              (result.keptWithAccount ? `. ${tf("importRollbackKeptAccount", { count: result.keptWithAccount })}` : "") +
              // Штрафы: непривязанные удалены, привязанные к делу помечены ошибочными.
              (result.finesDeleted ? `. ${tf("importRollbackFinesDeleted", { n: result.finesDeleted })}` : "") +
              (result.finesVoided ? `. ${tf("importRollbackFinesVoided", { n: result.finesVoided })}` : ""),
        );
      } catch (e) {
        setMessage(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-3">
      {message && <p className="rounded-2xl bg-card p-3 text-sm">{message}</p>}

      {runs.map((run) => (
        <div key={run.id} className="rounded-2xl bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-medium">{t(sheetKey(run.sheet))}</span>
            <span className="text-xs text-muted-foreground">
              {formatDateTime(run.createdAt)}
              {run.uploadedBy && ` · ${run.uploadedBy}`}
            </span>
          </div>
          {/* Имя файла может быть длинным и склеенным из нескольких — рвём по
              любому символу, иначе карточка растягивает страницу вбок. */}
          <p className="mt-0.5 break-all text-xs text-muted-foreground">{run.fileName}</p>

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>
              {t("importInserted")}: <b>{run.created}</b>
            </span>
            <span>
              {t("importUpdated")}: <b>{run.updated}</b>
            </span>
            {run.skipped > 0 && (
              <span className="text-muted-foreground">
                {t("importSkipped")}: {run.skipped}
              </span>
            )}
            {run.errors > 0 && (
              <span className="text-danger">
                {t("importErrors")}: {run.errors}
              </span>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {run.fileAvailable ? (
              <Button
                variant="secondary"
                loading={busy === run.id}
                onClick={() => download(run)}
                className="min-h-9 px-3"
              >
                <AppIcon name="download" className="h-4 w-4" />
                {t("importRunDownload")}
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">{t("importRunFileGone")}</span>
            )}

            {run.block === null && (
              <Button
                variant="ghost"
                loading={busy === run.id || pending}
                onClick={() => ask(run)}
                className="min-h-9 px-3 text-danger"
              >
                {t("importRunRollback")}
              </Button>
            )}
            {run.block === "already" && (
              <span className="text-xs text-muted-foreground">
                {t("importRunRolledBack")} {formatDate(run.rolledBackAt)}
              </span>
            )}
            {run.block === "expired" && (
              <span className="text-xs text-muted-foreground">{t("importRunRollbackExpired")}</span>
            )}
          </div>

          {run.fileAvailable && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("importRunFileUntil")} {formatDate(run.expiresAt)}
            </p>
          )}
        </div>
      ))}

      {asking && (
        <RollbackDialog
          preview={asking.preview}
          onCancel={() => setAsking(null)}
          onConfirm={() => apply(asking.run)}
        />
      )}
    </div>
  );
}

/**
 * Подтверждение отката. Кнопку «Откатить» показываем, только когда посчитаны
 * числа: без строки «правили руками N записей» человек соглашается вслепую, а
 * откат унесёт и эти правки.
 */
function RollbackDialog({
  preview,
  onCancel,
  onConfirm,
}: {
  preview: RollbackPreview;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const backdrop = useBackdropDismiss(onCancel);
  const blockText =
    preview.block === "no_permission"
      ? t("importRollbackNoRights")
      : preview.block === "subscription_read_only"
        ? t("billingReadOnlyBanner")
        : preview.block === "hidden_rows"
        ? t("errRollbackHiddenRows")
        : preview.block === "check_failed"
          ? t("errRollbackCheckFailed")
        : preview.block === "nothing"
        ? t("importRollbackNothing")
        : preview.block === "already"
          ? t("importRunRolledBack")
          : preview.block === "expired"
            ? t("importRunRollbackExpired")
            : null;

  return (
    <div
      className="fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/40 p-3 sm:items-center"
      {...backdrop}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
      >
        <p className="font-medium">{t("importRollbackTitle")}</p>

        {blockText ? (
          <p className="mt-2 text-sm text-muted-foreground">{blockText}</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            <li>
              {t("importRollbackRestore")}: <b className="text-foreground">{preview.restore}</b>
            </li>
            {preview.archive > 0 && (
              <li>
                {t("importRollbackArchive")}: <b className="text-foreground">{preview.archive}</b>
              </li>
            )}
            {preview.editedAfter > 0 && (
              <li className="text-warning">
                {t("importRollbackEdited")}: <b>{preview.editedAfter}</b>
              </li>
            )}
            {/* Число не посчиталось — говорим об этом вслух. Промолчать значит
                пообещать «правок после импорта не было», а мы этого не знаем. */}
            {preview.editedUnknown && (
              <li className="text-warning">{t("importRollbackEditedUnknown")}</li>
            )}
          </ul>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-9 rounded-lg border border-border px-3 text-sm text-muted-foreground hover:bg-muted"
          >
            {t("cancel")}
          </button>
          {!blockText && (
            <button
              type="button"
              autoFocus
              onClick={onConfirm}
              className="min-h-9 rounded-lg bg-danger px-3 text-sm font-medium text-white hover:opacity-90"
            >
              {t("importRunRollback")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
