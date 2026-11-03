// Шаг 1 экрана месяца — счета Hoyer (спек 2026-10-11, § 3.5 и § 4.3). Две половины месяца:
// номер и дата счёта, сумма, «сходится» или «расходится на X €» с версиями причины
// (`explainDiff`). Чинят здесь же: загрузить файл, принять расхождение или отметить, что
// счёта не будет, — и отменить это решение.
//
// «Сходится» решает сервер (`halfMatches`, одно правило на экран и на закрытие); сюда
// приходит готовое состояние половины. Принятие привязано к снимку расхождения: изменилась
// сумма — оно гаснет, и карточка говорит об этом прямо, а не молча возвращает кнопку.
//
// Ручной итог счёта: у половины БЕЗ загруженного счёта сумму можно внести, исправить и убрать
// руками (`InvoiceForm` → `saveInvoice` / `clearInvoice`). Итог из документа руками не правят —
// у него свой откат в «Файлах Hoyer», и формы у такой половины нет.
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { DIFF_CAUSE_KEY, type DiffCause } from "@/lib/fuel-audit/explain-diff";
import { acceptHalf, unacceptHalf } from "@/lib/actions/fuel-month";
import { buttonClasses } from "@/components/ui/button";
import { InvoiceForm } from "@/components/fuel-audit/invoice-form";
import type { InvoiceRow } from "@/lib/fuel-audit/query";
import { ReasonAction } from "./reason-dialog";
import { StepNote, StepShell } from "./step-shell";

export type HalfView = {
  half: 1 | 2;
  from: string;
  to: string;
  hasInvoice: boolean;
  /** Номера счетов половины (их может быть несколько); у ручного итога — пусто. */
  invoiceNos: string[];
  invoiceDate: string | null;
  /** Итог счёта нетто; null — счёта нет. */
  netTotal: number | null;
  /** Заправок половины и их нетто по нашим строкам. */
  rows: number;
  netOurs: number;
  matches: boolean;
  netDiff: number | null;
  causes: DiffCause[];
  /** Половина — единица счётчика: счёта нет или он расходится, и действующего принятия нет. */
  open: boolean;
  /**
   * Ручной итог этой половины: провайдер и уже внесённая строка (null — ещё не вносили).
   * null — у половины есть итог из загруженного счёта: руками его не правят.
   */
  manual: { provider: string; invoice: InvoiceRow | null } | null;
  /** Последнее принятие по журналу (действует оно или уже погасло — решает `open`). */
  accepted: { reason: string; who: string; at: string; noInvoice: boolean } | null;
};

