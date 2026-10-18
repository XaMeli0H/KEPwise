"use client";

// Автопроверка под полем посылки (спек «Автопроверка по жалобам»): что бумага значит для
// жалобы. Зелёное — жалоба найдена (и, если она ещё в работе, что с ней будет), жёлтое —
// подпись уже была, красное — жалобы не было, «другое депо» — сохранить нельзя.
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { AppIcon } from "@/components/ui/app-icon";
import { linkNoticeKey } from "@/lib/warenschaden/form";
import type { WarenschadenLinkPreview } from "@/lib/actions/warenschaden";

const TONE_CLS: Record<WarenschadenLinkPreview["tone"], string> = {
  green: "bg-success/10 text-success",
  green_open: "bg-success/10 text-success",
  yellow: "bg-warning/10 text-warning",
  red: "bg-danger/10 text-danger",
  other_depot: "bg-warning/10 text-warning",
};

export function LinkNotice({ link, checking }: { link: WarenschadenLinkPreview | null; checking: boolean }) {
  const { t, tf, locale } = useI18n();
  if (checking && !link) return <p className="text-xs text-muted-foreground">…</p>;
  if (!link) return null;
  const key = linkNoticeKey(link);
  const text = link.tone === "other_depot" ? tf(key, { depot: link.otherDepotName || "—" }) : t(key);
  const icon = link.tone === "green" || link.tone === "green_open" ? "ok" : "warn";
  return (
    <div role="status" className={`space-y-1 rounded-lg px-2 py-1.5 text-xs ${TONE_CLS[link.tone]}`}>
      {/* Иконка рядом с первой строкой: при переносе длинного текста она не остаётся одна. */}
      <p className="flex items-start gap-1.5 font-medium">
        <AppIcon name={icon} className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0">{text}</span>
      </p>
      {link.complaint && (
        <Link prefetch={false} href={`/complaints/${link.complaint.id}`} className="inline-block font-medium underline">
          {t("uhbComplaint")} · {formatDate(link.complaint.occurred_on, null, locale)}
        </Link>
      )}
      {link.others.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          {t("uhbLinkOthers")}:
          {link.others.map((id, i) => (
            <Link key={id} prefetch={false} href={`/complaints/${id}`} className="underline">
              {i + 1}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}
