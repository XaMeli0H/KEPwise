"use client";

// Мастер «Выдать авто» / «Забрать авто» — одна прокручиваемая страница по
// образцу замены: поля появляются по мере заполнения, одна кнопка отправки.
//
// От замены отличается тем, что машина здесь одна. Поэтому и мастер отдельный,
// а не режим замены: в замене всё построено вокруг пары «сдал старую — принял
// новую», и половина её экрана в выдаче была бы пустой.
//
// Подпись водителя обязательна, подпись представителя фирмы — нет: водитель
// нередко забирает машину с площадки один, и требовать вторую подпись значило
// бы остановить работу.

import { useEffect, useState, useTransition } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { handOverVehicle, getVehicleReplaceInfo } from "@/lib/actions/vehicle-handover-actions";
import { compressImage, uploadDamageBlob } from "@/lib/fleet/photo-upload";
import { comparePlates } from "@/lib/fleet/sort";
import { DamageMarksEditor, MarksList } from "@/components/fleet/van-damage-inspector";
import { SignaturePad } from "@/components/fleet/signature-pad";
import { PhotoPicker, type PendingPhoto } from "@/components/fleet/photo-picker";
import { IssueActBlock } from "@/components/fleet/issue-act-block";
import { ActOdometerWarning, actOdometerNeedsConfirm } from "@/components/fleet/act-odometer-warning";
import { ActOdometerUnchanged, actOdometerReasonMissing } from "@/components/fleet/act-odometer-unchanged";
import type { LastOdometerPoint } from "@/lib/fleet/odometer-rules";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag, initialOdometerValue } from "@/lib/telematics/tracker-note";
import { localToday } from "@/lib/i18n/local-date";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { AppIcon } from "@/components/ui/app-icon";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import type { HandoverMode, HandoverPhotoInput, HandoverReason } from "@/types/vehicle-handover";
import type { IssueActSummary, LastCheck } from "@/lib/fleet/last-handover";
import type { DamageMark } from "@/types/vehicle-inspection";
import { dfzLeavePath, noticeLeavePath } from "@/lib/fleet/handover-leave";

export interface HandoverDriverOption {
  id: string;
  full_name: string;
  /** Для возврата: машина, которая за ним числится. */
  vehicleId?: string | null;
  /** Для возврата: её госномер — в строке списка (внутренний номер парка не показываем, 23.10). */
  vehiclePlate?: string | null;
  /** YYYY-MM-DD последней передачи этой машины — в скобках после госномера. */
  /** Когда машину в последний раз проверяли: акт или осмотр повреждений (24.10). */
  lastCheck?: LastCheck | null;
}

export interface HandoverVehicleOption {
  id: string;
  /** Внутренний номер парка людям не показываем и не ищем по нему (23.10); страница может не передавать. */
  plate_number: string;
  make: string;
  model: string;
  current_odometer: number;
  /** Для возврата: за кем машина числится. */
  holderId?: string | null;
  /** Статус машины: «Сломана» / «В ремонте» (открытый ремонт держит именно их) — предупреждаем при выдаче. */
  status?: string;
  /** YYYY-MM-DD последней передачи — подсказкой под строкой списка (23.10). */
  /** Когда машину в последний раз проверяли: акт или осмотр повреждений (24.10). */
  lastCheck?: LastCheck | null;
}

const REASON_OPTIONS: { value: HandoverReason; labelKey: string }[] = [
  { value: "scheduled", labelKey: "replaceReasonScheduled" },
  { value: "accident", labelKey: "replaceReasonAccident" },
  { value: "breakdown", labelKey: "replaceReasonBreakdown" },
  { value: "reassignment", labelKey: "replaceReasonReassignment" },
  { value: "other", labelKey: "replaceReasonOther" },
];

const inputCls = "w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm";
const sectionCls = "rounded-2xl border border-border p-4";

