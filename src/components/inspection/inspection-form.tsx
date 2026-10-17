"use client";

import { useState, useTransition } from "react";
import { localToday } from "@/lib/i18n/local-date";
import { useLeave } from "@/components/layout/use-leave";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber, formatDate } from "@/lib/i18n/datetime";
import { errorCode } from "@/lib/i18n/action-errors";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag, initialOdometerValue } from "@/lib/telematics/tracker-note";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import { addInspection } from "@/lib/actions/inspection";
import { INSPECTION_EQUIPMENT, type InspectionEquipmentKey } from "@/types/database";
import { dueParts, fxDaysLeft, fxTone, monthEnd, FX_MAX_MONTHS_AHEAD } from "@/lib/inspection/extinguisher";

const EQUIP_KEY: Record<InspectionEquipmentKey, string> = {
  driver_folder: "inspDriverFolder",
  cargo_net: "inspCargoNet",
  warning_triangle: "inspWarningTriangle",
  first_aid_kit: "inspFirstAidKit",
  hand_truck: "inspHandTruck",
  fire_extinguisher: "inspFireExtinguisher",
  safety_shoes: "inspSafetyShoes",
  safety_vest: "inspSafetyVest",
};

function todayISO() {
  return localToday();
}

export function InspectionForm({
  vehicleId,
  suggestedOdometer,
  fxDue = null,
  nextRound = null,
  prefill,
  currentOdometer = 0,
  timezone,
}: {
  vehicleId: string;
  /**
   * Счётчик из карточки машины, когда живого показания в журнале нет вовсе; иначе null.
   * Поле НЕ заполняется им само (решение 30 и правило журнала): подтверждённое человеком
   * число — показание, подставленное программой — выдумка, а пробег машины поднимается
   * навсегда (триггер 157 берёт максимум живых точек). Но и молчать нельзя: без первой
   * точки расход у фирмы не начинает считаться никогда, а набирать шесть цифр по памяти
   * на стоянке человек не станет.
   */
  suggestedOdometer: number | null;
  /** Текущий срок огнетушителя (конец месяца) — подставляется, чтобы неизменную наклейку не набирать заново. */
  fxDue?: string | null;
  /** Следующий плановый обход, если сегодняшний сохранят: «истечёт раньше» — жёлтым. */
  nextRound?: string | null;
  /** Показание трекера: подставляется в пробег, если свежее и правдоподобное. */
  prefill?: OdometerPrefill;
  /** Счётчик из карточки — для сверки скачка в подписи. */
  currentOdometer?: number;
  /** Часовой пояс компании — для времени показания в подписи. */
  timezone?: string | null;
}) {
  const { t, tError, locale } = useI18n();
  const leave = useLeave();
  const [pending, start] = useTransition();
  // Запись прошла — кнопку больше не открываем. Переход на список стоит ВНУТРИ
  // того же ожидания, и на медленном соединении он длится дольше самой записи:
  // человек видит крутящуюся кнопку, думает, что не сработало, и жмёт ещё раз.
  // Пока ожидание идёт, второе нажатие не проходит (кнопка заблокирована), но
  // стоит ожиданию закончиться на той же странице — и следующий тык завёл бы
  // ВТОРОЙ обход той же машины.
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState(todayISO());
  // Поле пустое, а не с пробегом из карточки: до 21.09 оно подставлялось само, и
  // сохранённый без правки обход заводил в журнал точку, равную прошлой, — «ноль
  // километров за месяц» готовой находкой аудита. Число вписывает человек, глядя на
  // одометр.
  const [odometer, setOdometer] = useState(() => initialOdometerValue(prefill, "", todayISO(), todayISO()));
  const [condition, setCondition] = useState<number | null>(null);
  const [equip, setEquip] = useState<Partial<Record<InspectionEquipmentKey, boolean>>>({});
  const [notes, setNotes] = useState("");
  const initialFx = dueParts(fxDue);
  const [fxMonth, setFxMonth] = useState(initialFx ? String(initialFx.month) : "");
  const [fxYear, setFxYear] = useState(initialFx ? String(initialFx.year) : "");

  // Дата ушла на прошлую, а число всё ещё с трекера (не правленное) — показание
  // сегодняшнее, к прошлому дню не относится: поле очищаем.
  function changeDate(next: string) {
    if (next !== today && filledFlag(prefill, odometer) && date === today) setOdometer("");
    setDate(next);
  }

  function toggle(k: InspectionEquipmentKey) {
    setEquip((e) => ({ ...e, [k]: !e[k] }));
  }

  // Срок огнетушителя: выбраны оба поля — «YYYY-MM», иначе пусто («наклейку не
  // переписывали»). Два списка, а не <input type="month">: в Safari и Firefox на
  // компьютере у того нет выбора, и «10/2026» уходило бы текстом.
  const fxValue = fxMonth && fxYear ? `${fxYear}-${fxMonth.padStart(2, "0")}` : null;
  const today = localToday();
  const fxEnd = fxMonth && fxYear ? monthEnd(Number(fxYear), Number(fxMonth)) : null;
  const fxLeft = fxEnd ? fxDaysLeft(fxEnd, today) : null;
  const fxHint: { tone: "red" | "yellow"; text: string } | null =
    !equip.fire_extinguisher || !fxEnd || fxLeft == null
      ? null
      : fxLeft < 0
        ? { tone: "red", text: t("fxExpired") }
        : fxTone(fxEnd, today) !== "ok"
          ? { tone: fxTone(fxEnd, today) as "red" | "yellow", text: interpolate(t("fxSoon"), { days: String(fxLeft) }) }
          : nextRound && fxEnd < nextRound
            ? { tone: "yellow", text: interpolate(t("fxBeforeNextRound"), { date: formatDate(nextRound, "UTC", locale) }) }
            : null;
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 3 + Math.ceil(FX_MAX_MONTHS_AHEAD / 12) + 1 }, (_, i) => thisYear - 3 + i);
  if (fxYear && !years.includes(Number(fxYear))) years.unshift(Number(fxYear));

  function save() {
    if (pending || saved) return;
    // Выбран только месяц или только год — не молчим: иначе срок тихо не сохранился бы.
    if (equip.fire_extinguisher && Boolean(fxMonth) !== Boolean(fxYear)) {
      setError(t("errFxDueInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await addInspection({
          vehicleId,
          inspectedOn: date,
          odometer: odometer ? Number(odometer) : null,
          condition,
          equipment: equip,
          notes: notes.trim(),
          fireExtinguisherDue: fxValue,
          trackerToken: prefill?.token,
          // Число с трекера годится только для сегодняшнего обхода и без правки.
          trackerFilled: date === today && filledFlag(prefill, odometer),
        });
      } catch (e) {
        // Без этого отказ выглядел точно так же, как долгая запись: кнопка
        // отпускалась, ничего не менялось, и причина не называлась.
        setError(tError(errorCode(e)));
        return;
      }
      setSaved(true);
      // Шаг назад туда, откуда открыли осмотр (список, машина), а не push: «Назад» из списка
      // иначе снова открывал заполненный осмотр (17.10).
      leave.back("/inspection", { refresh: true });
    });
  }

  return (
    <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("inspectionRecord")}</p>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="insp_date">{t("inspectionDate")}</Label>
          {/* Будущее — опечатка (M1, 27.09); сервер откажет тем же правилом. */}
          <Input id="insp_date" type="date" value={date} max={localToday()} onChange={(e) => changeDate(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="insp_odo">{t("odometer")}</Label>
          <Input
            id="insp_odo"
            type="number"
            inputMode="numeric"
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
          />
        </div>
      </div>

      <TrackerOdometerNote
        prefill={prefill}
        value={odometer}
        currentOdometer={currentOdometer}
        eventDate={date}
        today={today}
        timezone={timezone}
      />

      {/* Подсказка из карточки машины — одним касанием, и только пока поле пустое:
          подпись говорит, ОТКУДА число, чтобы его сверили с одометром, а не приняли
          на веру. Сама программа его не подставляет. */}
      {suggestedOdometer != null && odometer.trim() === "" && (
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => setOdometer(String(suggestedOdometer))}
            className="min-h-11 text-xs font-medium text-accent underline tabular-nums"
          >
            {interpolate(t("odoRoundUseCard"), { v: formatNumber(suggestedOdometer, locale, 0) })}
          </button>
          <p className="text-[11px] text-muted-foreground">{t("odoRoundCardHint")}</p>
        </div>
      )}

      {/* Состояние авто 0–10 */}
      <div>
        <Label>{t("condition")}</Label>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setCondition(n)}
              className={`size-9 rounded-lg border text-sm font-semibold ${
                condition === n
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-card text-foreground"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      {/* Чеклист оснащения */}
      <div>
        <Label>{t("inspectionEquipment")}</Label>
        <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {INSPECTION_EQUIPMENT.filter((k) => k !== "fire_extinguisher").map((k) => (
            <label
              key={k}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border px-3 text-sm"
            >
              <input
                type="checkbox"
                className="size-5"
                checked={Boolean(equip[k])}
                onChange={() => toggle(k)}
              />
              {t(EQUIP_KEY[k])}
            </label>
          ))}
          {/* Огнетушитель — нижним рядом во всю ширину: рядом срок с наклейки (211). */}
          <div className="space-y-2 rounded-xl border border-border px-3 py-2 sm:col-span-2">
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={Boolean(equip.fire_extinguisher)}
                onChange={() => toggle("fire_extinguisher")}
              />
              {t(EQUIP_KEY.fire_extinguisher)}
            </label>
            {equip.fire_extinguisher && (
              <div className="space-y-1.5 pb-1">
                <p className="text-xs font-medium">{t("fxDueLabel")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label={`${t("fxDueLabel")}: ${t("fxMonth")}`}
                    value={fxMonth}
                    onChange={(e) => setFxMonth(e.target.value)}
                    className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm tabular-nums"
                  >
                    <option value="">{t("fxMonth")}</option>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={String(m)}>
                        {String(m).padStart(2, "0")}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${t("fxDueLabel")}: ${t("fxYear")}`}
                    value={fxYear}
                    onChange={(e) => setFxYear(e.target.value)}
                    className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm tabular-nums"
                  >
                    <option value="">{t("fxYear")}</option>
                    {years.map((y) => (
                      <option key={y} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                {fxHint ? (
                  <p className={`text-xs font-medium ${fxHint.tone === "red" ? "text-danger" : "text-warning"}`}>{fxHint.text}</p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">{t("fxDueHint")}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div>
        <Label htmlFor="insp_notes">{t("notes")}</Label>
        <textarea
          id="insp_notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="min-h-11 w-full rounded-full border border-border bg-card px-3 py-2 text-sm outline-none ring-blue-500 focus:ring-2"
        />
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <Button
        type="button"
        onClick={save}
        loading={pending}
        disabled={saved}
        className="w-full"
      >
        {t("save")}
      </Button>
    </section>
  );
}
