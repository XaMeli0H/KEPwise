// Форма топливной карты (создание/правка). Провайдер по умолчанию Hoyer.
"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addCard, updateCard } from "@/lib/actions/cards";
import { Spinner } from "@/components/ui/spinner";
import type { FuelCard, FuelCardFuelType } from "@/types/database";
import { CARD_FUEL_KEY, CARD_FUEL_TYPES, cardUnitKeys } from "@/lib/cards/units";

export function CardForm({
  card,
  returnTo,
}: {
  card?: FuelCard;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [pending, start] = useGuardedSubmit();
  // Вход с предпросмотра выписки: «Завести карту» приносит из файла номер и метку
  // («KURIER 7»), чтобы человек не переписывал их руками и не ошибся в цифре. Только для
  // новой карты — у правки значения берутся из самой карты. Держателя адрес не несёт:
  // карту выдают мастером передачи, под подпись.
  const prefill = card ? null : params;
  const [provider, setProvider] = useState(card?.provider ?? "Hoyer");
  const [fuelType, setFuelType] = useState<FuelCardFuelType>(card?.fuel_type ?? "diesel");
  const unit = cardUnitKeys(fuelType);
  const [cardNumber, setCardNumber] = useState(card?.card_number ?? prefill?.get("number") ?? "");
  const [label, setLabel] = useState(card?.label ?? prefill?.get("label") ?? "");
  const [validUntil, setValidUntil] = useState(card?.valid_until ?? "");
  const [norm, setNorm] = useState(card?.consumption_norm != null ? String(card.consumption_norm) : "");
  const [limit, setLimit] = useState(
    card?.monthly_limit_liters != null ? String(card.monthly_limit_liters) : "",
  );
  const [note, setNote] = useState(card?.note ?? "");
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
      label,
      validUntil: validUntil || null,
      consumptionNorm: norm === "" ? null : Number(norm),
      monthlyLimitLiters: limit === "" ? null : Number(limit),
      note,
    };
    start(async () => {
      const r = card ? await updateCard(card.id, input) : await addCard(input);
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      if (returnTo) {
        router.push(returnTo);
        return;
      }
      router.refresh();
      if (!card) {
        setCardNumber("");
        setLabel("");
        setValidUntil("");
        setNorm("");
        setLimit("");
        setNote("");
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcNumber")}
          <input
            value={cardNumber}
            onChange={(e) => setCardNumber(e.target.value)}
            inputMode="numeric"
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("fcProvider")}
          <input value={provider} onChange={(e) => setProvider(e.target.value)} className={field} />
        </label>
      </div>
      {/* Метка «KURIER N» — место карты в маршрутном листе; по ней карту узнают в выписке
          провайдера. Уникальна среди неархивных карт, поэтому пустая — это нормально. */}
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("fcLabel")}
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} className={field} />
      </label>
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
          <input
            type="date"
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
