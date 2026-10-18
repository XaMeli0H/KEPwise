// src/components/complaints/complaint-form.tsx
"use client";

// Форма жалобы (новая и правка), спек «Экраны → Форма»:
// 1. посылки; 2. документ Auftraggeber; 3. даты поступления и доставки; 4. Tour-Nr / Fahrzeug-Nr →
// блок «Водитель»; 5. тип KEPwise (подсказка по причине Auftraggeber) и срок до сохранения;
// 6. описание и сумма. Водитель, срок и дубли спрашиваются у сервера на лету.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLeave } from "@/components/layout/use-leave";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDateTime } from "@/lib/i18n/datetime";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/date-time-field";
import { AppIcon } from "@/components/ui/app-icon";
import {
  addComplaint,
  deleteComplaint,
  findComplaintDuplicates,
  previewDriver,
  previewDueAt,
  previewPeople,
  reopenComplaint,
  updateComplaint,
  type ComplaintInput,
} from "@/lib/actions/complaints";
import { suggestKind } from "@/lib/complaints/reason-map";
import {
  decideDriver,
  isClosedStatus,
  isoToLocalMinute,
  sortComplaintPeople,
  tourSuggestions,
  type DriverPick,
} from "@/lib/complaints/form";
import type { ComplaintPerson, ComplaintTour } from "@/lib/complaints/people-server";
import type { DriverResolution } from "@/lib/complaints/driver-resolve";
import type { Complaint, ComplaintDriverSource, ComplaintKind, ComplaintStatus } from "@/types/database";
import { ParcelsField } from "./parcels-field";
import { ClientDocumentFields, hasClientDocData, type ClientDocValues } from "./client-document-fields";
import { DriverBlock } from "./driver-block";
import { SuggestInput } from "./suggest-input";

