"use client";

// Предпросмотр счёта Hoyer (PDF) и человеческий отказ, когда счёт не сошёлся.
//
// Счёт — не вторая выписка, поэтому и экран у него свой, а не «тот же с другими
// подписями». Разница, которую человек обязан увидеть до записи:
//   • у счёта есть номер и дата — по ним его ищут в бухгалтерии;
//   • период в документе и период, в который счёт ляжет у нас, — РАЗНЫЕ вещи.
//     Документ печатает «01.09–15.09», а находки и итоги стоят на календарной
//     половине месяца; показываем оба, иначе человек ищет счёт не в том периоде;
//   • знакомая строка не пропускается, а подтверждается: счёт дописывает ей свои
//     деньги. «Ноль новых строк» у счёта — нормальный исход, не пустая загрузка;
//   • у счёта есть свои итоги (нетто, НДС, брутто, сборы) — это то, с чем потом
//     сверяется наш период, и увидеть их надо ДО записи.
//
// Общие с выпиской блоки (незнакомые карты, короткие имена станций) берём из
// `preview-parts.tsx`, а не копируем: см. комментарий там.
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { invoiceHalfKey } from "@/lib/fuel-audit/period";
import type { PreviewInvoicePlan } from "@/lib/actions/fuel-invoices";
import type { VerifyIssue } from "@/lib/fuel-audit/providers";
import type { FuelProduct } from "@/types/database";
import { Checkbox } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";
import { CardsWithoutHolder, NewStations, Pair, UnknownCards, type PreviewCard } from "./preview-parts";

/**
 * Уровень шлагбаума → его имя словами. Цифра «3» человеку не говорит ничего, а
 * «перенос страницы» говорит, где смотреть в бумажном счёте. Уровни заданы в
 * `hoyer-invoice-verify.ts`: 1 строка, 2 блок карты, 3 перенос страницы,
 * 4 итоги документа, 5 НДС.
 *
 * У пятого уровня имя совпадает с подписью итога «Umsatzsteuer» — ключ один и
 * тот же намеренно: это одно и то же слово, и расходиться им незачем.
 */
const LEVEL_KEY: Record<VerifyIssue["level"], string> = {
  1: "fuelInvoiceLevelRow",
  2: "fuelInvoiceLevelCardBlock",
  3: "fuelInvoiceLevelCarry",
  4: "fuelInvoiceLevelDocTotal",
  5: "fuelInvoiceVat",
};

export type InvoiceAck = { overlap: boolean; conflict: boolean };

