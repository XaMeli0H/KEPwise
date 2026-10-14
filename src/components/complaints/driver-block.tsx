"use client";

// Блок «Водитель» формы жалобы (спек «Определение водителя»): кто вёз тур в день
// доставки — источник, пометка «проверить», кандидаты и ручной выбор из людей на дату.
// Двое законно на тур-дне (`together`) — нейтральной строкой, без красного (U2).
// Отсутствие показывается словом «отсутствовал» — без причины (ст. 9 DSGVO).
import { useI18n } from "@/lib/i18n/context";
import { isoToDateText } from "@/lib/i18n/date-text";
import type { ComplaintPerson } from "@/lib/complaints/people-server";
import type { DriverCandidate, DriverResolution } from "@/lib/complaints/driver-resolve";
import type { ComplaintDriverSource } from "@/types/database";

export function DriverBlock({
  hasTours,
  tourNumbers,
  on,
  people,
  resolution,
  resolving,
  driverId,
  driverSource,
  byReceivedDate,
  onPick,
  selectedName = "",
  suggestion = null,
  onApplySuggestion,
  field,
  label,
}: {
  /** В фирме есть хоть один тур (иначе — пустое состояние U9). */
  hasTours: boolean;
  tourNumbers: string[];
  /** День, на который ищем водителя (доставка, иначе поступление), YYYY-MM-DD. */
  on: string;
  /** Люди на эту дату, уже в порядке ручного выбора. */
  people: ComplaintPerson[];
  /** Ответ определения; null — ещё не спрашивали (правка без изменений). */
  resolution: DriverResolution | null;
  resolving: boolean;
  driverId: string;
  driverSource: ComplaintDriverSource | null;
  byReceivedDate: boolean;
  /** Выбор кандидата или из списка — всегда «вручную». */
  onPick: (id: string) => void;
  /** Имя сохранённого водителя — если его нет в списке на дату. */
  selectedName?: string;
  /** При правке: определён другой водитель — предложение, а не замена. */
  suggestion?: { driverId: string; source: ComplaintDriverSource | null } | null;
  onApplySuggestion?: () => void;
  field: string;
  label: string;
}) {
  const { t, tf } = useI18n();
  const nameOf = (id: string) =>
    people.find((p) => p.id === id)?.full_name ??
    resolution?.candidates.find((c) => c.employeeId === id)?.fullName ??
    selectedName;
  const reasonText = (c: DriverCandidate) => t(`cdrvsrc_${c.reason}`);
  const marks = (c: { absent?: boolean; inactive?: boolean }) =>
    [c.absent ? t("cformAbsent") : "", c.inactive ? t("cformDismissed") : ""].filter(Boolean).join(" · ");

  const worked = people.filter((p) => p.worked_on_date === true);
  const others = people.filter((p) => p.worked_on_date !== true);
  const optionText = (p: ComplaintPerson) => (p.is_active ? p.full_name : `${p.full_name} (${t("cformDismissed")})`);
  // Выбранный человек вне списка на дату (переехал в другое депо и т. п.) — всё равно виден.
  const missingSelected = driverId && !people.some((p) => p.id === driverId);

  const candidates = resolution?.candidates ?? [];
  const showCandidates = resolution && !resolution.driverId && candidates.length > 0;
  const notFound = resolution && !resolution.driverId && !driverId && candidates.length === 0 && tourNumbers.length > 0;
  const needsCheck = Boolean(resolution?.needsCheck && resolution.driverId && resolution.driverId === driverId);
  const sourceLine = driverId && driverSource ? t(`cdrvsrc_${driverSource}`) : "";

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-medium">{t("complaintDriver")}</p>

      {!hasTours && <p className="text-xs text-muted-foreground">{t("cformNoTours")}</p>}
      {hasTours && tourNumbers.length === 0 && !driverId && (
        <p className="text-xs text-muted-foreground">{t("cformDriverEnterTour")}</p>
      )}
      {resolving && <p className="text-xs text-muted-foreground">{t("cformDriverResolving")}</p>}

      {!resolving && driverId && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-medium">{nameOf(driverId)}</span>
          {sourceLine && <span className="text-xs text-muted-foreground">· {sourceLine}</span>}
          {(needsCheck || (byReceivedDate && driverSource !== "manual")) && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
              {t("cformDriverCheck")}
            </span>
          )}
        </div>
      )}
      {!resolving && driverId && byReceivedDate && driverSource !== "manual" && (
        <p className="text-xs text-muted-foreground">{t("cformDriverByReceived")}</p>
      )}

      {!resolving && suggestion && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-accent/10 px-2 py-1.5 text-sm">
          <span>
            {tf("cformDriverSuggest", { name: nameOf(suggestion.driverId) })}
            {suggestion.source ? <span className="text-xs text-muted-foreground"> · {t(`cdrvsrc_${suggestion.source}`)}</span> : null}
          </span>
          <button
            type="button"
            onClick={onApplySuggestion}
            className="min-h-9 rounded-full bg-accent px-3 text-xs font-medium text-accent-foreground"
          >
            {t("cformDriverApply")}
          </button>
        </div>
      )}

      {!resolving && resolution?.together && (
        <p className="text-xs text-muted-foreground">
          {tf("cformDriverTogether", { names: candidates.map((c) => c.fullName).join(", ") })}
        </p>
      )}

      {!resolving && showCandidates && (
        <div className="space-y-1.5">
          {!resolution.together && <p className="text-xs text-muted-foreground">{t("cformDriverCandidates")}</p>}
          <div className="flex flex-wrap gap-1.5">
            {candidates.map((c) => {
              const active = c.employeeId === driverId;
              const extra = marks(c);
              return (
                <button
                  key={c.employeeId}
                  type="button"
                  onClick={() => onPick(c.employeeId)}
                  aria-pressed={active}
                  className={`min-h-11 rounded-xl border px-3 py-1.5 text-left text-sm ${
                    active ? "border-accent bg-accent/10" : "border-border bg-card"
                  }`}
                >
                  <span className="block font-medium">{c.fullName}</span>
                  <span className="block text-xs text-muted-foreground">
                    {c.tourNumber ? `${t("tour")} ${c.tourNumber} · ` : ""}
                    {reasonText(c)}
                    {extra ? ` · ${extra}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!resolving && notFound && (
        <p className="text-xs text-muted-foreground">
          {tf("cformDriverNotFound", { tours: tourNumbers.join(" / "), date: isoToDateText(on) })}
        </p>
      )}

      {!resolving && resolution?.driverId && candidates[0] && marks(candidates[0]) && resolution.driverId === driverId && (
        <p className="text-xs text-warning">{marks(candidates[0])}</p>
      )}

      <label className={label}>
        {t("cformDriverManual")}
        {people.length === 0 && <span className="block text-sm">{t("emptyNoDriversHint")}</span>}
        <select value={driverId} onChange={(e) => onPick(e.target.value)} className={field}>
          <option value="">—</option>
          {missingSelected && <option value={driverId}>{nameOf(driverId) || "…"}</option>}
          {worked.length > 0 && (
            <optgroup label={t("cformPeopleWorked")}>
              {worked.map((p) => (
                <option key={p.id} value={p.id}>
                  {optionText(p)}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 &&
            (worked.length > 0 ? (
              <optgroup label={t("cformPeopleOthers")}>
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {optionText(p)}
                  </option>
                ))}
              </optgroup>
            ) : (
              others.map((p) => (
                <option key={p.id} value={p.id}>
                  {optionText(p)}
                </option>
              ))
            ))}
        </select>
      </label>
    </div>
  );
}
