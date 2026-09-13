import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getDbStats, getHealth, getPerfHours, getPerfPages } from "@/lib/activity/query";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { CRONS_USED, LIMITS_VERIFIED_ON, PLANS, THRESHOLDS, formatBytes, navLevel, usageLevel, type Level } from "@/lib/platform/limits";
import { formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AppIcon } from "@/components/ui/app-icon";

// «Нагрузка» (спек 2026-09-13-load-stats-design): скорость глазами людей,
// база, здоровье, лимиты тарифов. Все цифры — из функций базы (131).
const levelText: Record<Level, string> = { ok: "text-success", warn: "text-warning", crit: "text-danger" };
const levelBar: Record<Level, string> = { ok: "bg-success", warn: "bg-warning", crit: "bg-danger" };

function Bar({ used, limit }: { used: number; limit: number }) {
  const level = usageLevel(used, limit);
  const width = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={`h-full ${levelBar[level]}`} style={{ width: `${width}%` }} />
    </div>
  );
}

export default async function StatsLoadPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats/load");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  const days = sp.days === "7" ? 7 : 1;
  const [pages, hours, health, db] = await Promise.all([getPerfPages(days), getPerfHours(24), getHealth(24), getDbStats()]);
  const maxHour = Math.max(1, ...hours.map((h) => h.p95_nav ?? 0));
  const unit = locale === "ru" ? "мс" : "ms";
  const ms = (v: number | null) => (v == null ? "—" : `${v.toLocaleString(locale)} ${unit}`);
  const dbLevel: Level =
    db.cache_hit != null && db.cache_hit < THRESHOLDS.cacheHit ? "crit" : "ok";
  const connLevel: Level =
    db.connections != null && db.max_connections
      ? db.connections / db.max_connections > THRESHOLDS.connectionsShare ? "crit" : "ok"
      : "ok";
  const measured: Record<string, number | undefined> = {
    db_bytes: db.db_bytes,
    storage_bytes: db.storage_bytes,
    connections: db.connections,
    crons: CRONS_USED,
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "statsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "statsBerlinNote")}</p>
      </div>
      <StatsNav />

      {/* Скорость */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">{t(locale, "loadSpeed")}</h2>
          <div className="flex gap-2">
            {[1, 7].map((d) => (
              <a
                key={d}
                href={`/platform/stats/load?days=${d}`}
                className={`min-h-9 rounded-full px-3 py-1.5 text-sm ${days === d ? "bg-accent text-accent-foreground" : "border border-border"}`}
              >
                {d === 1 ? "24 h" : t(locale, "statsPeriod7")}
              </a>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t(locale, "loadSpeedHint")}</p>
        {pages.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "loadNoSamples")}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="p-3">{t(locale, "loadPage")}</th>
                  <th className="p-3 text-right">{t(locale, "loadSamples")}</th>
                  <th className="p-3 text-right">{t(locale, "loadNav")} p50 / p95</th>
                  <th className="p-3 text-right">{t(locale, "loadTtfb")} p95</th>
                  <th className="p-3 text-right">{t(locale, "loadLcp")} p95</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((r) => {
                  const key = pathLabelKey(r.path);
                  return (
                    <tr key={`${r.path}:${r.device}`} className="border-t border-border">
                      <td className="p-3">
                        <span className="font-medium">{key ? t(locale, key) : r.path}</span>
                        <span className="ml-1 font-mono text-xs text-muted-foreground">{r.path}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{t(locale, r.device === "phone" ? "statsDevicePhone" : "statsDeviceDesktop")}</span>
                      </td>
                      <td className="p-3 text-right tabular-nums">{r.samples}</td>
                      <td className={`p-3 text-right tabular-nums ${levelText[navLevel(r.p95_nav)]}`}>{ms(r.p50_nav)} / {ms(r.p95_nav)}</td>
                      <td className="p-3 text-right tabular-nums">{ms(r.p95_ttfb)}</td>
                      <td className="p-3 text-right tabular-nums">{ms(r.p95_lcp)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {hours.length > 0 && (
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(locale, "loadByHour")}</p>
            <div className="flex h-24 items-end gap-1">
              {hours.map((h) => {
                const v = h.p95_nav ?? 0;
                return (
                  <div key={h.hour_start} className="flex min-w-0 max-w-10 flex-1 flex-col items-center gap-1" title={`${formatDateTime(h.hour_start, "Europe/Berlin", locale)} · ${ms(h.p95_nav)} · ${h.samples}`}>
                    <div className={`w-full rounded-t ${levelBar[navLevel(h.p95_nav)]}`} style={{ height: `${Math.max(4, Math.round((v / maxHour) * 80))}px` }} />
                    <span className="text-[10px] tabular-nums text-muted-foreground">{new Date(h.hour_start).toLocaleTimeString(locale, { hour: "2-digit", timeZone: "Europe/Berlin" })}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* База */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(locale, "loadDb")}</h2>
        {db.error && <p className="rounded-2xl bg-card p-4 text-sm text-danger">{db.error}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadDbSize")}</p>
            <p className="text-lg font-semibold tabular-nums">{db.db_bytes != null ? formatBytes(db.db_bytes, locale) : "—"}</p>
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadStorage")}</p>
            <p className="text-lg font-semibold tabular-nums">{db.storage_bytes != null ? formatBytes(db.storage_bytes, locale) : "—"}</p>
            <p className="text-xs text-muted-foreground">{db.storage_files ?? 0} {t(locale, "loadStorage").toLowerCase()}</p>
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadConnections")}</p>
            <p className={`text-lg font-semibold tabular-nums ${levelText[connLevel]}`}>{db.connections ?? "—"} {t(locale, "loadOf")} {db.max_connections ?? "—"}</p>
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadCacheHit")}</p>
            <p className={`text-lg font-semibold tabular-nums ${levelText[dbLevel]}`}>{db.cache_hit != null ? `${(db.cache_hit * 100).toFixed(1)} %` : "—"}</p>
          </div>
        </div>
        {(db.slow?.length ?? 0) > 0 && (
          <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="p-3">{t(locale, "loadSlowQueries")}</th>
                  <th className="p-3 text-right">{t(locale, "loadCalls")}</th>
                  <th className="p-3 text-right">{t(locale, "loadMean")}</th>
                </tr>
              </thead>
              <tbody>
                {db.slow!.map((q, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="p-3 font-mono text-xs">{q.query}</td>
                    <td className="p-3 text-right tabular-nums">{q.calls}</td>
                    <td className="p-3 text-right tabular-nums">{q.mean_ms}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(db.tables?.length ?? 0) > 0 && (
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(locale, "loadBigTables")}</p>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              {db.tables!.map((tb) => (
                <li key={tb.name} className="flex justify-between gap-2"><span className="truncate font-mono text-xs">{tb.name}</span><span className="tabular-nums text-muted-foreground">{formatBytes(tb.bytes, locale)}</span></li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Здоровье */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(locale, "loadHealth")}</h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadDbRoundtrip")}</p>
            {health.db && health.db.samples > 0 ? (
              <p className="text-sm">
                <span className="text-lg font-semibold tabular-nums">{ms(health.db.p50_ms)}</span>
                <span className="text-muted-foreground"> / p95 {ms(health.db.p95_ms)} · {health.db.samples} · {t(locale, "loadFailures").toLowerCase()}: {health.db.failures}</span>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">{t(locale, "loadNoSamples")}</p>
            )}
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, "loadCronLast")}</p>
            {health.cron ? (
              <p className="text-sm">
                <span className={`font-semibold ${health.cron.ok ? "text-success" : "text-danger"}`}>{health.cron.ok ? "✓" : "✕"}</span>{" "}
                {formatDateTime(health.cron.created_at, "Europe/Berlin", locale)} · {ms(health.cron.duration_ms)}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">{t(locale, "loadCronNever")}</p>
            )}
          </div>
        </div>
      </section>

      {/* Лимиты */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(locale, "loadLimits")}</h2>
        <p className="text-xs text-muted-foreground">{tFormat(locale, "loadLimitsHint", { date: LIMITS_VERIFIED_ON })}</p>
        {PLANS.map((plan) => (
          <div key={plan.key} className="rounded-2xl bg-card p-4 shadow-sm">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <p className="font-semibold">{plan.name}</p>
              <a href={plan.dashboardUrl} target="_blank" rel="noreferrer" className="text-xs underline">{t(locale, "loadInDashboard")}</a>
            </div>
            <ul className="space-y-2">
              {plan.limits.map((l) => {
                const limit = l.key === "connections" ? (db.max_connections ?? 0) : l.value;
                const used = measured[l.key];
                const fmt = (v: number) => (l.unit === "bytes" ? formatBytes(v, locale) : l.unit === "hours" ? `${v} h` : v.toLocaleString(locale));
                return (
                  <li key={l.key} className="text-sm">
                    <div className="flex justify-between gap-2">
                      <span>{t(locale, l.labelKey)}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {l.measured && used != null ? `${fmt(used)} ${t(locale, "loadOf")} ${fmt(limit)}` : `${fmt(limit)} · ${t(locale, "loadNotMeasured")}`}
                      </span>
                    </div>
                    {l.measured && used != null && limit > 0 && <div className="mt-1"><Bar used={used} limit={limit} /></div>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
