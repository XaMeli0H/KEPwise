"use client";

// Сумма счёта провайдера за период — ради неё всё и строится (решение 22): пока её нет,
// расхождение считать не с чем, и блок сверки честно говорит об этом.
//
// Поля текстовые, а не number: в немецкой раскладке дробная часть вводится запятой, а
// <input type="number"> в некоторых браузерах молча отбрасывает такое значение — человек
// видел бы «0,00» вместо своей суммы. Разбор — общий с server action (parseInvoiceTotal),
// поэтому «1.234,56» и «1 234,56» читаются одинаково на клиенте и на сервере.
//
// ФОРМА ОБЯЗАНА СЛЕДОВАТЬ ПЕРИОДУ. При смене периода навигация клиентская, компонент
// остаётся смонтированным, а инициализаторы useState второй раз не выполняются — в полях
// оставались суммы ПРЕДЫДУЩЕЙ половины месяца, и «Сохранить» записывал их в новый период.
// Защита двойная: страница монтирует форму заново через key (период в ключе), и сама форма
// сбрасывает поля на props, когда период или сохранённый счёт изменились. Экран не должен
// зависеть от того, помнит ли вызывающий про key.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { clearInvoice, saveInvoice } from "@/lib/actions/fuel-prices";
import { parseInvoiceTotal } from "@/lib/fuel-audit/validate";
import type { InvoiceRow } from "@/lib/fuel-audit/query";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input, Label } from "@/components/ui/input";

/** Значение в поле: у немецкой локали дробь запятой, у английской точкой. */
function decimalText(n: number | null | undefined, locale: string): string {
  if (n == null) return "";
  return locale === "en" ? String(n) : String(n).replace(".", ",");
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
  const { confirm, dialog } = useConfirm();

  const [net, setNet] = useState(() => decimalText(invoice?.net_total, locale));
  const [gross, setGross] = useState(() => decimalText(invoice?.gross_total, locale));
  const [invoiceNo, setInvoiceNo] = useState(invoice?.invoice_no ?? "");

  const savedNet = invoice?.net_total ?? null;
  const savedGross = invoice?.gross_total ?? null;
  const savedNo = invoice?.invoice_no ?? "";
  // Период сменился (или счёт сохранён) — поля показывают то, что лежит в базе за ЭТОТ
  // период, а не набранное для прошлого. Правка состояния прямо в рендере по смене пропа —
  // рекомендованный React способ (эффект с setState тут запрещён правилом
  // react-hooks/set-state-in-effect и давал бы лишний каскад рендеров). Пока человек печатает,
  // ключ не меняется — набранное не сбрасывается.
  const token = `${periodFrom}|${periodTo}|${savedNet}|${savedGross}|${savedNo}`;
  const [shownToken, setShownToken] = useState(token);
  if (shownToken !== token) {
    setShownToken(token);
    setNet(decimalText(savedNet, locale));
    setGross(decimalText(savedGross, locale));
    setInvoiceNo(savedNo);
    setError(null);
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    // Нетто обязательно и больше нуля: нулевой счёт не отличить от «счёта нет». Брутто по
    // желанию, но если введено — тоже сумма, а не ноль.
    const netTotal = parseInvoiceTotal(net);
    const grossText = gross.trim();
    const grossTotal = grossText ? parseInvoiceTotal(grossText) : null;
    if (netTotal === null || (grossText && grossTotal === null)) {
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
          grossTotal,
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

  // Итог из загруженного PDF — только для чтения (ночной аудит 27.09): сервер правку
  // откажет (`fuelInvoiceSaveIsDoc`), а форма с «Сохранить» обещала бы обратное.
  // Предсказуемый отказ лучше отказа после нажатия — как у «Убрать» ниже.
  const fromDoc = invoice?.source === "invoice_pdf";
  if (fromDoc) {
    return (
      <div className="mt-3 space-y-2 border-t border-border pt-3">
        <dl className="grid grid-cols-2 gap-2">
          <div>
            <dt className="text-xs text-muted-foreground">{t("fuelInvoiceNet")}</dt>
            <dd className="text-sm font-medium tabular-nums">{net || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t("fuelInvoiceGross")}</dt>
            <dd className="text-sm font-medium tabular-nums">{gross || "—"}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">{t("fuelInvoiceSaveIsDoc")}</p>
      </div>
    );
  }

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
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={pending} disabled={pending} className="w-full sm:w-auto">
          {t("save")}
        </Button>
        {/* Убрать итог было НЕЧЕМ: нетто у счёта строго больше нуля, поэтому стереть
            суммы через поле не выходило. Откат ошибочно загруженного файла оставлял
            период в вечном красном расхождении — строк нет, а итог вычитается из
            пустоты (прод, 22.09). Кнопка появляется, только когда итог есть. */}
        {/* Итог из ЗАГРУЖЕННОГО счёта этой кнопкой не убирается: у документа свой откат
            в «Файлах Hoyer», он уносит и строки, и ссылку на файл. Кнопки тут нет вовсе —
            предсказуемый отказ лучше отказа после нажатия. */}
        {savedNet !== null && invoice?.source !== "invoice_pdf" && (
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm(t("fuelInvoiceClearConfirm")))) return;
              run(async () => {
                try {
                  const r = await clearInvoice({ provider, periodFrom, periodTo });
                  if (!r.ok) {
                    setError(tError(r.error));
                    return;
                  }
                  setNet("");
                  setGross("");
                  setInvoiceNo("");
                  router.refresh();
                } catch (err) {
                  setError(tError(errorCode(err)));
                }
              });
            }}
            className="min-h-11 px-1 text-sm font-medium text-danger disabled:opacity-50"
          >
            {t("fuelInvoiceClear")}
          </button>
        )}
      </div>
      {dialog}
    </form>
  );
}
