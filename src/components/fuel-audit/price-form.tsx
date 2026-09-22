"use client";

// Договорная цена: продукт, станция (или все), период счёта, нетто за единицу, заметка.
//
// Цена — это то, из чего берётся нетто заправки, то есть ответ на вопрос «сколько мы
// заплатили». Поэтому форма стоит рядом с таблицей действующих цен, а не на отдельном
// экране: человек видит, что уже заведено, и дописывает рядом.
//
// Период вводится кнопками, а не календарём: счёт Hoyer приходит половинками месяца, и
// ровные границы 1–15 / 16–конец набирать руками — лишний шанс ошибиться на день. Даты
// половинок считает сервер в поясе фирмы (в браузере может быть другой день).
//
// Поле цены текстовое, а не number: в немецкой раскладке дробь вводится запятой, а
// <input type="number"> такое значение в части браузеров молча отбрасывает. Разбор —
// общий с server action (parseNetPrice), поэтому «1,7719» читается одинаково на клиенте
// и на сервере, и пятый знак отвергается там же, где и тут.
import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { deletePrice, savePrice } from "@/lib/actions/fuel-prices";
import { parseNetPrice } from "@/lib/fuel-audit/validate";
import { invoicePeriodFor, nextPeriod, previousPeriod, type Period } from "@/lib/fuel-audit/period";
import type { invoicePeriodChoices } from "@/lib/fuel-audit/period";
import { formatDate } from "@/lib/i18n/datetime";
import { productLabelKey, productUnitKey } from "@/lib/fuel-audit/labels";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";
import type { FuelProduct } from "@/types/database";

const PRODUCTS: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];
const NOTE_MAX = 500;

/** Цена, которую правим. Поля — как в базе: страница отдаёт строку выборки без переделки. */
export type EditablePrice = {
  id: string;
  /** Провайдер строки: правка обязана сохранить его, а не подставить провайдера экрана. */
  provider: string;
  product: FuelProduct;
  valid_from: string;
  valid_to: string;
  station_id: string | null;
  net_price: number;
  note: string;
};

export type StationOption = { id: string; provider: string; short_name: string; name_raw: string };
/**
 * Выводим из самого расчёта, а не описываем руками: объявленный отдельно тип
 * уже однажды отстал — в расчёте появилась предыдущая половина, а форма о ней
 * не знала.
 */
export type InvoicePeriods = ReturnType<typeof invoicePeriodChoices>;

/** Значение в поле: у немецкой локали дробь запятой, у английской точкой. */
function decimalText(n: number | null | undefined, locale: string): string {
  if (n == null) return "";
  return locale === "en" ? String(n) : String(n).replace(".", ",");
}

