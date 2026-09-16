"use client";

// Загрузка выписки провайдера в два шага: «Проверить» → «Загрузить».
//
// Почему два шага, а не одна кнопка: файл приходит из портала Hoyer как есть, и до записи
// человек должен увидеть, что именно приедет — период, сколько строк новых, какие карты
// программа не знает, какие станции заведёт. Ошибку в файле дешевле поймать здесь, чем
// откатывать выписку потом (откат — 30 дней и только свои строки).
//
// Предпросмотр ничего не пишет (`previewStatement` только читает), поэтому «Проверить»
// нажимается сколько угодно: завёл карту из списка незнакомых — проверь ещё раз, и она
// уйдёт из списка. Это и есть обратный путь экрана: до «Загрузить» ничего не произошло.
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
import { productLabelKey, statementRowErrorKey } from "@/lib/fuel-audit/labels";
import { MAX_STATEMENT_BYTES } from "@/lib/fuel-audit/zip-size";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";

/** Карта в предпросмотре: номер, метка из файла, сколько её строк. */
type PlanCard = PreviewPlan["unknownCards"][number];

export function StatementImport({
  /** Куда ведёт «Завести карту»; номер и метку форма читает из адреса. */
  cardFormPath,
  /** Пояс организации — даты периода показываем в нём, а не в поясе браузера. */
  tz,
}: {
  cardFormPath: string;
  tz: string;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<PreviewPlan | null>(null);
  const [shortNames, setShortNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    rowsNew: number;
    rowsKnown: number;
    archived: boolean;
    recomputed: boolean;
  } | null>(null);
  const [pending, run] = useGuardedSubmit();

  // Файл больше потолка — считаем на месте, а не держим в state: иначе сообщение о размере
  // пришлось бы гасить вручную при каждой смене файла.
  const tooBig = !!file && file.size > MAX_STATEMENT_BYTES;

  const body = (chosen: File) => {
    const fd = new FormData();
    fd.set("file", chosen);
    fd.set("provider", "hoyer");
    return fd;
  };

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Новый файл — старый разбор недействителен: показанные числа относились к другому файлу.
    setFile(e.target.files?.[0] ?? null);
    setPlan(null);
    setDone(null);
    setShortNames({});
    setError(null);
  };

  const check = () => {
    if (!file || tooBig) return;
    setError(null);
    setDone(null);
    run(async () => {
      try {
        const r = await previewStatement(body(file));
        if (!r.ok) {
          // Неверный формат объясняем колонками, которых ждали: человек сравнит их с файлом.
          setError(
            r.error === "fuelStatementFormat"
              ? interpolate(t("fuelStatementFormat"), { expected: (r.expected ?? []).join(", ") })
              : tError(r.error),
          );
          return;
        }
        setPlan(r.plan);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const load = () => {
    if (!file || !plan) return;
    setError(null);
    run(async () => {
      try {
        const r = await importStatement(body(file), shortNames);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        setDone({ rowsNew: r.rowsNew, rowsKnown: r.rowsKnown, archived: r.archived, recomputed: r.recomputed });
        setPlan(null);
        setShortNames({});
        // Файл снимаем: следующий шаг человека — другая выписка, а тот же файл теперь
        // ответит «уже загружен». Значение input сбрасываем, иначе он держит имя файла.
        setFile(null);
        if (fileInput.current) fileInput.current.value = "";
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const cardHref = (c: PlanCard) =>
    `${cardFormPath}?${new URLSearchParams({ new: "1", number: c.cardNumber, label: c.label })}`;

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div>
          <Label htmlFor={`${uid}-file`}>{t("fuelStatementNoFile")}</Label>
          <input
            ref={fileInput}
            id={`${uid}-file`}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={pick}
            className="block w-full text-sm text-muted-foreground file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-xl file:border-0 file:bg-muted file:px-4 file:text-sm file:font-medium file:text-foreground"
          />
          <p className="mt-2 text-xs leading-snug text-muted-foreground">{t("fuelStatementUploadHint")}</p>
        </div>
        {!plan && (
          <Button onClick={check} disabled={!file || tooBig || pending} loading={pending} className="w-full">
            {t("fuelStatementPreview")}
          </Button>
        )}
      </div>

      {(tooBig || error) && (
        <p role="alert" className="rounded-2xl bg-danger/10 p-3 text-sm text-danger">
          {tooBig ? t("fuelStatementTooBig") : error}
        </p>
      )}

      {done && (
        <div role="status" className="space-y-1 rounded-2xl bg-success/10 p-3 text-sm">
          <p>
            <AppIcon name="ok" className="mr-1.5 inline size-4 -translate-y-px text-success" />
            {interpolate(t("fuelStatementDone"), { new: done.rowsNew, known: done.rowsKnown })}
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

          {plan.unknownCards.length > 0 && (
            <Section title={t("fuelStatementUnknownCards")} count={plan.unknownCards.length}>
              <ul className="space-y-2 text-sm">
                {plan.unknownCards.map((c) => (
                  <li key={c.cardNumber} className="flex flex-wrap items-center justify-between gap-2">
                    <CardLabel card={c} />
                    {/* Новая вкладка: предпросмотр остаётся на месте, возвращаться не нужно. */}
                    <a
                      href={cardHref(c)}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-xs font-medium text-accent underline"
                    >
                      {t("fuelStatementCreateCard")}
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">{t("fuelStatementRecheckHint")}</p>
            </Section>
          )}

          {plan.cardsWithoutHolder.length > 0 && (
            <Section title={t("fuelStatementCardsNoHolder")} count={plan.cardsWithoutHolder.length}>
              <ul className="space-y-1 text-sm">
                {plan.cardsWithoutHolder.map((c) => (
                  <li key={c.cardNumber}>
                    <CardLabel card={c} />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {plan.newStations.length > 0 && (
            <Section title={t("fuelStatementNewStations")} count={plan.newStations.length}>
              <ul className="space-y-2">
                {/* Короткое имя даётся здесь же: в списках заправок станция «Großbeeren»
                    читается, а полное имя из файла — нет. Пустое поле допустимо. */}
                {plan.newStations.map((s, i) => (
                  <li key={s}>
                    <label
                      htmlFor={`${uid}-station-${i}`}
                      className="block text-xs leading-snug text-muted-foreground"
                    >
                      {s}
                    </label>
                    <Input
                      id={`${uid}-station-${i}`}
                      className="mt-1"
                      value={shortNames[s] ?? ""}
                      onChange={(e) => setShortNames((prev) => ({ ...prev, [s]: e.target.value }))}
                      placeholder={t("fuelStatementShortName")}
                      maxLength={40}
                    />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <div className="border-t border-border pt-3">
            {/* Ноль новых строк — кнопка не просто серая: человек должен прочитать причину,
                иначе он решит, что сломалась загрузка, и понесёт файл ещё раз. */}
            {plan.rowsNew === 0 && (
              <p className="mb-2 text-sm text-muted-foreground">{t("fuelStatementNothingNew")}</p>
            )}
            <div className="flex gap-2">
              <Button
                onClick={load}
                disabled={pending || plan.rowsNew === 0}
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

/** Номер карты, метка из файла и сколько её строк. Вне компонента: замыкание ей не нужно. */
function CardLabel({ card }: { card: PlanCard }) {
  return (
    <span className="min-w-0">
      <span className="font-medium tabular-nums">{card.cardNumber}</span>
      {card.label && <span className="text-muted-foreground"> · {card.label}</span>}
      <span className="text-muted-foreground"> · </span>
      <span className="tabular-nums text-muted-foreground">{card.count}</span>
    </span>
  );
}

function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-border pt-3">
      <h2 className="mb-1.5 text-sm font-semibold">
        {title} <span className="tabular-nums text-muted-foreground">· {count}</span>
      </h2>
      {children}
    </section>
  );
}
