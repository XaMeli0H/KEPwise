"use client";

// «Страховая и деньги»: вина, полис, Selbstbeteiligung, суммы и две даты исхода.
//
// ПОЧЕМУ ВИНА ЖИВЁТ ЗДЕСЬ. Полис подбирается ПО ВИНЕ (своя — Vollkasko, чужая —
// Haftpflicht, спек § 5.4), и разносить причину со следствием по разным углам
// экрана значит заставлять человека соображать, почему после смены вины полис
// остался прежним.
//
// ГЛАВНОЕ: подсказка НИКОГДА не пишется сама. Протокол полиции приходит через
// две недели, и тихий пересчёт задним числом поменял бы и полис, и франшизу под
// уже отправленным страховой документом. Экран говорит, что это подсказка, и
// ждёт нажатия.
//
// Selbstbeteiligung — СНИМОК на день ДТП. Полис потом продлевают с другой
// суммой, а платили мы по той, что действовала; поэтому рядом со снимком стоит
// сегодняшнее значение полиса, а не вместо него.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setAccidentDates, setAccidentFault, setAccidentInsurance } from "@/lib/actions/accidents";
import { ACCIDENT_FAULT_KEY } from "@/lib/incidents/accident-labels";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { localToday } from "@/lib/i18n/local-date";
import type { AccidentFault } from "@/types/database";

const FAULTS: AccidentFault[] = ["ours", "third_party", "unknown"];
const DATE_FIELDS = [
  { field: "insurer_reported_on", labelKey: "accReportedOn" },
  { field: "settled_on", labelKey: "accSettledOn" },
] as const;

/**
 * Полис в выборе: подпись собрал сервер (вид, страховщик, номер).
 *
 * `deductible` — Selbstbeteiligung ЭТОГО полиса сегодня. Она едет сюда, чтобы
 * смена полиса в списке сразу подставляла его франшизу: до 20.09 в поле
 * оставался снимок прежнего полиса, и «сохранить» записывало чужую сумму под
 * видом снимка. Поле остаётся правимым — снимок берут на день ДТП, а полис
 * могли продлить с другой суммой.
 */
export interface PolicyOption {
  id: string;
  label: string;
  deductible: number | null;
}

