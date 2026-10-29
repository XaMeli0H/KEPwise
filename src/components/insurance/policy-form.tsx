"use client";

// Заведение и правка полиса — одна форма на оба случая. Раздельные формы для
// «создать» и «изменить» неизбежно разъезжаются: новое поле добавляют в одну и
// забывают в другой, и полис становится наполовину нередактируемым.
//
// Клиентская она ради одного: набор видов зависит от области. Показывать
// Betriebshaftpflicht в списке для одной машины — сбивать человека.
import { useState } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { createInsurancePolicy, updateInsurancePolicy } from "@/lib/actions/insurance";
import { KIND_NOTE_MAX, kindsForScope, type InsuranceScope } from "@/lib/insurance/kinds";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label, Select } from "@/components/ui/input";

/** Полис в том виде, в каком его показывает форма правки. */
export interface PolicyFormValues {
  id: string;
  scope: InsuranceScope;
  vehicle_id: string | null;
  kind: string;
  kind_note: string | null;
  insurer: string;
  policy_number: string;
  broker: string;
  broker_contact: string;
  starts_on: string | null;
  expires_on: string | null;
  main_due_on: string | null;
  notice_months: number | null;
  coverage_amount: number | null;
  required_coverage: number | null;
  deductible: number | null;
  status: string;
  note: string;
}