export function InvoicePreview({
  plan,
  tz,
  uid,
  shortNames,
  onShortName,
  cardHref,
  ack,
  onAck,
}: {
  plan: PreviewInvoicePlan;
  /** Пояс организации — даты документа показываем в нём, а не в поясе браузера. */
  tz: string;
  uid: string;
  shortNames: Record<string, string>;
  onShortName: (raw: string, value: string) => void;
  cardHref: (card: PreviewCard) => string;
  ack: InvoiceAck;
  onAck: (what: keyof InvoiceAck, value: boolean) => void;
}) {
  const { t, locale } = useI18n();

  // Дата из документа календарная («2026-09-15»). Полдень UTC — чтобы пояс фирмы не
  // сдвинул её на сутки: у даты без времени `new Date` берёт полночь UTC.
  const day = (iso: string) => (iso ? formatDate(`${iso}T12:00:00Z`, tz, locale) : "—");
  const money = (v: string) => `${formatNumber(Number(v) || 0, locale, 2)} €`;
  const halfKey = invoiceHalfKey(plan.periodFrom, plan.periodTo);
  const liters = Object.entries(plan.litersByProduct) as [FuelProduct, string][];

  return (
    <div className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      {/* Номер счёта — первое, что человек ищет глазами: по нему счёт живёт в бухгалтерии. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="truncate text-2xl font-semibold tabular-nums">{plan.invoiceNo || "—"}</p>
          <p className="text-xs text-muted-foreground">{t("fuelInvoiceNo")}</p>
        </div>
        <div className="text-right">
          <p className="text-sm tabular-nums">{day(plan.invoiceDate)}</p>
          <p className="text-xs text-muted-foreground">{t("fuelInvoiceDate")}</p>
        </div>
      </div>

      {/* Два периода рядом. Они РАЗНЫЕ, и это не ошибка: документ печатает свои даты,
          а находки и сверка стоят на календарной половине месяца. */}
      <dl className="space-y-1.5 border-t border-border pt-3 text-sm">
        <Pair label={t("fuelInvoiceDocPeriod")}>
          <span className="tabular-nums">
            {day(plan.docPeriodFrom)} – {day(plan.docPeriodTo)}
          </span>
        </Pair>
        <Pair label={t("fuelInvoiceFiledUnder")}>
          <span className="tabular-nums">
            {day(plan.periodFrom)} – {day(plan.periodTo)}
          </span>
          {halfKey && <span className="block text-xs text-muted-foreground">{t(halfKey)}</span>}
        </Pair>
      </dl>

      <dl className="space-y-1.5 border-t border-border pt-3 text-sm">
        <Pair label={t("fuelStatementRowsTotal")}>
          <span className="tabular-nums">{plan.rowsTotal}</span>
        </Pair>
        <Pair label={t("fuelStatementRowsNew")}>
          <span className="font-semibold tabular-nums">{plan.rowsNew}</span>
        </Pair>
        {/* Подтверждение — своя работа счёта, а не «пропущено»: знакомой строке
            дописываются деньги документа. Ноль новых строк при этом норма. */}
        <Pair label={t("fuelInvoiceRowsConfirm")}>
          <span className="tabular-nums">{plan.rowsConfirm}</span>
        </Pair>
      </dl>

      <dl className="space-y-1.5 border-t border-border pt-3 text-sm">
        <Pair label={t("fuelInvoiceNet")}>
          <span className="tabular-nums">{money(plan.totals.net)}</span>
        </Pair>
        <Pair label={t("fuelInvoiceVat")}>
          <span className="tabular-nums">{money(plan.totals.vat)}</span>
        </Pair>
        <Pair label={t("fuelInvoiceGross")}>
          <span className="font-semibold tabular-nums">{money(plan.totals.gross)}</span>
        </Pair>
        <Pair label={t("fuelInvoiceFees")}>
          <span className="tabular-nums">{money(plan.feeTotal)}</span>
        </Pair>
        {liters.length > 0 && (
          <Pair label={t("fuelTotalByProduct")}>
            {/* Продукты не смешиваем: дизель и AdBlue не складываются. */}
            <span className="flex flex-wrap justify-end gap-1">
              {liters.map(([product, value]) => (
                <span key={product} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                  {t(productLabelKey(product))}{" "}
                  <span className="tabular-nums">
                    {formatNumber(Number(value) || 0, locale, 1)} {t(productUnitKey(product))}
                  </span>
                </span>
              ))}
            </span>
          </Pair>
        )}
      </dl>

      {plan.checkNotes.length > 0 && <InvoiceCheckNotes notes={plan.checkNotes} />}

      <UnknownCards
        title={t("fuelStatementUnknownCards")}
        cards={plan.unknownCards}
        createLabel={t("fuelStatementCreateCard")}
        recheckHint={t("fuelStatementRecheckHint")}
        hrefOf={cardHref}
      />

      <CardsWithoutHolder title={t("fuelStatementCardsNoHolder")} cards={plan.cardsWithoutHolder} />

      <NewStations
        title={t("fuelStatementNewStations")}
        stations={plan.newStations}
        shortNames={shortNames}
        onChange={onShortName}
        placeholder={t("fuelStatementShortName")}
        uid={uid}
        note={t("fuelInvoiceStationFromDoc")}
      />

      {/* ── Два места, на которых взгляд обязан остановиться ────────────────────
          Оба про молчаливую порчу данных, поэтому и выглядят иначе, чем остальное:
          рамка, знак и галочка, которую человек ставит рукой. Без галочки кнопка
          не работает — решение остаётся за ним, а не за программой. */}
      {plan.overlapWarning && (
        // За период уже есть свой счёт, и этот — другой: суммы сложатся (176).
        // Прежний текст грозил задвоением расхода, а задвоения тут нет, и
        // человек отказывался грузить второй счёт, хотя он законный.
        <Warning
          title={
            plan.addsToInvoice
              ? t("fuelInvoiceAddsToExisting").replace("{no}", plan.existingInvoiceNo)
              : t("fuelInvoiceOverlapConfirm")
          }
        >
          <Checkbox
            label={t("fuelInvoiceAckOverlap")}
            checked={ack.overlap}
            onChange={(e) => onAck("overlap", e.target.checked)}
          />
        </Warning>
      )}

      {plan.invoiceConflict && (
        <Warning title={t("fuelInvoiceTotalsConflict")}>
          {/* Что именно перезапишется — цифрой, а не словом «сумма»: человек сверит
              её со счётом на столе и поймёт, кто из двух прав. */}
          <dl className="space-y-1 text-sm">
            <Pair label={t("fuelInvoiceExistingTotal")}>
              <span className="tabular-nums">
                {money(String(plan.invoiceConflict.net))}
                {plan.invoiceConflict.gross !== null && ` · ${money(String(plan.invoiceConflict.gross))}`}
              </span>
            </Pair>
          </dl>
          <Checkbox
            label={t("fuelInvoiceAckConflict")}
            checked={ack.conflict}
            onChange={(e) => onAck("conflict", e.target.checked)}
          />
        </Warning>
      )}
    </div>
  );
}

function Warning({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1 rounded-xl border border-warning/50 bg-warning/10 p-3">
      <p className="text-sm font-medium">
        <AppIcon name="warn" className="mr-1.5 inline size-4 -translate-y-px text-warning" />
        {title}
      </p>
      {children}
    </section>
  );
}

