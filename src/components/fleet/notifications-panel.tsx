"use client";

import { useTransition } from "react";
import type { Notification } from "@/types/database";
import { markNotificationRead } from "@/lib/actions/fleet";
import { useI18n } from "@/lib/i18n/context";
import { tFormat } from "@/lib/i18n/messages";
import { Button } from "@/components/ui/button";

export function NotificationsPanel({
  notifications,
}: {
  notifications: Notification[];
}) {
  const [pending, startTransition] = useTransition();
  const { locale, t } = useI18n();

  if (notifications.length === 0) return null;

  function render(n: Notification): { title: string; body: string } {
    const fleet = n.meta?.fleet_number;
    const km = n.meta?.km;
    if (n.kind === "service_due" && fleet != null) {
      return {
        title: tFormat(locale, "notifServiceDueTitle", { fleet: String(fleet) }),
        body:
          km != null
            ? tFormat(locale, "notifServiceDueBody", {
                fleet: String(fleet),
                km: Number(km).toLocaleString(locale),
              })
            : n.body,
      };
    }
    return { title: n.title, body: n.body };
  }

  return (
    <div className="mb-4 space-y-2">
      {notifications.map((n) => {
        const { title, body } = render(n);
        return (
          <div
            key={n.id}
            className={`rounded-2xl border p-3 text-sm ${
              n.is_read
                ? "border-border bg-card text-muted-foreground"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            <p className="font-medium">{title}</p>
            {body && <p className="mt-1 text-xs">{body}</p>}
            {!n.is_read && (
              <Button
                variant="ghost"
                className="mt-2 px-0"
                disabled={pending}
                onClick={() => startTransition(() => markNotificationRead(n.id))}
              >
                {t("markRead")}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
