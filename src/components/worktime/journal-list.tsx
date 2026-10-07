"use client";

// Журнал сотрудника за месяц (§ 6.5 спека): что было → что стало, кто (имя на момент
// правки), когда, причина. Доказательство исправлений для Zoll. Пакет — одна строка
// с раскрытием.
import { useI18n } from "@/lib/i18n/context";
import { formatShortDateTime } from "@/lib/i18n/datetime";
import { describeEvent, groupDayCount, groupJournal, kindKey, type JournalGroup } from "@/lib/worktime/journal-view";
import type { JournalEntry } from "@/lib/worktime/view";

export function JournalList({ journal, timezone }: { journal: JournalEntry[]; timezone: string | null }) {
  const { t, tf, locale } = useI18n();
  const groups = groupJournal(journal);

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">{t("wtJournalTitle")}</h2>
      {groups.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">{t("wtJournalEmpty")}</p>
      ) : (
        <ol className="mt-2 divide-y divide-border">
          {groups.map(renderGroup)}
        </ol>
      )}
    </section>
  );

  function renderGroup(g: JournalGroup) {
    const tr = (key: string, params?: Record<string, string | number>) => (params ? tf(key, params) : t(key));
    const head = (
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium">{t(kindKey(g.kind, g.source))}</span>
        {groupDayCount(g) > 1 ? (
          <span className="text-xs text-muted-foreground">{tf("wtJournalDays", { n: groupDayCount(g) })}</span>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {formatShortDateTime(g.createdAt, timezone, locale)} · {g.actorName || t("wtJournalSystem")}
        </span>
      </span>
    );
    const lines = g.entries.flatMap((e) => describeEvent(e, tr, locale).map((l, i) => ({ ...l, key: `${e.id}-${i}` })));
    const body = (
      <ul className="mt-1 space-y-0.5 text-xs">
        {lines.map((l) => (
          <li key={l.key} className="flex flex-wrap gap-x-1.5">
            {l.label ? <span className="font-medium tabular-nums">{l.label}</span> : null}
            {l.hidden ? (
              <span className="text-muted-foreground">{l.after}</span>
            ) : (
              <>
                <span className="text-muted-foreground">{l.before}</span>
                <span aria-hidden="true">→</span>
                <span className="sr-only">{t("wtJournalBecame")}</span>
                <span>{l.after}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    );
    return (
      <li key={`${g.batchId}-${g.kind}-${g.entries[0].id}`} className="py-2 text-sm">
        {g.entries.length > 1 ? (
          <details>
            <summary className="cursor-pointer list-none">{head}</summary>
            {body}
          </details>
        ) : (
          <>
            {head}
            {body}
          </>
        )}
        {g.reason ? <p className="mt-0.5 text-xs">{tf("wtJournalReason", { reason: g.reason })}</p> : null}
      </li>
    );
  }
}
