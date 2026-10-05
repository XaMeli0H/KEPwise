"use client";

// «Исправить пробег» на самом акте передачи (221, владелец 05.10) — только у админа фирмы.
// Админ вписывает
// верное число и причину; акт и его PDF не меняются — в журнал пробега встаёт верная
// точка, а точка акта аннулируется. Верное число обязательно: голое аннулирование не
// опускает пробег, если точка акта была у машины единственной (прогулка 05.10).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { correctHandoverOdometer } from "@/lib/actions/fuel-odometer";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";

/**
 * Строка акта с карандашом справа (владелец 05.10: «просто карандаш, только у админа»).
 * Строку рисует сервер и передаёт сюда детьми — ссылка на акт остаётся как была, а форма
 * исправления раскрывается под ней по нажатию на карандаш.
 */
export function ActOdometerFix({ handoverId, children }: { handoverId: string; children: React.ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Карандаш поверх правого края карточки, а не рядом: иначе строка с ним уже
          соседних, и список рассыпается по ширине. Место под него карточка оставляет сама. */}
      <div className="relative">
        {children}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t("odoActFix")}
          title={t("odoActFix")}
          aria-expanded={open}
          className="absolute right-1 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
        >
          <AppIcon name="pencil" className="size-4" />
        </button>
      </div>
      {open && <FixForm handoverId={handoverId} onClose={() => setOpen(false)} />}
    </>
  );
}

function FixForm({ handoverId, onClose }: { handoverId: string; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [km, setKm] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, run] = useGuardedSubmit();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("fuelVoidReasonRequired"));
      return;
    }
    if (pending || confirming) return;
    setError(null);
    // Подтверждение — ДО перехода: окно внутри `run` попадает в тот же переход, а переход
    // ждёт ответа из окна, и кнопка крутится вечно (как у аннулирования показания).
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("odoActFixHint"));
    } finally {
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      try {
        const r = await correctHandoverOdometer(handoverId, Number(km), reason);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        onClose();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="mt-1 space-y-2 rounded-xl border border-border p-2">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("odoActFixHint")}</p>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_ODOMETER}
        value={km}
        onChange={(e) => setKm(e.target.value)}
        placeholder={t("odoActFixCorrectKm")}
        aria-label={t("odoActFixCorrectKm")}
        autoFocus
        required
      />
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={300}
        placeholder={t("reasonLabel")}
        aria-label={t("reasonLabel")}
        required
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={pending || confirming} className="shrink-0">
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending || confirming} className="flex-1">
          {t("odoActFix")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
