// «Переместить» внутри локации (спек 6.2): место + уточнение (полка, стол),
// деловая дата и заметка. Новое место заводится прямо здесь.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { moveItem } from "@/lib/actions/inventory";
import { PlacePicker, type PlaceOption } from "@/components/inventory/place-picker";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";

export function MoveDialog({
  itemId,
  basePath,
  places: initialPlaces,
  currentPlaceId,
  currentDetail,
}: {
  itemId: string;
  basePath: string;
  places: PlaceOption[];
  currentPlaceId: string;
  currentDetail: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [places, setPlaces] = useState(initialPlaces);
  const [placeId, setPlaceId] = useState(currentPlaceId);
  const [detail, setDetail] = useState(currentDetail ?? "");
  const [day, setDay] = useState(localToday);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const unchanged = placeId === currentPlaceId && detail.trim() === (currentDetail ?? "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeId) {
      setError(t("invPickPlaceFirst"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await moveItem(itemId, placeId, detail.trim() || null, note.trim() || null, day || null);
        router.replace(basePath, { scroll: false });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className={sheetLabel}>
        <label htmlFor="inv-move-place">{t("invPlace")}</label>
        <PlacePicker
          id="inv-move-place"
          places={places}
          value={placeId}
          onChange={setPlaceId}
          onCreated={(p) => setPlaces((prev) => [...prev, p].sort((a, b) => a.name.localeCompare(b.name)))}
        />
      </div>
      <label className={sheetLabel}>
        {t("invPlaceDetail")}
        <input
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          maxLength={80}
          placeholder={t("invPlaceDetailPlaceholder")}
          className={sheetField}
        />
      </label>
      <label className={sheetLabel}>
        {t("invOccurredOn")}
        <input type="date" value={day} max={localToday()} onChange={(e) => setDay(e.target.value)} className={sheetField} />
      </label>
      <label className={sheetLabel}>
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} disabled={unchanged} label={t("invActMove")} />
    </form>
  );
}
