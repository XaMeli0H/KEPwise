// Ссылка «Счёт» в карточке закупки (282): открыть загруженный счёт поставщика по нажатию.
// Ссылку подписывает сервер (invoiceFileUrl) после проверки права и пути — здесь только показ.
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import { invoiceFileUrl } from "@/lib/actions/workshop-invoice";
import { downloadSigned, gestureStart } from "@/lib/download/client";

export function InvoiceLink({ fileId }: { fileId: string }) {
  const { t, tError } = useI18n();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    if (opening) return;
    const startedAt = gestureStart();
    setError(null);
    setOpening(true);
    try {
      const { url, name } = await invoiceFileUrl(fileId);
      if (!url) setError(t("invFileNoLink"));
      else await downloadSigned(url, name || undefined, startedAt);
    } catch (e) {
      setError(tError(errorCode(e)));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={opening}
        aria-busy={opening || undefined}
        className="mt-1 inline-flex min-h-8 items-center gap-1 text-xs font-medium text-accent disabled:opacity-60"
      >
        {opening ? <Spinner /> : <AppIcon name="euro" className="size-3.5" />}
        {t("wsInvoiceOpen")}
      </button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </>
  );
}
