"use client";

// «Перенести / сдвинуть дни» (§ 6.5 спека): ввёл не тому — перенести к другому
// сотруднику; работа записана в воскресенье, а понедельник пуст — сдвинуть на +1.
// Занятая цель — вопрос «заменить?» с датами, без молчаливой перезаписи.
import { useEffect, useState } from "react";
import { listMonthEmployees } from "@/lib/actions/worktime";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { monthBounds } from "@/lib/fleet-usage/calendar";
import { WtModal, modalButton, modalPrimary } from "./modal";
import type { WriteResult } from "./use-worktime-write";
import { DateField } from "@/components/ui/date-field";

export interface MoveInput {
  toEmployeeId: string;
  from: string;
  to: string;
  shiftDays: number;
  replace: boolean;
}

const fieldClass =
  "mt-0.5 min-h-11 w-full rounded-lg border border-border bg-card px-2 text-base text-foreground outline-none ring-blue-500 focus:ring-2";

export function MoveDaysDialog({
  employeeId,
  employeeName,
  month,
  move,
  onDone,
  onClose,
}: {
  employeeId: string;
  employeeName: string;
  month: string;
  move: (input: MoveInput) => Promise<WriteResult<{ batchId: string | null }>>;
  /** Записано (batchId null — переносить было нечего). */
  onDone: (batchId: string | null) => void;
  onClose: () => void;
}) {
  const { t, tf, tError } = useI18n();
  const { first, last } = monthBounds(month);
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(last);
  const [target, setTarget] = useState(employeeId);
  const [shift, setShift] = useState("1");
  const [people, setPeople] = useState<{ id: string; name: string; code: string | null }[] | null>(null);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Состав месяца — только когда окно открыто (одна функция месяца, не на каждой странице).
  useEffect(() => {
    let alive = true;
    listMonthEmployees(month)
      .then((list) => alive && setPeople(list))
      .catch((e) => alive && setPeopleError(errorCode(e) ?? "error"));
    return () => {
      alive = false;
    };
  }, [month]);

  const shiftDays = Number(shift.trim() === "" ? "0" : shift.trim().replace(/^\+/, ""));
  const localError = !from || !to || to < from
    ? "wtMoveBadRange"
    : !Number.isInteger(shiftDays) || Math.abs(shiftDays) > 366
      ? "wtMoveBadShift"
      : target === employeeId && shiftDays === 0
        ? "wtMoveNothing"
        : null;

  const submit = async (replace: boolean) => {
    if (localError) {
      setError(t(localError));
      return;
    }
    setBusy(true);
    setError(null);
    const res = await move({ toEmployeeId: target, from, to, shiftDays, replace });
    setBusy(false);
    if (res.ok) {
      onDone(res.value.batchId);
      onClose();
      return;
    }
    if (!("error" in res)) return;
    if (res.error.startsWith("errWorktimeTargetHasDays")) {
      setConflict(tError(res.error));
      return;
    }
    setError(tError(res.error));
  };

  return (
    <WtModal title={t("wtMoveTitle")} onClose={onClose}>
      <p className="mb-3 text-xs text-muted-foreground">{t("wtMoveHint")}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-muted-foreground">
          {t("wtMoveFrom")}
          <DateField value={from} min={first} max={last} onChange={(e) => setFrom(e.target.value)} className={fieldClass} />
        </label>
        <label className="block text-xs text-muted-foreground">
          {t("wtMoveTo")}
          <DateField value={to} min={first} max={last} onChange={(e) => setTo(e.target.value)} className={fieldClass} />
        </label>
      </div>
      <label className="mt-2 block text-xs text-muted-foreground">
        {t("wtMoveTarget")}
        <select
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            if (e.target.value !== employeeId && shift === "1") setShift("0");
          }}
          className={fieldClass}
        >
          <option value={employeeId}>{tf("wtMoveSelf", { name: employeeName })}</option>
          {(people ?? [])
            .filter((p) => p.id !== employeeId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.code ? `${p.name} · ${p.code}` : p.name}
              </option>
            ))}
        </select>
      </label>
      {people === null && !peopleError ? <p className="mt-1 text-[11px] text-muted-foreground">{t("wtMoveLoading")}</p> : null}
      {peopleError ? <p className="mt-1 text-[11px] text-danger">{tError(peopleError)}</p> : null}
      <label className="mt-2 block text-xs text-muted-foreground">
        {t("wtMoveShift")}
        <input
          value={shift}
          inputMode="numeric"
          onChange={(e) => setShift(e.target.value)}
          className={fieldClass}
        />
        <span className="mt-0.5 block text-[11px]">{t("wtMoveShiftHint")}</span>
      </label>

      {conflict ? (
        <div role="alert" className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-xs">
          <p>{conflict}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setConflict(null)} className={modalButton}>
              {t("cancel")}
            </button>
            <button type="button" disabled={busy} onClick={() => void submit(true)} className={modalPrimary}>
              {t("wtMoveReplace")}
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}

      {!conflict && (
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={modalButton}>
            {t("cancel")}
          </button>
          <button type="button" disabled={busy} onClick={() => void submit(false)} className={modalPrimary}>
            {busy ? "…" : t("wtMoveApply")}
          </button>
        </div>
      )}
    </WtModal>
  );
}
