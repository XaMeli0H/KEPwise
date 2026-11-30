"use client";

// Заведение и правка штрафа — одна форма на оба случая: раздельные неизбежно
// разъезжаются, и поле, добавленное в одну, в другой забывают.
//
// Порядок полей — из спека § 4.2 и он же порядок чтения письма: машина, момент
// нарушения, водитель (подсказка), затем остальное из постановления. Человек
// заводит пришедший Bußgeldbescheid за минуту, глядя в бумагу сверху вниз.
//
// Срок ответа органу НЕ вычисляется: он стоит в письме. «Получение + 7 дней» —
// только подсказка, и только когда человек отметил, что это Anhörungsbogen; у
// парковочного штрафа ответа не бывает вовсе, и пустой срок там норма
// (спек § 3.3). Подсказка перестаёт двигаться, как только срок тронули руками.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addFineFile, createFine, updateFine } from "@/lib/actions/fines";
import { suggestHearingDue, suggestPaymentDue } from "@/lib/incidents/fine-deadlines";
import { FINE_KIND_KEY, FINE_KINDS } from "@/lib/incidents/fine-labels";
import { localToday } from "@/lib/i18n/local-date";
import { DriverSuggestion, type PersonOption } from "@/components/incidents/driver-suggestion";
import { SubmitButton } from "@/components/ui/submit-button";
import { DirectFileInput, useDirectFile } from "@/components/ui/direct-upload-form";
import { uploadThenSave } from "@/lib/storage/direct-upload";
import { Input, Label, Select } from "@/components/ui/input";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { comparePlatesAlpha, plateSearchText } from "@/lib/fleet/sort";
import type { FineKind } from "@/types/database";

export interface VehicleOption {
  id: string;
  label: string;
  archived: boolean;
}

/** Штраф в том виде, в каком его правит форма. */
export interface FineFormValues {
  id: string;
  vehicle_id: string;
  /** Снимки письма: правка шлёт их обратно, иначе первая же правка импортированного штрафа их сотрёт. */
  plate_text: string;
  location: string;
  speed_excess_kmh: number | null;
  secondary_kind: FineKind | null;
  /** Локальная минута в поясе фирмы: «2026-06-12T23:50». */
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  authority: string;
  case_number: string;
  received_on: string | null;
  hearing_due_on: string | null;
  payment_due_on: string | null;
  note: string;
}

