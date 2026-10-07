"use client";

// «Выгрузить» / «Скачать» в шапке месяца (T12). С правом «изменять» кнопка сначала
// забирает файл и только после удачного скачивания ставит пометку «выгружен»
// (markMonthExported: exported_at + итоги месяца для сравнения «в выгрузке → сейчас»):
// иначе сбой скачивания оставил бы месяц «выгруженным» без файла у бухгалтера. Файл
// скачан, а пометка не легла — говорим именно это. Только просмотр — «Скачать»:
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
      // Сбой скачивания показывает плашка загрузок оболочки; пометку тогда не ставим.
      const downloaded = await downloadFile(`/api/reports/worktime?month=${encodeURIComponent(month)}`);
      if (!downloaded || mode !== "mark") return;
      try {
        await markMonthExported(month);
      } catch (e) {
        const code = errorCode(e);
        setError(`${t("wtExportMarkFailed")}${code ? ` ${tError(code)}` : ""}`);
        return;
      }
      // Пометка легла — плашка «Выгружен …» и «в выгрузке → сейчас» читаются с сервера.
      refresh();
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