const KINDS: ComplaintKind[] = [
  "not_received",
  "wrong_delivery",
  "ase_place",
  "parcelshop",
  "not_delivered",
  "redirect_ignored",
  "pickup",
  "damage",
  "other",
  "information",
];
const DEBOUNCE_MS = 400;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Ответ сервера с задержкой и без гонок: устаревший ответ не перезаписывает новый. */
function useDebounced<T>(key: string, enabled: boolean, run: () => Promise<T>, apply: (v: T | null) => void) {
  const seq = useRef(0);
  const runRef = useRef(run);
  const applyRef = useRef(apply);
  useEffect(() => {
    runRef.current = run;
    applyRef.current = apply;
  });
  useEffect(() => {
    const my = ++seq.current;
    if (!enabled) {
      applyRef.current(null);
      return;
    }
    const timer = setTimeout(() => {
      runRef.current()
        .then((v) => {
          if (seq.current === my) applyRef.current(v);
        })
        .catch(() => {
          if (seq.current === my) applyRef.current(null);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, enabled]);
}

export function ComplaintForm({
  tours,
  people: initialPeople,
  peopleOn,
  timeZone,
  canSetState,
  complaint,
  extraParcels = [],
  driverName = "",
}: {
  tours: ComplaintTour[];
  /** Люди на дату `peopleOn` (доставка, иначе поступление) — для ручного выбора. */
  people: ComplaintPerson[];
  peopleOn: string;
  timeZone: string;
  /** Может задать землю в настройках (ссылка под «праздники не учтены»). */
  canSetState: boolean;
  complaint?: Complaint;
  extraParcels?: string[];
  driverName?: string;
}) {
  const { t, tError, locale } = useI18n();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const { confirm, dialog } = useConfirm();
  const editing = Boolean(complaint);

  // 1. Посылки
  const [parcel, setParcel] = useState(complaint?.parcel_number ?? "");
  const [extras, setExtras] = useState<string[]>(extraParcels);

  // 2. Документ Auftraggeber
  const [doc, setDoc] = useState<ClientDocValues>(() => ({
    clientTaskNo: complaint?.client_task_no ?? "",
    documentDue: complaint?.due_from_document ? isoToLocalMinute(complaint.due_at, timeZone) : "",
    clientTaskStatus: complaint?.client_task_status ?? "",
    carrierCategory: complaint?.carrier_category ?? "",
    carrierReason: complaint?.carrier_reason ?? "",
    clientFlags: complaint?.client_flags ?? {},
    infoRaw: complaint?.info_raw ?? "",
    handwrittenNote: complaint?.handwritten_note ?? "",
    deliveredInfo: complaint?.delivered_info ?? "",
    deliveryAddress: complaint?.delivery_address ?? "",
    clientDriverName: complaint?.client_driver_name ?? "",
  }));
  const patchDoc = (p: Partial<ClientDocValues>) => setDoc((d) => ({ ...d, ...p }));

  // 3. Даты
  const [receivedOn, setReceivedOn] = useState(complaint?.occurred_on ?? localToday());
  const [deliveredAt, setDeliveredAt] = useState(isoToLocalMinute(complaint?.delivered_at, timeZone));

  // 4. Туры и водитель
  const [tourNo, setTourNo] = useState(complaint?.client_tour_no ?? "");
  const [vehicleNo, setVehicleNo] = useState(complaint?.client_vehicle_no ?? "");
  const [driverId, setDriverId] = useState(complaint?.driver_id ?? "");
  const [driverSource, setDriverSource] = useState<ComplaintDriverSource | null>(complaint?.driver_source ?? null);
  const [byReceivedDate, setByReceivedDate] = useState(complaint?.driver_by_received_date ?? false);
  // Выбор человека не перезаписывается автоопределением. Сохранённый «вручную» — тоже.
  const [manual, setManual] = useState(complaint?.driver_source === "manual");
  const [resolution, setResolution] = useState<DriverResolution | null>(null);
  /** При правке: определён другой водитель — предлагаем «Подставить», не меняя молча. */
  const [suggestion, setSuggestion] = useState<DriverPick | null>(null);
  const applyPick = (p: DriverPick) => {
    setDriverId(p.driverId);
    setDriverSource(p.source);
    setByReceivedDate(p.byReceivedDate);
  };
  /** Для каких входных данных пришёл последний ответ определения. */
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);

  // 5. Тип и срок
  const [chosenKind, setKind] = useState<ComplaintKind | "">(complaint?.kind ?? "");
  const [kindConfirmed, setKindConfirmed] = useState(editing);
  const [due, setDue] = useState<{ dueAt: string | null; stateMissing: boolean } | null>(null);

  // 6. Описание и сумма
  const [description, setDescription] = useState(complaint?.description ?? "");
  const [value, setValue] = useState(complaint ? String(complaint.value) : "");

  const [error, setError] = useState<string | null>(null);
  const [dups, setDups] = useState<{ byTask?: { id: string; status: ComplaintStatus }; byParcel: { id: string }[] } | null>(null);
  const [reopenDue, setReopenDue] = useState("");

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground";
  const label = "block space-y-1 text-xs text-muted-foreground";
  // Без w-full: поле времени внутри держит свою ширину (w-28), иначе дата сжимается.
  const dateTimeField = field.replace("w-full ", "");

  const tourList = useMemo(() => tourSuggestions(tours), [tours]);
  const tourNumbers = [tourNo.trim(), vehicleNo.trim()].filter(Boolean);
  const driverDay = deliveredAt ? deliveredAt.slice(0, 10) : receivedOn;

  // Люди на день доставки: список приходит со страницы, при смене дня — заново.
  const [people, setPeople] = useState(() => ({ on: peopleOn, list: sortComplaintPeople(initialPeople, locale) }));
  useDebounced(
    `people|${driverDay}`,
    isDate(driverDay) && driverDay !== people.on,
    () => previewPeople(driverDay),
    (list) => {
      if (list) setPeople({ on: driverDay, list: sortComplaintPeople(list, locale) });
    },
  );

  // Определение водителя: при правке — когда человек поменял входные данные или когда
  // водителя у жалобы нет (подсказать, кого выбрать). Сохранённого водителя не трогаем.
  const driverKey = [tourNumbers.join(","), deliveredAt, receivedOn, doc.clientDriverName.trim()].join("|");
  const [initialDriverKey] = useState(driverKey);
  const driverInputsChanged = driverKey !== initialDriverKey;
  const askDriver =
    (!editing || driverInputsChanged || !complaint?.driver_id) && isDate(receivedOn) && (tourNumbers.length > 0 || Boolean(doc.clientDriverName.trim()));
  const resolving = askDriver && resolvedKey !== driverKey;
  useDebounced(
    `driver|${driverKey}`,
    askDriver,
    () =>
      previewDriver({
        deliveredAt: deliveredAt || null,
        receivedOn,
        tourNumbers,
        clientName: doc.clientDriverName.trim() || undefined,
      }),
    (r) => {
      setResolvedKey(driverKey);
      setResolution(r);
      const d = decideDriver({ editing, manual, currentDriverId: driverId, resolution: r, hasDeliveredAt: Boolean(deliveredAt) });
      if (d.action === "suggest") {
        setSuggestion(d);
        return;
      }
      setSuggestion(null);
      if (d.action === "apply") applyPick(d);
    },
  );

  // Тип: подсказка по причине Auftraggeber, пока человек не выбрал сам.
  const suggested = suggestKind(doc.carrierCategory, doc.carrierReason);
  const kind: ComplaintKind | "" = !kindConfirmed && suggested ? suggested : chosenKind;

  // Срок до сохранения — тем же расчётом, что сервер.
  const kindChanged = kind !== (complaint?.kind ?? "");
  const receivedChanged = receivedOn !== (complaint?.occurred_on ?? "");
  const docDueInitial = complaint?.due_from_document ? isoToLocalMinute(complaint.due_at, timeZone) : "";
  const docDueChanged = doc.documentDue !== docDueInitial;
  // Правка без изменений в сроке: сервер срок не трогает — показываем сохранённый
  // (он мог прийти из «Вернуть в работу», а не из даты поступления).
  const keepSavedDue = editing && !kindChanged && !receivedChanged && !docDueChanged && complaint?.due_at !== null;
  const legacyDue = Boolean(complaint?.due_legacy) && !doc.documentDue;
  useDebounced(
    `due|${kind}|${receivedOn}|${doc.documentDue}`,
    Boolean(kind) && isDate(receivedOn) && !keepSavedDue && !legacyDue,
    () => previewDueAt({ occurredOn: receivedOn, kind: kind as ComplaintKind, documentDueAt: doc.documentDue || null }),
    setDue,
  );

  // Дубли: та же задача — не создаём; та же посылка с той же причиной — предупреждение.
  const parcelList = [parcel, ...extras].map((p) => p.replace(/\s/g, "")).filter(Boolean);
  const dupKey = [doc.clientTaskNo.trim(), parcelList.join(","), doc.carrierReason.trim()].join("|");
  useDebounced(
    `dup|${dupKey}`,
    Boolean(doc.clientTaskNo.trim() || parcelList.length),
    () =>
      findComplaintDuplicates({
        clientTaskNo: doc.clientTaskNo.trim() || undefined,
        parcelNumbers: parcelList,
        carrierReason: doc.carrierReason,
        excludeId: complaint?.id,
      }),
    setDups,
  );
  const taskDup = dups?.byTask;

  const pickDriver = (id: string) => {
    // «—» снимает ручной выбор: автоопределение снова может подставить водителя.
    setManual(Boolean(id));
    setSuggestion(null);
    setDriverId(id);
    setDriverSource(id ? "manual" : null);
    setByReceivedDate(false);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivedOn || !kind || !parcel.trim() || !description.trim() || taskDup || resolving) return;
    setError(null);
    start(async () => {
      try {
        const payload: ComplaintInput = {
          parcelNumber: parcel,
          extraParcels: extras,
          occurredOn: receivedOn,
          kind,
          description: description.trim(),
          value: Number(value) || 0,
          deliveredAt: deliveredAt || null,
          clientTourNo: tourNo.trim(),
          clientVehicleNo: vehicleNo.trim(),
          driverId: driverId || null,
          driverSource: driverId ? driverSource : null,
          driverByReceivedDate: Boolean(driverId) && byReceivedDate,
          clientTaskNo: doc.clientTaskNo,
          documentDueAt: doc.documentDue || null,
          clientTaskStatus: doc.clientTaskStatus,
          carrierCategory: doc.carrierCategory,
          carrierReason: doc.carrierReason,
          clientFlags: doc.clientFlags,
          infoRaw: doc.infoRaw,
          handwrittenNote: doc.handwrittenNote,
          deliveredInfo: doc.deliveredInfo,
          deliveryAddress: doc.deliveryAddress,
          clientDriverName: doc.clientDriverName,
        };
        if (complaint) {
          await updateComplaint({ id: complaint.id, ...payload });
          // Правка — отдельный экран поверх карточки: шаг назад к ней, а не push (17.10).
          leave.back(`/complaints/${complaint.id}`, { refresh: true });
        } else {
          const id = await addComplaint(payload);
          // Новая рекламация — карточка вместо формы: «Назад» с неё не открывает форму снова.
          leave.to(`/complaints/${id}`);
        }
      } catch (e) {
        const code = errorCode(e) ?? "";
        if (code.startsWith("complaint_task_exists:")) {
          // Задачу успели завести — показываем её блоком дубля (со статусом).
          const r = await findComplaintDuplicates({
            clientTaskNo: doc.clientTaskNo,
            parcelNumbers: parcelList,
            carrierReason: doc.carrierReason,
            excludeId: complaint?.id,
          }).catch(() => null);
          if (r?.byTask) {
            setDups(r);
            return;
          }
        }
        setError(tError(code));
      }
    });
  };

  const reopen = () => {
    if (!taskDup) return;
    setError(null);
    start(async () => {
      try {
        await reopenComplaint(taskDup.id, reopenDue ? { dueOn: reopenDue } : {});
        leave.to(`/complaints/${taskDup.id}`);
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
        // Рекламации больше нет: шаг назад со всего её экрана и список вместо него.
        // Правка открыта с карточки, а карточки больше нет: через неё — сразу к списку (два шага,
        // фильтры списка остаются), а не «список, список» и не удалённая карточка в истории.
        leave.returnTo("/complaints", { unknown: "backTo" });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const taskNotice = taskDup ? (
    <div role="alert" className="space-y-2 rounded-xl border border-warning bg-warning/10 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-1.5 font-medium text-warning">
        <AppIcon name="warn" className="size-4 shrink-0" />
        {t("cbatchTaskExists")}
        <Link prefetch={false} href={`/complaints/${taskDup.id}`} className="underline">
          {t("cformOpenAndAdd")}
        </Link>
      </p>
      {isClosedStatus(taskDup.status) && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("cformTaskClosed")}</p>
          <label className={label}>
            {t("cformReopenDue")}
            <DateField value={reopenDue} onChange={(e) => setReopenDue(e.target.value)} className={field} />
          </label>
          <button
            type="button"
            onClick={reopen}
            disabled={pending}
            className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("cformReopen")}
          </button>
        </div>
      )}
    </div>
  ) : null;

  const dueText = (() => {
    if (kind === "information" && !doc.documentDue) return t("cformDueNone");
    if (legacyDue) return t("cformDueLegacy");
    const at = keepSavedDue ? complaint?.due_at : due?.dueAt;
    if (!at) return null;
    const how = doc.documentDue ? t("cformDueFromDoc") : keepSavedDue ? "" : t("cformDueComputed");
    return `${formatDateTime(at, timeZone, locale)}${how ? ` · ${how}` : ""}`;
  })();

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      {/* 1. Посылки */}
      <ParcelsField main={parcel} extras={extras} onMain={setParcel} onExtras={setExtras} field={field} label={label} />
      {dups && dups.byParcel.length > 0 && !taskDup && (
        <p className="flex flex-wrap items-center gap-1.5 rounded-lg bg-warning/10 px-2 py-1.5 text-xs text-warning">
          <AppIcon name="warn" className="size-3.5 shrink-0" />
          {t("cbatchParcelExists")}
          <Link prefetch={false} href={`/complaints/${dups.byParcel[0].id}`} className="font-medium underline">
            {t("cbatchOpenExisting")}
          </Link>
        </p>
      )}

      {/* 2. Документ Auftraggeber */}
      <ClientDocumentFields
        values={doc}
        onChange={patchDoc}
        field={field}
        label={label}
        defaultOpen={hasClientDocData(doc)}
        taskNotice={taskNotice}
      />
      {/* 3. Даты */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          {t("cformReceivedOn")} *
          <DateField value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} className={field} required />
        </label>
        <label className={label}>
          {t("cformDeliveredAt")}
          <DateTimeField
            value={deliveredAt}
            onChange={(e) => setDeliveredAt(e.target.value)}
            className={dateTimeField}
            aria-label={t("cformDeliveredAt")}
          />
        </label>
      </div>

      {/* 4. Туры → водитель */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            {t("cformTourNo")}
            <SuggestInput value={tourNo} onChange={setTourNo} suggestions={tourList} className={field} inputMode="numeric" />
          </label>
          <label className={label}>
            {t("cformVehicleNo")}
            <SuggestInput value={vehicleNo} onChange={setVehicleNo} suggestions={tourList} className={field} inputMode="numeric" />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">{t("cformVehicleNoHint")}</p>
        <DriverBlock
          hasTours={tours.length > 0}
          tourNumbers={tourNumbers}
          on={driverDay}
          people={people.list}
          resolution={resolution}
          resolving={resolving}
          driverId={driverId}
          driverSource={driverSource}
          byReceivedDate={byReceivedDate}
          onPick={pickDriver}
          suggestion={suggestion}
          onApplySuggestion={() => {
            if (!suggestion) return;
            setManual(false);
            applyPick(suggestion);
            setSuggestion(null);
          }}
          selectedName={driverId && driverId === complaint?.driver_id ? driverName : ""}
          field={field}
          label={label}
        />
      </div>

      {/* 5. Тип и срок */}
      <div className="space-y-2">
        <label className={label}>
          {t("complaintType")} *
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ComplaintKind);
              setKindConfirmed(true);
            }}
            className={field}
            required
          >
            <option value="">{t("cformKindPick")}</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`ckind_${k}`)}
              </option>
            ))}
          </select>
        </label>
        {!kindConfirmed && suggested && kind === suggested && (
          <p className="text-xs text-warning">{t("cformKindSuggested")}</p>
        )}
        {kind && (
          <div className="rounded-xl bg-muted/50 px-3 py-2 text-sm">
            <span className="text-xs text-muted-foreground">{t("cformDue")}: </span>
            <span className="font-medium">{dueText ?? "…"}</span>
            {due?.stateMissing && !doc.documentDue && kind !== "information" && (
              <p className="mt-1 text-xs text-warning">
                {t("wtTemplateNoteNoState")}{" "}
                {canSetState ? (
                  <Link prefetch={false} href="/settings/depots" className="font-medium underline">
                    {t("holidaysNoStateSet")}
                  </Link>
                ) : (
                  t("holidaysNoStateAsk")
                )}
              </p>
            )}
          </div>
        )}
      </div>

      {/* 6. Описание и сумма */}
      <label className={label}>
        {t("complaintDesc")} *
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground"
          rows={2}
          required
        />
      </label>
      <label className={label}>
        {t("complaintValue")} €
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={field}
        />
      </label>

      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending || Boolean(taskDup) || resolving}
        className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {editing && (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={pending}
          className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50"
        >
          {t("delete")}
        </button>
      )}
      {dialog}
    </form>
  );
}
