// Warenschaden в карточке сотрудника: требования GLS по этому водителю, по месяцам
// поступления — сколько, на какую сумму и как она поделена между фирмой и водителем.
// Серверный компонент: только факты и ссылки на сами требования.
//
// Читается по всем локациям компании (водитель мог переехать, требование осталось в
// прежнем депо). Ссылки ведут на каждое требование группы — открыть ли его, решит
// карточка требования по своим правам. Ожидаемые без бумаги (`month: null`) — отдельной
// строкой «Ожидается» в конце: месяца поступления у них ещё нет.
import Link from "next/link";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { monthLabel } from "@/lib/period";
import type { EmployeeWarenschadenGroup } from "@/lib/warenschaden/query";

const eur = (n: number, locale: Locale) => `${formatNumber(n, locale, 2)} €`;

export function EmployeeWarenschadenSection({
  groups,
  locale,
}: {
  /** null — чтение не удалось: не «требований нет», а строка с ошибкой. */
  groups: EmployeeWarenschadenGroup[] | null;
  locale: Locale;
}) {
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-medium">{t(locale, "uhbEmpSection")}</h2>
      {groups === null ? (
        <p role="alert" className="text-sm text-danger">{t(locale, "uhbEmpLoadFailed")}</p>
      ) : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "uhbEmpNone")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {groups.map((g) => (
            <li key={g.month ?? "expected"} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-medium">
                  {g.month ? monthLabel(g.month, locale) : t(locale, "uhbStatus_expected")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(locale, "uhbEmpCount")}: <span className="tabular-nums">{g.count}</span>
                </p>
              </div>
              <dl className="mt-1 grid grid-cols-3 gap-2 text-sm">
                {(
                  [
                    ["uhbEmpAmount", g.amount],
                    ["uhbEmpCompany", g.company],
                    ["uhbEmpDriver", g.driver],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key} className="min-w-0">
                    <dt className="truncate text-xs text-muted-foreground">{t(locale, key)}</dt>
                    <dd className="tabular-nums">{eur(value, locale)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 flex flex-wrap gap-2">
                {g.claims.map((c) => {
                  // Подпись — дата поступления (или «Ожидается») и сумма: «1, 2, 3» не
                  // говорили, какое требование за ссылкой.
                  const date = c.received_on ? formatDate(c.received_on, null, locale) : t(locale, "uhbStatus_expected");
                  const amount = c.amount != null ? formatNumber(c.amount, locale, 2) : "—";
                  return (
                    <Link
                      key={c.id}
                      href={`/warenschaden/${c.id}`}
                      prefetch={false}
                      aria-label={tFormat(locale, "uhbEmpClaimLink", { date, amount })}
                      className="inline-flex min-h-11 items-center rounded-xl border border-border px-3 text-sm text-primary tabular-nums hover:bg-muted"
                    >
                      {date} · {c.amount != null ? `${amount} €` : "—"}
                    </Link>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
