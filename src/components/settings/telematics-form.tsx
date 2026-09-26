"use client";

// Настройки телематики: провайдер («Нет» = пробеги вручную), креды с
// подсказками «?» у каждого поля, проверка связи, маппинг машин, ручной синк.
// Все тексты — через i18n; сырые сообщения провайдера показываются как есть
// (админ отлаживает свою интеграцию).

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { AppIcon } from "@/components/ui/app-icon";
import {
  saveTelematicsMapping,
  saveTelematicsSettings,
  syncTelematicsNow,
  testTelematicsConnection,
} from "@/lib/actions/telematics";
import type { TelematicsProblem, TelematicsVehicle } from "@/lib/telematics/types";

const inputCls =
  "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
const btnCls =
  "min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50";

// Поле с кружком «?»: по тапу раскрывается объяснение простым языком,
// что сюда вписать и откуда это взять.
function FieldWithHelp({
  help,
  helpLabel,
  children,
}: {
  help: string;
  helpLabel: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={helpLabel}
          aria-expanded={open}
          className={`flex size-9 shrink-0 items-center justify-center rounded-full ${
            open ? "bg-accent/15 text-accent" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          <AppIcon name="help" className="size-4" />
        </button>
      </div>
      {open && (
        <p className="mt-1 rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}

// Хост провайдера: по стандарту заполнен европейским дефолтом и показан как
// обычное заполненное поле — не пугает. Карандашик напротив открывает правку
// для редких нестандартных случаев.
function HostRow({
  label,
  value,
  fallback,
  editing,
  onToggle,
  onChange,
  editLabel,
}: {
  label: string;
  value: string;
  fallback: string;
  editing: boolean;
  onToggle: () => void;
  onChange: (v: string) => void;
  editLabel: string;
}) {
  return (
    <div className="flex items-center gap-2">
      {editing ? (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={fallback}
          autoFocus
          className={inputCls}
        />
      ) : (
        <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-xl border border-border bg-muted/40 px-3 text-sm">
          <span className="shrink-0 text-muted-foreground">{label}:&nbsp;</span>
          <span className="truncate">{value || fallback}</span>
        </div>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-label={editLabel}
        aria-expanded={editing}
        className={`flex size-9 shrink-0 items-center justify-center rounded-full ${
          editing ? "bg-accent/15 text-accent" : "text-muted-foreground hover:bg-muted"
        }`}
      >
        <AppIcon name="pencil" className="size-4" />
      </button>
    </div>
  );
}

export interface TelematicsFormProps {
  connection: {
    provider: string;
    enabled: boolean;
    config: Record<string, string>;
    last_sync_at: string | null;
    last_sync_status: string;
    last_sync_message: string;
  } | null;
  credsSaved: boolean;
  vehicles: { id: string; label: string }[];
  mapping: Record<string, { externalId: string; externalName: string }>;
  lastSyncText: string;
  /** KEPgeo включён платформой для компании (180) — иначе пункта в провайдерах нет. */
  kepgeoAllowed?: boolean;
  /** Ключ словаря с пояснением про KEPgeo: отключён провайдером / подключается у компании. */
  kepgeoNote?: string | null;
}

export function TelematicsForm({
  connection,
  credsSaved,
  vehicles,
  mapping,
  lastSyncText,
  kepgeoAllowed = false,
  kepgeoNote = null,
}: TelematicsFormProps) {
  const { t, tError } = useI18n();
  const [provider, setProvider] = useState(connection?.provider ?? "none");
  const [enabled, setEnabled] = useState(connection?.enabled ?? true);
  const [database, setDatabase] = useState(connection?.config?.database ?? "");
  // Хост скрыт за карандашиком: стандарт — Европа (EU-дефолты драйверов).
  const [baseUrl, setBaseUrl] = useState(connection?.config?.baseUrl ?? "");
  const [server, setServer] = useState(connection?.config?.server ?? "");
  const [showHost, setShowHost] = useState(Boolean(baseUrl || server));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [appId, setAppId] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [saving, startSaving] = useTransition();
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const [testing, startTesting] = useTransition();
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    vehicles: TelematicsVehicle[];
    problems?: TelematicsProblem[];
  } | null>(null);

  const [map, setMap] = useState(mapping);
  const [mapSaving, startMapSaving] = useTransition();
  const [mapMsg, setMapMsg] = useState<string | null>(null);

  const [syncing, startSyncing] = useTransition();
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const units = testResult?.ok ? testResult.vehicles : [];
  const live = provider !== "none";
  const helpLabel = t("telemWhatIsThis");

  return (
    <div className="space-y-4">
      {/* Подключение */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t("telemProviderLabel")}</p>
        <select
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setTestResult(null);
          }}
          className={inputCls}
        >
          <option value="none">{t("telemProviderNone")}</option>
          <option value="reveal">{t("telemProviderReveal")}</option>
          <option value="geotab">{t("telemProviderGeotab")}</option>
          {/* KEPgeo включает платформа (180): без флага фирма его не выбирает.
              Уже выбран (платформой) — показываем, чтобы селект не врал. */}
          {(kepgeoAllowed || provider === "kepgeo") && (
            <option value="kepgeo">{t("telemProviderKepgeo")}</option>
          )}
        </select>

        {kepgeoNote && (
          <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{t(kepgeoNote)}</p>
        )}
        {provider === "none" && (
          <p className="text-xs text-muted-foreground">{t("telemNoneHint")}</p>
        )}
        {provider === "reveal" && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("telemRevealHint")}</p>
            <FieldWithHelp help={t("telemHelpRevealUser")} helpLabel={helpLabel}>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("telemUsernameLabel")}
                autoComplete="off"
                className={inputCls}
              />
            </FieldWithHelp>
            <FieldWithHelp help={t("telemHelpRevealPassword")} helpLabel={helpLabel}>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("telemPasswordLabel")}
                type="password"
                autoComplete="new-password"
                className={inputCls}
              />
            </FieldWithHelp>
            <FieldWithHelp help={t("telemHelpRevealAppId")} helpLabel={helpLabel}>
              <input
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                placeholder={t("telemAppIdLabel")}
                autoComplete="off"
                className={inputCls}
              />
            </FieldWithHelp>
            <HostRow
              label={t("telemBaseUrlLabel")}
              value={baseUrl}
              fallback="fim.api.eu.fleetmatics.com"
              editing={showHost}
              onToggle={() => setShowHost((v) => !v)}
              onChange={setBaseUrl}
              editLabel={t("edit")}
            />
          </div>
        )}
        {provider === "geotab" && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("telemGeotabHint")}</p>
            <FieldWithHelp help={t("telemHelpGeotabDatabase")} helpLabel={helpLabel}>
              <input
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
                placeholder={t("telemDatabaseLabel")}
                autoComplete="off"
                className={inputCls}
              />
            </FieldWithHelp>
            <FieldWithHelp help={t("telemHelpGeotabUser")} helpLabel={helpLabel}>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("telemUsernameLabel")}
                autoComplete="off"
                className={inputCls}
              />
            </FieldWithHelp>
            <FieldWithHelp help={t("telemHelpGeotabPassword")} helpLabel={helpLabel}>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("telemPasswordLabel")}
                type="password"
                autoComplete="new-password"
                className={inputCls}
              />
            </FieldWithHelp>
            <HostRow
              label={t("telemServerLabel")}
              value={server}
              fallback="my.geotab.com"
              editing={showHost}
              onToggle={() => setShowHost((v) => !v)}
              onChange={setServer}
              editLabel={t("edit")}
            />
          </div>
        )}
        {provider === "kepgeo" && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("telemKepgeoHint")}</p>
            {/* Ни логина, ни пароля: ключ выдаётся в KEPgeo на фирму и
                показывает ровно её машины. */}
            <FieldWithHelp help={t("telemHelpKepgeoKey")} helpLabel={helpLabel}>
              <input
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={t("telemApiKeyLabel")}
                type="password"
                autoComplete="new-password"
                className={inputCls}
              />
            </FieldWithHelp>
            <HostRow
              label={t("telemBaseUrlLabel")}
              value={baseUrl}
              fallback="api.kepgeo.de"
              editing={showHost}
              onToggle={() => setShowHost((v) => !v)}
              onChange={setBaseUrl}
              editLabel={t("edit")}
            />
          </div>
        )}
        {live && credsSaved && (
          <p className="text-xs text-muted-foreground">{t("telemCredsSavedHint")}</p>
        )}

        {live && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="size-4 accent-[var(--accent)]"
            />
            {t("telemEnabledLabel")}
          </label>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setSaveMsg(null);
              startSaving(async () => {
                // Отказ гарда (нет права, подписка) приходит исключением — без
                // catch кнопка просто переставала крутиться, и всё.
                try {
                  const r = await saveTelematicsSettings({
                    provider,
                    enabled,
                    baseUrl,
                    server,
                    database,
                    username,
                    password,
                    appId,
                    apiKey,
                  });
                  setSaveMsg(r.ok ? "ok" : (r.error ?? "error"));
                  if (r.ok) {
                    setUsername("");
                    setPassword("");
                    setAppId("");
                  }
                } catch (e) {
                  setSaveMsg(errorCode(e) ?? "error");
                }
              });
            }}
            className={btnCls}
          >
            {t("save")}
          </button>
          {saveMsg === "ok" && <span className="text-sm text-success">✓</span>}
          {saveMsg && saveMsg !== "ok" && (
            <span className="text-sm text-danger">{tError(saveMsg)}</span>
          )}
        </div>
      </section>

      {live && (
        <>
          {/* Проверка связи */}
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t("telemTestTitle")}</p>
            <button
              type="button"
              disabled={testing}
              onClick={() => {
                setTestResult(null);
                startTesting(async () => {
                  try {
                    setTestResult(await testTelematicsConnection());
                  } catch (e) {
                    setTestResult({ ok: false, message: tError(errorCode(e)), vehicles: [] });
                  }
                });
              }}
              className={btnCls}
            >
              {t("telemTestBtn")}
            </button>
            {testResult?.ok && (
              <p className="text-sm text-success">
                {t("telemTestOkMsg").replace("{count}", String(testResult.vehicles.length))}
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

          {/* Маппинг машин */}
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t("telemMappingTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("telemMappingHint")}</p>
            <div className="space-y-2">
              {vehicles.map((v) => {
                const current = map[v.id];
                return (
                  <div key={v.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm">{v.label}</span>
                    {units.length > 0 ? (
                      <select
                        value={current?.externalId ?? ""}
                        onChange={(e) => {
                          const unit = units.find((u) => u.externalId === e.target.value);
                          setMap((m) => ({
                            ...m,
                            [v.id]: {
                              externalId: e.target.value,
                              externalName: unit?.name ?? "",
                            },
                          }));
                        }}
                        className="min-h-11 w-44 shrink-0 rounded-xl border border-border bg-card px-2 text-sm"
                      >
                        <option value="">{t("telemMappingNoUnit")}</option>
                        {units.map((u) => (
                          <option key={u.externalId} value={u.externalId}>
                            {u.name || u.externalId}
                            {u.plate ? ` · ${u.plate}` : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {current
                          ? current.externalName || current.externalId
                          : t("telemMappingNoUnit")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {units.length > 0 && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={mapSaving}
                  onClick={() => {
                    setMapMsg(null);
                    startMapSaving(async () => {
                      try {
                        const r = await saveTelematicsMapping(
                          vehicles.map((v) => ({
                            vehicleId: v.id,
                            externalId: map[v.id]?.externalId ?? "",
                            externalName: map[v.id]?.externalName ?? "",
                          })),
                        );
                        setMapMsg(r.ok ? "ok" : (r.error ?? "error"));
                      } catch (e) {
                        setMapMsg(errorCode(e) ?? "error");
                      }
                    });
                  }}
                  className={btnCls}
                >
                  {t("save")}
                </button>
                {mapMsg === "ok" && <span className="text-sm text-success">✓</span>}
                {mapMsg && mapMsg !== "ok" && <span className="text-sm text-danger">{tError(mapMsg)}</span>}
              </div>
            )}
          </section>

          {/* Синхронизация */}
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t("telemSyncTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("telemDailyHint")}</p>
            <p className="text-xs text-muted-foreground">
              {t("telemLastSyncLabel")}: {lastSyncText}
              {connection?.last_sync_status === "error" && connection.last_sync_message ? (
                <span className="text-danger"> · {connection.last_sync_message}</span>
              ) : null}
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
                      if (r.ok) {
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