export function PolicyForm({
  vehicles,
  policy,
  defaultVehicleId = null,
}: {
  vehicles: { id: string; label: string }[];
  /** Задан — форма правит этот полис, иначе заводит новый. */
  policy?: PolicyFormValues;
  /** Из карточки машины: область «машина» и сама машина уже выбраны. */
  defaultVehicleId?: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [scope, setScope] = useState<InsuranceScope>(policy?.scope ?? (defaultVehicleId ? "vehicle" : "company"));
  // Область «машина» предлагается только из карточки машины или при правке
  // такого полиса (12.09: в реестре страховок — фирма и парк).
  const vehicleScopeAllowed = policy?.scope === "vehicle" || Boolean(defaultVehicleId);
  const [kind, setKind] = useState(policy?.kind ?? "verkehrshaftung");
  const [error, setError] = useState<string | null>(null);
  const editing = Boolean(policy);
  // Пустая строка, а не undefined: иначе React считает поле неуправляемым и
  // ругается в консоли при первом вводе.
  const val = (v: string | number | null | undefined) => (v == null ? "" : String(v));

  const kinds = kindsForScope(scope);
  const hint = kinds.find((k) => k.kind === kind)?.hintKey;

  function onScope(next: InsuranceScope) {
    setScope(next);
    // Вид из прежней области может здесь не подходить — берём первый уместный.
    const allowed = kindsForScope(next);
    if (!allowed.some((k) => k.kind === kind)) setKind(allowed[0].kind);
  }

  return (
    <form
      action={async (formData: FormData) => {
        setError(null);
        try {
          if (policy) {
            await updateInsurancePolicy(policy.id, formData);
            router.refresh();
          } else {
            await createInsurancePolicy(formData);
            // Шаг назад к списку под формой, а не push (17.10).
            leave.back("/insurance", { refresh: true });
          }
        } catch (e) {
          setError(errorCode(e) ?? "error");
        }
      }}
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
    >
      <div>
        <Label htmlFor="scope">{t("insScopeLabel")}</Label>
        <Select
          id="scope"
          name="scope"
          value={scope}
          onChange={(e) => onScope(e.target.value as InsuranceScope)}
        >
          <option value="company">{t("insScopeCompany")}</option>
          <option value="fleet">{t("insScopeFleet")}</option>
          {vehicleScopeAllowed && <option value="vehicle">{t("insScopeVehicle")}</option>}
        </Select>
      </div>

      {scope === "vehicle" && (
        <div>
          <Label htmlFor="vehicle_id">{t("vehicle")}</Label>
          {vehicles.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("emptyNoVehiclesHint")}</p>
          )}
          <Select id="vehicle_id" name="vehicle_id" defaultValue={policy?.vehicle_id ?? defaultVehicleId ?? ""} required disabled={vehicles.length === 0}>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </div>
      )}

      <div>
        <Label htmlFor="kind">{t("insuranceKind")}</Label>
        <Select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {kinds.map((k) => (
            <option key={k.kind} value={k.kind}>
              {t(k.labelKey)}
            </option>
          ))}
        </Select>
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{t(hint)}</p>}
      </div>

      {/* Уточнение (29.10): у «Прочего» — название, у остальных — приписка в названии,
          чтобы несколько полисов одного вида различались прямо в списке. */}
      <div>
        <Label htmlFor="kind_note">{t(kind === "other" ? "insKindOtherName" : "insKindNote")}</Label>
        <Input
          id="kind_note"
          name="kind_note"
          defaultValue={val(policy?.kind_note)}
          maxLength={KIND_NOTE_MAX}
          required={kind === "other"}
          placeholder={kind === "other" ? undefined : t("insKindNotePlaceholder")}
        />
        {kind !== "other" && <p className="mt-1 text-[11px] text-muted-foreground">{t("insKindNoteHint")}</p>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="insurer">{t("insurer")}</Label>
          <Input id="insurer" name="insurer" defaultValue={val(policy?.insurer)} />
        </div>
        <div>
          <Label htmlFor="policy_number">{t("policyNumber")}</Label>
          <Input id="policy_number" name="policy_number" defaultValue={val(policy?.policy_number)} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="broker">{t("insBroker")}</Label>
          <Input id="broker" name="broker" defaultValue={val(policy?.broker)} />
        </div>
        <div>
          <Label htmlFor="broker_contact">{t("insBrokerContact")}</Label>
          <Input id="broker_contact" name="broker_contact" defaultValue={val(policy?.broker_contact)} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="coverage_amount">{t("insCoverage")}</Label>
          <Input id="coverage_amount" name="coverage_amount" inputMode="decimal" defaultValue={val(policy?.coverage_amount)} />
        </div>
        <div>
          <Label htmlFor="required_coverage">{t("insRequiredCoverage")}</Label>
          <Input id="required_coverage" name="required_coverage" inputMode="decimal" defaultValue={val(policy?.required_coverage)} />
        </div>
      </div>
      {/* 29.10: смысл трёх полей забыли и в фирме — объясняем прямо под ними. */}
      <p className="-mt-1 text-[11px] text-muted-foreground">{t("insRequiredCoverageHint")}</p>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="deductible">{t("deductible")}</Label>
          <Input id="deductible" name="deductible" inputMode="decimal" defaultValue={val(policy?.deductible)} />
        </div>
        <div>
          <Label htmlFor="notice_months">{t("insNoticeMonths")}</Label>
          <Input id="notice_months" name="notice_months" type="number" min={0} max={24} defaultValue={val(policy?.notice_months)} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="starts_on">{t("insStartsOn")}</Label>
          <Input id="starts_on" name="starts_on" type="date" defaultValue={val(policy?.starts_on)} />
        </div>
        <div>
          <Label htmlFor="expires_on">{t("expiresOn")}</Label>
          <Input id="expires_on" name="expires_on" type="date" defaultValue={val(policy?.expires_on)} />
        </div>
      </div>
      <p className="-mt-1 text-[11px] text-muted-foreground">{t("insExpiresHint")}</p>

      <div>
        <Label htmlFor="main_due_on">{t("insMainDue")}</Label>
        <Input id="main_due_on" name="main_due_on" type="date" defaultValue={val(policy?.main_due_on)} />
        <p className="mt-1 text-[11px] text-muted-foreground">{t("insMainDueHint")}</p>
      </div>

      <div>
        <Label htmlFor="note">{t("notes")}</Label>
        <Input id="note" name="note" defaultValue={val(policy?.note)} />
      </div>

      {editing ? (
        <div>
          <Label htmlFor="status">{t("status")}</Label>
          <Select id="status" name="status" defaultValue={policy?.status ?? "active"}>
            <option value="active">{t("insStatusActive")}</option>
            <option value="cancelled">{t("insStatusCancelled")}</option>
            <option value="expired">{t("insStatusExpired")}</option>
          </Select>
        </div>
      ) : (
        <input type="hidden" name="status" value="active" />
      )}
      {error && <p className="text-sm text-danger">{tError(error)}</p>}
      <SubmitButton className="w-full">{t("save")}</SubmitButton>
    </form>
  );
}
