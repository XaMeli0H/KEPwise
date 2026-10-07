"use client";

// «Добавить в месяц» (§ 6.1 спека): поиск по всем сотрудникам организации, включая
// архивных (имя или Pers.-Nr.), и добавление в месяц. Уволенному ещё выплачивают за
// последний месяц — в таблице его нет, пока не добавлен руками. Окно не закрывается
// после добавления: так вносят нескольких подряд.
import { useEffect, useState } from "react";
import { addEmployeeToMonth, searchEmployeesForMonth } from "@/lib/actions/worktime";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { FoundEmployee } from "@/lib/worktime/employee-search";
import { WtModal, modalButton } from "./modal";
import type { WriteResult } from "./use-worktime-write";

const SEARCH_DELAY_MS = 250;

export function AddToMonthDialog({
  month,
  inMonthIds,
  write,
  onWritten,
  onClose,
}: {
  month: string;
  /** Уже в месяце (в таблице или с выключенным учётом) — кнопки у них нет. */
  inMonthIds: ReadonlySet<string>;
  write: <T>(fn: (reason?: string) => Promise<T>) => Promise<WriteResult<T>>;
  onWritten: () => void;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundEmployee[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = query.trim();
  useEffect(() => {
    if (!q) return;
    let alive = true;
    const timer = setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      searchEmployeesForMonth(month, q)
        .then((list) => alive && setFound(list))
        .catch((e) => alive && (setFound([]), setSearchError(errorCode(e) ?? "error")))
        .finally(() => alive && setSearching(false));
    }, SEARCH_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, month]);

  const add = async (id: string) => {
    setBusyId(id);
    setError(null);
    const res = await write((reason) => addEmployeeToMonth(id, month, reason));
    setBusyId(null);
    if (res.ok) {
      setAdded((prev) => new Set(prev).add(id));
      onWritten();
    } else if ("error" in res) setError(tError(res.error));
  };

  const shown = q ? found : null;

  return (
    <WtModal title={t("wtAddTitle")} onClose={onClose}>
      <p className="mb-3 text-xs text-muted-foreground">{t("wtAddHint")}</p>
      <input
        autoFocus
        type="search"
        value={query}
        maxLength={60}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("wtAddSearch")}
        aria-label={t("wtAddSearch")}
        className="min-h-11 w-full rounded-lg border border-border bg-card px-3 text-base outline-none ring-blue-500 focus:ring-2"
      />

      <div className="mt-2 min-h-12" aria-live="polite">
        {!q ? (
          <p className="text-xs text-muted-foreground">{t("wtAddTypeHint")}</p>
        ) : searchError ? (
          <p role="alert" className="text-xs font-medium text-danger">
            {tError(searchError)}
          </p>
        ) : shown === null || (searching && shown.length === 0) ? (
          <p className="text-xs text-muted-foreground">{t("wtAddSearching")}</p>
        ) : shown.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("wtAddNone")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {shown.map((e) => {
              const already = inMonthIds.has(e.id);
              const done = added.has(e.id);
              return (
                <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate">
                      {e.name}
                      {e.code ? <span className="text-muted-foreground"> · {e.code}</span> : null}
                    </span>
                    {e.archived && <span className="text-[11px] text-muted-foreground">{t("wtAddArchived")}</span>}
                  </span>
                  {already || done ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {done ? t("wtAddAdded") : t("wtAddInMonth")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void add(e.id)}
                      className={`${modalButton} shrink-0`}
                    >
                      {busyId === e.id ? "…" : t("wtAddAction")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={onClose} className={modalButton}>
          {t("wtCloseNotice")}
        </button>
      </div>
    </WtModal>
  );
}
