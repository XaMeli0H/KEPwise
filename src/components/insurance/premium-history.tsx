// История взносов: из неё и виден рост цены год к году.
//
// Строки не редактируются — только добавляются. Это деньги, которые хранят
// десять лет: правка задним числом не оставила бы следа. Ошибку ввода удаляет
// администратор, и тогда вносится новая строка.
import { addInsurancePremium, deleteInsurancePremium } from "@/lib/actions/insurance";
import { premiumPerYear } from "@/lib/insurance/coverage";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import type { InsurancePremium } from "@/types/database";

const PERIOD_KEY: Record<InsurancePremium["period"], string> = {
  month: "perMonth",
  quarter: "insPeriodQuarter",
  half_year: "insPeriodHalfYear",
  year: "perYear",
};

export function PremiumHistory({
  policyId,
  rows,
  locale,
  canEdit,
  canDelete,
}: {
  policyId: string;
  rows: InsurancePremium[];
  locale: Locale;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const euro = (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 2 })} €`;

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "insPremiumHistory")}</p>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "premiumsNone")}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r, i) => {
            // Насколько выросло к предыдущей ступени — ради этого история и есть.
            const prev = rows[i + 1];
            const growth =
              prev && premiumPerYear(prev) > 0
                ? Math.round((premiumPerYear(r) / premiumPerYear(prev) - 1) * 100)
                : null;
            return (
              <li
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border p-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium">{euro(r.amount)}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    {t(locale, PERIOD_KEY[r.period])} · {t(locale, "insPremiumFrom")} {formatDate(r.valid_from, null, locale)}
                  </span>
                  {r.note && (
                    <span className="block truncate text-xs text-muted-foreground">{r.note}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs">
                  {growth != null && growth !== 0 && (
                    <span className={growth > 0 ? "text-warning" : "text-success"}>
                      {growth > 0 ? "+" : ""}
                      {growth}%
                    </span>
                  )}
                  {canDelete && (
                    <form
                      action={async () => {
                        "use server";
                        await deleteInsurancePremium(r.id, policyId);
                      }}
                    >
                      <button type="submit" className="text-muted-foreground hover:text-danger">
                        ✕
                      </button>
                    </form>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        <form
          action={async (formData: FormData) => {
            "use server";
            await addInsurancePremium(policyId, formData);
          }}
          className="mt-4 space-y-2 border-t border-border pt-4"
        >
          <p className="text-xs font-semibold text-muted-foreground">
            {t(locale, "insPremiumAdd")}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="amount">{t(locale, "insurancePremium")}</Label>
              <Input id="amount" name="amount" inputMode="decimal" required />
            </div>
            <div>
              <Label htmlFor="period">{t(locale, "premiumPeriod")}</Label>
              <Select id="period" name="period" defaultValue="year">
                <option value="year">{t(locale, "perYear")}</option>
                <option value="half_year">{t(locale, "insPeriodHalfYear")}</option>
                <option value="quarter">{t(locale, "insPeriodQuarter")}</option>
                <option value="month">{t(locale, "perMonth")}</option>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="valid_from">{t(locale, "insPremiumFrom")}</Label>
            <Input id="valid_from" name="valid_from" type="date" required />
          </div>
          <div>
            <Label htmlFor="premium_note">{t(locale, "notes")}</Label>
            <Input id="premium_note" name="note" />
          </div>
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
