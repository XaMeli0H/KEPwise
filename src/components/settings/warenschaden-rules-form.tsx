"use client";

// Правила Warenschaden фирмы (267): степень вины обязательна при доле водителя и через
// сколько дней ожидаемое требование без бумаги закрывается «ohne Folgen». Настройка
// головной организации — в депо форма не рисуется (страница показывает строку вместо неё).
import { useEffect, useRef, useState, useTransition } from "react";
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
  // Таймер отметки «Сохранено» снимаем при уходе со страницы — иначе setState после размонтирования.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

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
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => setDone(false), 1500);
          } catch (err) {
            setError(tError(errorCode(err)));
          }
        });
      }}
      className="space-y-3"
    >
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div>
        <Checkbox
          label={t("uhbRuleFault")}
          checked={fault}
          disabled={pending}
          onChange={(e) => setFault(e.target.checked)}
        />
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
          disabled={pending}
          aria-invalid={!valid}
          aria-describedby="uhb-expect-days-hint"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="min-h-11 w-24 rounded-xl border border-border bg-card px-3 text-sm"
        />
        {!valid && <p className="mt-1 text-xs text-danger">{t("uhbRuleExpectRange")}</p>}
        <div id="uhb-expect-days-hint">
          <p className="mt-1 text-xs text-muted-foreground">{t("uhbRuleExpectDaysHint")}</p>
          <p className={`mt-1 text-xs ${shortened ? "text-warning" : "text-muted-foreground"}`}>{t("uhbRuleExpectWarn")}</p>
        </div>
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
