"use client";

// Плашка скачивания в оболочке: «Готовлю файл…», «Файл готов [Сохранить]» и
// причина отказа. Состояние — в src/lib/download/client.ts; хост только рисует.
// В оболочке он ничего не ждёт: клиентский, без запросов (правило layout).
// Слой z-[75] — выше нижних листов (z-[70], лист печати наклейки в карточке вещи): иначе
// «Файл готов [Сохранить]» на iPhone и причина отказа прятались бы под подложкой листа.
import { useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { deliverFile, dismissDownload, getDownloadState, subscribeDownload } from "@/lib/download/client";

export function DownloadHost() {
  const { t, tError } = useI18n();
  const state = useSyncExternalStore(subscribeDownload, getDownloadState, getDownloadState);
  if (state.kind === "idle" || (state.kind === "busy" && state.hidden)) return null;

  return (
    <div
      role={state.kind === "error" ? "alert" : "status"}
      className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-[75] mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm shadow-lg"
    >
      {state.kind === "busy" && <span className="flex-1 text-muted-foreground">{t("dlBusy")}</span>}
      {state.kind === "ready" && (
        <>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{t("dlReady")}</span>
            <span className="block truncate text-xs text-muted-foreground">{state.file.name}</span>
          </span>
          {/* Тап здесь — свежий жест: меню «Поделиться» откроется. */}
          <button
            type="button"
            onClick={() => void deliverFile(state.file)}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-white"
          >
            {t("dlSave")}
          </button>
        </>
      )}
      {state.kind === "error" && <span className="flex-1 text-danger">{tError(state.key)}</span>}
      {/* Крестик есть всегда: во время сборки он только прячет плашку (/qa 02.10). */}
      <button
        type="button"
        onClick={dismissDownload}
        aria-label={t("dlClose")}
        className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
      >
        ✕
      </button>
    </div>
  );
}
