// Закупки мастерской (252): история приходов склада фирмы — что, когда, у кого и почём
// купили, сводка по поставщикам и изменение цены к предыдущей закупке позиции. Отдельной
// таблицы нет: это журнал склада, отобранный правилом из `src/lib/workshop/purchases.ts`.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canWrite, getSessionContext, hasAiAccess, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { getPurchases, type PurchaseRow } from "@/lib/workshop/query";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import {
  lineTotal,
  priceDeltas,
  purchaseTotals,
  supplierKey,
  supplierSuggestions,
  supplierSummary,
  type FlowMove,
} from "@/lib/workshop/purchases";
import { formatQty } from "@/lib/workshop/repair-ui";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import { aiOrgConfigured } from "@/lib/ai/client";
import { PurchaseForm } from "@/components/workshop/purchase-form";
import { PurchaseMenu } from "@/components/workshop/purchase-menu";
import { DeletePurchaseForm } from "@/components/workshop/delete-purchase-form";
import { RestorePurchaseButton } from "@/components/workshop/restore-purchase-button";
import { InvoiceLink } from "@/components/workshop/invoice-link";
import { lotTakenSummary } from "@/lib/workshop/lots";

type Param = string | string[] | undefined;
type SP = { year?: Param; supplier?: Param; q?: Param; add?: Param; item?: Param; edit?: Param; delete?: Param };

/** Параметр адреса — одна строка: повтор (`?q=a&q=b`) Next отдаёт массивом, и `.trim()` на нём падал бы. */
const one = (v: Param): string | undefined => (typeof v === "string" ? v : undefined);

const flow = (r: PurchaseRow): FlowMove => ({
  id: r.id,
  item_id: r.itemId,
  kind: "in",
  quantity: r.quantity,
  unit_price: r.unitPrice,
  occurred_on: r.occurredOn,
  created_at: r.createdAt,
  repair_part_id: null,
  supplier: r.supplier,
  is_adjustment: r.isAdjustment,
  reverses_id: null,
});

function href(p: { year?: number; supplier?: string; q?: string; add?: boolean; item?: string; edit?: string; delete?: string }): string {
  const sp = new URLSearchParams();
  if (p.year) sp.set("year", String(p.year));
  if (p.supplier !== undefined) sp.set("supplier", p.supplier);
  if (p.q) sp.set("q", p.q);
  if (p.add) sp.set("add", "1");
  if (p.item) sp.set("item", p.item);
  if (p.edit) sp.set("edit", p.edit);
  if (p.delete) sp.set("delete", p.delete);
  const s = sp.toString();
  return s ? `/workshop/purchases?${s}` : "/workshop/purchases";
}

