"use client";

// Загрузка документа провайдера в два шага: «Проверить» → «Загрузить».
//
// Экран принимает ДВА документа, и это не две кнопки, а одна: человек приносит файл,
// а какой он — решает программа по имени и типу (`sourceKindOf`). Выписка (xlsx) несёт
// заправки, счёт (PDF) несёт деньги и подтверждает уже загруженное. Заставлять человека
// выбирать вид документа до выбора файла значило бы спрашивать то, что и так видно.
//
// Почему два шага, а не одна кнопка: файл приходит из портала Hoyer как есть, и до записи
// человек должен увидеть, что именно приедет — период, сколько строк новых, какие карты
// программа не знает, какие станции заведёт. Ошибку в файле дешевле поймать здесь, чем
// откатывать документ потом.
//
// Предпросмотр ничего не пишет (`previewStatement`/`previewInvoice` только читают), поэтому
// «Проверить» нажимается сколько угодно: завёл карту из списка незнакомых — проверь ещё раз,
// и она уйдёт из списка. Это и есть обратный путь экрана: до «Загрузить» ничего не произошло.
//
// Размер файла проверяем ДО отправки: тело server action ограничено 2 МБ, и без проверки
// крупный файл падал бы безымянной ошибкой сети вместо «файл больше 1,5 МБ».
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatDate } from "@/lib/i18n/datetime";
import { errorCode } from "@/lib/i18n/action-errors";
import { importStatement, previewStatement, type PreviewPlan } from "@/lib/actions/fuel-statements";
import { importInvoice, previewInvoice, type PreviewInvoicePlan } from "@/lib/actions/fuel-invoices";
import { productLabelKey, statementRowErrorKey } from "@/lib/fuel-audit/labels";
import { sourceKindOf, XLSX_MIME, type StatementSourceKind } from "@/lib/fuel-audit/source-kind";
import { MAX_STATEMENT_BYTES } from "@/lib/fuel-audit/zip-size";
import type { VerifyIssue } from "@/lib/fuel-audit/providers";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";
import { CardsWithoutHolder, NewStations, Pair, Section, UnknownCards, type PreviewCard } from "./preview-parts";
import { InvoiceIssues, InvoicePreview, type InvoiceAck } from "./invoice-preview";

