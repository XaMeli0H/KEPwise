"use client";

// Настройки телематики — только KEPgeo (01.10, решение владельца: Reveal и
// Geotab убраны). Выбора провайдера и полей ключа нет: ключ выдаёт платформа.
// У фирмы — пауза синка, проверка связи, сводка сшивки машин по госномеру и
// ручной синк. Все тексты — через i18n; сырые сообщения провайдера
// показываются как есть (это отладка своей интеграции).

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import {
  setTelematicsEnabled,
  syncTelematicsNow,
  testTelematicsConnection,
} from "@/lib/actions/telematics";
import type { FleetMatchSummary } from "@/lib/telematics/logic";
import type { TelematicsProblem } from "@/lib/telematics/types";

const btnCls =
  "min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50";
const cardCls = "space-y-2 rounded-2xl bg-card p-4 shadow-sm";

/**
 * Что видит фирма:
 *  - `connected` — платформа выдала ключ (галочка паузы, связь, сшивка, синк);
 *  - `notConnected` — ключа нет: KEPgeo подключает команда KEPwise;
 *  - `offByPlatform` — провайдер выключил KEPgeo фирме;
 *  - `depot` — подключение живёт у компании, не у локации.
 */
export type TelematicsState = "connected" | "notConnected" | "offByPlatform" | "depot";

const NOTE_KEY: Record<Exclude<TelematicsState, "connected">, string> = {
  notConnected: "telemKepgeoNotConnected",
  offByPlatform: "telemKepgeoOffByPlatform",
  depot: "telemKepgeoCompanyOnly",
};

export interface TelematicsFormProps {
  state: TelematicsState;
  /** Синк включён (у `connected`); на паузе — false. */
  enabled: boolean;
  lastSyncText: string;
  /** Сообщение провайдера о последнем неудачном синке; пусто — не было ошибки. */
  lastSyncError: string;
  /** Сводка сшивки; null — подключение на паузе или его нет. */
  match: (FleetMatchSummary & { total: number }) | null;
}

