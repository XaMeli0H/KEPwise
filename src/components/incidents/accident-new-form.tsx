"use client";

// Первый экран потока «на месте»: машина, момент, место, водитель — и запись
// уже в базе. Больше на обочине не нужно, и больше спрашивать нельзя: отказ
// «заполни вторую сторону» на первом экране кончается тем, что человек бросает
// телефон и пишет на бумаге — то есть ровно тем, от чего уходили.
//
// Дальше он попадает на карточку с шагами, и КАЖДЫЙ следующий шаг сохраняется
// отдельным действием (спек § 5.2): телефон сел на второй минуте — машина,
// момент, место и водитель уже записаны.
//
// Водитель подставляется тем же правилом 3.2, что у штрафа, и тем же
// компонентом: экраны, объясняющие источник по-разному, через месяц расходятся.
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { createAccident, suggestAccidentDriver } from "@/lib/actions/accidents";
import { localToday } from "@/lib/i18n/local-date";
import { AccidentPlace, type TrackerSource } from "@/components/incidents/accident-place";
import { DriverSuggestion, type PersonOption } from "@/components/incidents/driver-suggestion";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label, Select } from "@/components/ui/input";
import type { VehicleOption } from "@/components/incidents/fine-form";

/**
 * «Сейчас» по часам ТЕЛЕФОНА, минута в минуту: человек стоит там, где стоит его
 * телефон. Дату берём из `localToday` — `toISOString()` дал бы UTC, и с полуночи
 * до двух ночи по Берлину ДТП уехало бы во вчера (сторож `utc-dates.test.ts`).
 */
function localNowMinute(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${localToday(now)}T${hh}:${mm}`;
}

const emptySubscribe = () => () => {};
/** На сервере часов телефона нет — поле пустое до гидратации. */
const nowOnServer = () => "";

export function AccidentNewForm({
  vehicles,
  people,
  tracker,
}: {
  vehicles: VehicleOption[];
  people: PersonOption[];
  /** Место из трекера KEPgeo (30.09): машина и момент — из полей этой формы. */
  tracker?: TrackerSource;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [vehicleId, setVehicleId] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // «Сейчас» читаем как БРАУЗЕРНЫЙ факт, а не ставим setState в эффекте: на
  // сервере часы другие, и начальное значение useState разошлось бы с
  // браузерным на целую минуту (ошибка гидратации на каждом открытии).
  // Снимок кэшируем на всё время жизни формы: `useSyncExternalStore` зовёт его
  // на каждом рендере, и без кэша поле прыгало бы на следующую минуту прямо
  // под пальцем.
  const nowRef = useRef<string | null>(null);
  const readNow = useCallback(() => (nowRef.current ??= localNowMinute()), []);
  const nowDefault = useSyncExternalStore(emptySubscribe, readNow, nowOnServer);
  // Тронул поле руками — показываем ровно введённое, в том числе пустое.
  const occurredAt = picked ?? nowDefault;

  const active = vehicles.filter((v) => !v.archived);
  const archived = vehicles.filter((v) => v.archived);

  return (
    <form
      action={async (formData: FormData) => {
        setError(null);
        try {
          const id = await createAccident(formData);
          // Дальше — карточка с шагами, начиная с обязательного шага «Фото»
          // (185): на обочине снимают первым делом, пока машины не разъехались,
          // а вторую сторону можно дописать и позже. Адрес шага лежит в
          // ссылке, и её можно переслать.
          // replace: «назад» из карточки — в список, а не в пустую форму.
          router.replace(`/incidents/accidents/${id}?step=photos`);
        } catch (e) {
          setError(errorCode(e) ?? "error");
        }
      }}
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
    >
      <p className="text-[11px] leading-snug text-muted-foreground">{t("accNewHint")}</p>

      <div>
        <Label htmlFor="vehicle_id">{t("vehicle")}</Label>
        <Select
          id="vehicle_id"
          name="vehicle_id"
          value={vehicleId}
          onChange={(e) => setVehicleId(e.target.value)}
          required
        >
          <option value="">—</option>
          {active.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
          {/* Архивные отдельной группой: ДТП заводят и по машине, которую вчера
              убрали из парка — именно оно её туда и отправило. */}
          {archived.length > 0 && (
            <optgroup label={t("archivedLabel")}>
              {archived.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </div>

      <div>
        <Label htmlFor="occurred_at">{t("accOccurredAt")}</Label>
        <Input
          id="occurred_at"
          name="occurred_at"
          type="datetime-local"
          value={occurredAt}
          onChange={(e) => setPicked(e.target.value)}
          // Будущее — опечатка (M3, 27.09); сервер откажет тем же правилом.
          max={nowDefault || undefined}
          required
        />
      </div>

      <div className="rounded-xl border border-border p-3">
        <p className="mb-2 text-sm font-semibold">{t("accPlace")}</p>
        <AccidentPlace tracker={tracker} />
      </div>

      <div className="rounded-xl border border-border p-3">
        <p className="mb-2 text-sm font-semibold">{t("driver")}</p>
        <DriverSuggestion
          people={people}
          vehicleId={vehicleId || null}
          occurredAt={occurredAt}
          suggest={suggestAccidentDriver}
          allowUnresolved={false}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
      <SubmitButton className="w-full">{t("accSaveAndContinue")}</SubmitButton>
    </form>
  );
}
