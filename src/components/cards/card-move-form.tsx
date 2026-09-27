// Перенос карты в другую локацию компании (меню «⋯» → «Перенести в другое депо», ?move=1).
// Решение владельца 28.09: выписку и счёт Hoyer получает фирма, топливо по депо не делится —
// перенос меняет только локацию карты. С картой едут передачи и PIN; заправки и счета
// остаются, где загружена выписка. Карта на руках — сначала принять (база откажет так же).
// Метка «KURIER N» не снимается молча (QA 28.09, U4): подтверждение говорит, что в целевой
// локации она занята и будет снята, а после переноса это повторяет плашка реестра. При переносе
// обратно — галочка «вернуть метку», если прошлый перенос её снял и она там свободна.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { moveCardToLocation } from "@/lib/actions/cards";
import { useConfirm } from "@/components/ui/confirm-dialog";

export type CardMoveTarget = {
  id: string;
  label: string;
  /** Метка карты занята в этой локации — перенос её снимет. */
  labelTaken?: boolean;
  /** Метка, которую можно вернуть при переносе сюда (прошлый перенос сняла её здесь). */
  restoreLabel?: string | null;
};

export function CardMoveForm({
  cardId,
  targets,
  holderName,
  cardLabel = "",
}: {
  cardId: string;
  targets: CardMoveTarget[];
  /** Метка «KURIER N» карты сейчас; пусто — без метки. */
  cardLabel?: string;
  /** Держатель сейчас; есть — переносить нельзя, пока карту не приняли. */
  holderName: string | null;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [target, setTarget] = useState<string>(targets[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [restore, setRestore] = useState(true);
  const { confirm, dialog } = useConfirm();
  const chosen = targets.find((d) => d.id === target) ?? null;

  if (holderName) {
    return (
      <div className="space-y-3">
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">{tf("fcMoveHeld", { name: holderName })}</p>
        <Link href="/cards/handover" className="inline-block text-sm font-medium text-accent underline">
          {t("fcMoveGoHandover")}
        </Link>
      </div>
    );
  }

  // Карточка после переноса в этой локации исчезает — поэтому спрашиваем ДО нажатия и
  // уводим в реестр сами (action не перерисовывает карточку, иначе на её месте был бы 404).
  const willRestore = !!chosen?.restoreLabel && restore;
  const submit = async () => {
    const to = chosen?.label ?? "";
    const parts = [tf("fcMoveConfirm", { to })];
    if (cardLabel && chosen?.labelTaken) parts.push(tf("fcMoveLabelWillDrop", { label: cardLabel, to }));
    if (willRestore) parts.push(tf("fcMoveLabelWillRestore", { label: chosen!.restoreLabel! }));
    parts.push(t("fcMoveUndoHint"));
    if (!(await confirm(parts.join(" ")))) return;
    start(async () => {
      setError(null);
      const r = await moveCardToLocation(cardId, target, willRestore).catch((e: unknown) => ({
        ok: false as const,
        error: errorCode(e),
        labelBefore: undefined,
        labelRestored: undefined,
      }));
      if (!r.ok) {
        setError(tError(r.error ?? "error"));
        return;
      }
      // Карточки в этой локации больше нет — уводим в реестр, а итог (и что стало с меткой)
      // реестр скажет словами: метку не снимаем и не возвращаем молча.
      const q = new URLSearchParams({ moved: to });
      if (r.labelBefore) q.set("labelDropped", r.labelBefore);
      if (r.labelRestored) q.set("labelRestored", r.labelRestored);
      else if (willRestore) q.set("labelKept", chosen!.restoreLabel!);
      router.replace(`/cards/registry?${q}`);
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("fcMoveHint")}</p>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs text-muted-foreground">{t("fcMoveTarget")}</legend>
        {targets.map((d) => (
          <label
            key={d.id}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3 text-sm"
          >
            <input
              type="radio"
              name="target"
              value={d.id}
              checked={target === d.id}
              onChange={() => setTarget(d.id)}
              className="size-4"
            />
            <span className="min-w-0 truncate">{d.label}</span>
          </label>
        ))}
      </fieldset>
      {cardLabel && chosen?.labelTaken && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning">
          {tf("fcMoveLabelWillDrop", { label: cardLabel, to: chosen.label })}
        </p>
      )}
      {chosen?.restoreLabel && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={restore}
            onChange={(e) => setRestore(e.target.checked)}
            className="size-4"
          />
          <span>{tf("fcMoveRestoreLabel", { label: chosen.restoreLabel, to: chosen.label })}</span>
        </label>
      )}
      <button
        type="button"
        disabled={pending || !target}
        onClick={submit}
        className="min-h-11 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("fcMoveSubmit")}
      </button>
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