/**
 * Оговорки шлагбаума (05.10): печатные итоги Hoyer разошлись с пересчётом, но
 * строки и итоги карт целы — счёт грузится. Спокойный вид и без галочки: это не
 * решение, которое человек обязан принять, а справка, где посмотреть в бумаге.
 */
const NOTES_PER_LEVEL = 3;

/** Оговорки по уровню, в порядке уровней: первые три и сколько ещё. */
function groupNotes(notes: VerifyIssue[]) {
  const byLevel = new Map<VerifyIssue["level"], VerifyIssue[]>();
  for (const n of notes) byLevel.set(n.level, [...(byLevel.get(n.level) ?? []), n]);
  return [...byLevel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([level, list]) => ({ level, shown: list.slice(0, NOTES_PER_LEVEL), more: Math.max(0, list.length - NOTES_PER_LEVEL) }));
}

function InvoiceCheckNotes({ notes }: { notes: VerifyIssue[] }) {
  const { t } = useI18n();
  return (
    <section className="space-y-2 rounded-xl border border-border bg-muted/40 p-3">
      <p className="text-sm font-medium">
        <AppIcon name="help" className="mr-1.5 inline size-4 -translate-y-px text-muted-foreground" />
        {t("fuelInvoiceNotesTitle")}
      </p>
      <p className="text-xs leading-snug text-muted-foreground">{t("fuelInvoiceNotesHint")}</p>
      {/* По виду — не больше трёх строк: перенос на цент бывает на каждой странице,
          и длинный счёт иначе давал бы десятки одинаковых строк, среди которых
          тонет единственная содержательная. */}
      <ul className="max-h-48 space-y-1.5 overflow-y-auto text-sm">
        {groupNotes(notes).map(({ level, shown, more }) => (
          <li key={level} className="space-y-1 border-l-2 border-border pl-2">
            {shown.map((i, n) => (
              <div key={`${i.code}-${i.where}-${n}`}>
                <p className="text-xs font-medium text-muted-foreground">
                  {t(LEVEL_KEY[i.level])}
                  {i.where && <span className="font-normal"> · {i.where}</span>}
                </p>
                <p className="tabular-nums">
                  {t("fuelInvoiceExpected")}: {i.expected} · {t("fuelInvoiceGot")}: {i.got}
                </p>
              </div>
            ))}
            {more > 0 && (
              <p className="text-xs text-muted-foreground">{interpolate(t("fuelInvoiceNotesMore"), { n: more })}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Отказ шлагбаума. Счёт отклоняется ЦЕЛИКОМ — только на том, что значит «данные
 * потеряны или прочитаны неверно» (оговорки выше не отклоняют), — и отказ обязан
 * учить, а не просто отказывать: где не сошлось, что ждали, что нашли, и что
 * человеку делать дальше. Оба выхода настоящие: выписка даёт заправки без счёта,
 * а присланный нам счёт чинит разбор для всех.
 */
export function InvoiceIssues({
  issues,
  /** Адрес, на который человек пришлёт счёт. Приходит со страницы, а не импортом:
   *  `@/lib/landing/copy` — две тысячи строк текста лендинга, и тащить их в
   *  браузерный бандл этого экрана ради одной строки незачем. */
  contactEmail,
}: {
  issues: VerifyIssue[];
  contactEmail: string;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3 rounded-2xl border border-danger/40 bg-danger/5 p-3">
      <p className="text-sm font-medium text-danger">
        <AppIcon name="warn" className="mr-1.5 inline size-4 -translate-y-px" />
        {t("fuelInvoiceNotVerified")}
      </p>

      {/* Высоту ограничиваем: на сломанном счёте расхождений бывает под сотню, и
          без прокрутки выход из положения уезжает за нижний край экрана. */}
      <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
        {issues.map((i, n) => (
          <li key={`${i.level}-${i.code}-${i.where}-${n}`} className="border-l-2 border-danger/40 pl-2">
            <p className="text-xs font-medium text-muted-foreground">
              {t(LEVEL_KEY[i.level])}
              {i.where && <span className="font-normal"> · {i.where}</span>}
            </p>
            <p className="tabular-nums">
              {t("fuelInvoiceExpected")}: {i.expected} · {t("fuelInvoiceGot")}: {i.got}
            </p>
          </li>
        ))}
      </ul>

      <div className="border-t border-danger/20 pt-2">
        <p className="text-sm font-medium">{t("fuelInvoiceWayOut")}</p>
        <p className="mt-1 text-sm leading-snug">{t("fuelInvoiceWayOutXlsx")}</p>
        <a
          href={`mailto:${contactEmail}`}
          className="mt-1 inline-block text-sm font-medium text-accent underline"
        >
          {t("fuelInvoiceWayOutSend")}
        </a>
      </div>
    </div>
  );
}