export default async function WorkshopPurchasesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  // Право, адрес и журнал — одной волной; без права RLS отдаст пусто, решение ниже уведёт.
  // Адрес — первым: от него зависит, читать ли ссылки «движение → ремонт» (три лишних чтения
  // только для ?edit= / ?delete=); право и журнал — одной волной.
  const rawSp = await searchParams;
  const [rights, data, aiKey] = await Promise.all([
    workshopPageRights(session),
    getPurchases(workshopCompanyId(session), { refs: Boolean(one(rawSp.edit) || one(rawSp.delete)) }),
    // «Из счёта» — только с правом ИИ и ключом фирмы (как в жалобах); запрос в той же волне.
    hasAiAccess(session) ? aiOrgConfigured(session.organization.id) : Promise.resolve(false),
  ]);
  const sp = {
    year: one(rawSp.year),
    supplier: one(rawSp.supplier),
    q: one(rawSp.q),
    add: one(rawSp.add),
    item: one(rawSp.item),
    edit: one(rawSp.edit),
    delete: one(rawSp.delete),
  };
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const canEdit = rights.edit;
  const readOnly = !canWrite(session);

  // Закупки — приходы без ремонта, не «остаток / корректировка». Отменённые как ошибка
  // остаются в списке зачёркнутыми, но в суммы, сводку и сравнение цен не входят.
  const purchases = data.rows.filter((r) => !r.isAdjustment);
  const valid = purchases.filter((r) => !r.reversed);
  const deltas = priceDeltas(valid.map(flow));

  const currentYear = Number(today.slice(0, 4));
  // Годы — по действующим закупкам: отменённая как ошибка («2016» вместо «2026») не должна
  // навсегда оставлять свою фишку года.
  const years = [...new Set(valid.map((r) => Number(r.occurredOn.slice(0, 4))))].sort((a, b) => b - a);
  // В январе текущий год пуст — открываем последний год с закупками, а не «закупок нет».
  const asked = Number(sp.year);
  const year = years.includes(asked) || asked === currentYear ? asked : years.includes(currentYear) ? currentYear : (years[0] ?? currentYear);
  const yearChips = [...new Set([currentYear, ...years])].sort((a, b) => b - a);

  const inYear = (r: PurchaseRow) => r.occurredOn.startsWith(`${year}-`);
  const yearValid = valid.filter(inYear);
  const totals = purchaseTotals(yearValid.map(flow));
  const suppliers = supplierSummary(yearValid.map(flow));

  const supplierParam = sp.supplier;
  const supplierFilter = supplierParam !== undefined && suppliers.some((s) => s.key === supplierParam) ? supplierParam : undefined;
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const listAll = purchases
    .filter(inYear)
    .filter((r) => supplierFilter === undefined || supplierKey(r.supplier) === supplierFilter)
    .filter((r) => !q || `${r.itemName} ${r.partNumber}`.toLowerCase().includes(q));
  // Удалённые (280, решение владельца) — внизу свёрнутым блоком с «Восстановить».
  const list = listAll.filter((r) => !r.reversed);
  const deleted = listAll.filter((r) => r.reversed);
  const filtered = supplierFilter !== undefined || Boolean(q);

  const activeItems = data.items.filter((i) => !i.archived_at);
  const lastSupplierOf = (itemId: string) => valid.find((r) => r.itemId === itemId && r.supplier)?.supplier ?? "";
  const unitLabel = (r: PurchaseRow) => t(locale, WS_UNIT_KEY[r.unit]);
  const money = (n: number) => `${formatNumber(n, locale, 2)} €`;
  // «⋯» → «Изменить» / «Удалить» (279): форму и подтверждение рисует страница по адресу.
  // Из закупки уже списывали — предупреждение с ремонтами ДО подтверждения.
  const editTarget = canEdit && !readOnly && sp.edit ? purchases.find((r) => r.id === sp.edit && !r.reversed) : undefined;
  const deleteId = canEdit && !readOnly ? sp.delete : undefined;
  const repairLabel = (r: { vehicleLabel: string | null; occurredOn: string }) =>
    `${r.vehicleLabel ?? t(locale, "wsMoveToRepair")} (${formatDate(r.occurredOn, tz, locale)})`;
  const takenOf = (r: PurchaseRow) => {
    const s = lotTakenSummary(r.id, data.takes, data.partByMovement);
    return s.quantity > 0 ? s : null;
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="page-title">{t(locale, "wsPurchases")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "wsPurchasesSubtitle")}</p>
        </div>
        {/* Склад пуст — закупать нечего: кнопка сразу ведёт заводить позицию, а не на
            промежуточный экран «сначала заведи позицию» (12.10: лишний переход). */}
        {canEdit && sp.add !== "1" && (
          <Link
            href={activeItems.length === 0 ? "/workshop/stock?add=1" : href({ year, add: true })}
            prefetch={false}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground"
          >
            ＋ {t(locale, activeItems.length === 0 ? "wsAddItem" : "wsPurchaseAdd")}
          </Link>
        )}
      </div>

      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}

      {editTarget && (
        <PurchaseForm
          sheet
          items={[]}
          orgToday={today}
          suppliers={supplierSuggestions(valid.map(flow))}
          closeHref={href({ year, supplier: supplierFilter, q })}
          edit={{
            movementId: editTarget.id,
            itemName: editTarget.itemName,
            unit: editTarget.unit,
            quantity: editTarget.quantity,
            unitPrice: editTarget.unitPrice,
            occurredOn: editTarget.occurredOn,
            supplier: editTarget.supplier,
            isAdjustment: editTarget.isAdjustment,
            note: editTarget.note,
            takenQty: takenOf(editTarget)?.quantity ?? 0,
            takenRepairs: (takenOf(editTarget)?.repairs ?? []).map(repairLabel),
          }}
        />
      )}

      {canEdit && sp.add === "1" && !editTarget && (
        <PurchaseForm
          sheet
          items={activeItems.map((i) => ({
            id: i.id,
            name: i.name,
            partNumber: i.part_number,
            unit: i.unit,
            lastSupplier: lastSupplierOf(i.id),
          }))}
          initialItemId={sp.item}
          orgToday={today}
          suppliers={supplierSuggestions(valid.map(flow))}
          closeHref={href({ year })}
          companyId={workshopCompanyId(session)}
          aiInvoice={aiKey}
        />
      )}

      {purchases.length === 0 ? (
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm text-muted-foreground">{t(locale, "wsPurchasesEmpty")}</p>
          {canEdit && (
            <p className="text-xs text-muted-foreground">
              {t(locale, activeItems.length === 0 ? "wsPurchaseNoItems" : "wsPurchasesEmptyHint")}
            </p>
          )}
        </div>
      ) : (
        <>
          {yearChips.length > 1 && (
            <nav aria-label={t(locale, "wsPurchasesYear")} className="flex flex-wrap gap-1.5">
              {yearChips.map((y) => (
                <Link
                  key={y}
                  href={href({ year: y })}
                  prefetch={false}
                  aria-current={y === year ? "page" : undefined}
                  className={`inline-flex min-h-9 items-center rounded-full px-3 text-sm ${
                    y === year ? "bg-accent font-semibold text-accent-foreground" : "border border-border text-muted-foreground"
                  }`}
                >
                  {y}
                </Link>
              ))}
            </nav>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-card p-3 shadow-sm">
              <p className="text-xs text-muted-foreground">{tFormat(locale, "wsPurchasesYearTotal", { year })}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {formatNumber(totals.total, locale, 0)} <span className="text-base font-normal">€</span>
              </p>
            </div>
            <div className="rounded-2xl bg-card p-3 shadow-sm">
              <p className="text-xs text-muted-foreground">{t(locale, "wsPurchasesCount")}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{totals.count}</p>
            </div>
          </div>
          <p className="px-1 text-xs text-muted-foreground">
            {totals.unpriced > 0 && `${tFormat(locale, "wsPurchasesUnpriced", { n: totals.unpriced })} `}
            {t(locale, "wsPurchasesStockOnly")}
          </p>

          {suppliers.length > 0 && (
            <details className="group overflow-hidden rounded-2xl bg-card shadow-sm" open={supplierFilter !== undefined}>
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
                {t(locale, "wsSuppliers")} · {suppliers.length}
                <span className="ml-auto text-xs text-muted-foreground transition group-open:rotate-90">›</span>
              </summary>
              <ul className="divide-y divide-border px-4 pb-2">
                {suppliers.map((s) => {
                  const active = supplierFilter === s.key;
                  return (
                    <li key={s.key || "none"}>
                      <Link
                        href={active ? href({ year, q }) : href({ year, supplier: s.key, q })}
                        prefetch={false}
                        aria-current={active ? "true" : undefined}
                        className={`flex min-h-11 items-center justify-between gap-3 py-2 text-sm ${active ? "font-semibold text-accent" : ""}`}
                      >
                        <span className="min-w-0 flex-1 truncate">{s.name || t(locale, "wsSupplierNone")}</span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {s.count} · {money(s.total)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          <form action="/workshop/purchases" className="flex gap-2">
            <input type="hidden" name="year" value={year} />
            {supplierFilter !== undefined && <input type="hidden" name="supplier" value={supplierFilter} />}
            <input
              type="search"
              name="q"
              defaultValue={sp.q ?? ""}
              placeholder={t(locale, "repairStockSearch")}
              aria-label={t(locale, "repairStockSearch")}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
            />
            <button type="submit" className="min-h-11 shrink-0 rounded-xl border border-border bg-card px-4 text-sm font-medium">
              {t(locale, "wsFind")}
            </button>
          </form>

          {list.length === 0 && deleted.length === 0 ? (
            <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
              <p className="text-sm text-muted-foreground">
                {filtered ? t(locale, "nothingFound") : tFormat(locale, "wsPurchasesEmptyYear", { year })}
              </p>
              {filtered && (
                <Link href={href({ year })} prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-accent">
                  {t(locale, "repairFilterReset")}
                </Link>
              )}
            </div>
          ) : (
            <ul className="space-y-2">
              {list.map((r) => row(r))}
            </ul>
          )}

          {deleted.length > 0 && (
            <details className="group overflow-hidden rounded-2xl bg-card shadow-sm">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                {t(locale, "wsDeletedPurchases")} · {deleted.length}
                <span className="ml-auto text-xs transition group-open:rotate-90">›</span>
              </summary>
              <ul className="space-y-2 px-4 pb-4">{deleted.map((r) => row(r))}</ul>
            </details>
          )}
        </>
      )}
    </div>
  );

  function row(r: PurchaseRow) {
    {
      {
                const sum = lineTotal(flow(r));
                const delta = r.reversed ? undefined : deltas.get(r.id);
                const qty = `${formatQty(r.quantity, locale)} ${unitLabel(r)}`;
                return (
                  <li key={r.id} className={`rounded-2xl bg-card p-4 shadow-sm ${r.reversed ? "opacity-70" : ""}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          href={`/workshop/stock/${r.itemId}`}
                          prefetch={false}
                          className={`block truncate text-sm font-semibold ${r.reversed ? "line-through" : ""}`}
                        >
                          {r.itemName || "—"}
                          {r.partNumber && <span className="font-normal text-muted-foreground"> · {r.partNumber}</span>}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {formatDate(r.occurredOn, tz, locale)}
                          {` · ${r.supplier || t(locale, "wsSupplierNone")}`}
                          {r.authorName ? ` · ${r.authorName}` : ""}
                          {r.restoredOn && ` · ${tFormat(locale, "wsRestoredInfo", { date: formatDate(r.restoredOn, tz, locale) })}`}
                          {!r.reversed && r.usage !== "untouched" && (
                            <>
                              {" · "}
                              {r.usage === "exhausted"
                                ? t(locale, "wsLotAllUsed")
                                : tFormat(locale, "wsLotLeft", { left: formatQty(r.remaining, locale), total: formatQty(r.quantity, locale) })}
                            </>
                          )}
                        </p>
                        {r.note && <p className="mt-0.5 truncate text-xs text-muted-foreground/80">{r.note}</p>}
                        {r.invoiceFileId && <InvoiceLink fileId={r.invoiceFileId} />}
                        {r.reversed && (
                          <p className="mt-1 text-xs text-danger">
                            {tFormat(locale, "wsReversedInfo", {
                              date: formatDate(r.reversed.occurredOn, tz, locale),
                              reason: r.reversed.reason,
                            })}
                            {r.reversed.authorName ? ` · ${r.reversed.authorName}` : ""}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-start gap-1">
                      <div className="text-right">
                        <p className={`text-sm font-semibold tabular-nums ${r.reversed ? "line-through" : ""}`}>
                          {sum == null ? t(locale, "wsPriceNotSet") : money(sum)}
                        </p>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          {qty}
                          {r.unitPrice != null && ` × ${formatNumber(r.unitPrice, locale, 2)} €`}
                        </p>
                        {delta && (
                          <p className={`text-xs tabular-nums ${delta.abs > 0 ? "text-danger" : "text-success"}`}>
                            {delta.abs > 0 ? "+" : "−"}
                            {formatNumber(Math.abs(delta.abs), locale, 2)} €
                            {delta.pct != null && Math.abs(delta.pct) >= 1 && ` (${delta.pct > 0 ? "+" : "−"}${formatNumber(Math.abs(delta.pct), locale, 0)} %)`}
                          </p>
                        )}
                      </div>
                      {canEdit && !r.reversed && !readOnly && (
                        <PurchaseMenu
                          editHref={href({ year, supplier: supplierFilter, q, edit: r.id })}
                          deleteHref={href({ year, supplier: supplierFilter, q, delete: r.id })}
                        />
                      )}
                      </div>
                    </div>
                    {r.reversed && canEdit && !readOnly && (
                      <div className="mt-2 flex justify-end">
                        <RestorePurchaseButton movementId={r.id} />
                      </div>
                    )}
                    {deleteId === r.id && !r.reversed && canEdit && (
                      <DeletePurchaseForm
                        movementId={r.id}
                        quantityLabel={qty}
                        taken={(() => {
                          const tk = takenOf(r);
                          return tk
                            ? {
                                quantity: `${formatQty(tk.quantity, locale)} ${unitLabel(r)}`,
                                repairs: tk.repairs.map((x) => ({ href: `/workshop/repairs/${x.repairId}`, label: repairLabel(x) })),
                              }
                            : null;
                        })()}
                        closeHref={href({ year, supplier: supplierFilter, q })}
                      />
                    )}
                  </li>
                );
      }
    }
  }
}
