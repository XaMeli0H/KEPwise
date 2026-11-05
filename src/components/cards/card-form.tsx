// Форма топливной карты (создание/правка). Провайдер по умолчанию Hoyer.
"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addCard, updateCard } from "@/lib/actions/cards";
import { Spinner } from "@/components/ui/spinner";
import type { FuelCard, FuelCardFuelType } from "@/types/database";
import { CARD_FUEL_KEY, CARD_FUEL_TYPES, cardUnitKeys } from "@/lib/cards/units";
import { DateField } from "@/components/ui/date-field";

export function CardForm({
  card,
  returnTo,
  places = [],
}: {
  card?: FuelCard;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  /**
   * Локации, куда можно завести карту (вид фирмы, 05.11): первая — по умолчанию (головная).
   * Меньше двух — поля нет, карта заводится в активной локации.
   */
  places?: { id: string; label: string }[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const params = useSearchParams();
  const [pending, start] = useGuardedSubmit();
  // Вход с предпросмотра выписки: «Завести карту» приносит из файла номер, чтобы человек
  // не переписывал его руками и не ошибся в цифре. Только для новой карты — у правки
  // значения берутся из самой карты. Держателя адрес не несёт: карту выдают мастером
  // передачи, под подпись.
  const prefill = card ? null : params;
  const [provider, setProvider] = useState(card?.provider ?? "Hoyer");
  const [fuelType, setFuelType] = useState<FuelCardFuelType>(card?.fuel_type ?? "diesel");
  const unit = cardUnitKeys(fuelType);
  const [cardNumber, setCardNumber] = useState(card?.card_number ?? prefill?.get("number") ?? "");
  const [validUntil, setValidUntil] = useState(card?.valid_until ?? "");
  const [norm, setNorm] = useState(card?.consumption_norm != null ? String(card.consumption_norm) : "");
  const [limit, setLimit] = useState(
    card?.monthly_limit_liters != null ? String(card.monthly_limit_liters) : "",
  );
  const [note, setNote] = useState(card?.note ?? "");
  const [placeId, setPlaceId] = useState(places[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardNumber.trim()) return;
    setError(null);
    const input = {
      provider,
      fuelType,
      cardNumber,
      validUntil: validUntil || null,
      consumptionNorm: norm === "" ? null : Number(norm),
      monthlyLimitLiters: limit === "" ? null : Number(limit),
      note,
    };
    start(async () => {
      const r = card ? await updateCard(card.id, input) : await addCard({ ...input, orgId: placeId || null });
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      if (returnTo) {
        // Шаг назад к экрану под формой (реестр, карточка), а не push: иначе «Назад» с него
        // снова открывал заполненную форму (17.10).
        leave.back(returnTo, { refresh: true });
        return;
      }
      router.refresh();
      if (!card) {
        setCardNumber("");
        setValidUntil("");
        setNorm("");
        setLimit("");
        setNote("");
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      {!card && places.length > 1 && (
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>{t("fcPlace")}</span>
          <select value={placeId} onChange={(e) => setPlaceId(e.target.value)} className={field}>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcNumber")}
          {/* Обычная клавиатура, не цифровая (19.10): у карт зарядки электромобилей в номере
              есть буквы, а `inputMode="numeric"` на iPhone их просто не давал ввести.
              База и действие принимают любой текст; ввод — заглавными, как на самой карте. */}
          <input
            value={cardNumber}
            onChange={(e) => setCardNumber(e.target.value)}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcProvider")}
          <input value={provider} onChange={(e) => setProvider(e.target.value)} className={field} />
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("fuelType")}
        <select value={fuelType} onChange={(e) => setFuelType(e.target.value as FuelCardFuelType)} className={field}>
          {CARD_FUEL_TYPES.map((ft) => (
            <option key={ft} value={ft}>
              {t(CARD_FUEL_KEY[ft])}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcValidUntil")}
          <DateField
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            className={field}
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcNorm")} ({t(unit.per100)})
          <input
            type="number"
            min="0"
            step="0.1"
            inputMode="decimal"
            value={norm}
            onChange={(e) => setNorm(e.target.value)}
            className={field}
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("fcLimit")} ({t(unit.unit)})
        <input
          type="number"
          min="0"
          step="1"
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className={field}
        />
      </label>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("save")}
      </button>
    </form>
  );
}
