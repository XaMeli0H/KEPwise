"use client";

// Шаг 3 экрана месяца — пробег (спек 2026-10-11, § 3.5 и § 4.3). Единица шага — машина с
// заправками в месяце, у которой нет показания не раньше чем за 7 дней до его конца.
//
// Что можно сделать прямо здесь:
//   • «Внести» — поле пробега. Показание пишется СЕГОДНЯШНИМ моментом: задним числом его не
//     поставить, а шагу годится любое более позднее (человек закрывает сентябрь 12 октября);
//   • «Вне аудита» с причиной — одной или сразу нескольким машинам (решение владельца 7);
//   • «Журнал пробега» — показания машины с аннулированием: единственное место, где человек
//     с одним правом на топливо чинит опечатку в пробеге.
// Помеченные «вне аудита» стоят отдельным списком с причиной и кнопкой «Вернуть в аудит».
//
// Журнал одной машины грузит страница — по параметру адреса, а не для всех машин сразу.
// Аннулирует показание действие месяца (`voidMonthOdometer`): оно берёт машину любой локации
// компании, но только из списка этого шага.
import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { trackerButtonLabel } from "@/lib/telematics/tracker-button-label";
import { localToday } from "@/lib/i18n/local-date";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag } from "@/lib/telematics/tracker-note";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { addMonthOdometer, excludeVehicles, includeVehicle, voidMonthOdometer } from "@/lib/actions/fuel-month";
import { EXCLUDE_MAX, REASON_MAX } from "@/lib/fuel-audit/month-actions";
import { sourceLabelKey } from "@/lib/fuel-audit/odometer-journal";
import { OdometerJournal } from "@/components/inspection/odometer-journal";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { OdometerJournalEntry } from "@/lib/inspection/odometer";
import { ReasonAction } from "./reason-dialog";
import { StepNote, StepShell } from "./step-shell";

export type OdoVehicle = {
  id: string;
  plate: string;
  /** Водитель месяца — подписью к номеру. */
  driver: string | null;
  /** Адрес карточки автопарка или null: номер остаётся текстом. */
  href: string | null;
  /** Имя другой локации компании; своя — null. */
  place: string | null;
  /** Единица шага: показания к концу месяца нет (пометка «вне аудита» её снимает). */
  missing: boolean;
  /**
   * Последнее неаннулированное показание; null — показаний нет вовсе. Дата — уже словами
   * читателя; число и источник могут не прочитаться — тогда строка остаётся с одной датой.
   */
  last: { date: string; km: number | null; source: string | null } | null;
  excluded: { reason: string; who: string; at: string } | null;
  /** Показание трекера (км, время, подпись, решение); null — трекера нет или он не нужен. */
  prefill: OdometerPrefill | null;
  /** Счётчик машины — для сверки скачка в подписи. */
  currentOdometer: number;
};

export type OdoJournal = {
  vehicleId: string;
  entries: OdometerJournalEntry[];
  /** Аннулировать: право записи и месяц, в котором пробег правят. */
  canVoid: boolean;
};

