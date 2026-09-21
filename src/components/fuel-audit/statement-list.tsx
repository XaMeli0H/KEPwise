"use client";

// Журнал загруженных документов и откат (спек § 7, экран 6).
//
// Строка отвечает на три вопроса сразу: какой файл, за какой период и что он принёс —
// новых строк и знакомых. Знакомые остаются у своей первой выписки, поэтому удаление
// этой выписки их не тронет; так и написано рядом с кнопкой, а не только в подтверждении.
//
// В журнале лежат ДВА вида документов, и путать их нельзя: у счёта (`invoice_pdf`) свой
// откат (`rollbackInvoice` — он ещё и снимает подтверждение с чужих строк) и своё окно
// (до конца следующего квартала, а не 30 дней). Поэтому строка счёта подписана номером
// счёта, а кнопка у неё называет своё действие своим именем.
//
// Позже окна кнопка не исчезает молча: она выключена, и рядом стоит причина — иначе
// человек решит, что не хватает прав.
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { deleteStatement } from "@/lib/actions/fuel-statements";
import { rollbackInvoice } from "@/lib/actions/fuel-invoices";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import type { StatementSourceKind } from "@/lib/fuel-audit/source-kind";

export type StatementRowView = {
  id: string;
  file_name: string;
  period_from: string;
  period_to: string;
  rows_total: number;
  rows_new: number;
  rows_known: number;
  uploaded_at: string;
  /** Исходник в архиве: null у выписок, где загрузка файла не удалась, и после чистки 90 дней. */
  hasArchive: boolean;
  uploaderName: string;
  /** Право правки И документ внутри своего окна отката — иначе кнопка выключена с причиной.
   *  Окно считает страница: у выписки 30 дней, у счёта конец следующего квартала. */
  canDelete: boolean;
  /** Выписка или счёт: от этого зависят и действие кнопки, и её подпись, и срок. */
  sourceKind: StatementSourceKind;
  /** Номер счёта — только у счёта; у выписки его нет. */
  invoiceNo: string | null;
};

