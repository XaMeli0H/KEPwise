// «Изменить, где место» (спек 2026-10-08 § 4): комната → общее место фирмы, общее
// место → комната выбранной локации, комната → комната другой локации. Вещи места едут
// вместе с ним — каждой не списанной база пишет событие `moved`. Место-локацию
// переложить нельзя: диалог для неё не открывают. Отказ базы (идёт пересчёт, имя
// занято в новом месте) объясняется словами через invErr….
"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { relocatePlace } from "@/lib/actions/inventory";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";

export type RelocateTarget = { orgId: string; label: string };

export function RelocatePlaceDialog({
  place,
  locations,
  onClose,
  onDone,
}: {
  place: { id: string; label: string; kind: "room" | "shared"; locationOrgId: string | null };
  /** Локации, в которые человек может положить комнату (он в них состоит). */
  locations: RelocateTarget[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useGuardedSubmit();
  const canRoom = locations.length > 0;
  // По умолчанию — нынешний вид места: «Сохранить» закрыт, пока человек не выбрал другое
  // (иначе общее место открывалось с «Комнатой» и один клик прятал его от других локаций).
  const [kind, setKind] = useState<"room" | "shared">(place.kind);
  const [orgId, setOrgId] = useState(
    locations.find((l) => l.orgId === place.locationOrgId)?.orgId ?? locations[0]?.orgId ?? "",
  );
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Фокус — внутрь диалога (на выбранный вариант), чтобы клавиатура и читалка были в нём.
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, []);

  // Escape закрывает, где бы ни был фокус; пока идёт сохранение — нет.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pending, onClose]);

  const unchanged = kind === place.kind && (kind === "shared" || orgId === place.locationOrgId);
  const invalid = kind === "room" && !orgId;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (unchanged || invalid) return;
    setError(null);
    start(async () => {
      try {
        await relocatePlace(place.id, kind === "shared" ? { kind: "shared" } : { kind: "room", locationOrgId: orgId });
        onDone();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const radio = "flex min-h-11 items-center gap-3 rounded-xl border border-border bg-background px-3 text-sm";

  const backdrop = useBackdropDismiss(onClose);
  // Портал в body: диалог живёт внутри строки списка, а `position: fixed` внутри карточки
  // считается от неё (см. confirm-dialog.tsx).
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/40 p-4"
      {...backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-relocate-title"
    >
      <form
        ref={formRef}
        onSubmit={submit}
        className="max-h-[85dvh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-lg"
      >
        <div>
          <h2 id="inv-relocate-title" className="text-base font-semibold">
            {t("invPlaceRelocate")}
          </h2>
          <p className="text-sm text-muted-foreground">{place.label}</p>
        </div>
        <fieldset className="space-y-2">
          <label className={radio}>
            <input type="radio" name="inv-relocate-kind" checked={kind === "shared"} onChange={() => setKind("shared")} />
            {t("invPlaceRelocateShared")}
          </label>
          <label className={`${radio} ${canRoom ? "" : "opacity-50"}`}>
            <input
              type="radio"
              name="inv-relocate-kind"
              checked={kind === "room"}
              disabled={!canRoom}
              onChange={() => setKind("room")}
            />
            {t("invPlaceRelocateRoom")}
          </label>
        </fieldset>
        {kind === "room" && canRoom && (
          <label className={sheetLabel}>
            {t("invPlaceLocationField")}
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={sheetField}>
              {locations.map((l) => (
                <option key={l.orgId} value={l.orgId}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {!canRoom && <p className="text-xs text-muted-foreground">{t("invPlaceRelocateNoLocation")}</p>}
        <p className="text-xs text-muted-foreground">{t("invPlaceRelocateHint")}</p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 shrink-0 rounded-xl border border-border px-4 text-sm text-muted-foreground hover:bg-muted"
          >
            {t("cancel")}
          </button>
          <SheetSubmit pending={pending} disabled={unchanged || invalid} label={t("save")} />
        </div>
      </form>
    </div>,
    document.body,
  );
}
