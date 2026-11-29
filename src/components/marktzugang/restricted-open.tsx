"use client";

// Открыть файл документа высокой чувствительности: ссылка на минуту, выдаёт
// сервер только админу компании, и каждый просмотр — в журнал (П8, ТЗ § 10).
import { useRef, useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { openMaRestrictedFile } from "@/lib/actions/marktzugang";
import { isNativeApp } from "@/lib/native/bridge";
import { planOpen } from "@/lib/native/open-plan";
import { gestureStart, openSignedAfter } from "@/lib/download/client";
import { wantsInPageViewer } from "@/lib/viewer/where";

export function MaRestrictedOpen({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Просмотр на телефоне открывается не сразу: второй тап до его появления выдал бы вторую ссылку
  // и вторую строку журнала — как на ПК, пока идёт запрос, нажатия игнорируем
  const opening = useRef(false);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="font-medium text-accent hover:underline disabled:opacity-50"
        onClick={() => {
          if (wantsInPageViewer()) {
            // Телефон и приложение: просмотр открывается сразу («Открываю…», ✕), ссылку на минуту
            // сервер выдаёт уже в нём — ✕, «назад» и новое нажатие во время ожидания отменяют показ
            // (спек § 6.2). Действие — одно на нажатие: выдача ссылки пишет журнал (решение №109).
            // Момент нажатия — до действия: от него считается, годен ли ещё жест.
            if (opening.current) return;
            opening.current = true;
            setError(null);
            openSignedAfter(t("maDocOpenFile"), gestureStart(), () => openMaRestrictedFile({ id }))
              .catch((e) =>
                // Просмотра на странице нет — отказ рядом с кнопкой, как раньше
                setError(tError(errorCode(e) ?? "error")),
              )
              .finally(() => {
                opening.current = false;
              });
            return;
          }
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
          });
        }}
      >
        {t("maDocOpenFile")} 🔒
      </button>
      {error && <span className="text-danger">{error}</span>}
    </span>
  );
}
