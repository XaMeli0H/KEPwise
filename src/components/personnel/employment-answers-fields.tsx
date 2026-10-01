"use client";

// Probezeit и вторая работа (215) в правке карточки. Зависимое поле видно,
// только когда главный ответ «да»: месяцы Probezeit без Probezeit и
// «geringfügig» без второй работы ничего не значат. Сервер обнуляет их и сам
// (normalizePersonnelFields) — скрытое поле браузер всё равно мог бы прислать.

import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";

type Tri = "" | "yes" | "no";

export function EmploymentAnswersFields({
  probation,
  probationMonths,
  otherEmployment,
  otherEmploymentMarginal,
}: {
  probation: Tri;
  probationMonths: number | null;
  otherEmployment: Tri;
  otherEmploymentMarginal: Tri;
}) {
  const { t } = useI18n();
  const [prob, setProb] = useState<Tri>(probation);
  const [other, setOther] = useState<Tri>(otherEmployment);
  const tri = (
    <>
      <option value="">{t("notSpecified")}</option>
      <option value="yes">{t("yes")}</option>
      <option value="no">{t("no")}</option>
    </>
  );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="probation">{t("probation")}</Label>
          <Select id="probation" name="probation" value={prob} onChange={(ev) => setProb(ev.target.value as Tri)}>
            {tri}
          </Select>
        </div>
        {prob === "yes" && (
          <div>
            <Label htmlFor="probation_months">{t("probationMonths")}</Label>
            <Input
              id="probation_months"
              name="probation_months"
              type="number"
              min={1}
              max={6}
              inputMode="numeric"
              defaultValue={probationMonths ?? ""}
            />
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="other_employment">{t("otherEmployment")}</Label>
          <Select
            id="other_employment"
            name="other_employment"
            value={other}
            onChange={(ev) => setOther(ev.target.value as Tri)}
          >
            {tri}
          </Select>
        </div>
        {other === "yes" && (
          <div>
            <Label htmlFor="other_employment_marginal">{t("otherEmploymentMarginal")}</Label>
            <Select id="other_employment_marginal" name="other_employment_marginal" defaultValue={otherEmploymentMarginal}>
              {tri}
            </Select>
          </div>
        )}
      </div>
    </div>
  );
}