export function TelematicsForm({ state, enabled, lastSyncText, lastSyncError, match }: TelematicsFormProps) {
  const { t, tError } = useI18n();

  const [on, setOn] = useState(enabled);
  const [saving, startSaving] = useTransition();
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const [testing, startTesting] = useTransition();
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    count: number;
    problems?: TelematicsProblem[];
  } | null>(null);

  const [syncing, startSyncing] = useTransition();
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  if (state !== "connected") {
    return (
      <section className={cardCls}>
        <p className="text-sm font-medium">KEPgeo</p>
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
          {t(NOTE_KEY[state])}
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Подключение: ключ от платформы, у фирмы — только пауза. */}
      <section className={cardCls}>
        <p className="text-sm font-medium">KEPgeo</p>
        <p className="text-xs text-muted-foreground">{t("telemKepgeoHint")}</p>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={on}
            disabled={saving}
            onChange={(e) => {
              const next = e.target.checked;
              setOn(next);
              setSaveMsg(null);
              startSaving(async () => {
                // Отказ гарда (нет права, подписка) приходит исключением — без
                // catch галочка осталась бы в новом положении, а база в старом.
                try {
                  const r = await setTelematicsEnabled(next);
                  if (!r.ok) {
                    setOn(!next);
                    setSaveMsg(r.error ?? "error");
                  }
                } catch (e) {
                  setOn(!next);
                  setSaveMsg(errorCode(e) ?? "error");
                }
              });
            }}
            className="size-4 accent-[var(--accent)]"
          />
          {t("telemEnabledLabel")}
        </label>
        {saveMsg && <p className="text-sm text-danger">{tError(saveMsg)}</p>}
      </section>

      {on && (
        <>
          {/* Проверка связи */}
          <section className={cardCls}>
            <p className="text-sm font-medium">{t("telemTestTitle")}</p>
            <button
              type="button"
              disabled={testing}
              onClick={() => {
                setTestResult(null);
                startTesting(async () => {
                  try {
                    const r = await testTelematicsConnection();
                    setTestResult({ ok: r.ok, message: r.message, count: r.vehicles.length, problems: r.problems });
                  } catch (e) {
                    setTestResult({ ok: false, message: tError(errorCode(e)), count: 0 });
                  }
                });
              }}
              className={btnCls}
            >
              {t("telemTestBtn")}
            </button>
            {testResult?.ok && (
              <p className="text-sm text-success">
                {t("telemTestOkMsg").replace("{count}", String(testResult.count))}
              </p>
            )}
            {/* Машины провайдера вне связи: трекер без госномера карта и пробеги
                не увидят — человек должен узнать об этом здесь, а не искать машину. */}
            {testResult?.ok && (testResult.problems?.length ?? 0) > 0 && (
              <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                <p className="font-medium">{t("telemProblemsTitle")}</p>
                <ul className="mt-1 space-y-0.5">
                  {testResult.problems!.map((p, i) => (
                    <li key={`${p.name}-${i}`}>
                      {p.name} — {p.reason === "no-plate" ? t("telemProblemNoPlate") : p.reason === "no-fuel-model" ? t("telemProblemNoFuelModel") : p.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {testResult && !testResult.ok && (
              <p className="break-words text-sm text-danger">{testResult.message}</p>
            )}
          </section>

          {/* Сшивка по госномеру — без ручного сопоставления. */}
          {match && <FleetMatch match={match} />}

          {/* Синхронизация */}
          <section className={cardCls}>
            <p className="text-sm font-medium">{t("telemSyncTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("telemDailyHint")}</p>
            <p className="text-xs text-muted-foreground">
              {t("telemLastSyncLabel")}: {lastSyncText}
              {lastSyncError ? <span className="text-danger"> · {lastSyncError}</span> : null}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => {
                  setSyncMsg(null);
                  startSyncing(async () => {
                    try {
                      const r = await syncTelematicsNow();
                      if (r.ok && r.noMapping) {
                        // Ни одна машина не сшита с трекером: «Обновлено: 0» без
                        // причины выглядело как поломка синка (qa 01.10).
                        setSyncMsg(t("telemSyncNoMapping"));
                      } else if (r.ok) {
                        setSyncMsg(t("telemSyncOkMsg").replace("{updated}", String(r.updated)));
                      } else if (r.error === "telemRateLimit") {
                        setSyncMsg(t("telemRateLimitMsg"));
                      } else {
                        setSyncMsg(`${t("error")}${r.message ? `: ${r.message}` : ""}`);
                      }
                    } catch (e) {
                      setSyncMsg(tError(errorCode(e)));
                    }
                  });
                }}
                className={btnCls}
              >
                {t("telemSyncNowBtn")}
              </button>
              {syncMsg && <span className="min-w-0 break-words text-sm">{syncMsg}</span>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// Машины находят трекер по госномеру, как на карте. Списки «без трекера» и
// «номер не найден» свёрнуты: у парка в 60 машин они длинные, а нужны, только
// когда счётчик не сходится.
function FleetMatch({ match }: { match: FleetMatchSummary & { total: number } }) {
  const { t } = useI18n();
  return (
    <section className={cardCls}>
      <p className="text-sm font-medium">{t("telemMatchTitle")}</p>
      <p className="text-xs text-muted-foreground">{t("telemMatchHint")}</p>
      {/* Пустой автопарк: «0 из 0» и «поправь номер» вели не туда — сначала
          нужно завести машины, трекеры найдутся сами (qa 01.10). */}
      {match.total === 0 ? (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{t("telemMatchEmptyFleet")}</p>
      ) : (
        <p className="text-sm">
          {t("telemMatchSummary")
            .replace("{matched}", String(match.matched))
            .replace("{total}", String(match.total))}
        </p>
      )}
      {match.noTracker.length > 0 && (
        <details className="rounded-xl bg-muted/40 px-3 py-2 text-sm">
          <summary className="cursor-pointer text-sm">
            {t("telemMatchNoTracker").replace("{count}", String(match.noTracker.length))}
          </summary>
          <p className="mt-1 text-xs text-muted-foreground">{t("telemMatchNoTrackerHint")}</p>
          <ul className="mt-1 space-y-0.5">
            {match.noTracker.map((v) => (
              <li key={v.id} className="truncate">{v.label}</li>
            ))}
          </ul>
        </details>
      )}
      {match.total > 0 && match.unknownTrackers.length > 0 && (
        <details className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm" open>
          <summary className="cursor-pointer text-sm">
            {t("telemMatchUnknown").replace("{count}", String(match.unknownTrackers.length))}
          </summary>
          <p className="mt-1 text-xs text-muted-foreground">{t("telemMatchUnknownHint")}</p>
          <ul className="mt-1 space-y-0.5">
            {match.unknownTrackers.map((u) => (
              <li key={u.externalId} className="truncate">{u.plate || u.externalId}</li>
            ))}
          </ul>
        </details>
      )}
      {match.duplicateTrackers.length > 0 && (
        <details className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm" open>
          <summary className="cursor-pointer text-sm">
            {t("telemMatchDuplicate").replace("{count}", String(match.duplicateTrackers.length))}
          </summary>
          <p className="mt-1 text-xs text-muted-foreground">{t("telemMatchDuplicateHint")}</p>
          <ul className="mt-1 space-y-0.5">
            {match.duplicateTrackers.map((u) => (
              <li key={u.externalId} className="truncate">{u.plate}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