export function InsurerBlock({
  accidentId,
  canEdit,
  fault,
  policyId,
  deductible,
  insurerAmount,
  companyAmount,
  insurerReportedOn,
  settledOn,
  options,
  suggestion,
  /** Selbstbeteiligung выбранного полиса СЕГОДНЯ — если она разошлась со снимком. */
  policyDeductibleNow,
  /** Сумма оценок ремонта по привязанным актам; `null` — оценок нет вовсе. */
  estimateTotalLabel,
  /** Ссылка в «Страховки»; `null` — права на раздел нет, и ссылка вела бы в редирект. */
  insuranceHref,
}: {
  accidentId: string;
  canEdit: boolean;
  fault: AccidentFault;
  policyId: string | null;
  deductible: number | null;
  insurerAmount: number | null;
  companyAmount: number | null;
  insurerReportedOn: string | null;
  settledOn: string | null;
  options: PolicyOption[];
  suggestion: PolicyOption | null;
  policyDeductibleNow: number | null;
  estimateTotalLabel: string | null;
  insuranceHref: string | null;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const [policy, setPolicy] = useState(policyId ?? "");
  const num = (n: number | null) => (n == null ? "" : String(n));
  const [ded, setDed] = useState(num(deductible));
  const [insAmount, setInsAmount] = useState(num(insurerAmount));
  const [ownAmount, setOwnAmount] = useState(num(companyAmount));

  const run = (fn: () => Promise<void>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        setSaved(true);
        router.refresh();
      } catch (e) {
        // Прошлая отметка «Сохранено» рядом с новой ошибкой читается как «всё
        // же сохранилось» — гасим её вместе с показом причины.
        setSaved(false);
        setError(errorCode(e) ?? "error");
      }
    });
  };

  const persist = (values: { policy: string; ded: string; ins: string; own: string }) => {
    const fd = new FormData();
    fd.set("policy_id", values.policy);
    fd.set("deductible", values.ded);
    fd.set("insurer_amount", values.ins);
    fd.set("company_amount", values.own);
    run(() => setAccidentInsurance(accidentId, fd));
  };

  const euro = (n: number) => `${formatNumber(n, locale, 2)} €`;
  const chosen = options.find((o) => o.id === policy) ?? null;
  // «Выбран вручную» — не отдельное поле в базе, а видимый факт: полис стоит, и
  // он не тот, который предложило правило. Хранить ещё и флаг значило бы завести
  // второй источник правды о том же.
  const manual = Boolean(chosen && suggestion && chosen.id !== suggestion.id);
  // Подсказка расходится с выбором — значит её есть смысл предложить. Так было
  // и раньше, но кнопка стояла ТОЛЬКО при пустом выборе: после смены вины (а
  // протокол полиции приходит через две недели) полис оставался прежним, и
  // пересчитать подсказку было нечем — только вручную искать нужный полис в
  // списке. Само собой подсказка по-прежнему ничего не переписывает.
  const canApplySuggestion = Boolean(canEdit && suggestion && suggestion.id !== policy);

  /** Применить подсказку: полис из правила, франшизу снимет сервер из самого полиса. */
  const applySuggestion = () => {
    if (!suggestion) return;
    setPolicy(suggestion.id);
    // Франшизу оставляем пустой намеренно: снимок снимет сервер из полиса, а не
    // браузер из показанного текста.
    setDed("");
    persist({ policy: suggestion.id, ded: "", ins: insAmount, own: ownAmount });
  };

  return (
    <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-sm font-semibold">{t("accInsurance")}</h2>

      {/* Вина */}
      <div className="space-y-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t("accFault")}</p>
        {canEdit ? (
          <>
            <div className="flex flex-wrap gap-2">
              {FAULTS.map((f) => (
                <Button
                  key={f}
                  type="button"
                  variant={fault === f ? "primary" : "secondary"}
                  disabled={pending}
                  onClick={() => run(() => setAccidentFault(accidentId, f))}
                >
                  {t(ACCIDENT_FAULT_KEY[f])}
                </Button>
              ))}
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">{t("accFaultHint")}</p>
          </>
        ) : (
          <p className="text-sm font-medium">{t(ACCIDENT_FAULT_KEY[fault])}</p>
        )}
      </div>

      {/* Полис: подсказка честно названа подсказкой */}
      <div className="space-y-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
          {t("accPolicyLabel")}
        </p>
        {chosen ? (
          <p className="text-sm">
            <span className="font-medium">{chosen.label}</span>
            <span className="text-xs text-muted-foreground">
              {" · "}
              {manual
                ? t("accPolicyManual")
                : t("accPolicySuggested").replace("{fault}", t(ACCIDENT_FAULT_KEY[fault]))}
            </span>
          </p>
        ) : suggestion ? (
          <p className="text-sm">
            <span className="font-medium">{suggestion.label}</span>
            <span className="text-xs text-muted-foreground">
              {" · "}
              {t("accPolicySuggested").replace("{fault}", t(ACCIDENT_FAULT_KEY[fault]))}
            </span>
          </p>
        ) : (
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{t("accPolicyNone")}</p>
            {/* Ссылка только при праве на «Страховки»: иначе она ведёт в
                редирект, и человек решает, что программа сломалась. */}
            {insuranceHref && (
              <Link href={insuranceHref} className="text-sm text-blue-600 hover:underline">
                {t("accPolicyOpenInsurance")} →
              </Link>
            )}
          </div>
        )}

        {canApplySuggestion && suggestion && (
          <div className="space-y-1">
            <Button type="button" variant="secondary" loading={pending} onClick={applySuggestion}>
              {t("accPolicyApply")}
            </Button>
            {/* Почему кнопка появилась: чаще всего — сменили вину, и правило
                теперь показывает на другой полис. Молчащая кнопка читалась бы
                как «программа спорит с моим выбором». */}
            <p className="text-[11px] leading-snug text-muted-foreground">
              {t("accPolicyApplyHint")}
            </p>
          </div>
        )}

        {canEdit && options.length > 0 && (
          <div>
            <Label htmlFor="acc_policy">{t("accPolicyOther")}</Label>
            <select
              id="acc_policy"
              value={policy}
              disabled={pending}
              onChange={(e) => {
                const next = e.target.value;
                setPolicy(next);
                // Франшиза — свойство полиса: вместе с полисом меняется и она.
                // Иначе в поле остаётся снимок ПРЕЖНЕГО полиса, и «Сохранить»
                // записывает чужую сумму, ничем себя не выдав. Поле правимое:
                // платили по той, что действовала на день ДТП.
                const picked = options.find((o) => o.id === next) ?? null;
                if (picked) setDed(num(picked.deductible));
              }}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none ring-blue-500 focus:ring-2"
            >
              <option value="">—</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Деньги */}
      {canEdit ? (
        <div className="space-y-2">
          <div>
            <Label htmlFor="acc_deductible">{t("deductible")}</Label>
            <Input
              id="acc_deductible"
              inputMode="decimal"
              value={ded}
              disabled={pending}
              onChange={(e) => setDed(e.target.value)}
            />
            <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
              {t("accDeductibleSnapshot")}
              {policyDeductibleNow != null &&
                ` · ${t("accDeductibleNow").replace("{amount}", euro(policyDeductibleNow))}`}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="acc_insurer_amount">{t("accInsurerAmount")}</Label>
              <Input
                id="acc_insurer_amount"
                inputMode="decimal"
                value={insAmount}
                disabled={pending}
                onChange={(e) => setInsAmount(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="acc_company_amount">{t("accCompanyAmount")}</Label>
              <Input
                id="acc_company_amount"
                inputMode="decimal"
                value={ownAmount}
                disabled={pending}
                onChange={(e) => setOwnAmount(e.target.value)}
              />
            </div>
          </div>
          {estimateTotalLabel && (
            // Не поле, а итог по привязанным актам: править его здесь нечего,
            // он меняется на схеме кузова вместе с самой оценкой.
            <p className="text-xs text-muted-foreground">
              {t("accEstimateTotal")}: <span className="font-medium">{estimateTotalLabel}</span>
            </p>
          )}
          <Button
            type="button"
            variant="secondary"
            loading={pending}
            className="w-full"
            onClick={() => persist({ policy, ded, ins: insAmount, own: ownAmount })}
          >
            {t("save")}
          </Button>
        </div>
      ) : (
        // Право «смотреть» суммы НЕ прячет (спек § 6): разница между «смотреть»
        // и «изменять» — только право менять.
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {t("deductible")}
            </dt>
            <dd className="font-medium">{deductible == null ? "—" : euro(deductible)}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {t("accInsurerAmount")}
            </dt>
            <dd className="font-medium">{insurerAmount == null ? "—" : euro(insurerAmount)}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {t("accCompanyAmount")}
            </dt>
            <dd className="font-medium">{companyAmount == null ? "—" : euro(companyAmount)}</dd>
          </div>
          {estimateTotalLabel && (
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {t("accEstimateTotal")}
              </dt>
              <dd className="font-medium">{estimateTotalLabel}</dd>
            </div>
          )}
        </dl>
      )}

      {/* Две даты исхода. Каждая ставится и снимается отдельно; «урегулировано»
          без сообщения страховой сервер не примет и скажет словами. */}
      <div className="space-y-2 border-t border-border pt-3">
        {DATE_FIELDS.map(({ field, labelKey }) => {
          const value = (field === "insurer_reported_on" ? insurerReportedOn : settledOn) ?? "";
          return (
            <div key={field} className="flex flex-wrap items-center gap-2">
              <span className="min-w-40 flex-1 text-sm">{t(labelKey)}</span>
              {canEdit ? (
                <>
                  <Input
                    type="date"
                    aria-label={t(labelKey)}
                    value={value}
                    disabled={pending}
                    className="w-40"
                    onChange={(e) =>
                      run(() => setAccidentDates(accidentId, field, e.target.value || null))
                    }
                  />
                  {value ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => run(() => setAccidentDates(accidentId, field, null))}
                    >
                      {t("fineClearDate")}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => run(() => setAccidentDates(accidentId, field, localToday()))}
                    >
                      {t("today")}
                    </Button>
                  )}
                </>
              ) : (
                // На просмотре — человеческим форматом: сырой ISO рядом с
                // «27.09.2026» из шапки читался бы как другая дата.
                <span className="text-sm text-muted-foreground">
                  {value ? formatDate(value, null, locale) : "—"}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {saved && !error && <span className="text-xs text-muted-foreground">{t("accSaved")} ✓</span>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
    </section>
  );
}
