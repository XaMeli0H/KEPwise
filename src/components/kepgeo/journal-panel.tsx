"use client";

// Журнал команд KEPgeo (/kepgeo?tab=journal). С 30.09 вкладки в ленте нет
// (владелец: «внутрянка»): журнал открывается из меню ⋯ машины — «Действия»,
// только её команды (`vehicle`). Последние 100 строк: кто нажал, что, чем
// кончилось. Только чтение.
//
// Грузится действием при первом открытии вкладки и по «Обновить»; «сейчас»
// для «выполняется → исход неизвестен» берём в момент ответа, не в рендере
// (react-hooks/purity).
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { listCommandJournal, type JournalRow } from "@/lib/actions/kepgeo-journal";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDateTime } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { journalOutcome } from "@/lib/telematics/kepgeo-log";
import type { KepgeoCommand, KepgeoCommandOutcome } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";

const COMMAND_LABEL: Record<KepgeoCommand, string> = {
  block: "kgBlock",
  unblock: "kgUnblock",
  refresh: "kgRefreshVehicle",
  share: "kgShare",
  share_revoke: "kgJournalShareRevoke",
  zone: "kgTabZones",
  schedule: "kgPlanTitle",
  tracker: "kgTrkTitle",
};

// «unknown» — `pending` старше пяти минут: функцию оборвал лимит времени, исход
// никто не записал (/qa 26.09, T5). Вечное «выполняется» врало бы.
const OUTCOME: Record<KepgeoCommandOutcome | "unknown", { key: string; tone: string }> = {
  pending: { key: "kgJournalPending", tone: "text-muted-foreground" },
  unknown: { key: "kgJournalUnknown", tone: "text-warning" },
  ok: { key: "kgJournalOk", tone: "text-success" },
  queued: { key: "kgJournalQueued", tone: "text-warning" },
  refused: { key: "kgJournalRefused", tone: "text-warning" },
  unconfirmed: { key: "kgJournalUnconfirmed", tone: "text-warning" },
  error: { key: "kgJournalError", tone: "text-danger" },
};

export function JournalPanel({
  locale,
  timezone,
  onShowVehicle = null,
  canShow = () => false,
  vehicle = null,
}: {
  locale: Locale;
  /** «Действия» одной машины (меню ⋯, 30.09): журнал только её команд. Смена — новый ключ компонента. */
  vehicle?: string | null;
  timezone: string | null;
  /** Показать машину на карте. */
  onShowVehicle?: ((externalId: string) => void) | null;
  /** Есть ли у машины точка на карте (иначе строка — не кнопка). */
  canShow?: (externalId: string) => boolean;
}) {
  const { t, tError } = useI18n();
  const [data, setData] = useState<{ rows: JournalRow[]; at: Date } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();

  const load = useCallback(() => {
    startLoad(async () => {
      try {
        const rows = await listCommandJournal(vehicle);
        setData({ rows, at: new Date() });
        setError(null);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }, [tError, vehicle]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
  }, [load]);

  return (
    <div className="space-y-3 px-1 pt-1">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-xs text-muted-foreground">{t(vehicle ? "kgActionsIntro" : "kgJournalIntro")}</p>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          aria-label={t("kgRefresh")}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-foreground active:scale-95 disabled:opacity-60"
        >
          <AppIcon name="refresh" className={`size-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {error && <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-foreground">{error}</p>}

      {!data ? (
        loading && <p className="py-8 text-center text-sm text-muted-foreground">{t("kgHistLoading")}</p>
      ) : data.rows.length === 0 ? (
        // У одной машины — свой пустой текст: зоны и трекеры не её команды (QA 30.09).
        <div className="bg-card rounded-2xl p-4 text-center text-sm text-muted-foreground">{t(vehicle ? "kgActionsEmpty" : "kgJournalEmpty")}</div>
      ) : (
        <ul className={`bg-card divide-y divide-foreground/10 rounded-2xl ${loading ? "opacity-60" : ""}`} aria-busy={loading || undefined}>
          {data.rows.map((r) => {
            const outcome = OUTCOME[journalOutcome(r.outcome, r.requested_at, data.at)] ?? OUTCOME.error;
            const command = COMMAND_LABEL[r.command];
            const body = (
              <>
                <p className="flex flex-wrap items-baseline gap-x-2 text-[13.5px]">
                  <span className="font-semibold">{r.plate || r.external_id || "—"}</span>
                  <span>{command ? t(command) : r.command}</span>
                  <span className={`text-xs ${outcome.tone}`}>{t(outcome.key)}</span>
                  <time className="ml-auto shrink-0 tabular-nums text-xs text-muted-foreground" dateTime={r.requested_at}>
                    {formatDateTime(r.requested_at, timezone, locale)}
                  </time>
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {r.actor_name || "—"}
                  {r.message ? ` · ${r.message}` : ""}
                </p>
              </>
            );
            return (
              <li key={r.id}>
                {onShowVehicle && r.external_id && canShow(r.external_id) ? (
                  <button type="button" onClick={() => onShowVehicle(r.external_id)} className="block w-full space-y-0.5 px-3 py-2.5 text-left active:bg-foreground/5">
                    {body}
                  </button>
                ) : (
                  <div className="space-y-0.5 px-3 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
