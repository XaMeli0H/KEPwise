"use client";

// Вместо карты, когда Apple Maps не загрузились (сеть, сбой Apple, ключ):
// пустое поле без слов человек принимает за «машин нет».
import { useI18n } from "@/lib/i18n/context";

export function MapUnavailable({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-muted-foreground">{t("mapUnavailable")}</p>
      <button type="button" onClick={onRetry} className="rounded-full border border-border px-4 py-1.5 text-sm font-medium">
        {t("mapRetry")}
      </button>
    </div>
  );
}
