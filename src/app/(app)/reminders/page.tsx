import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { getReminders, visibleReminders, type Reminder, type ReminderCategory } from "@/lib/reminders/query";
import { getDoneVehicleTasks } from "@/lib/vehicle-tasks/query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { createClient } from "@/lib/supabase/server";
import type { Locale } from "@/lib/i18n/messages";

function categoryLabel(c: ReminderCategory, l: Locale) {
  switch (c) {
    case "service":
      return t(l, "remService");
    case "ausweis":
      return "Ausweis";
    case "complaint":
      return t(l, "claims");
    case "fuel":
      return t(l, "fuel");
    case "task":
      return t(l, "vehicleTasks");
    case "document":
      return t(l, "documents");
    case "birthday":
      return t(l, "birthday");
    case "inspection":
      return t(l, "walkaround");
    case "security":
      return t(l, "securityTitle");
  }
}

function ReminderRow({ r, locale }: { r: Reminder; locale: Locale }) {
  // Для обхода — локализованный отсчёт «через N дней» / «Просрочен» вместо даты.
  const sub =
    r.category === "inspection" && r.daysUntil != null
      ? r.daysUntil <= 0
        ? t(locale, "inspectionOverdue")
        : tFormat(locale, "inspectionDueIn", { days: r.daysUntil })
      : r.detail;
  return (
    <Link
      href={r.href}
      className="flex items-center justify-between rounded-2xl bg-card p-4 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <span
          className={`size-2 shrink-0 rounded-full ${
            r.severity === "red" ? "bg-danger" : "bg-warning"
          }`}
        />
        <div>
          <p className="font-medium">{r.title}</p>
          <p className="text-xs text-muted-foreground">
            {categoryLabel(r.category, locale)}
            {sub ? ` · ${sub}` : ""}
          </p>
        </div>
      </div>
      {r.category === "security" ? (
        <span className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground">
          {t(locale, "twoFaSetup")}
        </span>
      ) : (
        <span className="text-muted-foreground">›</span>
      )}
    </Link>
  );
}

export default async function RemindersPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const supabase = await createClient();
  const [allReminders, doneTasks, responsibilities, { data: ownerRow }, { data: factors }] =
    await Promise.all([
      getReminders(orgId),
      getDoneVehicleTasks(orgId),
      getResponsibilities(orgId),
      supabase.from("organization_members").select("id").eq("organization_id", orgId).eq("is_owner", true).maybeSingle(),
      supabase.auth.mfa.listFactors(),
    ]);

  // Каждому — только его уведомления (по ответственным; нет ответственного → владельцу).
  // Платформенный админ видит все.
  const routed = session.isPlatformAdmin
    ? allReminders
    : visibleReminders(allReminders, {
        responsibilities,
        viewerMemberId: session.membership?.id ?? null,
        ownerMemberId: ownerRow?.id ?? null,
      });

  // Персональное: у зрителя нет 2FA — предложить настроить (исчезает после включения).
  const has2fa = (factors?.totp ?? []).some((f) => f.status === "verified");
  const reminders: Reminder[] = has2fa
    ? routed
    : [
        {
          key: "security-2fa",
          category: "security",
          title: t(locale, "twoFaTitle"),
          detail: t(locale, "twoFaReminderHint"),
          href: "/settings#security",
          severity: "red",
          actionRequired: true,
        },
        ...routed,
      ];

  const action = reminders.filter((r) => r.actionRequired);
  const info = reminders.filter((r) => !r.actionRequired);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">{t(locale, "notifications")}</h1>

      {reminders.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-success shadow-sm">
          ✓ {t(locale, "remNone")}
        </p>
      ) : (
        <>
          {action.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(locale, "remActionRequired")}
              </p>
              {action.map((r) => (
                <ReminderRow key={r.key} r={r} locale={locale} />
              ))}
            </section>
          )}
          {info.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(locale, "remInfo")}
              </p>
              {info.map((r) => (
                <ReminderRow key={r.key} r={r} locale={locale} />
              ))}
            </section>
          )}
        </>
      )}

      {doneTasks.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold">
            {t(locale, "remHistory")}
          </summary>
          <ul className="mt-3 space-y-1.5">
            {doneTasks.map((tk) => (
              <li key={tk.id}>
                <Link
                  href={`/fleet/${tk.vehicle_id}`}
                  className="flex items-center justify-between gap-2 text-sm text-muted-foreground hover:underline"
                >
                  <span className="truncate">
                    {tk.fleet_number} · {tk.title}
                  </span>
                  <span className="shrink-0 text-xs">✓ {tk.done_at?.slice(0, 10) ?? ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
