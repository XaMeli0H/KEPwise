// Закупка из счёта (спек 2026-11-01): загрузить счёт → ИИ разбирает → человек проверяет
// строки (новая позиция / к существующей, количество, цена) → «Добавить всё» одной
// транзакцией. Цены нетто (брутто показываем), файл хранится и привязывается к закупкам.
//
// Один файл на счёт (путь 1:1 со строкой базы): многостраничный счёт — PDF. ИИ зовём только
// после согласия человека (useAiConsent.ensure). Закрыл окно, не проведя, — объект убираем.
"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useAiConsent } from "@/components/ai/ai-consent-provider";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { FileField } from "@/components/ui/file-field";
import { FormSheet } from "@/components/ui/form-sheet";
import { Spinner } from "@/components/ui/spinner";
import { grossOfNet } from "./receipt-extras";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { bookInvoice, discardInvoice } from "@/lib/actions/workshop-invoice";
import { uploadDirect, uploadErrorKey } from "@/lib/storage/direct-upload";
import { checkUploadFile } from "@/lib/storage/upload-rules";
import {
  invoiceFolder,
  matchLineToItem,
  reconcileTotals,
  unitConflictsWithItem,
  validateLine,
  type MatchItem,
  type ParsedInvoice,
} from "@/lib/workshop/invoice";
import { WORKSHOP_ITEM_CATEGORIES, type WorkshopItemCategory, type WorkshopItemUnit } from "@/types/database";

type Item = { id: string; name: string; partNumber: string; unit: WorkshopItemUnit };

/** Состояние одной строки счёта в окне проверки. */
type Row = {
  checked: boolean;
  mode: "new" | "existing";
  itemId: string;
  suggestionId: string | null;
  name: string;
  partNumber: string;
  unit: WorkshopItemUnit;
  category: WorkshopItemCategory;
  quantity: string;
  unitPrice: string;
  unitMismatch: boolean;
  isGoods: boolean;
};

const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground";