export function HandoverWizard({
  mode,
  orgId,
  employees,
  totalEmployees,
  vehicles,
  performerName,
  issueActs = {},
  fixedEmployeeId,
  returnTo,
  prefills = {},
  timezone,
}: {
  mode: HandoverMode;
  orgId: string;
  employees: HandoverDriverOption[];
  /** Сколько сотрудников в компании вообще — чтобы «все заняты» не говорить, когда никого нет. */
  totalEmployees?: number;
  vehicles: HandoverVehicleOption[];
  /** Акты выдачи по водителю — только для возврата. */
  issueActs?: Record<string, IssueActSummary>;
  /** Имя того, кто сейчас работает: подставляем в подпись от фирмы. */
  performerName: string;
  /** Сотрудник из адреса (карточка сотрудника → «Возврат машины»): выбран заранее. */
  fixedEmployeeId?: string;
  /** Куда вернуться после акта (уже проверен safeNextPath). */
  returnTo?: string;
  /** Показание трекера по машине: подставляется в пробег, если свежее и правдоподобное. */
  prefills?: Record<string, OdometerPrefill>;
  /** Часовой пояс компании — для времени показания в подписи. */
  timezone?: string | null;
}) {
  const { t, tf, tError, locale } = useI18n();
  const leave = useLeave();
  const isIssue = mode === "issue";

  // Сотрудник из адреса подставляется, только если он есть в списке режима: при
  // возврате — только тот, за кем машина числится. Иначе обычный выбор, не тупик.
  const [employeeId, setEmployeeId] = useState(
    fixedEmployeeId && employees.some((e) => e.id === fixedEmployeeId) ? fixedEmployeeId : "",
  );
  const [pickedVehicleId, setPickedVehicleId] = useState("");
  const [reason, setReason] = useState<HandoverReason | "">(isIssue ? "reassignment" : "");
  const [reasonNote, setReasonNote] = useState("");
  // null — человек поля не касался, показываем последний известный пробег.
  const [odometerEdit, setOdometerEdit] = useState<string | null>(null);
  // Число, сверенное с одометром галочкой (предупреждение о скачке или «ниже текущего»).
  const [odometerConfirmed, setOdometerConfirmed] = useState<string | null>(null);
  const [note, setNote] = useState("");
  // Возврат (05.11): последняя точка пробега машины и причина «машина не ездила».
  const [lastOdometer, setLastOdometer] = useState<{ vehicleId: string; point: LastOdometerPoint | null } | null>(null);
  const [unchangedReason, setUnchangedReason] = useState("");
  // Сервер отказал `odometer_unchanged` — поле причины открыто независимо от часов телефона.
  const [unchangedForced, setUnchangedForced] = useState(false);
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [openMarks, setOpenMarks] = useState<DamageMark[]>([]);
  const [damageChecked, setDamageChecked] = useState(false);
  const [newMarks, setNewMarks] = useState<DamageMark[]>([]);
  const [driverSignature, setDriverSignature] = useState<string | null>(null);
  const [companySignature, setCompanySignature] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState(performerName);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const employee = employees.find((e) => e.id === employeeId);
  // При возврате машина следует за водителем: она у него ровно одна, выбирать
  // нечего. Выводим, а не храним отдельным состоянием, — иначе состояние и
  // выбранный водитель разъезжаются на одном лишнем рендере.
  const vehicleId = isIssue ? pickedVehicleId : (employee?.vehicleId ?? "");
  const vehicle = vehicles.find((v) => v.id === vehicleId);
  // «последняя передача 04.04.2026» или «последний осмотр 12.09.2026» — что было позже.
  const lastCheckText = (c: LastCheck) =>
    tf(c.kind === "inspection" ? "inspectionLastOn" : "handoverLastOn", { date: formatDate(c.on, null, locale) });

  // Выдача с базы: пробег подсказываем последним известным — машина стояла на площадке,
  // остаётся поправить последние цифры. Возврат (05.11): поле пустое, число — с одометра;
  // прежнее подставленное число подтверждали не глядя, и пробег водителя пропадал из
  // аудита топлива. Свежее показание трекера подставляется в обоих случаях.
  const prefill = vehicle ? prefills[vehicle.id] : undefined;
  // Акт всегда сегодняшний, даты события в форме нет (eventDate: null).
  const odometerKm =
    odometerEdit ??
    (vehicle
      ? initialOdometerValue(prefill, isIssue ? String(vehicle.current_odometer ?? "") : "", null, localToday())
      : "");
  const lastPoint = lastOdometer && lastOdometer.vehicleId === vehicleId ? lastOdometer.point : null;

  // Уже отмеченные повреждения показываем как есть: их не переспрашиваем, а
  // подтверждаем. Обновляем при возврате на вкладку — человек мог отметить
  // новое в соседнем окне.
  useEffect(() => {
    if (!vehicleId) return;
    let alive = true;
    const load = () => {
      getVehicleReplaceInfo(vehicleId).then((info) => {
        if (!alive) return;
        setOpenMarks(info.openMarks);
        setLastOdometer({ vehicleId, point: info.lastOdometer ?? null });
      });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
    };
  }, [vehicleId]);

  async function addPhoto(file: File) {
    setError(null);
    setPhotoUploading(true);
    try {
      // Превью — из сжатого JPEG, а не из оригинала: HEIC из галереи айфона Chrome не
      // показывает, и фото на весь экран осталось бы пустым.
      const blob = await compressImage(file);
      const path = await uploadDamageBlob(orgId, blob);
      setPhotos((s) => [...s, { path, previewUrl: URL.createObjectURL(blob) }]);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setPhotoUploading(false);
    }
  }

  // Ноль — пустое поле, а не показание: акт пишет точку журнала пробега, и «0 км»
  // становится показанием месяца — расход за месяц уже не посчитать (прод, 21.09).
  // Поле подставляется из карточки, а у новой машины там стоит ноль: без этой
  // проверки «0» проходило как измеренное число.
  const odometerZero = odometerKm.trim() !== "" && !(Math.round(Number(odometerKm)) > 0);
  // Подозрительное число (лишняя цифра, меньше текущего) — только после галочки у поля.
  const odometerUnconfirmed =
    actOdometerNeedsConfirm(odometerKm, vehicle?.current_odometer) && odometerConfirmed !== odometerKm;

  const canSubmit = Boolean(
    employee &&
      vehicle &&
      reason &&
      (reason !== "other" || reasonNote.trim()) &&
      odometerKm &&
      !odometerZero &&
      !odometerUnconfirmed &&
      // Возврат с тем же пробегом спустя сутки — только с причиной (05.11).
      (isIssue || !actOdometerReasonMissing(odometerKm, lastPoint, prefill, unchangedReason, unchangedForced)) &&
      driverSignature &&
      // Вторая подпись обязательна (25.09): кто выдал или принял, расписывается тоже.
      companySignature &&
      companyName.trim(),
  );

  function submit() {
    if (!employee || !vehicle || !reason || !driverSignature || !companySignature) return;
    setError(null);
    startTransition(async () => {
      const result = await handOverVehicle({
        mode,
        employeeId: employee.id,
        vehicleId: vehicle.id,
        reason,
        reasonNote: reason === "other" ? reasonNote.trim() : null,
        leg: {
          odometerKm: Number(odometerKm),
          note: note.trim() || null,
          photos: photos.map((p): HandoverPhotoInput => ({ photoPath: p.path })),
          newMarks,
          trackerToken: prefill?.token,
          trackerFilled: filledFlag(prefill, odometerKm),
          unchangedReason: isIssue ? null : unchangedReason.trim() || null,
        },
        driverSignature: { name: employee.full_name, dataUrl: driverSignature },
        companySignature: { name: companyName.trim(), dataUrl: companySignature },
      });
      if (result.success) {
        // Открытый ремонт удержал статус — карточка скажет об этом (акт при этом проведён).
        // Из карточки сотрудника — обратно в неё; удержанный статус важнее, его
        // объясняет только карточка машины.
        // Акт подписан — мастер уходит из истории (17.10): с push «Назад» с карточки снова
        // открывал подписанный акт. Удержанный статус — карточка машины вместо мастера.
        // Под мастером карточка этой машины — шаг назад и она же с отметкой (с to было бы
        // «карточка, карточка?held=1», первое «назад» на месте); пришли из карточки
        // сотрудника — она остаётся в истории, а карточка машины встаёт вместо мастера.
        const dfzPath = dfzLeavePath(vehicle.id, result);
        const noticePath = noticeLeavePath(vehicle.id, result);
        if (dfzPath) leave.returnTo(dfzPath, { maxSteps: 1 });
        else if (noticePath) leave.returnTo(noticePath, { maxSteps: 1 });
        else leave.back(returnTo ?? `/fleet/${vehicle.id}`, { refresh: true });
      } else {
        // Сервер различает четыре причины (машина занята, у водителя уже есть
        // машина, архив, сотрудник не найден) — показываем её, а не одну фразу.
        // Пробег не менялся, а причины нет: открываем поле причины у пробега — подписи
        // остаются, вписать причину и отправить снова.
        if (result.error === "odometer_unchanged") setUnchangedForced(true);
        setError(result.error ? tError(result.error) : t("handoverSaveError"));
      }
    });
  }

  const vehicleOptions: ComboboxOption[] = vehicles
    .slice()
    .sort((a, b) => comparePlates(a.plate_number, b.plate_number))
    .map((v) => ({
      value: v.id,
      // Госномер и модель: внутренний номер парка в передачах не показываем и не ищем (23.10).
      label: `${v.plate_number} · ${v.make} ${v.model}`,
      searchText: `${v.plate_number} ${v.make} ${v.model}`.toLowerCase(),
    }));

  // Пустые списки объясняем точно: «нет свободных машин» и «все водители уже с
  // машиной» — разные тупики, и человек должен понимать, что чинить.
  if (employees.length === 0) {
    // Третий тупик: сотрудников нет вовсе. «У всех водителей уже есть машина»
    // в пустой компании уводило человека искать, кому выдали машины.
    const key =
      totalEmployees === 0
        ? "handoverNoEmployees"
        : isIssue
          ? "handoverAllDriversBusy"
          : "handoverNobodyToReturn";
    return (
      <p className="rounded-2xl border border-border p-4 text-sm text-muted-foreground">
        {t(key)}
      </p>
    );
  }

  const driverPicker = (
    <div className={sectionCls}>
      <label className="mb-1 block text-sm font-semibold">
        {t(isIssue ? "handoverPickDriver" : "handoverPickDriverReturn")}
      </label>
      <select
        value={employeeId}
        onChange={(e) => {
          setEmployeeId(e.target.value);
          setOdometerEdit(null);
          setUnchangedForced(false);
        }}
        className={inputCls}
      >
        <option value="">—</option>
        {employees.map((e) => (
          <option key={e.id} value={e.id}>
            {e.full_name}
            {/* Возврат: чья машина — видно до выбора (23.10). Дата последней передачи — в
                блоке машины ниже, в скобках после госномера (решение владельца 23.10). */}
            {!isIssue && e.vehiclePlate ? ` — ${e.vehiclePlate.replace(/-/g, "\u2011")}` : ""}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Выдача (08.10, как у «Замены»): сначала машина, потом кому. Возврат — от
          водителя: машина у него ровно одна и подставляется сама. */}
      {isIssue ? (
        <>
          <div className={sectionCls}>
            <label className="mb-1 block text-sm font-semibold">{t("replaceStepVehicle")}</label>
            {vehicles.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("handoverNoFreeVehicles")}</p>
            ) : (
              <Combobox
                options={vehicleOptions}
                value={vehicleId}
                onChange={(id) => {
                  setPickedVehicleId(id);
                  setOdometerEdit(null);
                }}
                placeholder={t("repairVehicleSearch")}
              />
            )}
            {vehicle && (vehicle.status === "out_of_service" || vehicle.status === "in_maintenance") && (
              <p role="status" className="mt-2 rounded-lg border border-warning/45 bg-warning/10 px-3 py-2 text-xs">
                {t("repairIssueWarning")}
              </p>
            )}
          </div>
          {/* Выбранная машина — тем же блоком, что при возврате: госномер, в скобках дата
              последней передачи, под ним марка и модель (23.10). */}
          {vehicle && (
            <div className={sectionCls}>
              <p className="text-sm font-semibold">
                {vehicle.plate_number}
                {vehicle.lastCheck && (
                  <span className="font-normal text-muted-foreground"> ({lastCheckText(vehicle.lastCheck)})</span>
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {vehicle.make} {vehicle.model}
              </p>
            </div>
          )}
          {driverPicker}
        </>
      ) : (
        <>
          {driverPicker}
          {vehicle && (
            <>
              <div className={sectionCls}>
                {/* Дата последней передачи — здесь, в скобках после госномера, а не в списке
                    водителей (решение владельца 23.10): список короче, дата у машины. */}
                <p className="text-sm font-semibold">
                  {vehicle.plate_number}
                  {(employee?.lastCheck ?? vehicle.lastCheck) && (
                    <span className="font-normal text-muted-foreground">
                      {" "}({lastCheckText((employee?.lastCheck ?? vehicle.lastCheck) as LastCheck)})
                    </span>
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {vehicle.make} {vehicle.model}
                </p>
              </div>
              <IssueActBlock act={issueActs[employeeId] ?? null} />
            </>
          )}
        </>
      )}

      {vehicle && (
        <div className={sectionCls}>
          <label className="mb-1 block text-sm font-semibold">{t("handoverReasonLabel")}</label>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value as HandoverReason)}
            className={inputCls}
          >
            <option value="">—</option>
            {REASON_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {t(r.labelKey)}
              </option>
            ))}
          </select>
          {reason === "other" && (
            <input
              type="text"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder={t("replaceReasonOtherPlaceholder")}
              maxLength={500}
              className={`${inputCls} mt-2`}
            />
          )}
        </div>
      )}

      {vehicle && (
        <div className={sectionCls}>
          {damageChecked || newMarks.length > 0 ? (
            <>
              <MarksList marks={openMarks} readonly />
              <DamageMarksEditor
                plateNumber={vehicle.plate_number}
                marks={newMarks}
                onChange={setNewMarks}
                existingMarks={openMarks}
              />
            </>
          ) : (
            <>
              <DamageMarksEditor marks={openMarks} readonly withList={false} plateNumber={vehicle.plate_number} />
              <MarksList marks={openMarks} readonly />
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={damageChecked}
                  onChange={(e) => setDamageChecked(e.target.checked)}
                />
                {t("replaceDamageFoundLabel")}
              </label>
            </>
          )}
          <a
            href={`/fleet/${vehicle.id}/damage?add=1`}
            target="_blank"
            rel="noopener"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent"
          >
            <AppIcon name="warn" className="size-3.5" />
            {t("replaceAddDamageLink")}
          </a>

          <label className="mb-1 mt-3 block text-sm text-muted-foreground">
            {t("handoverOdometerLabel")}
          </label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={odometerKm}
            onChange={(e) => setOdometerEdit(e.target.value)}
            className={`${inputCls} ${odometerZero ? "" : "mb-3"}`}
          />
          {/* Кнопка гаснет — причина обязана быть видна рядом с полем, иначе человек
              ищет, что ещё не заполнил, и пробует отправить снова. */}
          {odometerZero && (
            <p role="alert" className="mb-3 mt-1 text-xs text-danger">
              {t("odoZeroReading")}
            </p>
          )}
          {!isIssue && (
            <ActOdometerUnchanged
              km={odometerKm}
              last={lastPoint}
              currentOdometer={vehicle.current_odometer}
              prefill={prefill}
              reason={unchangedReason}
              onReason={setUnchangedReason}
              forced={unchangedForced}
              timezone={timezone}
            />
          )}
          <TrackerOdometerNote
            prefill={prefill}
            value={odometerKm}
            currentOdometer={vehicle.current_odometer}
            eventDate={null}
            today={localToday()}
            timezone={timezone}
          />
          <ActOdometerWarning
            km={odometerKm}
            current={vehicle.current_odometer}
            confirmedFor={odometerConfirmed}
            onConfirm={setOdometerConfirmed}
          />
          <label className="mb-1 block text-sm text-muted-foreground">{t("comment")}</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={t("handoverNotePh")}
            className={`${inputCls} mb-3`}
          />
          <PhotoPicker
            photos={photos}
            uploading={photoUploading}
            onAdd={addPhoto}
            onRemove={(path) => setPhotos((s) => s.filter((p) => p.path !== path))}
          />
        </div>
      )}

      {vehicle && employee && (
        <div className={sectionCls}>
          <h3 className="mb-1 text-sm font-semibold">{t("handoverStepSignatures")}</h3>
          <div className="mb-1 mt-3 flex items-center justify-between text-sm">
            <b>
              {t("handoverRoleDriver")}: {employee.full_name}
            </b>
            {driverSignature && (
              <span className="text-xs font-semibold text-success">✓ {t("dmgSigned")}</span>
            )}
          </div>
          <SignaturePad value={driverSignature} onChange={setDriverSignature} />

          <p className="mb-1 mt-4 text-xs text-muted-foreground">
            {t("handoverCompanySignHint")}
          </p>
          <div className="mb-1 flex items-center justify-between text-sm">
            <b>{t("handoverRoleCompany")}</b>
            {companySignature && (
              <span className="text-xs font-semibold text-success">✓ {t("dmgSigned")}</span>
            )}
          </div>
          <input
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            aria-label={t("handoverRoleCompany")}
            placeholder={t("handoverCompanyNamePh")}
            className={`${inputCls} mb-2`}
          />
          <SignaturePad value={companySignature} onChange={setCompanySignature} />
          {!companyName.trim() && <p className="mt-2 text-xs text-warning">{t("handoverCompanyNameMissing")}</p>}
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit || isPending}
        className="w-full rounded-md bg-accent px-4 py-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {isPending ? t("handoverSaving") : `${t("handoverFinish")} ✓`}
      </button>
    </div>
  );
}
