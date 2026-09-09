"use client";

// Заведение полиса. Клиентский ради одного: набор видов зависит от области.
// Показывать Betriebshaftpflicht в списке для одной машины — сбивать человека.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { createInsurancePolicy } from "@/lib/actions/insurance";
import { kindsForScope, type InsuranceScope } from "@/lib/insurance/kinds";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label, Select } from "@/components/ui/input";
import { t as tr, type Locale } from "@/lib/i18n/messages";

export function PolicyForm({
  locale,
  vehicles,
}: {
  locale: Locale;
  vehicles: { id: string; label: string }[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [scope, setScope] = useState<InsuranceScope>("company");
  const [kind, setKind] = useState("verkehrshaftung");
  const [error, setError] = useState<string | null>(null);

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
          await createInsurancePolicy(formData);
          router.push("/insurance");
        } catch (e) {
          setError(e instanceof Error ? e.message : "error");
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
          <option value="vehicle">{t("insScopeVehicle")}</option>
        </Select>
      </div>

      {scope === "vehicle" && (
        <div>
          <Label htmlFor="vehicle_id">{t("vehicle")}</Label>
          <Select id="vehicle_id" name="vehicle_id" required>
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
              {tr(locale, k.labelKey)}
            </option>
          ))}
        </Select>
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{tr(locale, hint)}</p>}
      </div>

      {kind === "other" && (
        <div>
          <Label htmlFor="kind_note">{t("insFileTitle")}</Label>
          <Input id="kind_note" name="kind_note" required />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="insurer">{t("insurer")}</Label>
          <Input id="insurer" name="insurer" />
        </div>
        <div>
          <Label htmlFor="policy_number">{t("policyNumber")}</Label>
          <Input id="policy_number" name="policy_number" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="broker">{t("insBroker")}</Label>
          <Input id="broker" name="broker" />
        </div>
        <div>
          <Label htmlFor="broker_contact">{t("insBrokerContact")}</Label>
          <Input id="broker_contact" name="broker_contact" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="coverage_amount">{t("insCoverage")}</Label>
          <Input id="coverage_amount" name="coverage_amount" inputMode="decimal" />
        </div>
        <div>
          <Label htmlFor="required_coverage">{t("insRequiredCoverage")}</Label>
          <Input id="required_coverage" name="required_coverage" inputMode="decimal" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="deductible">{t("deductible")}</Label>
          <Input id="deductible" name="deductible" inputMode="decimal" />
        </div>
        <div>
          <Label htmlFor="notice_months">{t("insNoticeMonths")}</Label>
          <Input id="notice_months" name="notice_months" type="number" min={0} max={24} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="starts_on">{t("insStartsOn")}</Label>
          <Input id="starts_on" name="starts_on" type="date" />
        </div>
        <div>
          <Label htmlFor="expires_on">{t("expiresOn")}</Label>
          <Input id="expires_on" name="expires_on" type="date" />
        </div>
      </div>

      <div>
        <Label htmlFor="main_due_on">{t("insMainDue")}</Label>
        <Input id="main_due_on" name="main_due_on" type="date" />
      </div>

      <div>
        <Label htmlFor="note">{t("notes")}</Label>
        <Input id="note" name="note" />
      </div>

      <input type="hidden" name="status" value="active" />
      {error && <p className="text-sm text-danger">{tError(error)}</p>}
      <SubmitButton className="w-full">{t("save")}</SubmitButton>
    </form>
  );
}
