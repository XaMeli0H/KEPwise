// Экран «Выписки» (спек § 7, экран 6): что загружено и как это откатить.
//
// Журнал открыт и на чтение (`fuel: view`): «откуда взялись эти заправки» — вопрос не
// только того, кто грузит файлы. Откат — право записи и 30 дней (функция
// `delete_fuel_statement`), поэтому кнопка есть только у права правки, а по сроку она
// выключена с причиной, а не пропадает молча.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { withinDays, withinInvoiceRollback } from "@/lib/fuel-audit/period";
import { getStatements } from "@/lib/fuel-audit/query";
import { StatementList } from "@/components/fuel-audit/statement-list";

/** Столько живёт откат выписки — то же число, что в функции 151. У счёта окно другое
 *  (конец следующего квартала, функция 168), его считает `withinInvoiceRollback`. */
const DELETE_DAYS = 30;

export default async function FuelStatementsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "fuel");
  const { rows, uploaders } = await getStatements(session.organization.id);

  // Срок отката считаем от момента загрузки, а не от календарного дня: у функции 151
  // граница — `uploaded_at < now() - 30 days`, и экран обещает ровно то, что она сделает.
  // У счёта граница календарная — конец квартала, следующего за кварталом загрузки (168).
  const view = rows.map((s) => ({
    id: s.id,
    file_name: s.file_name,
    period_from: s.period_from,
    period_to: s.period_to,
    rows_total: s.rows_total,
    rows_new: s.rows_new,
    rows_known: s.rows_known,
    uploaded_at: s.uploaded_at,
    hasArchive: !!s.archive_path,
    uploaderName: uploaders.get(s.uploaded_by) ?? "",
    // Окно отката считаем по виду документа: выписка — 30 дней от загрузки, счёт —
    // конец следующего квартала. Экран обещает ровно то, что сделает база; общее
    // «30 дней» гасило бы кнопку у счёта, который откатить ещё можно.
    canDelete: s.source_kind === "invoice_pdf"
      ? withinInvoiceRollback(s.uploaded_at)
      : withinDays(s.uploaded_at, DELETE_DAYS),
    sourceKind: s.source_kind,
    invoiceNo: s.invoice_no,
  }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "fuelStatementsTitle")}</h1>
        {canEdit && (
          <Link
            href="/fuel/transactions/import"
            className="inline-flex min-h-11 items-center rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
          >
            {t(locale, "fuelStatementUpload")}
          </Link>
        )}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/fuel/transactions" className="font-medium text-accent underline">
          {t(locale, "fuelTransactionsTitle")}
        </Link>
        <Link href="/fuel/prices" className="font-medium text-accent underline">
          {t(locale, "fuelPricesTitle")}
        </Link>
      </div>

      {/* Подсказка про 30 дней — про ВЫПИСКУ: у счёта окно другое, и своё обещание он
          несёт у своей кнопки. Показываем её только когда выписки в журнале есть. */}
      {canEdit && view.some((s) => s.sourceKind !== "invoice_pdf") && (
        <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelStatementDeleteHint")}</p>
      )}
      {/* Список рисуется всегда, даже пустой: он же держит пустое состояние, и сообщение
          «удалено строк: N» остаётся на экране после удаления последней выписки. */}
      <StatementList
        rows={view}
        tz={tz}
        canEdit={canEdit}
        empty={t(locale, "fuelStatementNoneYet")}
        uploadHref={canEdit ? "/fuel/transactions/import" : null}
        uploadLabel={t(locale, "fuelStatementUpload")}
      />
    </div>
  );
}
