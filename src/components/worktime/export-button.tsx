"use client";

// «Выгрузить» / «Скачать» в шапке месяца (T12). С правом «изменять» кнопка сначала
// ставит пометку «выгружен» (markMonthExported: exported_at + итоги месяца для сравнения
// «в выгрузке → сейчас»), и только потом забирает файл. Только просмотр — «Скачать»:
// файл тот же, пометки нет. Файл забирает downloadFile (один путь скачивания приложения:
// на iPhone с экрана «Домой» он не запирает в просмотрщике; ошибку маршрута — например,
// «не записан журнал выгрузки» — показывает плашка загрузок оболочки).
import { useState } from "react";
import { markMonthExported } from "@/lib/actions/worktime";
import { downloadFile } from "@/lib/download/client";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { modalButton } from "./modal";

export function ExportButton({ month, mode }: { month: string; mode: "mark" | "download" }) {
  const { t, tError } = useI18n();
  const { refresh } = useSettledRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "mark") {
        try {
          await markMonthExported(month);
        } catch (e) {
          setError(tError(errorCode(e) ?? "error"));
          return;
        }
      }
      await downloadFile(`/api/reports/worktime?month=${encodeURIComponent(month)}`);
      // Пометка легла — плашка «Выгружен …» и «в выгрузке → сейчас» читаются с сервера.
      if (mode === "mark") refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void run()}
        title={t(mode === "mark" ? "wtExportMarkHint" : "wtExportDownloadHint")}
        className={modalButton}
      >
        {t(mode === "mark" ? "wtExportMark" : "wtExportDownload")}
      </button>
      {error && (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </>
  );
}
