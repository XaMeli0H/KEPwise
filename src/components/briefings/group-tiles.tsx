// Две крупные кнопки групп инструктажей — «Einarbeitung» и «Jährliche
// Unterweisung» (спек 28.09, § 4.1; решение владельца 28.09: они же — первым
// экраном раздела Compliance). Серверный компонент без своих запросов: цифры
// приходят готовыми из `groupCounters` — той же карты покрытия, что у долгов и
// карточек тем, чтобы два экрана не спорили о судьбе одного человека.
//
// Без права раздела (`counters === null`) карточки видны, но не кликаются:
// живая ссылка обещала бы то, чего клик не даст; объяснение ставит страница.
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { BRIEFING_GROUPS } from "@/lib/briefings/groups";
import type { groupCounters } from "@/lib/briefings/group-status";

type Counters = ReturnType<typeof groupCounters>;

const BASE = "/compliance-management/briefings";

export function BriefingGroupTiles({ locale, counters }: { locale: Locale; counters: Counters | null }) {
  const tile =
    "flex min-h-24 flex-col justify-between rounded-2xl border border-border bg-card p-3 shadow-sm";

  // Никого группа не касается — те же слова, что внутри группы (QA-7): зелёное
  // «Все подписаны» у фирмы без сотрудников было бы неправдой.
  const noStaff = <span className="mt-1 text-xs text-muted-foreground">{t(locale, "briefingGroupNoStaff")}</span>;

  const einarbeitungLine =
    counters &&
    (counters.einarbeitungTotal === 0 ? (
      noStaff
    ) : counters.einarbeitungWithout > 0 ? (
      <span className="mt-1 text-xs tabular-nums text-danger">
        {tFormat(locale, "briefingGroupWithout", { n: counters.einarbeitungWithout })}
      </span>
    ) : (
      <span className="mt-1 text-xs tabular-nums text-success">{t(locale, "briefingGroupAllSigned")}</span>
    ));

  // Те же слова и цифры, что у карточек темы внутри (DT10): «просрочено» и
  // «никогда» — отдельно.
  const annualBad = counters ? counters.jaehrlichOverdue + counters.jaehrlichNever : 0;
  const jaehrlichLine = counters && (counters.jaehrlichTotal === 0 ? (
    noStaff
  ) : (
    <span
      className={`mt-1 text-xs tabular-nums ${
        annualBad > 0 ? "text-danger" : counters.jaehrlichSoon > 0 ? "text-warning" : "text-success"
      }`}
    >
      {annualBad + counters.jaehrlichSoon > 0
        ? [
            counters.jaehrlichOverdue > 0 && tFormat(locale, "briefingGroupCntOverdue", { n: counters.jaehrlichOverdue }),
            counters.jaehrlichNever > 0 && tFormat(locale, "briefingGroupCntNever", { n: counters.jaehrlichNever }),
            counters.jaehrlichSoon > 0 && tFormat(locale, "briefingGroupCntSoon", { n: counters.jaehrlichSoon }),
          ]
            .filter(Boolean)
            .join(" · ")
        : t(locale, "briefingGroupAllSigned")}
    </span>
  ));

  const body = (group: "einarbeitung" | "jaehrlich") => (
    <>
      <span className="text-sm font-semibold leading-snug">
        {t(locale, group === "einarbeitung" ? "briefingGroupEinarbeitung" : "briefingGroupJaehrlich")}
      </span>
      <span className="mt-1 text-xs text-muted-foreground">
        {tFormat(locale, group === "einarbeitung" ? "briefingGroupEinarbeitungHint" : "briefingGroupJaehrlichHint", {
          n: BRIEFING_GROUPS[group].length,
        })}
      </span>
      {group === "einarbeitung" ? einarbeitungLine : jaehrlichLine}
    </>
  );

  // Две колонки даже на 390 px (спек § 4.1).
  return (
    <div className="grid grid-cols-2 gap-2">
      {(["einarbeitung", "jaehrlich"] as const).map((group) =>
        counters ? (
          <Link key={group} href={`${BASE}/${group}`} prefetch="auto" className={`${tile} active:bg-muted`}>
            {body(group)}
          </Link>
        ) : (
          <div key={group} className={tile}>
            {body(group)}
          </div>
        ),
      )}
    </div>
  );
}
