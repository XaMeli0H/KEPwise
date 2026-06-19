import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getReminders, type Reminder } from "@/lib/reminders/query";
import type { Locale } from "@/lib/i18n/messages";

function categoryLabel(c: Reminder["category"], l: Locale) {
  if (c === "service") return t(l, "remService");
  if (c === "ausweis") return "Ausweis";
  if (c === "complaint") return t(l, "claims");
  return t(l, "fuel");
}

export default async function RemindersPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const reminders = await getReminders(session.organization.id);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "notifications")}</h1>

      {reminders.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-success shadow-sm">
          ✓ {t(locale, "remNone")}
        </p>
      ) : (
        <div className="space-y-2">
          {reminders.map((r) => (
            <Link
              key={r.key}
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
                    {r.detail ? ` · ${r.detail}` : ""}
                  </p>
                </div>
              </div>
              <span className="text-muted-foreground">›</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
