"use client";

// Действия над заправкой: пересчёт привязки (кнопка списка), ручная привязка к машине и
// аннулирование строки (карточка заправки).
//
// Обе правки карточки спрятаны за кнопкой и раскрываются по одной: аннулирование
// неснимаемо (решение 15), и держать его открытой красной формой рядом с обычной
// привязкой — приглашение нажать не то. Причина и заметка обязательны — без них через
// полгода никто не вспомнит, почему строка не считается.
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { overrideVehicle, voidTransaction } from "@/lib/actions/fuel-transactions";
import { recomputeAll } from "@/lib/actions/fuel-statements";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";

/** `location` — имя другой локации компании (201): машина депо; своя локация — null. */
export type VehicleOption = { id: string; fleet_number: string; plate_number: string; location?: string | null; is_archived?: boolean };

/** «Пересчитать»: догоняет привязку и цену после заведения карты, передачи или новой цены. */
export function RecomputeButton() {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);

  const click = () =>
    run(async () => {
      setStatus(null);
      try {
        const r = await recomputeAll();
        if (!r.ok) {
          setStatus({ text: tError(r.error), warn: true });
          return;
        }
        const done = interpolate(t("fuelRecomputeDone"), { n: r.updated ?? 0 });
        // Часть строк не пересчиталась — это не «готово»: молчание здесь означало бы,
        // что человек считает суммы полными.
        setStatus(
          r.failed
            ? { text: `${done} · ${t("fuelRecomputePartial")}`, warn: true }
            : { text: done, warn: false },
        );
        router.refresh();
      } catch (e) {
        setStatus({ text: tError(errorCode(e)), warn: true });
      }
    });

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" onClick={click} loading={pending} disabled={pending}>
        {t("fuelRecompute")}
      </Button>
      {status && (
        <p
          role="status"
          className={`text-right text-xs ${status.warn ? "text-warning" : "text-muted-foreground"}`}
        >
          {status.text}
        </p>
      )}
    </div>
  );
}

type Open = "none" | "override" | "void";

export function TransactionActions({
  txId,
  vehicles,
  hasOverride,
}: {
  txId: string;
  /** Неархивные машины организации: архивной привязка запрещена и в действии. */
  vehicles: VehicleOption[];
  hasOverride: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Open>("none");
  const overrideRef = useRef<HTMLButtonElement>(null);
  const voidRef = useRef<HTMLButtonElement>(null);

  const close = (from: Open) => {
    setOpen("none");
    requestAnimationFrame(() => (from === "void" ? voidRef : overrideRef).current?.focus());
  };

  return (
    <div className="space-y-2">
      {open === "none" && (
        <div className="flex flex-wrap gap-2">
          <Button ref={overrideRef} variant="secondary" onClick={() => setOpen("override")} className="flex-1">
            {t("fuelTxOverride")}
          </Button>
          <Button
            ref={voidRef}
            variant="secondary"
            onClick={() => setOpen("void")}
            className="flex-1 border border-danger/40 bg-transparent! text-danger!"
          >
            {t("fuelTxVoid")}
          </Button>
        </div>
      )}
      {open === "override" && (
        <OverrideForm txId={txId} vehicles={vehicles} hasOverride={hasOverride} onClose={() => close("override")} />
      )}
      {open === "void" && <VoidForm txId={txId} onClose={() => close("void")} />}
    </div>
  );
}

function OverrideForm({
  txId,
  vehicles,
  hasOverride,
  onClose,
}: {
  txId: string;
  vehicles: VehicleOption[];
  hasOverride: boolean;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [vehicleId, setVehicleId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [pending, run] = useGuardedSubmit();

  const save = (id: string | null, text: string) =>
    run(async () => {
      setError(null);
      setWarning(null);
      try {
        const r = await overrideVehicle(txId, id, text);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        // Привязка записана, а нетто пересчитать не удалось — скажем прямо, иначе человек
        // решит, что цена не подставилась вовсе.
        if (r.recomputed === false) {
          setWarning(t("fuelRecomputePartial"));
          router.refresh();
          return;
        }
        onClose();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!vehicleId || !note.trim()) {
          setError(t(vehicleId ? "fuelOverrideNoteRequired" : "pickVehicleTitle"));
          return;
        }
        save(vehicleId, note);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          onClose();
        }
      }}
      className="space-y-3 rounded-2xl border border-border p-3"
    >
      <div>
        <Label htmlFor={`${uid}-vehicle`}>{t("vehicle")}</Label>
        <Select
          id={`${uid}-vehicle`}
          value={vehicleId}
          onChange={(e) => setVehicleId(e.target.value)}
          autoFocus
          required
        >
          {/* Тот же ключ, что и у ошибки ниже: «выбери машину» — одна мысль, и в списке, и
              в отказе. Ключ общий с выбором машины в автопарке (pickVehicleTitle): фраза
              дословно та же, и два ключа под один текст расходятся при первой же правке. */}
          <option value="">{t("pickVehicleTitle")}</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.plate_number} · № {v.fleet_number}
              {v.location ? ` · ${v.location}` : ""}
              {/* Ушла в архив после даты заправки (230): выбрать можно, но видно, что она не в парке. */}
              {v.is_archived ? ` · ${t("archivedLabel")}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${uid}-note`}>{t("note")}</Label>
        <Input
          id={`${uid}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {warning && (
        <p role="status" className="text-sm text-warning">
          {warning}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={pending} className="shrink-0">
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending} className="flex-1">
          {t("fuelTxOverride")}
        </Button>
      </div>
      {hasOverride && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => save(null, "")}
          disabled={pending}
          className="w-full text-muted-foreground"
        >
          {t("fuelTxOverrideClear")}
        </Button>
      )}
    </form>
  );
}

function VoidForm({ txId, onClose }: { txId: string; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const { confirm, dialog } = useConfirm();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Синхронный замок: два клика в один тик проскакивают мимо disabled (тот применяется
  // только на ре-рендере) и открывали второе окно, оставляя первое обещание навсегда
  // неразрешённым — тот же класс, что и почищенная петля с confirm внутри перехода.
  const confirmingRef = useRef(false);
  const [pending, run] = useGuardedSubmit();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("fuelVoidReasonRequired"));
      return;
    }
    if (confirmingRef.current || pending) return;
    setError(null);
    // Подтверждение — ДО начала перехода, а не внутри него. Внутри `run` окно не
    // появляется вовсе: его состояние попадает в тот же переход, а переход ждёт ответа
    // из этого окна — кнопка крутится вечно, и аннулирование молча не происходит
    // (поймано проверкой глазами 16.09).
    confirmingRef.current = true;
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("fuelTxVoidHint"));
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      try {
        const r = await voidTransaction(txId, reason);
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
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        // Пока открыто окно подтверждения, Escape принадлежит ему: закрыть форму под
        // окном значило бы оставить висеть обещание, которое никто не разрешит.
        if (e.key === "Escape" && !pending && !confirming) {
          e.preventDefault();
          onClose();
        }
      }}
      className="space-y-3 rounded-2xl border border-danger/40 p-3"
    >
      <p className="text-xs leading-snug text-muted-foreground">{t("fuelTxVoidHint")}</p>
      <div>
        <Label htmlFor={`${uid}-reason`}>{t("reasonLabel")}</Label>
        <Input
          id={`${uid}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={300}
          autoFocus
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          disabled={pending || confirming}
          className="shrink-0"
        >
          {t("cancel")}
        </Button>
        <Button
          type="submit"
          variant="danger"
          loading={pending}
          disabled={pending || confirming}
          className="flex-1"
        >
          {t("fuelTxVoid")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