export function InvoiceSheet({
  items,
  suppliers,
  companyId,
  orgToday,
  onClose,
}: {
  items: Item[];
  suppliers: string[];
  companyId: string;
  orgToday: string;
  onClose: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const { ensure } = useAiConsent();
  const [pending, start] = useGuardedSubmit();
  const [step, setStep] = useState<"pick" | "parsing" | "review">("pick");
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<(ParsedInvoice & { model: string }) | null>(null);
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [rows, setRows] = useState<Row[]>([]);

  const matchItems: MatchItem[] = useMemo(
    () => items.map((i) => ({ id: i.id, name: i.name, partNumber: i.partNumber, unit: i.unit, archivedAt: null })),
    [items],
  );
  const itemOptions: ComboboxOption[] = useMemo(
    () => items.map((i) => ({ value: i.id, label: i.partNumber ? `${i.name} · ${i.partNumber}` : i.name, searchText: `${i.name} ${i.partNumber}`.toLowerCase() })),
    [items],
  );
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const num = (n: number) => formatNumber(n, locale, 2);

  // Коды роута разбора — свои сообщения (tError знает только коды действий базы).
  const parseErr = (code?: string): string => {
    switch (code) {
      case "aiConsentRequired":
        return t("aiConsentRequired");
      case "ai_limit_reached":
        return t("aiLimitReached");
      case "not_configured":
        return t("wsInvoiceAiOff");
      case "aiNoAccess":
        return t("aiNoAccess");
      case "forbidden":
        return t("wsInvoiceNoRight");
      case "too_large":
        return t("errFileTooLarge");
      case "unsupported":
        return t("docFileUnsupported");
      default:
        return t("wsInvoiceFailed");
    }
  };

  // Разобрать: согласие на ИИ → загрузка в хранилище → разбор на сервере.
  const parse = (file: File) => {
    const problem = checkUploadFile(file, "image_or_pdf");
    if (problem) {
      setError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
      return;
    }
    setError(null);
    void (async () => {
      // Согласие и шаг «читаю» — ДО транзишена, как у всех остальных точек ИИ (фото
      // жалоб, Marktzugang). Внутри `start(async …)` React 19 не показывает обновления
      // состояния, пока действие не завершилось: `setOpen(true)` провайдера не доезжал до
      // экрана, диалог не появлялся, а действие ждало ответа на него — у человека без
      // согласия форма молча замирала с выключенной «Отменой» (прод 02.11, коллега в
      // приложении). По той же причине спиннер «ИИ читает счёт» не показывался никому.
      if (!(await ensure())) return; // человек не дал согласие — файл остаётся выбранным, окно на месте
      setStep("parsing");
      start(parseConsented(file));
    })();
  };

  // Загрузка в хранилище → разбор на сервере; `pending` транзишена держит кнопки.
  const parseConsented = (file: File) => async () => {
    let uploadedPath: string | null = null;
    try {
      const uploaded = await uploadDirect(invoiceFolder(companyId), file, "image_or_pdf");
      uploadedPath = uploaded.path;
      const res = await fetch("/api/ai/invoice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paths: [uploaded.path] }),
      });
      // Роут может упасть не-JSON (500 от платформы): тогда не бросаем, а показываем причину.
      const data = (await res.json().catch(() => null)) as { error?: string; invoice?: ParsedInvoice; model?: string } | null;
      if (!res.ok || !data?.invoice) {
        if (uploadedPath) void discardInvoice({ path: uploadedPath }).catch(() => undefined);
        setError(parseErr(data?.error));
        setStep("pick");
        return;
      }
      const inv = data.invoice as ParsedInvoice;
      setPath(uploaded.path);
      setInvoice({ ...inv, model: data.model ?? "" });
      setSupplier(inv.supplier);
      setInvoiceNumber(inv.invoiceNumber);
      setRows(
        inv.lines.map((l): Row => {
          const m = matchLineToItem(l, matchItems);
          return {
            checked: l.isGoods,
            mode: m.mode === "existing" ? "existing" : "new",
            itemId: m.mode === "existing" ? m.itemId : "",
            suggestionId: m.mode === "new" ? m.suggestionId : null,
            name: l.description,
            partNumber: l.partNumber,
            unit: l.unit,
            category: l.categoryGuess,
            quantity: l.quantity != null ? String(l.quantity) : "",
            unitPrice: l.unitPriceNet != null ? String(l.unitPriceNet) : "",
            unitMismatch: l.unitMismatch,
            isGoods: l.isGoods,
          };
        }),
      );
      setStep("review");
    } catch (e) {
      if (uploadedPath) void discardInvoice({ path: uploadedPath }).catch(() => undefined);
      // Загрузка в хранилище (upload_failed / compress_failed) — своё сообщение, как у
      // оборудования; иначе человек видел голое «Ошибка» без причины (прод 01.11).
      const key = uploadErrorKey(e);
      setError(key ? t(key) : tError(errorCode(e)));
      setStep("pick");
    }
  };

  const close = () => {
    // Закрыли, не проведя: убрать загруженный объект (строки в базе ещё нет).
    if (path) void discardInvoice({ path }).catch(() => undefined);
    onClose();
  };

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...p } : r)));

  // Сверка сумм и валидация — живьём, для шапки и блокировки кнопки.
  const checkedFlags = rows.map((r) => r.checked);
  const recon = reconcileTotals(
    rows.map((r) => ({ isGoods: r.isGoods, lineTotalNet: r.unitPrice !== "" && r.quantity !== "" ? Math.round(Number(r.unitPrice) * Number(r.quantity) * 100) / 100 : null })),
    checkedFlags,
    invoice?.totals.net ?? null,
  );
  const lineError = (r: Row): string | null => {
    if (!r.checked) return null;
    const q = r.quantity === "" ? null : Number(r.quantity);
    const e = validateLine({ quantity: q, unit: r.unit, unitPriceNet: r.unitPrice === "" ? null : Number(r.unitPrice) }, orgToday, invoice?.invoiceDate ?? null);
    if (e === "qty") return t("wsErrQuantity");
    if (e === "qty_whole") return t("repairQtyWhole");
    if (e === "date_future") return tf("wsDateFuture", { date: orgToday });
    if (e === "price") return t("wsErrQuantity");
    if (r.mode === "existing" && !r.itemId) return t("wsInvoicePickItem");
    if (r.mode === "new" && !r.name.trim()) return t("wsInvoiceNeedName");
    return null;
  };
  const errors = rows.map(lineError);
  const checkedCount = rows.filter((r) => r.checked).length;
  const badCount = errors.filter((e) => e !== null).length;
  const canBook = checkedCount > 0 && badCount === 0 && invoice !== null && invoice.currency === "EUR";

  const book = () => {
    if (!path || !invoice || !canBook) return;
    setError(null);
    start(async () => {
      try {
        const lines = rows
          .filter((r) => r.checked)
          .map((r) => ({
            mode: r.mode,
            itemId: r.mode === "existing" ? r.itemId : undefined,
            name: r.mode === "new" ? r.name.trim() : undefined,
            partNumber: r.mode === "new" ? r.partNumber : undefined,
            unit: r.mode === "new" ? r.unit : undefined,
            category: r.mode === "new" ? r.category : undefined,
            quantity: Number(r.quantity),
            unitPrice: r.unitPrice === "" ? null : Number(r.unitPrice),
          }));
        const r = await bookInvoice({
          path,
          header: {
            supplier,
            invoiceNumber,
            invoiceDate: invoice.invoiceDate,
            currency: invoice.currency,
            netTotal: invoice.totals.net,
            vatTotal: invoice.totals.vat,
            grossTotal: invoice.totals.gross,
            aiModel: invoice.model,
            aiResult: invoice,
          },
          lines,
        });
        if (!r.ok) {
          setError(
            r.error === "forbidden"
              ? t("wsInvoiceNoRight")
              : r.error === "wsInvoiceNoLines"
                ? t("wsInvoiceNoLines")
                : tError(r.error),
          );
          return;
        }
        setPath(null); // проведено — файл закреплён за закупками, не убираем
        router.refresh();
        onClose();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const label = "block space-y-1 text-xs text-muted-foreground";

  return (
    <FormSheet label={t("wsInvoiceTitle")} onClose={pending ? undefined : close}>
      {step !== "review" ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("wsInvoiceIntro")}</p>
          <FileField
            accept="application/pdf,image/jpeg,image/png"
            disabled={step === "parsing"}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) parse(f);
            }}
          />
          <p className="text-xs text-muted-foreground">{t("wsInvoiceHint")}</p>
          {step === "parsing" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> {t("wsInvoiceParsing")}
            </p>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button
            type="button"
            onClick={close}
            disabled={pending}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("cancel")}
          </button>
        </div>
      ) : (
        invoice && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {/* Шапка счёта: поставщик (чипы прежних), номер, сверка сумм. */}
              <div className="space-y-2 rounded-xl border border-border bg-background p-3">
                <label className={label}>
                  {t("wsSupplier")}
                  <input value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={120} className={field} />
                </label>
                {suppliers.filter((s) => s !== supplier.trim()).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {suppliers.filter((s) => s !== supplier.trim()).slice(0, 6).map((s) => (
                      <button key={s} type="button" onClick={() => setSupplier(s)} className="min-h-9 max-w-full truncate rounded-full border border-border px-3 text-xs">
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                <label className={label}>
                  {t("wsInvoiceNumber")}
                  <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} maxLength={60} className={field} />
                </label>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    {invoice.invoiceDate ?? "—"}
                    {invoice.totals.net != null && ` · ${t("wsInvoiceNet")} ${num(invoice.totals.net)} €`}
                    {invoice.totals.gross != null && ` · ${t("wsInvoiceGross")} ${num(invoice.totals.gross)} €`}
                  </span>
                  <span className={`tabular-nums ${recon.diff != null && Math.abs(recon.diff) >= 0.01 ? "text-warning" : "text-muted-foreground"}`}>
                    {tf("wsInvoiceChecked", { sum: num(recon.sum) })}
                    {recon.diff != null && Math.abs(recon.diff) >= 0.01 && ` · Δ ${num(recon.diff)} €`}
                  </span>
                </div>
                {invoice.pricesWereGross && <p className="text-xs text-warning">{t("wsInvoiceFromGross")}</p>}
                {invoice.currency !== "EUR" && <p className="text-xs text-danger">{tf("wsInvoiceCurrency", { cur: invoice.currency })}</p>}
              </div>

              {rows.map((r, i) => {
                const existing = r.mode === "existing" ? itemById.get(r.itemId) : undefined;
                const conflict = r.checked && unitConflictsWithItem({ unit: r.unit }, existing ? { unit: existing.unit } : undefined);
                const net = r.unitPrice !== "" && r.quantity !== "" ? Math.round(Number(r.unitPrice) * Number(r.quantity) * 100) / 100 : null;
                const gross = net != null ? grossOfNet(net).gross : null;
                return (
                  <div key={i} className={`space-y-2 rounded-xl border p-3 ${r.checked ? "border-border bg-background" : "border-border/60 bg-muted/30"}`}>
                    <div className="flex items-start gap-2">
                      <input type="checkbox" checked={r.checked} onChange={(e) => patch(i, { checked: e.target.checked })} className="mt-1 size-4" aria-label={t("wsInvoiceTake")} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{r.name || "—"}</p>
                        {!r.isGoods && <p className="text-xs text-muted-foreground">{t("wsInvoiceNonGoods")}</p>}
                      </div>
                    </div>
                    {r.checked && (
                      <>
                        <div className="flex gap-1 rounded-full bg-muted p-1 text-xs">
                          <button type="button" aria-pressed={r.mode === "new"} onClick={() => patch(i, { mode: "new" })} className={`flex-1 rounded-full px-3 py-1.5 ${r.mode === "new" ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}>
                            {t("wsInvoiceNew")}
                          </button>
                          <button type="button" aria-pressed={r.mode === "existing"} onClick={() => patch(i, { mode: "existing" })} className={`flex-1 rounded-full px-3 py-1.5 ${r.mode === "existing" ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}>
                            {t("wsInvoiceExisting")}
                          </button>
                        </div>
                        {r.mode === "existing" ? (
                          <div className="space-y-1">
                            <Combobox options={itemOptions} value={r.itemId} onChange={(id) => patch(i, { itemId: id })} placeholder={t("repairStockSearch")} />
                            {r.suggestionId && !r.itemId && (
                              <button type="button" onClick={() => patch(i, { itemId: r.suggestionId! })} className="text-xs text-accent">
                                {tf("wsInvoiceSuggest", { name: itemById.get(r.suggestionId)?.name ?? "" })}
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <input value={r.name} onChange={(e) => patch(i, { name: e.target.value })} maxLength={200} placeholder={t("partName")} className={field} />
                            <div className="grid grid-cols-2 gap-2">
                              <select value={r.category} onChange={(e) => patch(i, { category: e.target.value as WorkshopItemCategory })} className={field}>
                                {WORKSHOP_ITEM_CATEGORIES.map((c) => (
                                  <option key={c} value={c}>
                                    {t(WS_CATEGORY_KEY[c])}
                                  </option>
                                ))}
                              </select>
                              <input value={r.partNumber} onChange={(e) => patch(i, { partNumber: e.target.value })} maxLength={120} placeholder={t("partNumber")} className={field} />
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                          <label className={label}>
                            {t("wsMoveQuantity")}
                            <input type="number" min="0" step="0.01" inputMode="decimal" value={r.quantity} onChange={(e) => patch(i, { quantity: e.target.value })} className={field} />
                          </label>
                          <label className={label}>
                            {t("wsInvoiceUnitPriceNet")}
                            <input type="number" min="0" step="0.01" inputMode="decimal" value={r.unitPrice} onChange={(e) => patch(i, { unitPrice: e.target.value })} className={field} />
                          </label>
                          <select value={r.unit} onChange={(e) => patch(i, { unit: e.target.value as WorkshopItemUnit })} disabled={r.mode === "existing"} className={`${field} w-20`}>
                            {(["pcs", "set", "liter"] as WorkshopItemUnit[]).map((u) => (
                              <option key={u} value={u}>
                                {t(WS_UNIT_KEY[u])}
                              </option>
                            ))}
                          </select>
                        </div>
                        {net != null && (
                          <p className="text-xs tabular-nums text-muted-foreground">
                            {tf("wsLineTotal", { qty: `${r.quantity} ${t(WS_UNIT_KEY[r.unit])}`, price: num(Number(r.unitPrice)), sum: num(net) })}
                            {gross != null && ` · ${t("wsInvoiceGross")} ${num(gross)} €`}
                          </p>
                        )}
                        {r.unitMismatch && <p className="text-xs text-warning">{t("wsInvoiceUnitMismatch")}</p>}
                        {conflict && <p className="text-xs text-warning">{t("wsInvoiceUnitConflict")}</p>}
                        {errors[i] && <p className="text-xs text-danger">{errors[i]}</p>}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 space-y-2 border-t border-border pt-3">
              {error && <p className="text-sm text-danger">{error}</p>}
              <p className="text-xs text-muted-foreground">
                {tf("wsInvoiceFooter", { checked: checkedCount, bad: badCount })}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={close} disabled={pending} className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50">
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  onClick={book}
                  disabled={pending || !canBook}
                  aria-busy={pending || undefined}
                  className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
                >
                  {pending && <Spinner />}
                  {t("wsInvoiceBook")}
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </FormSheet>
  );
}
