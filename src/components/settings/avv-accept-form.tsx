"use client";

import { useI18n } from "@/lib/i18n/context";

/**
 * Статус Договора обработки данных (AVV) в настройках. Само согласие даётся на блокирующем
 * экране при входе (AvvGate) — здесь только показываем результат.
 */
export function AvvAcceptForm({ acceptedAt }: { acceptedAt: string | null }) {
  const { t } = useI18n();
  if (acceptedAt) {
    return (
      <p className="text-sm text-success">
        ✓ {t("dpaAccepted")} {acceptedAt.slice(0, 10)}
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      {t("dpaNotAccepted")} ·{" "}
      <a href="/legal/avv" target="_blank" className="underline">
        {t("dpaReadMore")}
      </a>
    </p>
  );
}
