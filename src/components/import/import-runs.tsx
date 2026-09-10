"use client";

// Список загрузок импорта: скачать исходник и откатить запись.
//
// Числа для диалога отката считает сервер в момент нажатия, а не сервер при
// отрисовке страницы: «правили руками N записей» стареет мгновенно, а решение
// человек принимает по нему. Показать вчерашнее число здесь хуже, чем показать
// спиннер на полсекунды.

import { useState, useTransition } from "react";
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

const SHEET_KEY: Record<ImportSheet, string> = {
  employees: "importSecEmployees",
  vehicles: "importSecVehicles",
  cards: "importSecCards",
  mixed: "importSheetMixed",
};

export function ImportRunsList({ runs }: { runs: RunView[] }) {
  const { t, tError } = useI18n();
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
    // Вкладку открываем СРАЗУ, в самом нажатии, и только потом идём за
    // подписанной ссылкой. Safari на iPhone блокирует окно, открытое после
    // ожидания: жест пользователя к тому моменту уже «истёк», и кнопка молча
    // не делает ничего — проверено на живом iOS.
    const tab = window.open("", "_blank");
    try {
      const url = await importFileUrl(run.id);
      if (tab && !tab.closed) tab.location.assign(url);
      // Окно всё-таки не дали (жёсткая блокировка, режим экономии) — уходим по
      // ссылке в текущей вкладке. Молчащая кнопка хуже потерянного списка:
      // список открывается назад одним нажатием.
      else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setMessage(tError(e instanceof Error ? e.message : null));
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
      setMessage(tError(e instanceof Error ? e.message : null));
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
            // В errors лежат ключи объяснений, а не текст базы: переводим.
            ? `${t("importRollbackFailed")}. ${t(result.errors[0])}`
            : `${t("importRollbackDone")} — ${result.restored + result.archived}`,
        );
      } catch (e) {
        setMessage(tError(e instanceof Error ? e.message : null));
      }
    });
  };

  return (
    <div className="space-y-3">
      {message && <p className="rounded-2xl bg-card p-3 text-sm">{message}</p>}

      {runs.map((run) => (
        <div key={run.id} className="rounded-2xl bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-medium">{t(SHEET_KEY[run.sheet])}</span>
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
  const blockText =
    preview.block === "no_permission"
      ? t("importRollbackNoRights")
      : preview.block === "nothing"
        ? t("importRollbackNothing")
        : preview.block === "already"
          ? t("importRunRolledBack")
          : preview.block === "expired"
            ? t("importRunRollbackExpired")
            : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
        onClick={(e) => e.stopPropagation()}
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