export function StatementList({
  rows,
  tz,
  canEdit,
  empty,
  uploadHref,
  uploadLabel,
}: {
  rows: StatementRowView[];
  /** Пояс организации: момент загрузки показываем в нём, а не в поясе браузера. */
  tz: string;
  canEdit: boolean;
  /** Пустое состояние живёт ЗДЕСЬ, а не на странице: иначе после удаления последней
   *  выписки страница подменяет список карточкой «выписок пока нет», компонент
   *  размонтируется — и число удалённых строк пропадает ровно в том случае, когда оно
   *  нужнее всего (поймано проверкой глазами 16.09). */
  empty: string;
  /** Куда ведёт единственное действие пустого состояния; null — у права только чтение. */
  uploadHref: string | null;
  uploadLabel: string;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, run] = useGuardedSubmit();
  const [confirming, setConfirming] = useState(false);
  // Синхронный замок: `disabled` и `confirming` применяются только на ре-рендере, поэтому
  // два клика в один тик открыли бы второе окно подтверждения, а первое обещание осталось
  // бы неразрешённым.
  const confirmingRef = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Сообщение живёт НАД списком, а не в строке: строка удалённой выписки исчезает вместе с
  // обновлением, и «удалено строк: 8» пропадало бы в тот же миг, не успев быть прочитанным.
  // Число удалённых строк — единственное, что человек может сверить с ожиданием, поэтому
  // оно обязано остаться на экране (см. `empty` выше — компонент не размонтируется).
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);

  const remove = async (row: StatementRowView) => {
    if (confirmingRef.current || pending) return;
    setMessage(null);
    // Подтверждение — ДО начала перехода: внутри перехода окно не появляется, а переход
    // ждёт из него ответа, и кнопка крутится вечно (поймано проверкой глазами 16.09).
    confirmingRef.current = true;
    setConfirming(true);
    const isInvoice = row.sourceKind === "invoice_pdf";
    let confirmed = false;
    try {
      // Счёт и выписка обещают разное: счёт ещё и снимает подтверждение с чужих строк.
      confirmed = await confirm(t(isInvoice ? "fuelInvoiceRollbackHint" : "fuelStatementDeleteHint"));
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
    if (!confirmed) return;
    setBusyId(row.id);
    run(async () => {
      try {
        const r = isInvoice ? await rollbackInvoice(row.id) : await deleteStatement(row.id);
        if (!r.ok) {
          // Выписку держат разобранные находки — человеку важно ЧИСЛО: оно говорит,
          // сколько разбора он потеряет, и объясняет, почему кнопка отказала. Общий
          // `tError` подстановку не делает, и «{n}» осталось бы в тексте.
          // `reviewed` есть только у отказа выписки — у счёта такого отказа нет
          // (разобранные находки его не держат, откат снимает подтверждения сам).
          const reviewed = "reviewed" in r ? (r.reviewed ?? 0) : 0;
          const code = r.error ?? "error";
          const text = code === "fuelStatementHasFindings"
            ? interpolate(t("fuelStatementHasFindings"), { n: reviewed })
            : tError(code);
          setMessage({ text: `${row.file_name}: ${text}`, warn: true });
          return;
        }
        setMessage({
          text: interpolate(t(isInvoice ? "fuelInvoiceRolledBack" : "fuelStatementDeleted"), { n: r.deleted ?? 0 }),
          warn: false,
        });
        router.refresh();
      } catch (e) {
        setMessage({ text: `${row.file_name}: ${tError(errorCode(e))}`, warn: true });
      } finally {
        setBusyId(null);
      }
    });
  };

  /** Период выписки — колонки `date` без часового пояса: пояс сдвинул бы дату на сутки. */
  const day = (iso: string) => formatDate(iso, null, locale);

  return (
    <>
      {message && (
        <p
          role={message.warn ? "alert" : "status"}
          className={`rounded-2xl p-3 text-sm ${message.warn ? "bg-danger/10 text-danger" : "bg-success/10 text-success"}`}
        >
          {message.text}
        </p>
      )}
      {rows.length === 0 ? (
        // Пусто — это вопрос «а что теперь делать»: одно действие рядом с объяснением.
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm text-muted-foreground">{empty}</p>
          {uploadHref && (
            <Link
              href={uploadHref}
              className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {uploadLabel}
            </Link>
          )}
        </div>
      ) : (
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.id} className="rounded-2xl bg-card p-3 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{row.file_name}</p>
                {/* Счёт подписан номером рядом с именем файла: имя файла из портала ни о
                    чём не говорит, а по номеру счёт ищут в бухгалтерии. */}
                {row.sourceKind === "invoice_pdf" && (
                  <p className="text-xs">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
                      {t("fuelInvoiceBadge")}
                    </span>
                    {/* Пробел настоящий, а не только отступ: в озвучке экранного диктора
                        «СчётD900001» слипается в одно слово. */}
                    {row.invoiceNo && <span className="ml-1.5 tabular-nums"> {row.invoiceNo}</span>}
                  </p>
                )}
                <p className="text-xs tabular-nums text-muted-foreground">
                  {day(row.period_from)} – {day(row.period_to)}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="tabular-nums">{formatDateTime(row.uploaded_at, tz, locale)}</span>
                  {row.uploaderName && ` · ${row.uploaderName}`}
                </p>
              </div>
              {canEdit && (
                <div className="shrink-0 text-right">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => remove(row)}
                    loading={pending && busyId === row.id}
                    disabled={!row.canDelete || pending || confirming}
                    className="border border-danger/40 bg-transparent! text-danger!"
                  >
                    {t(row.sourceKind === "invoice_pdf" ? "fuelInvoiceRollback" : "fuelStatementDelete")}
                  </Button>
                  {/* Причина отказа — своя у каждого вида: 30 дней у выписки, конец
                      следующего квартала у счёта. Общий текст обманул бы половину строк. */}
                  {!row.canDelete && (
                    <p className="mt-1 max-w-48 text-right text-[11px] leading-snug text-muted-foreground">
                      {t(row.sourceKind === "invoice_pdf" ? "fuelInvoiceTooOld" : "fuelStatementTooOld")}
                    </p>
                  )}
                </div>
              )}
            </div>

            <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-border pt-2">
              <div>
                <dt className="text-xs text-muted-foreground">{t("fuelStatementRowsTotal")}</dt>
                <dd className="text-sm font-medium tabular-nums">{row.rows_total}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("fuelStatementRowsNew")}</dt>
                <dd className="text-sm font-medium tabular-nums">{row.rows_new}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("fuelStatementRowsKnown")}</dt>
                <dd className="text-sm font-medium tabular-nums">{row.rows_known}</dd>
              </div>
            </dl>

            {!row.hasArchive && (
              <p className="mt-2 text-xs text-muted-foreground">
                <AppIcon name="warn" className="mr-1 inline size-3.5 -translate-y-px text-warning" />
                {t("fuelStatementArchiveMissing")}
              </p>
            )}
          </li>
        ))}
      </ul>
      )}
      {dialog}
    </>
  );
}
