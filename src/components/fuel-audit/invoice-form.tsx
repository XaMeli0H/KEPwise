"use client";

// Сумма счёта провайдера за период — ради неё всё и строится (решение 22): пока её нет,
// расхождение считать не с чем, и блок сверки честно говорит об этом.
//
// Поля текстовые, а не number: в немецкой раскладке дробная часть вводится запятой, а
// <input type="number"> в некоторых браузерах молча отбрасывает такое значение — человек
// видел бы «0,00» вместо своей суммы. Разбираем запятую сами и отказ объясняем текстом.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { saveInvoice } from "@/lib/actions/fuel-prices";
import type { InvoiceRow } from "@/lib/fuel-audit/query";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

/** «1234,56» и «1234.56» — одно и то же число; пусто — значение не задано. */
function parseAmount(raw: string): number | null | undefined {
  const clean = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!clean) return undefined;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

export function InvoiceForm({
  provider,
  periodFrom,
  periodTo,
  invoice,
}: {
  provider: string;
  periodFrom: string;
  periodTo: string;
  invoice: InvoiceRow | null;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);

  const decimal = (n: number | null | undefined) =>
    n == null ? "" : locale === "en" ? String(n) : String(n).replace(".", ",");
  const [net, setNet] = useState(decimal(invoice?.net_total));
  const [gross, setGross] = useState(decimal(invoice?.gross_total));
  const [invoiceNo, setInvoiceNo] = useState(invoice?.invoice_no ?? "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const netTotal = parseAmount(net);
    const grossTotal = parseAmount(gross);
    // Нетто обязательно: без него сверять нечего. Брутто по желанию.
    if (netTotal == null || grossTotal === null) {
      setError(t("fuelInvoiceBadValue"));
      return;
    }
    run(async () => {
      try {
        const r = await saveInvoice({
          provider,
          periodFrom,
          periodTo,
          invoiceNo,
          netTotal,
          grossTotal: grossTotal ?? null,
        });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        // Подтверждение — само расхождение выше: оно пересчитывается и меняется на глазах.
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="mt-3 space-y-3 border-t border-border pt-3">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`${uid}-net`}>{t("fuelInvoiceNet")}</Label>
          <Input
            id={`${uid}-net`}
            inputMode="decimal"
            value={net}
            onChange={(e) => setNet(e.target.value)}
            placeholder="0,00"
            className="tabular-nums"
            required
          />
        </div>
        <div>
          <Label htmlFor={`${uid}-gross`}>{t("fuelInvoiceGross")}</Label>
          <Input
            id={`${uid}-gross`}
            inputMode="decimal"
            value={gross}
            onChange={(e) => setGross(e.target.value)}
            placeholder="0,00"
            className="tabular-nums"
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${uid}-no`}>{t("fuelInvoiceNo")}</Label>
        <Input
          id={`${uid}-no`}
          value={invoiceNo}
          onChange={(e) => setInvoiceNo(e.target.value)}
          maxLength={60}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" loading={pending} disabled={pending} className="w-full sm:w-auto">
        {t("save")}
      </Button>
    </form>
  );
}
