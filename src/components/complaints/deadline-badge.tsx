// src/components/complaints/deadline-badge.tsx — таймер срока ответа Auftraggeber (спек «Экраны»).
// «ещё 2 р.д.» / «срок сегодня» (жёлтое) / «просрочено 3 дн.» (красное) / «старая, без срока».
// Ждущие Auftraggeber, закрытые и Information срока не имеют — бейдж не рисуется (tone none).
import { AppIcon } from "@/components/ui/app-icon";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { deadlineState } from "@/lib/complaints/deadline";

type Deadline = ReturnType<typeof deadlineState>;

export function deadlineText(d: Deadline, locale: Locale): string {
  switch (d.tone) {
    case "ok":
      return tFormat(locale, "cdueLeft", { n: d.workdaysLeft ?? 0 });
    case "today":
      return t(locale, "cdueToday");
    case "overdue":
      return tFormat(locale, "cdueOverdue", { n: d.daysOverdue ?? 0 });
    case "legacy":
      return t(locale, "cdueLegacy");
    case "uncomputed":
      return t(locale, "cdueUncomputed");
    default:
      return "";
  }
}

const TONE_CLS: Record<Deadline["tone"], string> = {
  none: "",
  ok: "bg-muted text-muted-foreground",
  today: "bg-warning/15 text-warning",
  overdue: "bg-danger/15 text-danger",
  legacy: "bg-muted text-muted-foreground",
  uncomputed: "bg-muted text-muted-foreground",
};

export function DeadlineBadge({ deadline, locale, className = "" }: { deadline: Deadline; locale: Locale; className?: string }) {
  if (deadline.tone === "none") return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLS[deadline.tone]} ${className}`}
    >
      {deadline.tone === "overdue" && <AppIcon name="warn" className="size-3" />}
      {deadlineText(deadline, locale)}
    </span>
  );
}
