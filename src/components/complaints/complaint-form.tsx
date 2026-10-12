// src/components/complaints/complaint-form.tsx
"use client";

import { useState } from "react";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { addComplaint, updateComplaint, deleteComplaint } from "@/lib/actions/complaints";
import type {
  Complaint,
  ComplaintType,
  ComplaintGlsStatus,
  ComplaintInternalStatus,
  Tour,
} from "@/types/database";
import type { DriverOption } from "@/lib/complaints/query";
import { DateField } from "@/components/ui/date-field";

function todayISO() {
  return localToday();
}

export function ComplaintForm({
  drivers,
  tours = [],
  complaint,
}: {
  drivers: DriverOption[];
  tours?: Tour[];
  complaint?: Complaint;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const editing = Boolean(complaint);

  const [parcel, setParcel] = useState(complaint?.parcel_number ?? "");
  const [driverId, setDriverId] = useState(complaint?.driver_id ?? "");
  const [date, setDate] = useState(complaint?.occurred_on ?? todayISO());
  const [type, setType] = useState<ComplaintType>(complaint?.type ?? "damage");
  const [description, setDescription] = useState(complaint?.description ?? "");
  const [gls, setGls] = useState<ComplaintGlsStatus>(complaint?.gls_status ?? "open");
  const [internal, setInternal] = useState<ComplaintInternalStatus>(
    complaint?.internal_status ?? "open",
  );
  const [tourId, setTourId] = useState(complaint?.tour_id ?? "");
  // «＋ Новый тур»: вводится номер, тур создастся при сохранении жалобы
  // (find-or-create на сервере) — управление турами живёт в «Сотрудниках».
  const [newTourMode, setNewTourMode] = useState(false);
  const [newTourNumber, setNewTourNumber] = useState("");
  const [value, setValue] = useState(complaint ? String(complaint.value) : "");
  // Текст причины, а не флаг: раньше любая ошибка показывала «Нет жалоб».
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !description.trim()) return;
    setError(null);
    start(async () => {
      try {
        const payload = {
          parcelNumber: parcel,
          driverId: driverId || null,
          occurredOn: date,
          type,
          description: description.trim(),
          glsStatus: gls,
          internalStatus: internal,
          ...(newTourMode
            ? { tourNumber: newTourNumber.trim() || null }
            : { tourId: tourId || null }),
          value: Number(value) || 0,
        };
        if (complaint) {
          await updateComplaint({ id: complaint.id, ...payload });
          router.push(`/complaints/${complaint.id}`);
        } else {
          const id = await addComplaint(payload);
          router.push(`/complaints/${id}`);
        }
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  // Удаление насовсем (архива у жалоб нет) и вместе с фото бумаг — поэтому
  // только после подтверждения: кнопка стоит сразу под «Сохранить».
  const remove = async () => {
    if (!complaint) return;
    if (!(await confirm(t("complaintDeleteConfirm")))) return;
    setError(null);
    start(async () => {
      try {
        await deleteComplaint(complaint.id);
        router.push("/complaints");
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("complaintParcel")}
          <input type="text" value={parcel} onChange={(e) => setParcel(e.target.value)} className={field} />
        </label>
        <label className={label}>
          {t("repairDate")}
          <DateField value={date} onChange={(e) => setDate(e.target.value)} className={field} required />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("complaintDriver")}
          {drivers.length === 0 && <span className="block text-sm">{t("emptyNoDriversHint")}</span>}
          <select value={driverId} onChange={(e) => setDriverId(e.target.value)} className={field}>
            <option value="">—</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>{d.full_name}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("tour")}
          {newTourMode ? (
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newTourNumber}
                onChange={(e) => setNewTourNumber(e.target.value)}
                placeholder="6402"
                className={field}
              />
              <button
                type="button"
                onClick={() => setNewTourMode(false)}
                aria-label={t("cancel")}
                className="min-h-11 shrink-0 rounded-xl border border-border px-3 text-sm text-muted-foreground"
              >
                ✕
              </button>
            </div>
          ) : (
            <select
              value={tourId}
              onChange={(e) => {
                if (e.target.value === "__new__") {
                  setNewTourMode(true);
                  return;
                }
                setTourId(e.target.value);
              }}
              className={field}
            >
              <option value="">—</option>
              {tours.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.tour_number}
                  {tr.zone ? ` · ${tr.zone}` : ""}
                </option>
              ))}
              <option value="__new__">＋ {t("createNewTour")}…</option>
            </select>
          )}
        </label>
      </div>
      <label className={label}>
        {t("complaintType")}
        <select value={type} onChange={(e) => setType(e.target.value as ComplaintType)} className={field}>
          <option value="damage">{t("complaintDamage")}</option>
          <option value="loss">{t("complaintLoss")}</option>
          <option value="delay">{t("complaintDelay")}</option>
          <option value="other">{t("complaintOther")}</option>
        </select>
      </label>
      <label className={label}>
        {t("complaintDesc")}
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-xl border border-border bg-card p-3 text-sm" rows={2} required />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("complaintGls")}
          <select value={gls} onChange={(e) => setGls(e.target.value as ComplaintGlsStatus)} className={field}>
            <option value="open">{t("glsOpen")}</option>
            <option value="submitted">{t("glsSubmitted")}</option>
            <option value="accepted">{t("glsAccepted")}</option>
            <option value="rejected">{t("glsRejected")}</option>
          </select>
        </label>
        <label className={label}>
          {t("complaintInternal")}
          <select value={internal} onChange={(e) => setInternal(e.target.value as ComplaintInternalStatus)} className={field}>
            <option value="open">{t("repairOpen")}</option>
            <option value="in_progress">{t("repairInProgress")}</option>
            <option value="resolved">{t("repairDone")}</option>
          </select>
        </label>
      </div>
      <label className={label}>
        {t("complaintValue")} €
        <input type="number" inputMode="decimal" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} className={field} />
      </label>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("save")}
      </button>
      {editing && (
        <button type="button" onClick={() => void remove()} disabled={pending} className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50">
          {t("delete")}
        </button>
      )}
      {dialog}
    </form>
  );
}
