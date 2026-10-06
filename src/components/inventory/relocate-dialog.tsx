// «В другую локацию» (спек 2, п. 11): вещь переезжает в другую локацию фирмы,
// где у человека есть правка «Инвентаря». Место выбирается из мест той
// локации — завести новое там можно только из неё самой. Номер остаётся,
// журнал едет с вещью. После переноса карточки в этой локации нет — уводим в
// реестр, и он говорит словами, куда вещь уехала.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { moveItemToLocation } from "@/lib/actions/inventory";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";

export type RelocateTargetOption = { id: string; label: string; places: { id: string; name: string }[] };

export function RelocateDialog({ itemId, targets }: { itemId: string; targets: RelocateTargetOption[] }) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const target = targets.find((x) => x.id === targetId) ?? null;
  const [placeId, setPlaceId] = useState(target?.places[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const pickTarget = (id: string) => {
    setTargetId(id);
    setPlaceId(targets.find((x) => x.id === id)?.places[0]?.id ?? "");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || !placeId) {
      setError(t("invPickPlaceFirst"));
      return;
    }
    if (!(await confirm(tf("invRelocateConfirm", { to: target.label }), t("invActRelocate")))) return;
    setError(null);
    start(async () => {
      try {
        await moveItemToLocation(itemId, target.id, placeId, note.trim() || null);
        router.replace(`/inventory?moved=${encodeURIComponent(target.label.slice(0, 80))}`);
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("invRelocateHint")}</p>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs text-muted-foreground">{t("invRelocateTarget")}</legend>
        {targets.map((d) => (
          <label
            key={d.id}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 text-sm"
          >
            <input
              type="radio"
              name="target"
              value={d.id}
              checked={targetId === d.id}
              onChange={() => pickTarget(d.id)}
              className="size-4"
            />
            <span className="min-w-0 truncate">{d.label}</span>
          </label>
        ))}
      </fieldset>
      {target && target.places.length === 0 ? (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">{tf("invRelocateNoPlaces", { to: target.label })}</p>
      ) : (
        <label className={sheetLabel}>
          {t("invPlace")}
          <select value={placeId} onChange={(e) => setPlaceId(e.target.value)} className={sheetField} required>
            {target?.places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={sheetLabel}>
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} disabled={!target || !placeId} label={t("invActRelocate")} />
      {dialog}
    </form>
  );
}
