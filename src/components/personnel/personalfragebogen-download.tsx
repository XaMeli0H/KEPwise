"use client";

// Кнопка «PDF herunterladen» блока Personalfragebogen. Активна всегда:
// неполная анкета — нормальный сценарий, Lohnbüro допишет (спек 01.10).
// Маршрут отвечает JSON { url } (подписанная ссылка, файл вложением) или
// { error: код словаря } — как выгрузка досье.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";
import { downloadSigned, gestureStart } from "@/lib/download/client";

export function PersonalfragebogenDownload({ employeeId }: { employeeId: string }) {
  const { t, tError } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const started = gestureStart();
    try {
      const res = await fetch(`/api/reports/personalfragebogen?employee=${encodeURIComponent(employeeId)}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) {
        // Не переход по ссылке: на iPhone с экрана «Домой» он запирает в просмотрщике
        // без «назад» (02.10). Имя — из JSON: заголовок Storage кросс-доменно не прочесть.
        await downloadSigned(json.url, json.fileName, started);
      } else {
        // Не-JSON (таймаут шлюза) — тоже «не собралось», а не безымянная «Ошибка».
        setError(tError(json?.error ?? "rptErrBuild"));
      }
    } catch {
      setError(t("rptErrNetwork"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="secondary" className="w-full" onClick={download} disabled={busy}>
        {busy ? t("pfbDownloading") : t("pfbDownload")}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
