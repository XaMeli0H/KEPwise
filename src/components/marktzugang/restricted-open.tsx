"use client";

// Открыть файл документа высокой чувствительности: ссылка на минуту, выдаёт
// сервер только админу компании, и каждый просмотр — в журнал (П8, ТЗ § 10).
import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { openMaRestrictedFile } from "@/lib/actions/marktzugang";
import { isNativeApp } from "@/lib/native/bridge";
import { planOpen } from "@/lib/native/open-plan";

export function MaRestrictedOpen({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="font-medium text-accent hover:underline disabled:opacity-50"
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              const url = await openMaRestrictedFile({ id });
              // После await браузер (iOS) может не дать открыть окно — тогда в этой вкладке.
              // В приложении iPhone — сразу переходом: Capacitor отдаёт чужой адрес Safari
              // один раз; `window.open` там вернул бы null и открыл документ дважды.
              const plan = planOpen({
                native: isNativeApp(),
                tryPopup: () => window.open(url, "_blank", "noopener") !== null,
              });
              if (plan === "fallback") window.location.assign(url);
            } catch (e) {
              setError(tError(errorCode(e) ?? "error"));
            }
          })
        }
      >
        {t("maDocOpenFile")} 🔒
      </button>
      {error && <span className="text-danger">{error}</span>}
    </span>
  );
}
