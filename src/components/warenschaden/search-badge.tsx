// src/components/warenschaden/search-badge.tsx — срок поиска по требованию Auftraggeber (3 р. д.).
// «ещё 2 р.д.» / «срок поиска сегодня» (жёлтое) / «просрочено 3 дн.» (красное).
// Срок есть только у «В поиске»: у ожидаемых и закрытых бейдж не рисуется (tone none).
import { AppIcon } from "@/components/ui/app-icon";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { searchState } from "@/lib/warenschaden/deadline";

type Search = ReturnType<typeof searchState>;

export function searchText(s: Search, locale: Locale): string {
  switch (s.tone) {
    case "ok":
      return tFormat(locale, "uhbSearchLeft", { n: s.workdaysLeft ?? 0 });
    case "today":
      return t(locale, "uhbSearchToday");
    case "overdue":
      return tFormat(locale, "uhbSearchOverdue", { n: s.daysOverdue ?? 0 });
    default:
      return "";
  }
}

const TONE_CLS: Record<Search["tone"], string> = {
  none: "",
  ok: "bg-muted text-muted-foreground",
  today: "bg-warning/15 text-warning",
  overdue: "bg-danger/15 text-danger",
};

export function SearchBadge({ search, locale, className = "" }: { search: Search; locale: Locale; className?: string }) {
  if (search.tone === "none") return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLS[search.tone]} ${className}`}
    >
      {search.tone === "overdue" && <AppIcon name="warn" className="size-3" />}
      {searchText(search, locale)}
    </span>
  );
}
