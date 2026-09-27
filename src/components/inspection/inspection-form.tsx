"use client";

import { useState, useTransition } from "react";
import { localToday } from "@/lib/i18n/local-date";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { formatNumber } from "@/lib/i18n/datetime";
import { errorCode } from "@/lib/i18n/action-errors";
import { addInspection } from "@/lib/actions/inspection";
import { INSPECTION_EQUIPMENT, type InspectionEquipmentKey } from "@/types/database";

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
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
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
  const [odometer, setOdometer] = useState("");
  const [condition, setCondition] = useState<number | null>(null);
  const [equip, setEquip] = useState<Partial<Record<InspectionEquipmentKey, boolean>>>({});
  const [notes, setNotes] = useState("");

  function toggle(k: InspectionEquipmentKey) {
    setEquip((e) => ({ ...e, [k]: !e[k] }));
  }

  function save() {
    if (pending || saved) return;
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
        });
      } catch (e) {
        // Без этого отказ выглядел точно так же, как долгая запись: кнопка
        // отпускалась, ничего не менялось, и причина не называлась.
        setError(tError(errorCode(e)));
        return;
      }
      setSaved(true);
      router.push("/inspection");
    });
  }

  return (
    <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("inspectionRecord")}</p>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="insp_date">{t("inspectionDate")}</Label>
          {/* Будущее — опечатка (M1, 27.09); сервер откажет тем же правилом. */}
          <Input id="insp_date" type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} />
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
          {INSPECTION_EQUIPMENT.map((k) => (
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
