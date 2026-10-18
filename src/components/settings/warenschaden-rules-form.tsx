"use client";

// Правила Warenschaden фирмы (267): степень вины обязательна при доле водителя и через
// сколько дней ожидаемое требование без бумаги закрывается «ohne Folgen». Настройка
// головной организации — в депо форма не рисуется (страница показывает строку вместо неё).
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setWarenschadenRules } from "@/lib/actions/organization";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";

const MIN_DAYS = 7;
const MAX_DAYS = 365;

export function WarenschadenRulesForm({ faultRequired, expectDays }: { faultRequired: boolean; expectDays: number }) {
  const { t, tError } = useI18n();
  const [fault, setFault] = useState(faultRequired);
  const [days, setDays] = useState(String(expectDays));
  const [saved, setSaved] = useState({ fault: faultRequired, days: expectDays });
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = Number(days);
  const valid = Number.isInteger(n) && n >= MIN_DAYS && n <= MAX_DAYS;
  const changed = fault !== saved.fault || n !== saved.days;
  // Срок короче прежнего — крон этой же ночью закроет требования, которые уже старше.
  const shortened = valid && n < saved.days;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        start(async () => {
          try {
            await setWarenschadenRules({ faultRequired: fault, expectDays: n });
            setError(null);
            setSaved({ fault, days: n });
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          } catch (err) {
            setError(tError(errorCode(err)));
          }
        });
      }}
      className="space-y-3"
    >
      {error && <p className="text-sm text-danger">{error}</p>}
      <div>
        <Checkbox label={t("uhbRuleFault")} checked={fault} onChange={(e) => setFault(e.target.checked)} />
        <p className="text-xs text-muted-foreground">{t("uhbRuleFaultHint")}</p>
      </div>
      <div>
        <label htmlFor="uhb-expect-days" className="mb-1 block text-sm">
          {t("uhbRuleExpectDays")}
        </label>
        <input
          id="uhb-expect-days"
          type="number"
          inputMode="numeric"
          min={MIN_DAYS}
          max={MAX_DAYS}
          step={1}
          required
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="min-h-11 w-24 rounded-xl border border-border bg-card px-3 text-sm"
        />
        <p className={`mt-1 text-xs ${shortened ? "text-warning" : "text-muted-foreground"}`}>{t("uhbRuleExpectWarn")}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="submit"
          variant={changed ? "primary" : "secondary"}
          disabled={pending || !changed || !valid}
          className="w-full sm:w-auto"
        >
          {t("save")}
        </Button>
        {done && <span className="text-sm text-success">{t("uhbRulesSaved")}</span>}
      </div>
    </form>
  );
}