export function StepInvoices({
  n,
  month,
  halves,
  left,
  locale,
  tz,
  canMark,
  canUpload,
  canInvoice,
  canAddInvoice,
  plain = false,
  note,
}: {
  n: number;
  month: string;
  halves: [HalfView, HalfView];
  left: number;
  locale: Locale;
  tz: string;
  /** Принять расхождение, «счёта не будет» и их отмена: право записи и месяц не закрыт. */
  canMark: boolean;
  /** Ссылка «Загрузить файл»: право записи. */
  canUpload: boolean;
  /** Ручной итог счёта (внести, исправить, убрать): право записи, месяц в аудите и не закрыт. */
  canInvoice: boolean;
  /**
   * «Дополнительный счёт» у половины, по которой счёт из файла уже есть и всё сошлось:
   * за половину приходит и второй документ (176), он добавляется к итогу. Право записи,
   * месяц не закрыт. У принятого расхождения кнопка тоже есть: третий счёт как раз и
   * объясняет «не хватает строк», а принятие после него погаснет само. У половины в
   * счётчике вместо неё «Загрузить файл». У ручного итога кнопки нет: файл с ним не
   * складывается, а спорит.
   */
  canAddInvoice: boolean;
  /** Месяц до начала аудита: строка шага без «к решению». */
  plain?: boolean;
  /** Почему кнопок нет — одной строкой; null — кнопки есть. */
  note: string | null;
}) {
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const money = (v: number) => formatNumber(v, locale, 2);
  const withInvoice = halves.filter((h) => h.hasInvoice).length;
  const line = plain
    ? tFormat(locale, "fuelStep1Plain", { n: String(withInvoice) })
    : left === 0
      ? halves.every((h) => h.hasInvoice && h.matches)
        ? tFormat(locale, "fuelStep1Done", { n: String(withInvoice) })
        : tFormat(locale, "fuelStep1DoneAccepted", { n: String(withInvoice) })
      : tFormat(locale, "fuelStep1Left", { n: String(left) });

  return (
    <StepShell n={n} title={t(locale, "fuelStep1Title")} line={line} left={left} plain={plain}>
      {note && <StepNote>{note}</StepNote>}
      <ul className="space-y-3">
        {halves.map((h) => {
          // Принятие действует, пока половина не вернулась в счётчик.
          const held = h.accepted !== null && !h.open && (!h.hasInvoice || !h.matches);
          const lapsed = h.accepted !== null && h.open;
          const addInvoice = canAddInvoice && !h.open && h.hasInvoice && h.invoiceNos.length > 0;
          return (
            <li key={h.half} className="rounded-xl border border-border p-3">
              <p className="text-sm font-semibold tabular-nums">
                {day(h.from)} – {day(h.to)}
              </p>

              {h.hasInvoice ? (
                <p className="mt-0.5 text-xs leading-snug tabular-nums text-muted-foreground">
                  {h.invoiceNos.length > 0
                    ? tFormat(locale, "fuelStep1InvoiceNo", { no: h.invoiceNos.join(", ") })
                    : t(locale, "fuelStep1InvoiceManual")}
                  {h.invoiceDate && ` · ${day(h.invoiceDate)}`}
                  {h.netTotal !== null && ` · ${tFormat(locale, "auditAmountNet", { amount: money(h.netTotal) })}`}
                </p>
              ) : (
                <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{t(locale, "fuelStep1NoInvoice")}</p>
              )}
              <p className="mt-0.5 text-xs leading-snug tabular-nums text-muted-foreground">
                {tFormat(locale, "fuelStep1Ours", { n: String(h.rows), amount: money(h.netOurs) })}
              </p>

              {h.hasInvoice && h.matches && <p className="mt-1.5 text-sm font-medium text-success">{t(locale, "fuelStep1Matches")} ✓</p>}
              {h.hasInvoice && !h.matches && (
                <>
                  <p className={`mt-1.5 text-sm font-medium tabular-nums ${held || plain ? "text-muted-foreground" : "text-danger"}`}>
                    {h.netDiff !== null && h.netDiff !== 0
                      ? tFormat(locale, "fuelStep1Differs", { amount: money(Math.abs(h.netDiff)) })
                      : t(locale, "fuelStep1DiffersPlain")}
                  </p>
                  {h.causes.length > 0 && (
                    <details className="mt-1">
                      <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs font-medium text-accent">
                        {t(locale, "fuelStep1Why")}
                      </summary>
                      <ul className="mt-1 space-y-1 text-xs leading-snug tabular-nums text-muted-foreground">
                        {h.causes.map((c) => (
                          <li key={c.code}>
                            {tFormat(
                              locale,
                              DIFF_CAUSE_KEY[c.code],
                              Object.fromEntries(
                                Object.entries(c.values).map(([k, v]) => [k, typeof v === "number" ? formatNumber(v, locale, 2) : v]),
                              ),
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}

              {held && h.accepted && (
                <p className="mt-1.5 rounded-xl bg-muted/60 px-2.5 py-1.5 text-xs leading-snug">
                  <span className="font-medium">{t(locale, h.accepted.noInvoice ? "fuelStep1NoInvoiceMarked" : "fuelStep1Accepted")}</span>
                  {h.accepted.reason && <span className="break-words"> — {h.accepted.reason}</span>}
                  <span className="block tabular-nums text-muted-foreground">
                    {tFormat(locale, "fuelVerdictSigned", { who: h.accepted.who, date: formatDateTime(h.accepted.at, tz, locale) })}
                  </span>
                </p>
              )}
              {lapsed && <p className="mt-1.5 text-xs leading-snug text-warning">{t(locale, "fuelStep1AcceptLapsed")}</p>}

              {((canUpload || canMark) && (h.open || held) || addInvoice) && (
                <div className="mt-2 flex flex-wrap items-start gap-2">
                  {h.open && canUpload && (
                    <Link href="/fuel/transactions/import" className={buttonClasses("secondary", "px-3 text-xs")}>
                      {t(locale, "fuelMenuUpload")}
                    </Link>
                  )}
                  {addInvoice && (
                    <Link href="/fuel/transactions/import" className={buttonClasses("secondary", "px-3 text-xs")}>
                      {t(locale, "fuelStep1AddInvoice")}
                    </Link>
                  )}
                  {h.open && canMark && (
                    <ReasonAction
                      label={t(locale, h.hasInvoice ? "fuelStep1Accept" : "fuelStep1NoInvoiceBtn")}
                      hint={t(locale, h.hasInvoice ? "fuelStep1AcceptHint" : "fuelStep1NoInvoiceHint")}
                      action={acceptHalf.bind(null, month, h.half)}
                    />
                  )}
                  {held && canMark && (
                    <ReasonAction
                      label={t(locale, "fuelStep1Unaccept")}
                      withReason={false}
                      variant="ghost"
                      className="px-3 text-xs text-muted-foreground"
                      action={unacceptHalf.bind(null, month, h.half)}
                    />
                  )}
                </div>
              )}
              {canInvoice && h.manual && (
                <details className="mt-2">
                  <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs font-medium text-accent">
                    {t(locale, h.manual.invoice ? "fuelStep1ManualEdit" : "fuelStep1ManualEnter")}
                  </summary>
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">{t(locale, "fuelStep1ManualHint")}</p>
                  {/* Период в ключе: форма не должна донести суммы одной половины в другую. */}
                  <InvoiceForm
                    key={`${h.manual.provider}|${h.from}|${h.to}`}
                    provider={h.manual.provider}
                    periodFrom={h.from}
                    periodTo={h.to}
                    invoice={h.manual.invoice}
                  />
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </StepShell>
  );
}