export function PriceForm({
  price,
  stations,
  provider,
  periods,
  tz,
  basePath,
}: {
  /** null — новая цена; строка — правим её. */
  price: EditablePrice | null;
  stations: StationOption[];
  provider: string;
  /** Половинки счёта, посчитанные на сервере в поясе фирмы. */
  periods: InvoicePeriods;
  /** Пояс организации: период показываем в нём, а не в поясе браузера. */
  tz: string;
  /** Адрес экрана без `?edit` — куда уйти после сохранения правки и по «Отмене». */
  basePath: string;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);

  const [product, setProduct] = useState<FuelProduct>(price?.product ?? "diesel");
  const [stationId, setStationId] = useState(price?.station_id ?? "");
  const [from, setFrom] = useState(price?.valid_from ?? periods.current.from);
  const [to, setTo] = useState(price?.valid_to ?? periods.current.to);
  const [net, setNet] = useState(() => decimalText(price?.net_price, locale));
  const [note, setNote] = useState(price?.note ?? "");

  // Станции принадлежат провайдеру: цена Hoyer по станции другого провайдера не сойдётся ни
  // с одной заправкой, и предлагать такой выбор — обещать работающую цену там, где её нет.
  const stationChoices = stations.filter((s) => s.provider === provider);

  // Форма обязана следовать строке, которую правят. При клиентской навигации («изменить» у
  // другой строки) компонент остаётся смонтированным, а инициализаторы useState второй раз
  // не выполняются — в полях остались бы значения прошлой цены, и «Сохранить» записал бы их
  // в другую строку. Страница монтирует форму заново через key, и форма сама сверяется с
  // пропами: экран не должен зависеть от того, помнит ли вызывающий про key.
  const token = price
    ? `${price.id}|${price.product}|${price.valid_from}|${price.valid_to}|${price.station_id ?? ""}|${price.net_price}|${price.note}`
    : "new";
  const [shownToken, setShownToken] = useState(token);
  if (shownToken !== token) {
    setShownToken(token);
    setProduct(price?.product ?? "diesel");
    setStationId(price?.station_id ?? "");
    setFrom(price?.valid_from ?? periods.current.from);
    setTo(price?.valid_to ?? periods.current.to);
    setNet(decimalText(price?.net_price, locale));
    setNote(price?.note ?? "");
    setError(null);
    setStatus(null);
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (from > to) {
      setError(t("fuelPriceBadPeriod"));
      return;
    }
    // Цену проверяем тем же разбором, что и сервер: «0», «20,5» и пятый знак после запятой
    // отказываются здесь, до обращения к базе, с тем же текстом.
    const netPrice = parseNetPrice(net);
    if (netPrice === null) {
      setError(t("fuelPriceBadValue"));
      return;
    }
    run(async () => {
      try {
        const r = await savePrice(price?.id ?? null, {
          provider,
          product,
          validFrom: from,
          validTo: to,
          stationId: stationId || null,
          netPrice,
          note,
        });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        // Правку закрываем: строка уже показана в таблице выше, и держать форму открытой
        // значит предлагать править то же ещё раз.
        if (price) {
          router.replace(basePath);
          router.refresh();
          return;
        }
        // Новую цену подтверждаем строкой и очищаем только цену с заметкой: следующая
        // строка чаще всего — исключение для станции в том же периоде и по тому же продукту.
        setNet("");
        setNote("");
        setStationId("");
        setStatus({
          text: r.recomputed === false ? `${t("fuelPriceSaved")} · ${t("fuelRecomputePartial")}` : t("fuelPriceSaved"),
          warn: r.recomputed === false,
        });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  // Период задаётся шаговым календарём, как на «Аудите»: половина счёта — это
  // единица, которой человек думает («цена за 16–30»), и три кнопки «прошлая,
  // эта, следующая» упирались в потолок, когда счёт приходил через месяц.
  //
  // Шаг считается от той половины, в которую попадает текущее «с»: если даты
  // правили руками и период стал своим, стрелка возвращает его к половинам, а
  // не ломается.
  const half = (): Period => {
    const base = invoicePeriodFor(from);
    return { ...base, preset: base.from.endsWith("-01") ? "invoice_1_15" : "invoice_16_end" };
  };
  const step = (dir: -1 | 1) => {
    const p = dir === -1 ? previousPeriod(half()) : nextPeriod(half());
    setFrom(p.from);
    setTo(p.to);
  };
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-lg leading-none text-muted-foreground disabled:opacity-40";

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-sm font-semibold">{price ? t("edit") : t("fuelPriceAdd")}</h2>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${uid}-product`}>{t("fuelPriceProduct")}</Label>
          <Select
            id={`${uid}-product`}
            value={product}
            onChange={(e) => setProduct(e.target.value as FuelProduct)}
          >
            {PRODUCTS.map((p) => (
              <option key={p} value={p}>
                {t(productLabelKey(p))}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor={`${uid}-station`}>{t("fuelStation")}</Label>
          <Select id={`${uid}-station`} value={stationId} onChange={(e) => setStationId(e.target.value)}>
            <option value="">{t("fuelPriceBase")}</option>
            {stationChoices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.short_name || s.name_raw}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        {/* Стрелки ходят по половинам счёта; поля дат ниже остаются для своего
            отрезка, который в половину не укладывается. */}
        <div className="mb-1.5 flex items-center gap-2">
          <button type="button" onClick={() => step(-1)} disabled={pending} aria-label={t("fuelPeriodPrev")} className={arrow}>
            ‹
          </button>
          <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
            {day(from)} – {day(to)}
          </p>
          <button type="button" onClick={() => step(1)} disabled={pending} aria-label={t("fuelPeriodNext")} className={arrow}>
            ›
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor={`${uid}-from`}>{t("fuelPriceFrom")}</Label>
            <Input
              id={`${uid}-from`}
              type="date"
              value={from}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor={`${uid}-to`}>{t("fuelPriceTo")}</Label>
            <Input
              id={`${uid}-to`}
              type="date"
              value={to}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              required
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          {/* Единица у цены зависит от продукта: электро считается в кВт·ч, остальное в литрах,
              и «€/л» у электричества было бы неправдой прямо в поле ввода. */}
          <Label htmlFor={`${uid}-net`}>
            {t("fuelPriceNet")}, €/{t(productUnitKey(product))}
          </Label>
          <Input
            id={`${uid}-net`}
            inputMode="decimal"
            value={net}
            onChange={(e) => setNet(e.target.value)}
            placeholder={locale === "en" ? "0.0000" : "0,0000"}
            className="tabular-nums"
            required
          />
        </div>
        <div>
          <Label htmlFor={`${uid}-note`}>{t("note")}</Label>
          <Input id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX} />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className={`text-sm ${status.warn ? "text-warning" : "text-success"}`}>
          <AppIcon name={status.warn ? "warn" : "ok"} className="mr-1.5 inline size-4 -translate-y-px" />
          {status.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {price && (
          <Link
            replace
            href={basePath}
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-muted px-4 text-sm font-medium"
          >
            {t("cancel")}
          </Link>
        )}
        <Button type="submit" loading={pending} disabled={pending} className="flex-1 sm:flex-initial">
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * «Удалить» у строки цены. Подтверждение говорит о следствии, а не о самом удалении: без
 * цены нетто заправок этого периода снова станет пустым, и человек должен знать это до, а
 * не увидеть после.
 */
export function PriceDeleteButton({ id }: { id: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, run] = useGuardedSubmit();
  const [confirming, setConfirming] = useState(false);
  // Синхронный замок: два клика в один тик проскакивают мимо disabled и мимо состояния
  // `confirming` (оба применяются только на ре-рендере) и открыли бы второе окно, оставив
  // первое обещание навсегда неразрешённым.
  const confirmingRef = useRef(false);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);

  const click = async () => {
    if (confirmingRef.current || pending) return;
    setMessage(null);
    // Подтверждение — ДО начала перехода: внутри `run` окно не появляется вовсе, его
    // состояние попадает в тот же переход, а переход ждёт ответа из этого окна.
    confirmingRef.current = true;
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("fuelPriceDeleteConfirm"));
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      try {
        const r = await deletePrice(id);
        if (!r.ok) {
          setMessage({ text: tError(r.error), warn: true });
          return;
        }
        // Цены больше нет — пересчёт мог не догнать, и тогда нетто в списке ещё старое.
        if (r.recomputed === false) setMessage({ text: t("fuelRecomputePartial"), warn: true });
        router.refresh();
      } catch (e) {
        setMessage({ text: tError(errorCode(e)), warn: true });
      }
    });
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={click}
        loading={pending}
        disabled={pending || confirming}
        aria-label={t("delete")}
        className="size-11 shrink-0 p-0 text-danger"
      >
        {!pending && <AppIcon name="trash" className="size-4" />}
      </Button>
      {message && (
        <p role="alert" className={`basis-full text-xs ${message.warn ? "text-warning" : "text-muted-foreground"}`}>
          {message.text}
        </p>
      )}
      {dialog}
    </>
  );
}