export function FineForm({
  orgId,
  vehicles,
  people,
  fine,
}: {
  /** Организация — первый сегмент папки скана в бакете; нужна только при заведении. */
  orgId?: string;
  vehicles: VehicleOption[];
  people: PersonOption[];
  /** Задан — форма правит этот штраф, иначе заводит новый. */
  fine?: FineFormValues;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [vehicleId, setVehicleId] = useState(fine?.vehicle_id ?? "");
  const [occurredAt, setOccurredAt] = useState(fine?.occurred_at ?? "");
  const [receivedOn, setReceivedOn] = useState(fine?.received_on ?? localToday());
  const [isHearing, setIsHearing] = useState(Boolean(fine?.hearing_due_on));
  const [hearingDue, setHearingDue] = useState(fine?.hearing_due_on ?? "");
  // Тронутый руками срок подсказка больше не двигает: в письме он может стоять
  // любым, и перезатирать введённое значит спорить с бумагой.
  const touched = useRef(Boolean(fine?.hearing_due_on));
  const [kind, setKind] = useState<FineKind>(fine?.kind ?? "other");
  const [secondary, setSecondary] = useState<FineKind | "">(fine?.secondary_kind ?? "");
  const [amount, setAmount] = useState(fine?.amount == null ? "" : String(fine.amount));
  const [paymentDue, setPaymentDue] = useState(fine?.payment_due_on ?? "");
  // Срок оплаты подсказываем только при заведении и пока его не тронули руками:
  // в письме он может стоять любым.
  const paymentTouched = useRef(Boolean(fine));
  const [error, setError] = useState<string | null>(null);
  const scanPicker = useDirectFile("image_or_pdf", "scan");

  useEffect(() => {
    if (!isHearing || touched.current) return;
    setHearingDue(suggestHearingDue(receivedOn) ?? "");
  }, [isHearing, receivedOn]);

  useEffect(() => {
    if (fine || paymentTouched.current) return;
    const parsed = Number.parseFloat(amount.replace(",", "."));
    setPaymentDue(suggestPaymentDue(receivedOn || null, Number.isFinite(parsed) ? parsed : null) ?? "");
  }, [fine, receivedOn, amount]);

  const val = (v: string | number | null | undefined) => (v == null ? "" : String(v));
  const byPlate = (a: VehicleOption, b: VehicleOption) => comparePlatesAlpha(a.label, b.label);
  const vehicleOptions: ComboboxOption[] = [
    ...vehicles.filter((v) => !v.archived).sort(byPlate),
    ...vehicles.filter((v) => v.archived).sort(byPlate),
  ].map((v) => ({
    value: v.id,
    label: v.label,
    searchText: plateSearchText(v.label),
    hint: v.archived ? t("archivedLabel") : undefined,
  }));
  // Машина штрафа вне справочника (удалена или в депо без права): показываем её по
  // снимку номера, иначе поле выглядело бы пустым, а сохранилась бы старая машина.
  if (fine?.vehicle_id && !vehicles.some((v) => v.id === fine.vehicle_id)) {
    const label = fine.plate_text || "—";
    vehicleOptions.push({ value: fine.vehicle_id, label, searchText: plateSearchText(label) });
  }

  return (
    <form
      action={async (formData: FormData) => {
        setError(null);
        // Скан не отправляем вместе с записью: лимит тела server action — 2 МБ.
        // Сначала штраф, потом браузер кладёт скан прямо в папку штрафа в бакете
        // и отдаёт действию только путь (`uploadThenSave`).
        const scan = scanPicker.file();
        try {
          if (fine) {
            await updateFine(fine.id, formData);
            router.refresh();
            return;
          }
          const id = await createFine(formData);
          if (scan && orgId) {
            try {
              await uploadThenSave({
                file: scan,
                folder: `${orgId}/incidents/fines/${id}/`,
                target: "fine_file",
                entityId: id,
                save: async (uploaded) => {
                  const fd = new FormData();
                  fd.set("file_path", uploaded?.path ?? "");
                  fd.set("file_name", uploaded?.name ?? "");
                  await addFineFile(id, fd);
                },
              });
            } catch {
              // Штраф уже заведён — молчать нельзя, но и терять запись из-за
              // скана тоже: карточка скажет, что снимок не прикрепился.
              router.replace(`/incidents/fines/${id}?scanNotSaved=1`);
              return;
            }
          }
          // replace: «назад» из заведённого штрафа — в список, а не в форму.
          router.replace(`/incidents/fines/${id}`);
        } catch (e) {
          setError(errorCode(e) ?? "error");
        }
      }}
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
    >
      <div>
        <Label htmlFor="vehicle_id">{t("vehicle")}</Label>
        {/* Поиск по цифрам и буквам, порядок «буквы, потом число» (владелец 30.11):
            в длинном нативном списке «KW BL 124E» стоял раньше «KW BL 26». Архивные —
            в конце с пометкой: письмо за прошлый месяц называет машину, которую вчера
            убрали из парка. Пустое поле — «машины нет в парке», ниже номер из письма. */}
        <input type="hidden" name="vehicle_id" value={vehicleId} />
        <Combobox
          id="vehicle_id"
          options={vehicleOptions}
          value={vehicleId}
          onChange={setVehicleId}
          placeholder={t("fineVehicleSearch")}
          maxVisible={vehicleOptions.length}
        />
        {/* Номер как в письме — когда машины нет в парке. Машина выбрана, а
            снимок уже есть (импорт) — шлём его скрытым, чтобы правка не стёрла. */}
        {vehicleId === "" ? (
          <div className="mt-2">
            <Label htmlFor="plate_text">{t("finePlateText")}</Label>
            <Input id="plate_text" name="plate_text" defaultValue={val(fine?.plate_text)} />
          </div>
        ) : (
          <input type="hidden" name="plate_text" value={val(fine?.plate_text)} />
        )}
      </div>

      <div>
        <Label htmlFor="occurred_at">{t("fineOccurredAt")}</Label>
        <Input
          id="occurred_at"
          name="occurred_at"
          type="datetime-local"
          value={occurredAt}
          onChange={(e) => setOccurredAt(e.target.value)}
          required
        />
      </div>

      {/* Водитель — только при заведении. В правке его здесь НЕТ намеренно:
          `updateFine` полей водителя не трогает, и форма, которая делает вид,
          что меняет их, «сохраняла» бы молча и без следа. На карточке водитель
          правится своим блоком, который пишет его отдельным действием. */}
      {!fine && (
        <div className="rounded-xl border border-border p-3">
          <p className="mb-2 text-sm font-semibold">{t("driver")}</p>
          <DriverSuggestion people={people} vehicleId={vehicleId || null} occurredAt={occurredAt} />
          <div className="mt-2">
            <Label htmlFor="driver_name">{t("fineDriverNameText")}</Label>
            <Input id="driver_name" name="driver_name" />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="kind">{t("fineKind")}</Label>
          <Select id="kind" name="kind" value={kind} onChange={(e) => {
              const next = e.target.value as FineKind;
              setKind(next);
              // Второе нарушение не может совпасть с первым — сбрасываем.
              if (secondary === next) setSecondary("");
            }}
          >
            {FINE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(FINE_KIND_KEY[k])}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="amount">{t("chargeAmount")} (€)</Label>
          <Input
            id="amount"
            name="amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="secondary_kind">{t("fineSecondaryKind")}</Label>
          <Select
            id="secondary_kind"
            name="secondary_kind"
            value={secondary}
            onChange={(e) => setSecondary(e.target.value as FineKind | "")}
          >
            <option value="">—</option>
            {FINE_KINDS.map((k) => (
              <option key={k} value={k} disabled={k === kind}>
                {t(FINE_KIND_KEY[k])}
              </option>
            ))}
          </Select>
        </div>
        {(kind === "speed" || secondary === "speed" || (fine?.speed_excess_kmh ?? null) != null) && (
          <div>
            <Label htmlFor="speed_excess_kmh">{t("fineSpeedExcess")}</Label>
            <Input
              id="speed_excess_kmh"
              name="speed_excess_kmh"
              inputMode="numeric"
              defaultValue={val(fine?.speed_excess_kmh)}
            />
          </div>
        )}
      </div>

      <div>
        <Label htmlFor="location">{t("fineLocation")}</Label>
        <Input id="location" name="location" defaultValue={val(fine?.location)} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {/* Орган в форме больше не вводят, но колонка живая: правка шлёт
            прежнее значение, иначе `updateFine` затёр бы его пустым. */}
        <input type="hidden" name="authority" value={val(fine?.authority)} />
        <div className="col-span-2">
          <Label htmlFor="case_number">{t("fineCaseNumber")}</Label>
          <Input id="case_number" name="case_number" defaultValue={val(fine?.case_number)} />
        </div>
      </div>

      <div>
        <Label htmlFor="received_on">{t("fineReceivedOn")}</Label>
        <Input
          id="received_on"
          name="received_on"
          type="date"
          value={receivedOn}
          onChange={(e) => setReceivedOn(e.target.value)}
        />
      </div>

      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-5 rounded"
          checked={isHearing}
          onChange={(e) => {
            setIsHearing(e.target.checked);
            if (!e.target.checked && !touched.current) setHearingDue("");
          }}
        />
        {t("fineIsHearing")}
      </label>

      {isHearing && (
        <div>
          <Label htmlFor="hearing_due_on">{t("fineHearingDue")}</Label>
          <Input
            id="hearing_due_on"
            name="hearing_due_on"
            type="date"
            value={hearingDue}
            onChange={(e) => {
              touched.current = true;
              setHearingDue(e.target.value);
            }}
          />
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{t("fineHearingHint")}</p>
        </div>
      )}
      {/* Галочка снята — срок ответа не уходит вовсе: у Halterhaftung его нет. */}
      {!isHearing && <input type="hidden" name="hearing_due_on" value="" />}

      <div>
        <Label htmlFor="payment_due_on">{t("finePaymentDue")}</Label>
        <Input
          id="payment_due_on"
          name="payment_due_on"
          type="date"
          value={paymentDue}
          onChange={(e) => {
            paymentTouched.current = true;
            setPaymentDue(e.target.value);
          }}
        />
      </div>

      <div>
        <Label htmlFor="note">{t("notes")}</Label>
        <Input id="note" name="note" defaultValue={val(fine?.note)} />
      </div>

      {!fine && orgId && (
        <DirectFileInput id="scan" label={t("fineScan")} hint={t("docScanHint")} picker={scanPicker} />
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
      <SubmitButton className="w-full">{t("save")}</SubmitButton>
    </form>
  );
}
