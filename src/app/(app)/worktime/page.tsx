import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// «Arbeitszeit & Lohn» — учёт рабочего времени и Mindestlohn одним
// инструментом (решение 12.09): часы из учёта сразу идут в проверку оплаты.
// Пока страница описывает, что здесь строится; оба пункта — заглушки с планом.
export default async function WorktimePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const badge = t(locale, "comingSoon");

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "toolsWorktime")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "toolsWorktimeDesc")}</p>
      </div>

      <section className="rounded-2xl border border-dashed border-border p-4">
        <p className="mb-1 text-sm font-medium">{t(locale, "plannedTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "worktimeIntro")}</p>
      </section>

      <ComingSoonItem
        icon="clock"
        title={t(locale, "toolsArbeitszeiten")}
        desc={t(locale, "toolsArbeitszeitenDesc")}
        badge={badge}
        note={t(locale, "worktimePlanHours")}
      />
      <ComingSoonItem
        icon="euro"
        title={t(locale, "toolsMindestlohn")}
        desc={t(locale, "toolsMindestlohnDesc")}
        badge={badge}
        note={t(locale, "worktimePlanWage")}
      />
    </div>
  );
}
