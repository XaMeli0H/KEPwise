// «Восстановить» списанную вещь (спек 6.2, 12 «списали не то») — с причиной.
// Если её место тем временем ушло в архив, база попросит новое место — форма
// спрашивает его сразу.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { restoreItem } from "@/lib/actions/inventory";
import { PlacePicker, type PlaceOption } from "@/components/inventory/place-picker";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";

export function RestoreDialog({
  itemId,
  basePath,
  placeArchived,
  places: initialPlaces,
}: {
  itemId: string;
  basePath: string;
  /** Прежнее место в архиве — нужно новое. */
  placeArchived: boolean;
  places: PlaceOption[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [places, setPlaces] = useState(initialPlaces);
  const [placeId, setPlaceId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    if (placeArchived && !placeId) {
      setError(t("invPickPlaceFirst"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await restoreItem(itemId, reason.trim(), placeArchived ? placeId : null);
        router.replace(basePath, { scroll: false });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("invRestoreHint")}</p>
      <label className={sheetLabel}>
        {t("invRestoreReason")}
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          className={sheetField}
          required
          autoFocus
        />
      </label>
      {placeArchived && (
        <div className={sheetLabel}>
          <p className="text-warning">{t("invRestorePlaceArchived")}</p>
          <PlacePicker
            id="inv-restore-place"
            places={places}
            value={placeId}
            onChange={setPlaceId}
            onCreated={(p) => setPlaces((prev) => [...prev, p].sort((a, b) => a.name.localeCompare(b.name)))}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invActRestore")} />
    </form>
  );
}
