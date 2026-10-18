import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCronLastRun, getDbStats, getHealth, getPerfSplit } from "@/lib/activity/query";
import { WARENSCHADEN_SWEEP_CRON_JOB } from "@/lib/warenschaden/sweep-server";
import { isCronStale } from "@/lib/activity/cron-health";
import { POSITIONS_CRON_JOB } from "@/lib/telematics/positions-cron";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { CRONS_USED, LIMITS_VERIFIED_ON, MIN_PERF_SAMPLES, NORMS, PLANS, formatBytes, usageLevel } from "@/lib/platform/limits";
import { formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { Segmented, StatsHeader } from "@/components/platform/stats-ui";
import { Meter } from "@/components/platform/meter";
import { AppIcon } from "@/components/ui/app-icon";

// «Нагрузка» (спек 2026-09-13-load-stats-design). Один язык на весь экран
// (решение владельца 13.09): полоска слева направо, правый край — норма,
// до 75 % зелёная, от 75 % жёлтая, от 90 % красная. Цифры — из функций базы (131).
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
  // Переходы и открытия приложения — раздельно (02.10): стартовая страница краснела
  // от холодных запусков, хотя переходы на неё шли за 40 мс.
  const [{ nav: pages, open: opens }, health, db, sweepLast] = await Promise.all([
    getPerfSplit(days),
    getHealth(24),
    getDbStats(),
    getCronLastRun(WARENSCHADEN_SWEEP_CRON_JOB),
  ]);
  const unit = t(locale, "unitMs");
  const ms = (v: number | null | undefined) => (v == null ? "—" : `${v.toLocaleString(locale)} ${unit}`);
  const pct = (v: number) => `${(v * 100).toFixed(1)} %`;
  const card = "rounded-2xl bg-card px-4 py-2 shadow-sm divide-y divide-border";
  const cacheMiss = db.cache_hit == null ? null : Math.max(0, 1 - db.cache_hit);
  const cronStale = health.cron ? isCronStale(health.cron.created_at) : false;
  // Суточный крон Warenschaden «ohne Folgen» (267) — та же свежесть 26 ч, что у ночного:
  // пропущенная ночь сбоя не пишет, и строка сбоев ниже её бы не показала.
  const sweepStale = sweepLast ? isCronStale(sweepLast.created_at) : false;
  const cronJobLabel = (job: string) =>
    job === POSITIONS_CRON_JOB
      ? t(locale, "loadCronJobKepgeo")
      : job === WARENSCHADEN_SWEEP_CRON_JOB
        ? t(locale, "loadCronJobWarenschaden")
        : job;

  const good = pages.filter((r) => r.samples >= MIN_PERF_SAMPLES);
  const levels = good.map((r) => (r.p95 == null ? "ok" : usageLevel(r.p95, NORMS.navMs)));
  const slowLevel = levels.includes("crit") ? "crit" : levels.includes("warn") ? "warn" : "ok";
  const few = pages.filter((r) => r.samples < MIN_PERF_SAMPLES);
  const device = (d: string) => t(locale, d === "phone" ? "statsDevicePhone" : "statsDeviceDesktop");
  const pageLabel = (path: string) => { const key = pathLabelKey(path); return key ? t(locale, key) : path; };
  const chevron = <AppIcon name="chevron" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />;

  return (
    <div className="space-y-4">
      <StatsHeader
        icon="gauge"
        title={t(locale, "statsLoad")}
        subtitle={
          <>
            {t(locale, "loadLive")}
            {db.measured_at && <span className="tabular-nums"> · {formatDateTime(db.measured_at, "Europe/Berlin", locale)}</span>}
          </>
        }
      />

      {/* Скорость: p95 перехода по страницам против нормы 1,5 с */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t(locale, "loadSpeed")}</h2>
          <Segmented
            items={[1, 7].map((d) => ({
              href: `/platform/stats/load?days=${d}`,
              label: d === 1 ? t(locale, "statsPeriod24h") : t(locale, "statsPeriod7"),
              active: days === d,
            }))}
          />
        </div>
        <p className="text-xs text-muted-foreground">{t(locale, "loadSpeedHint")}</p>
        {pages.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "loadNoSamples")}</p>
        ) : (
          <>
            {good.length > 0 && (
              <div className={card}>
                {good.map((r) => (
                  <Meter
                    key={`${r.path}:${r.device}`}
                    label={pageLabel(r.path)}
                    hint={device(r.device)}
                    note={`${r.path} · ${t(locale, "loadSamples").toLowerCase()}: ${r.samples}`}
                    used={r.p95}
                    limit={NORMS.navMs}
                    usedText={ms(r.p95)}
                    limitText={ms(NORMS.navMs)}
                  />
                ))}
                {/* Совет один на весь список, а не под каждой медленной страницей. */}
                {slowLevel !== "ok" && (
                  <p className={`py-2 text-xs ${slowLevel === "crit" ? "text-danger" : "text-warning"}`}>{t(locale, "loadAdviceNav")}</p>
                )}
              </div>
            )}
            {/* Мало замеров — p95 это просто худший из них: цифры не красим и
                прячем одним свёрнутым списком, а не серой строкой под каждой. */}
            {few.length > 0 && (
              <details className="group rounded-2xl bg-card px-4 py-3 shadow-sm">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  {tFormat(locale, "loadFewSummary", { n: few.length })}
                  {chevron}
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">{tFormat(locale, "loadFewHint", { min: MIN_PERF_SAMPLES })}</p>
                <ul className="mt-1 divide-y divide-border text-sm">
                  {few.map((r) => (
                    <li key={`${r.path}:${r.device}`} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="min-w-0 truncate">
                        {pageLabel(r.path)} <span className="text-xs text-muted-foreground">{device(r.device)}</span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {t(locale, "loadSamples")}: {r.samples} · p95 {ms(r.p95)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>

      {/* Открытие приложения: холодный старт — своя норма, по устройству. */}
      {opens.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">{t(locale, "loadOpen")}</h2>
          <p className="text-xs text-muted-foreground">{t(locale, "loadOpenHint")}</p>
          <div className={card}>
            {opens.map((r) =>
              r.samples >= MIN_PERF_SAMPLES ? (
                <Meter
                  key={r.device}
                  label={device(r.device)}
                  note={`p50 ${ms(r.p50)} · ${t(locale, "loadSamples").toLowerCase()}: ${r.samples}`}
                  used={r.p95}
                  limit={NORMS.openMs}
                  usedText={ms(r.p95)}
                  limitText={ms(NORMS.openMs)}
                />
              ) : (
                <p key={r.device} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span>{device(r.device)}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t(locale, "loadSamples")}: {r.samples} · p95 {ms(r.p95)}
                  </span>
                </p>
              ),
            )}
          </div>
        </section>
      )}

      {/* База */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(locale, "loadDb")}</h2>
        {db.error && <p className="rounded-2xl bg-card p-4 text-sm text-danger">{db.error}</p>}
        <div className={card}>
          <Meter
            label={t(locale, "loadDbSize")}
            used={db.db_bytes ?? null}
            limit={PLANS[0].limits.find((l) => l.key === "db_bytes")!.value}
            usedText={db.db_bytes != null ? formatBytes(db.db_bytes, locale) : "—"}
            limitText={formatBytes(PLANS[0].limits.find((l) => l.key === "db_bytes")!.value, locale)}
            advice={t(locale, "loadAdviceDb")}
          />
          <Meter
            label={t(locale, "loadStorage")}
            hint={db.storage_files != null ? String(db.storage_files) : undefined}
            used={db.storage_bytes ?? null}
            limit={PLANS[0].limits.find((l) => l.key === "storage_bytes")!.value}
            usedText={db.storage_bytes != null ? formatBytes(db.storage_bytes, locale) : "—"}
            limitText={formatBytes(PLANS[0].limits.find((l) => l.key === "storage_bytes")!.value, locale)}
            advice={t(locale, "loadAdviceStorage")}
          />
          <Meter
            label={t(locale, "loadConnections")}
            used={db.connections ?? null}
            limit={db.max_connections ?? 0}
            usedText={db.connections != null ? String(db.connections) : "—"}
            limitText={db.max_connections != null ? String(db.max_connections) : "—"}
            advice={t(locale, "loadAdviceConnections")}
          />
          <Meter
            label={t(locale, "loadCacheMiss")}
            note={db.cache_hit != null ? `${t(locale, "loadCacheHit")} ${pct(db.cache_hit)}` : undefined}
            used={cacheMiss}
            limit={NORMS.cacheMiss}
            usedText={cacheMiss != null ? pct(cacheMiss) : "—"}
            limitText={pct(NORMS.cacheMiss)}
            advice={t(locale, "loadAdviceCache")}
          />
        </div>
        {(db.slow?.length ?? 0) > 0 && (
          <details className="group rounded-2xl bg-card px-4 py-3 shadow-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
              {t(locale, "loadSlowQueries")}
              {chevron}
            </summary>
            <ul className="mt-2 space-y-1 text-xs">
              {db.slow!.map((q, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate font-mono">{q.query}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{q.calls} · {q.mean_ms} {unit}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {(db.tables?.length ?? 0) > 0 && (
          <details className="group rounded-2xl bg-card px-4 py-3 shadow-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
              {t(locale, "loadBigTables")}
              {chevron}
            </summary>
            <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
              {db.tables!.map((tb) => (
                <li key={tb.name} className="flex justify-between gap-2"><span className="truncate font-mono">{tb.name}</span><span className="tabular-nums text-muted-foreground">{formatBytes(tb.bytes, locale)}</span></li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* Здоровье */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t(locale, "loadHealth")}</h2>
        <div className={card}>
          <Meter
            label={t(locale, "loadDbRoundtrip")}
            note={health.db && health.db.samples > 0 ? `p50 ${ms(health.db.p50_ms)} · ${health.db.samples} · ${t(locale, "loadFailures").toLowerCase()}: ${health.db.failures}` : t(locale, "loadNoSamples")}
            used={health.db?.p95_ms ?? null}
            limit={NORMS.dbRoundtripMs}
            usedText={ms(health.db?.p95_ms)}
            limitText={ms(NORMS.dbRoundtripMs)}
            advice={t(locale, "loadAdviceRoundtrip")}
          />
          <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <span>{t(locale, "loadCronLast")}</span>
            {health.cron ? (
              <span className="text-right tabular-nums">
                <span className={`font-semibold ${health.cron.ok && !cronStale ? "text-success" : "text-danger"}`}>{health.cron.ok && !cronStale ? "✓" : "✕"}</span>{" "}
                <span className={cronStale ? "text-danger" : undefined}>
                  {formatDateTime(health.cron.created_at, "Europe/Berlin", locale)}
                </span>{" "}
                · {ms(health.cron.duration_ms)}
                {/* Последний прогон старше 26 ч — крон пропустил ночь (аудит 27.09, M3):
                    зелёная галочка позавчерашнего прогона иначе выглядела бы как «всё хорошо». */}
                {cronStale && <span className="block text-xs text-danger">{t(locale, "loadCronStale")}</span>}
              </span>
            ) : (
              <span className="text-danger">{t(locale, "loadCronNever")}</span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
            <span>{t(locale, "loadCronJobWarenschaden")}</span>
            {sweepLast ? (
              <span className="text-right tabular-nums">
                <span className={`font-semibold ${sweepLast.ok && !sweepStale ? "text-success" : "text-danger"}`}>
                  {sweepLast.ok && !sweepStale ? "✓" : "✕"}
                </span>{" "}
                <span className={sweepStale ? "text-danger" : undefined}>
                  {formatDateTime(sweepLast.created_at, "Europe/Berlin", locale)}
                </span>
                {sweepStale && <span className="block text-xs text-danger">{t(locale, "loadCronStale")}</span>}
              </span>
            ) : (
              <span className="text-danger">{t(locale, "loadCronNever")}</span>
            )}
          </div>
          {/* Сбои прочих заданий (минутный крон карты) — своей строкой (196): раньше они
              становились «последним прогоном» и закрывали собой ночной крон. */}
          {health.otherCrons
            .filter((c) => c.failures > 0)
            .map((c) => (
              <p key={c.job} className="py-1.5 text-xs text-danger">
                {tFormat(locale, "loadCronJobFailures", {
                  job: cronJobLabel(c.job),
                  n: c.failures,
                  at: c.last_failure_at ? formatDateTime(c.last_failure_at, "Europe/Berlin", locale) : "—",
                })}
              </p>
            ))}
        </div>
      </section>

      {/* Лимиты тарифов: что не меряем — цифра и ссылка */}
      <details className="group space-y-2">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
          <h2 className="text-base font-semibold">{t(locale, "loadLimits")}</h2>
          {chevron}
        </summary>
        <p className="mb-2 text-xs text-muted-foreground">{tFormat(locale, "loadLimitsHint", { date: LIMITS_VERIFIED_ON })}</p>
        {PLANS.map((plan) => (
          <div key={plan.key} className={`${card} mb-2`}>
            <div className="flex items-baseline justify-between gap-2 py-2">
              <p className="font-semibold">{plan.name}</p>
              <a href={plan.dashboardUrl} target="_blank" rel="noreferrer" className="text-xs underline">{t(locale, "loadInDashboard")}</a>
            </div>
            {plan.limits.map((l) => {
              const limit = l.key === "connections" ? (db.max_connections ?? 0) : l.value;
              const measured: Record<string, number | null | undefined> = {
                db_bytes: db.db_bytes,
                storage_bytes: db.storage_bytes,
                connections: db.connections,
                crons: CRONS_USED,
              };
              const used = measured[l.key];
              const fmt = (v: number) => (l.unit === "bytes" ? formatBytes(v, locale) : l.unit === "hours" ? `${v} ${t(locale, "unitHours")}` : v.toLocaleString(locale));
              if (l.measured && used != null) {
                const adviceKey = { db_bytes: "loadAdviceDb", storage_bytes: "loadAdviceStorage", connections: "loadAdviceConnections", crons: "loadAdviceCrons" }[l.key];
                return <Meter key={l.key} label={t(locale, l.labelKey)} used={used} limit={limit} usedText={fmt(used)} limitText={fmt(limit)} advice={adviceKey ? t(locale, adviceKey) : undefined} />;
              }
              return (
                <div key={l.key} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span>{t(locale, l.labelKey)}</span>
                  <span className="tabular-nums text-muted-foreground">{fmt(limit)} · {t(locale, "loadNotMeasured")}</span>
                </div>
              );
            })}
            {plan.noteKey && <p className="py-2 text-xs text-muted-foreground">{t(locale, plan.noteKey)}</p>}
          </div>
        ))}
      </details>
    </div>
  );
}
