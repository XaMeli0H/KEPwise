// Выбор места вещи с «+ Новое место» прямо в списке (спек 6.1): у новой фирмы
// мест ещё нет, и заводить их отдельной страницей перед первой вещью — лишний
// круг. Новое место создаётся сразу (createPlace) и встаёт выбранным.
"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { createPlace } from "@/lib/actions/inventory";
import { Spinner } from "@/components/ui/spinner";

export type PlaceOption = { id: string; name: string };

const NEW = "__new__";

export function PlacePicker({
  places,
  value,
  onChange,
  onCreated,
  canCreate = true,
  id = "inv-place",
}: {
  /** Только неархивные места локации. */
  places: PlaceOption[];
  value: string;
  onChange: (placeId: string) => void;
  /** Новое место — родитель добавляет его в свой список. */
  onCreated: (place: PlaceOption) => void;
  canCreate?: boolean;
  id?: string;
}) {
  const { t, tError } = useI18n();
  // Мест нет — сразу поле нового места: выбирать не из чего.
  const [adding, setAdding] = useState(places.length === 0 && canCreate);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useGuardedSubmit();
  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  const create = () => {
    const clean = name.trim();
    if (!clean) {
      setError(t("invErrPlaceNameInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const { id: placeId } = await createPlace({ kind: "room", name: clean });
        onCreated({ id: placeId, name: clean });
        onChange(placeId);
        setName("");
        setAdding(false);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-2">
      {!adding && (
        <select
          id={id}
          value={value}
          onChange={(e) => {
            if (e.target.value === NEW) {
              setAdding(true);
              return;
            }
            onChange(e.target.value);
          }}
          className={field}
          required
        >
          <option value="">{t("invPickPlace")}</option>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {canCreate && <option value={NEW}>＋ {t("invNewPlace")}</option>}
        </select>
      )}
      {adding && (
        <div className="space-y-1">
          {places.length === 0 && <p className="text-xs text-muted-foreground">{t("invNoPlacesYet")}</p>}
          <div className="flex gap-2">
            <input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                // Enter в поле места не отправляет всю форму вещи — только создаёт место.
                if (e.key === "Enter") {
                  e.preventDefault();
                  create();
                }
              }}
              maxLength={80}
              placeholder={t("invNewPlacePlaceholder")}
              className={field}
              autoFocus={places.length > 0}
            />
            <button
              type="button"
              onClick={create}
              disabled={pending}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {pending && <Spinner />}
              {t("invAddPlace")}
            </button>
          </div>
          {places.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
              className="text-xs text-muted-foreground underline"
            >
              {t("invPickExistingPlace")}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
