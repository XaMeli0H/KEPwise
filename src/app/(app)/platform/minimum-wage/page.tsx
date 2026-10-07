import { requirePlatformPage } from "@/lib/auth/platform-page";
import { createClient } from "@/lib/supabase/server";
import { AppIcon } from "@/components/ui/app-icon";
import { MinimumWageSection, type RateRow } from "@/components/platform/minimum-wage-section";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { missingNextYearRate, type WageRate } from "@/lib/worktime/rates";

const TZ = "Europe/Berlin";

// Ставки минималки (§ 5.4 спека): одна на страну, ведёт платформа. История
// с отменёнными, добавление, отмена с причиной. С 1 ноября, если на 1 января
// следующего года ставки нет, — жёлтая строка: фирмы в этот день не смогут
// проверить минималку.
export default async function MinimumWagePage() {
  const gate = await requirePlatformPage("/platform/minimum-wage");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("minimum_wage_rates")
    .select("id, valid_from, wage_cents, minijob_limit_cents, source, created_at, voided_at, void_reason")
    .order("valid_from", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);

  const today = todayIn(TZ);
  const list = data ?? [];
  const rates: WageRate[] = list.map((r) => ({
    id: r.id,
    validFrom: r.valid_from,
    wageCents: r.wage_cents,
    minijobLimitCents: r.minijob_limit_cents,
    voidedAt: r.voided_at,
  }));
  // Действует сейчас: неотменённая с самой поздней датой не позже сегодняшней.
  const activeId =
    rates
      .filter((r) => !r.voidedAt && r.validFrom <= today)
      .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]?.id ?? null;

  const euro = (cents: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100);
  const rows: RateRow[] = list.map((r) => ({
    id: r.id,
    validFromLabel: formatDate(r.valid_from, TZ, locale),
    wageLabel: euro(r.wage_cents),
    minijobLabel: euro(r.minijob_limit_cents),
    source: r.source ?? "",
    voided: r.voided_at ? { atLabel: formatDate(r.voided_at, TZ, locale), reason: r.void_reason ?? "" } : null,
    active: r.id === activeId,
  }));

  const nextYear = Number(today.slice(0, 4)) + 1;
  const missing = missingNextYearRate(rates, today);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <AppIcon name="euro" className="size-5" />
        </span>
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold leading-tight">{t(locale, "minWageTitle")}</h1>
      </div>
      <p className="text-xs text-muted-foreground">{t(locale, "minWageIntro")}</p>

      {missing && (
        <p role="status" className="rounded-2xl bg-warning/15 p-3 text-sm text-warning">
          {tFormat(locale, "minWageMissing", { year: String(nextYear) })}
        </p>
      )}

      <MinimumWageSection rows={rows} nextYear={nextYear} />
    </div>
  );
}