export function StatementImport({
  /** Куда ведёт «Завести карту»; номер и метку форма читает из адреса. */
  cardFormPath,
  /** Пояс организации — даты периода показываем в нём, а не в поясе браузера. */
  tz,
  /** Адрес поддержки для отказа по счёту (`LANDING_CONTACT_EMAIL` со страницы). */
  contactEmail,
}: {
  cardFormPath: string;
  tz: string;
  contactEmail: string;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  // Вид документа держим в состоянии, а не вычисляем на месте: от него зависят и
  // предпросмотр, и какое действие зовёт кнопка, и текст отказа.
  const [kind, setKind] = useState<StatementSourceKind | null>(null);
  const [plan, setPlan] = useState<PreviewPlan | null>(null);
  const [invoice, setInvoice] = useState<PreviewInvoicePlan | null>(null);
  const [shortNames, setShortNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // Расхождения шлагбаума живут отдельно от текста ошибки: их не две строки, а список,
  // и рядом с ним стоит выход из положения.
  const [issues, setIssues] = useState<VerifyIssue[] | null>(null);
  const [ack, setAck] = useState<InvoiceAck>({ overlap: false, conflict: false });
  const [done, setDone] = useState<{
    text: string;
    archived: boolean;
    recomputed: boolean;
  } | null>(null);
  const [pending, run] = useGuardedSubmit();

  // Файл больше потолка — считаем на месте, а не держим в state: иначе сообщение о размере
  // пришлось бы гасить вручную при каждой смене файла.
  const tooBig = !!file && file.size > MAX_STATEMENT_BYTES;
  // Ни xlsx, ни PDF — отказ до отправки: незачем гонять чужой файл на сервер, чтобы
  // услышать там то же самое.
  const badKind = !!file && kind === null;

  const body = (chosen: File) => {
    const fd = new FormData();
    fd.set("file", chosen);
    fd.set("provider", "hoyer");
    return fd;
  };

  const clear = () => {
    setPlan(null);
    setInvoice(null);
    setDone(null);
    setShortNames({});
    setError(null);
    setIssues(null);
    setAck({ overlap: false, conflict: false });
  };

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Новый файл — старый разбор недействителен: показанные числа относились к другому файлу.
    const chosen = e.target.files?.[0] ?? null;
    setFile(chosen);
    setKind(chosen ? sourceKindOf(chosen.name, chosen.type) : null);
    clear();
  };

  /** Отказ действия: код ошибки в человеческую строку, расхождения — в свой список. */
  const fail = (r: { error: string; issues?: VerifyIssue[]; expected?: string[]; location?: string }) => {
    if (r.error === "fuelInvoiceNotVerified") {
      setIssues(r.issues ?? []);
      return;
    }
    // Неверный формат объясняем тем, чего ждали: человек сравнит это с файлом.
    // Выписка уже в другой локации компании (201) — называем её: грузить надо туда.
    setError(
      r.error === "fuelStatementFormat"
        ? interpolate(t("fuelStatementFormat"), { expected: (r.expected ?? []).join(", ") })
        : r.error === "fuelStatementInOtherLocation"
          ? interpolate(t("fuelStatementInOtherLocation"), { location: r.location ?? "—" })
          : tError(r.error),
    );
  };

  const check = () => {
    if (!file || tooBig || !kind) return;
    setError(null);
    setIssues(null);
    setDone(null);
    run(async () => {
      try {
        if (kind === "invoice_pdf") {
          const r = await previewInvoice(body(file));
          if (!r.ok) return fail(r);
          setInvoice(r.plan);
          return;
        }
        const r = await previewStatement(body(file));
        if (!r.ok) return fail(r);
        setPlan(r.plan);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  /** Общий хвост удачной загрузки: файл снимаем, журнал обновляем. */
  const finish = (text: string, archived: boolean, recomputed: boolean) => {
    setDone({ text, archived, recomputed });
    setPlan(null);
    setInvoice(null);
    setShortNames({});
    setAck({ overlap: false, conflict: false });
    // Файл снимаем: следующий шаг человека — другой документ, а тот же файл теперь
    // ответит «уже загружен». Значение input сбрасываем, иначе он держит имя файла.
    setFile(null);
    setKind(null);
    if (fileInput.current) fileInput.current.value = "";
    router.refresh();
  };

  const load = () => {
    if (!file || !(plan || invoice)) return;
    setError(null);
    setIssues(null);
    run(async () => {
      try {
        if (invoice) {
          // Флаг действия означает ровно одно: «человек видел предупреждение и всё
          // равно решил загрузить». Поэтому шлём его от галочек, а не константой `true`:
          // иначе серверный шлагбаум отключался бы всегда, в том числе когда данные
          // изменились после предпросмотра и предупреждение человеку не показывали.
          const r = await importInvoice(body(file), shortNames, ack.overlap || ack.conflict);
          if (!r.ok) return fail(r);
          finish(
            interpolate(t("fuelInvoiceDone"), { no: r.invoiceNo, new: r.rowsNew, confirmed: r.rowsConfirmed }),
            r.archived,
            r.recomputed,
          );
          return;
        }
        const r = await importStatement(body(file), shortNames);
        if (!r.ok) return fail(r);
        finish(
          interpolate(t("fuelStatementDone"), { new: r.rowsNew, known: r.rowsKnown }),
          r.archived,
          r.recomputed,
        );
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  // Метку из файла в форму больше не несём (21.09): поле убрано из card-form.tsx.
  const cardHref = (c: PreviewCard) =>
    `${cardFormPath}?${new URLSearchParams({ new: "1", number: c.cardNumber })}`;

  const onShortName = (raw: string, value: string) =>
    setShortNames((prev) => ({ ...prev, [raw]: value }));

  // Счёт не грузится, пока человек не подтвердил то, что грозит молча испортить данные.
  const invoiceBlocked =
    !!invoice &&
    ((invoice.overlapWarning && !ack.overlap) || (!!invoice.invoiceConflict && !ack.conflict));

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div>
          <Label htmlFor={`${uid}-file`}>{t("fuelStatementNoFile")}</Label>
          <input
            ref={fileInput}
            id={`${uid}-file`}
            type="file"
            accept={`.xlsx,.pdf,application/pdf,${XLSX_MIME}`}
            onChange={pick}
            className="block w-full text-sm text-muted-foreground file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-xl file:border-0 file:bg-muted file:px-4 file:text-sm file:font-medium file:text-foreground"
          />
          <p className="mt-2 text-xs leading-snug text-muted-foreground">{t("fuelStatementUploadHint")}</p>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">{t("fuelInvoiceUploadHint")}</p>
        </div>
        {!plan && !invoice && (
          <Button
            onClick={check}
            disabled={!file || tooBig || badKind || pending}
            loading={pending}
            className="w-full"
          >
            {t("fuelStatementPreview")}
          </Button>
        )}
      </div>

      {(tooBig || badKind || error) && (
        <p role="alert" className="rounded-2xl bg-danger/10 p-3 text-sm text-danger">
          {/* Не тот ВИД файла — не то же, что «не те колонки»: «Ожидались колонки: xlsx,
              pdf» звучало бы как ошибка внутри таблицы. Здесь человек принёс не тот
              документ, и сказать надо именно это. */}
          {tooBig ? t("fuelStatementTooBig") : badKind ? t("fuelStatementKindUnknown") : error}
        </p>
      )}

      {issues && <InvoiceIssues issues={issues} contactEmail={contactEmail} />}

      {done && (
        <div role="status" className="space-y-1 rounded-2xl bg-success/10 p-3 text-sm">
          <p>
            <AppIcon name="ok" className="mr-1.5 inline size-4 -translate-y-px text-success" />
            {done.text}
          </p>
          {/* Загрузка состоялась, но не полностью: молчать об этом нельзя — без исходника
              нет отката, а без пересчёта часть строк осталась без привязки и цены. */}
          {!done.archived && (
            <p className="text-xs text-warning">
              <AppIcon name="warn" className="mr-1 inline size-3.5 -translate-y-px" />
              {t("fuelStatementNotArchived")}
            </p>
          )}
          {!done.recomputed && (
            <p className="text-xs text-warning">
              <AppIcon name="warn" className="mr-1 inline size-3.5 -translate-y-px" />
              {t("fuelRecomputePartial")}
            </p>
          )}
        </div>
      )}

      {invoice && (
        <InvoicePreview
          plan={invoice}
          tz={tz}
          uid={uid}
          shortNames={shortNames}
          onShortName={onShortName}
          cardHref={cardHref}
          ack={ack}
          onAck={(what, value) => setAck((prev) => ({ ...prev, [what]: value }))}
        />
      )}

      {plan && (
        <div className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
          {/* Первый вопрос экрана — сколько строк приедет. Он и стоит первым, крупно. */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <div>
              <p className="text-3xl font-semibold tabular-nums">{plan.rowsNew}</p>
              <p className="text-xs text-muted-foreground">{t("fuelStatementRowsNew")}</p>
            </div>
            <div className="text-right">
              <p className="text-sm tabular-nums">
                {fmtDate(plan.periodFrom)} – {fmtDate(plan.periodTo)}
              </p>
              <p className="text-xs text-muted-foreground">{t("fuelStatementPeriod")}</p>
            </div>
          </div>

          <dl className="space-y-1.5 border-t border-border pt-3 text-sm">
            <Pair label={t("fuelStatementRowsKnown")}>
              <span className="tabular-nums">{plan.knownKeys.length}</span>
            </Pair>
            <Pair label={t("fuelStatementByProduct")}>
              {/* Продукты не смешиваем (решение 1): каждый своей строкой-чипом. */}
              <span className="flex flex-wrap justify-end gap-1">
                {plan.byProduct.map((b) => (
                  <span key={b.product} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                    {t(productLabelKey(b.product))} <span className="tabular-nums">{b.count}</span>
                  </span>
                ))}
              </span>
            </Pair>
            {plan.errors.length > 0 && (
              <Pair label={t("fuelStatementErrors")}>
                <span className="tabular-nums font-semibold text-danger">{plan.errors.length}</span>
              </Pair>
            )}
          </dl>

          {plan.errors.length > 0 && (
            <Section title={t("fuelStatementErrors")} count={plan.errors.length}>
              {/* Причина словами и номер строки: править человек будет в самом файле. */}
              <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                {plan.errors.map((e) => (
                  <li key={`${e.row}-${e.message}`} className="flex gap-2">
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {t("tplRow")} {e.row}
                    </span>
                    <span>{t(statementRowErrorKey(e.message))}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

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
          />
        </div>
      )}

      {(plan || invoice) && (
        <div className="rounded-2xl bg-card p-4 shadow-sm">
          {/* Ноль новых строк у ВЫПИСКИ — кнопка не просто серая: человек должен прочитать
              причину, иначе решит, что сломалась загрузка, и понесёт файл ещё раз.
              У счёта ноль новых строк — норма: он заводится ради номера и итога. */}
          {plan && plan.rowsNew === 0 && (
            <p className="mb-2 text-sm text-muted-foreground">{t("fuelStatementNothingNew")}</p>
          )}
          <div className="flex gap-2">
            <Button
              onClick={load}
              disabled={pending || (!!plan && plan.rowsNew === 0) || invoiceBlocked}
              loading={pending}
              className="flex-1"
            >
              {t("fuelStatementImport")}
            </Button>
            <Button variant="secondary" onClick={check} disabled={pending} className="shrink-0">
              {t("fuelStatementPreview")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  function fmtDate(iso: string): string {
    // Дата из файла календарная («2026-08-31»). Полдень UTC — чтобы пояс фирмы не сдвинул
    // её на сутки: у даты без времени `new Date` берёт полночь UTC.
    return formatDate(`${iso}T12:00:00Z`, tz, locale);
  }
}
