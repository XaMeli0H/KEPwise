"use client";
// src/components/marktzugang/registration-status-fields.tsx — Status-Select +
// Frist-Feld für die Registrierung im Anbieterverzeichnis (/marktzugang/profile).
// Client-Komponente NUR wegen der Kopplung: bei Status "provisional" ist die
// Frist Pflicht (sonst zählt computeReadiness einen leeren Termin als bestanden —
// stiller Fehlschlag, siehe readiness.ts), bei jedem anderen Status nicht.
import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { MaRegistrationStatus } from "@/types/database";

const STATUS_OPTIONS: { value: MaRegistrationStatus; labelKey: string }[] = [
  { value: "not_submitted", labelKey: "maRegStNotSubmitted" },
  { value: "submitted", labelKey: "maRegStSubmitted" },
  { value: "provisional", labelKey: "maRegStProvisional" },
  { value: "registered", labelKey: "maRegStRegistered" },
  { value: "rejected", labelKey: "maRegStRejected" },
];

export function RegistrationStatusFields({
  locale,
  defaultStatus,
  defaultProvisionalUntil,
}: {
  locale: Locale;
  defaultStatus: MaRegistrationStatus;
  defaultProvisionalUntil: string;
}) {
  const [status, setStatus] = useState<MaRegistrationStatus>(defaultStatus);
  const isProvisional = status === "provisional";

  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <Label htmlFor="bnetza_status">{t(locale, "maRegStatusLabel")}</Label>
        <Select
          id="bnetza_status"
          name="bnetza_status"
          value={status}
          onChange={(e) => setStatus(e.target.value as MaRegistrationStatus)}
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {t(locale, o.labelKey)}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="bnetza_provisional_until">{t(locale, "maProvisionalUntil")}</Label>
        <Input
          id="bnetza_provisional_until"
          name="bnetza_provisional_until"
          type="date"
          defaultValue={defaultProvisionalUntil}
          required={isProvisional}
        />
        <p className="mt-0.5 text-[11px] text-muted-foreground">{t(locale, "maProvisionalUntilHint")}</p>
      </div>
    </div>
  );
}
