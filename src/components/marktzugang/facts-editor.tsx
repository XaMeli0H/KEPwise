"use client";

// «Проверь распознанное» (этап 4, спек § 11.8 п. 6): поля, на которых стоят
// правила, — человек исправляет ошибку ИИ («долгов нет», «12, а не 72»).
// Пустое значение убирает поле: правило его тогда не оценивает.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { updateMaDocumentFacts } from "@/lib/actions/marktzugang";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

export type FactField = {
  key: string;
  label: string;
  kind: "bool" | "number" | "text";
  value: string | number | boolean | null;
};

const asText = (v: FactField["value"]) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

export function MaFactsEditor({ id, fields }: { id: string; fields: FactField[] }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, asText(f.value)])),
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  return (
    <form
      className="space-y-3 rounded-2xl bg-card p-4 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSaved(false);
        const facts: Record<string, string | number | boolean | null> = {};
        for (const f of fields) {
          const v = values[f.key] ?? "";
          if (v === "") facts[f.key] = null;
          else if (f.kind === "bool") facts[f.key] = v === "yes";
          else if (f.kind === "number") facts[f.key] = Number(v);
          else facts[f.key] = v;
        }
        start(async () => {
          try {
            await updateMaDocumentFacts({ id, facts });
            setSaved(true);
            router.refresh();
          } catch (err) {
            setError(tError(errorCode(err) ?? "error"));
          }
        });
      }}
    >
      <div>
        <p className="text-sm font-semibold">{t("maFactsTitle")}</p>
        <p className="text-[11px] text-muted-foreground">{t("maFactsHint")}</p>
      </div>
      {fields.map((f) => (
        <div key={f.key}>
          <Label htmlFor={`fact-${f.key}`}>{f.label}</Label>
          {f.kind === "bool" ? (
            <Select id={`fact-${f.key}`} value={values[f.key] ?? ""} onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}>
              <option value="">{t("maFactUnknown")}</option>
              <option value="yes">{t("maFactYes")}</option>
              <option value="no">{t("maFactNo")}</option>
            </Select>
          ) : (
            <Input
              id={`fact-${f.key}`}
              type={f.kind === "number" ? "number" : "text"}
              inputMode={f.kind === "number" ? "numeric" : undefined}
              min={f.kind === "number" ? 0 : undefined}
              value={values[f.key] ?? ""}
              onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}
            />
          )}
        </div>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved && !error && <p className="text-xs text-success">✓</p>}
      <Button type="submit" variant="secondary" loading={pending}>
        {t("maFactsSave")}
      </Button>
    </form>
  );
}