export function StepOdometer({
  n,
  month,
  monthEnd,
  left,
  vehicles,
  canMark,
  canEnter,
  journal,
  tz,
  plain = false,
  note,
}: {
  n: number;
  month: string;
  /** Последний день месяца — уже словами читателя. */
  monthEnd: string;
  left: number;
  vehicles: OdoVehicle[];
  /** «Вне аудита» и «Вернуть в аудит»: право записи, месяц закончился и не закрыт. */
  canMark: boolean;
  /** «Внести»: право записи и месяц не закрыт (идущий месяц годится). */
  canEnter: boolean;
  journal: OdoJournal | null;
  tz: string;
  /** Месяц до начала аудита: строка шага без «нет показания». */
  plain?: boolean;
  note: string | null;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const excluded = vehicles.filter((v) => v.excluded);
  const missing = vehicles.filter((v) => v.missing && !v.excluded);
  const ready = vehicles.filter((v) => !v.missing && !v.excluded);
  // Отмеченные — только среди тех, кто ещё в списке: машина могла уйти из него после обновления.
  const chosen = missing.filter((v) => picked.has(v.id)).map((v) => v.id);
  const base = `/fuel/audit/${month}`;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exclude = (e: React.FormEvent) => {
    e.preventDefault();
    if (chosen.length === 0) return;
    if (!reason.trim()) {
      setError(t("fuelReasonRequired"));
      return;
    }
    run(async () => {
      setError(null);
      try {
        // Действие принимает не больше EXCLUDE_MAX машин за раз: большой парк — пачками с той
        // же причиной, до первого отказа.
        for (let i = 0; i < chosen.length; i += EXCLUDE_MAX) {
          const r = await excludeVehicles(month, chosen.slice(i, i + EXCLUDE_MAX), reason);
          if (!r.ok) {
            setError(tError(r.error));
            router.refresh();
            return;
          }
        }
        setPicked(new Set());
        setBulk(false);
        setReason("");
      } catch (err) {
        setError(tError(errorCode(err)));
      }
      router.refresh();
    });
  };

  const line = plain
    ? tf("fuelStep3Plain", { n: vehicles.length })
    : left > 0
      ? tf("fuelStep3Left", { n: left, date: monthEnd })
      : vehicles.length === 0
        ? t("fuelStep3Empty")
        : excluded.length > 0
          ? tf("fuelStep3DoneExcluded", { n: vehicles.length - excluded.length, m: excluded.length })
          : tf("fuelStep3Done", { n: vehicles.length });

  const journalFor = (v: OdoVehicle) =>
    journal?.vehicleId === v.id ? (
      <div className="mt-2 space-y-2">
        {journal.entries.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("fuelStep3JournalEmpty")}</p>
        ) : (
          <OdometerJournal
            entries={journal.entries}
            canVoid={journal.canVoid}
            tz={tz}
            title="fuelManualReadings"
            voidAction={(id, reason) => voidMonthOdometer(month, id, reason)}
          />
        )}
        <Link replace scroll={false} prefetch={false} href={base} className={buttonClasses("ghost", "min-h-8 px-2.5 py-1 text-xs text-muted-foreground")}>
          {t("fuelStep3JournalHide")}
        </Link>
      </div>
    ) : null;

  const journalLink = (v: OdoVehicle) =>
    journal?.vehicleId === v.id ? null : (
      <Link
        replace
        scroll={false}
        prefetch={false}
        href={`${base}?journal=${encodeURIComponent(v.id)}`}
        className={buttonClasses("secondary", "min-h-8 px-2.5 py-1 text-xs")}
      >
        {t("fuelStep3Journal")}
      </Link>
    );

  return (
    <StepShell n={n} title={t("fuelStep3Title")} line={line} left={left} plain={plain} open={journal !== null || (!plain && left > 0)}>
      {note && <StepNote>{note}</StepNote>}

      {missing.length > 0 && (
        <>
          {!plain && <p className="text-xs leading-snug text-muted-foreground">{t("fuelStep3Hint")}</p>}
          <ul className="divide-y divide-border">
            {missing.map((v) => (
              <li key={v.id} className="py-2.5">
                <div className="flex items-start gap-3">
                  {canMark && (
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 rounded"
                      checked={picked.has(v.id)}
                      onChange={() => toggle(v.id)}
                      aria-label={tf("fuelStep3Pick", { plate: v.plate })}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <VehicleName v={v} />
                    <LastReading v={v} />
                    <div className="mt-1.5 flex flex-wrap items-start gap-2">
                      {canEnter && <EnterReading month={month} vehicleId={v.id} prefill={v.prefill} currentOdometer={v.currentOdometer} tz={tz} />}
                      {journalLink(v)}
                    </div>
                    {journalFor(v)}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {canMark && !bulk && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPicked(chosen.length === missing.length ? new Set() : new Set(missing.map((v) => v.id)))}
                className="px-3 text-xs"
              >
                {t(chosen.length === missing.length ? "fuelStep3PickNone" : "fuelStep3PickAll")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={chosen.length === 0}
                onClick={() => {
                  setError(null);
                  setBulk(true);
                }}
                className="px-3 text-xs"
              >
                {tf("fuelStep3Exclude", { n: chosen.length })}
              </Button>
            </div>
          )}
          {canMark && bulk && (
            <form onSubmit={exclude} className="space-y-2 rounded-xl border border-border p-3">
              <p className="text-xs leading-snug text-muted-foreground">{tf("fuelStep3ExcludeHint", { n: chosen.length })}</p>
              <div>
                <Label htmlFor={`${uid}-reason`}>{t("reasonLabel")}</Label>
                <Input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} autoFocus required />
              </div>
              {error && (
                <p role="alert" className="text-xs text-danger">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setBulk(false)} disabled={pending} className="shrink-0 px-3 text-xs">
                  {t("cancel")}
                </Button>
                <Button type="submit" loading={pending} disabled={pending || chosen.length === 0} className="flex-1 px-3 text-xs">
                  {tf("fuelStep3Exclude", { n: chosen.length })}
                </Button>
              </div>
            </form>
          )}
        </>
      )}

      {missing.length === 0 && <p className="text-sm text-muted-foreground">{line}</p>}

      {excluded.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold">{tf("fuelStep3ExcludedTitle", { n: excluded.length })}</h3>
          <ul className="mt-1 divide-y divide-border">
            {excluded.map((v) => (
              <li key={v.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <VehicleName v={v} />
                  {v.excluded && (
                    <>
                      <p className="text-xs leading-snug break-words">{v.excluded.reason}</p>
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {tf("fuelVerdictSigned", { who: v.excluded.who, date: formatDateTime(v.excluded.at, tz, locale) })}
                      </p>
                    </>
                  )}
                </div>
                {canMark && (
                  <ReasonAction
                    label={t("fuelStep3Include")}
                    withReason={false}
                    variant="ghost"
                    className="min-h-8 px-2.5 py-1 text-xs text-muted-foreground"
                    action={() => includeVehicle(month, v.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {ready.length > 0 && (
        <details open={journal !== null && ready.some((v) => v.id === journal.vehicleId)}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground">
            {tf("fuelStep3Ready", { n: ready.length })}
          </summary>
          <ul className="mt-1 divide-y divide-border">
            {ready.map((v) => (
              <li key={v.id} className="py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <VehicleName v={v} />
                    <LastReading v={v} />
                  </div>
                  {journalLink(v)}
                </div>
                {journalFor(v)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </StepShell>
  );
}

/** Номер машины: ссылкой — только тому, кто её откроет; иначе текст и где она числится. */
function VehicleName({ v }: { v: OdoVehicle }) {
  const { t, tf } = useI18n();
  const caption = (
    <>
      <span className="font-semibold tracking-wide">{v.plate || t("vehicle")}</span>
      {v.driver && <span className="text-muted-foreground"> · {v.driver}</span>}
    </>
  );
  return (
    <p className="text-sm">
      {v.href ? (
        <Link prefetch={false} href={v.href} className="hover:underline">
          {caption}
        </Link>
      ) : (
        caption
      )}
      {v.place !== null && <span className="text-xs text-muted-foreground"> · {tf("auditInLocation", { name: v.place || t("depotHead") })}</span>}
    </p>
  );
}

/** Откуда пробег: последнее показание, его дата и источник («телематика», «вручную»). */
function LastReading({ v }: { v: OdoVehicle }) {
  const { t, tf, locale } = useI18n();
  if (!v.last) return <p className="text-xs text-warning">{t("fuelStep3NoReadings")}</p>;
  const date = v.last.date;
  return (
    <p className="text-xs tabular-nums text-muted-foreground">
      {v.last.km !== null
        ? tf("fuelStep3Last", { km: formatNumber(v.last.km, locale, 0), date })
        : tf("fuelStep3LastDate", { date })}
      {v.last.source && ` · ${t(sourceLabelKey(v.last.source))}`}
    </p>
  );
}

/** «Внести»: поле пробега прямо в строке машины. */
function EnterReading({
  month, vehicleId, prefill, currentOdometer, tz,
}: {
  month: string;
  vehicleId: string;
  prefill: OdometerPrefill | null;
  currentOdometer: number;
  tz: string;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  // Число подставила кнопка: набранное руками то же число — «вручную».
  const [pressed, setPressed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)} className="min-h-8 px-2.5 py-1 text-xs">
        {t("fuelStep3Enter")}
      </Button>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const km = Number(value);
    if (!/^\d+$/.test(value.trim()) || !Number.isInteger(km) || km <= 0) {
      setError(t("odoBadReading"));
      return;
    }
    run(async () => {
      setError(null);
      try {
        // Месячный обход ничего не подставляет сам (решение 169): число с трекера — только
        // после нажатия кнопки; правка после неё снимает признак (`filledFlag` сверяет число).
        const r = await addMonthOdometer(
          month, vehicleId, km,
          prefill ? { token: prefill.token, filled: filledFlag(prefill, value.trim(), pressed) } : undefined,
        );
        if (!r.ok) setError(tError(r.error));
        else setOpen(false);
      } catch (err) {
        setError(tError(errorCode(err)));
      }
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="w-full space-y-2 rounded-xl border border-border p-3">
      <p className="text-xs leading-snug text-muted-foreground">{t("fuelStep3EnterHint")}</p>
      {prefill?.decision === "fill" && value === "" && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setValue(String(prefill.km));
            setPressed(true);
          }}
          className="min-h-8 w-full px-2.5 py-1 text-xs"
        >
          {trackerButtonLabel(t, prefill, tz, locale)}
        </Button>
      )}
      <Input
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setPressed(false);
        }}
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={7}
        placeholder={t("odometer")}
        aria-label={t("odometer")}
        autoFocus
        required
      />
      {/* Пока поле пусто, «Трекер показывал N км» избыточно — рядом кнопка с тем же числом. */}
      {!(prefill?.decision === "fill" && value === "") && (
        <TrackerOdometerNote
          prefill={prefill}
          value={value.trim()}
          currentOdometer={currentOdometer}
          eventDate={null}
          today={localToday()}
          timezone={tz}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending} className="shrink-0 px-3 text-xs">
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
