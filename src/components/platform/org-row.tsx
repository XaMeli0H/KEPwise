"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useState, useTransition } from "react";
import {
  setActiveOrg,
  requestSupportAccess,
  setOrgSecret,
  deleteOrgSecret,
  deleteOrganization,
  setOwnerEmail,
  resetOwnerPassword,
  saveOrgSettings,
} from "@/lib/actions/platform";
import { CARRIER_PRESETS } from "@/lib/org/carriers";
import { useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { usagePercent, usageStatus } from "@/lib/ai/usage";
import { supportEntryState } from "@/lib/platform/support-request";
import { CredentialField } from "@/components/settings/credential-field";
import { AccessReasonDialog } from "@/components/platform/access-reason-dialog";
import {
  SubscriptionRow,
  initialSubForm,
  fromDateInput,
  type SubForm,
} from "@/components/platform/subscription-row";
import type { Subscription, SubscriptionCharge } from "@/types/database";

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

const inputCls = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";

export function OrgRow({
  org,
  requestPending,
  vehicles,
  members,
  aiUsed,
  aiTokens,
  anthropicKeyMask,
  ownerEmail,
  isActive,
  isOwnOrg,
  subscription,
  charges,
  locale,
}: {
  org: {
    id: string;
    name: string;
    carrier: string | null;
    vehicle_limit: number;
    ai_monthly_limit: number;
    ai_token_limit: number;
    support_access_enabled: boolean;
  };
  /** Висит pending-запрос на наблюдение для этой организации. */
  requestPending: boolean;
  vehicles: number;
  members: number;
  aiUsed: number;
  aiTokens: { input: number; output: number };
  /** Маска per-org ключа Anthropic; null — у орги нет своего ключа. */
  anthropicKeyMask: string | null;
  ownerEmail: string;
  isActive: boolean;
  /** Админ сам состоит в этой организации — вход без причины/журнала. */
  isOwnOrg: boolean;
  /** Подписка орг (миграция 072); null — строки нет (grandfathered). */
  subscription: Subscription | null;
  /** История списаний орг (миграция 073). */
  charges: SubscriptionCharge[];
  locale: string;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const { confirm, dialog: confirmDialog } = useConfirm();

  // Единое состояние всех полей-настроек — сохраняются одной кнопкой снизу.
  const [limit, setLimit] = useState(String(org.vehicle_limit));
  const [carrier, setCarrier] = useState(org.carrier ?? "GLS");
  const [aiLimit, setAiLimit] = useState(String(org.ai_monthly_limit));
  const [aiTokenLimit, setAiTokenLimit] = useState(String(org.ai_token_limit));
  const [subForm, setSubForm] = useState<SubForm>(() => initialSubForm(subscription));
  const [subDirty, setSubDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const updateSub = (patch: Partial<SubForm>) => {
    setSubForm((f) => ({ ...f, ...patch }));
    setSubDirty(true);
    setSaved(false);
  };

  // Отдельные действия (не поля): секрет-ключ, диалоги входа/поддержки.
  const [orgKey, setOrgKey] = useState("");
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "enter" | "request">(null);
  const [requested, setRequested] = useState(false);
  const entry = supportEntryState({
    isOwnOrg,
    supportEnabled: org.support_access_enabled,
    requestPending: requestPending || requested,
  });

  const aiStatus = usageStatus(aiUsed, org.ai_monthly_limit);
  const aiBarColor =
    aiStatus === "blocked" ? "bg-danger" : aiStatus === "warning" ? "bg-warning" : "bg-success";
  const tokensUsed = aiTokens.input + aiTokens.output;
  const tokenStatus = usageStatus(tokensUsed, org.ai_token_limit);
  const tokenBarColor =
    tokenStatus === "blocked" ? "bg-danger" : tokenStatus === "warning" ? "bg-warning" : "bg-success";

  function saveAll() {
    start(async () => {
      const r = await saveOrgSettings(org.id, {
        vehicleLimit: Number(limit) || 1,
        carrier,
        aiMonthlyLimit: Number(aiLimit) || 0,
        aiTokenLimit: Number(aiTokenLimit) || 0,
        subscription: subDirty
          ? {
              status: subForm.status,
              billingCycle: subForm.cycle,
              billableVehicles: Number(subForm.vehicles) || 0,
              trialEndsAt: fromDateInput(subForm.trialEnds),
              graceEndsAt: fromDateInput(subForm.graceEnds),
              currentPeriodEnd: fromDateInput(subForm.periodEnd),
              manualDiscountKind: subForm.discKind || null,
              manualDiscountValue: subForm.discKind ? Number(subForm.discValue) || 0 : null,
            }
          : null,
      });
      if (!r.ok) {
        alert(t(r.error ?? "error"));
        return;
      }
      setSubDirty(false);
      setSaved(true);
    });
  }

  return (
    <div className={`rounded-2xl bg-card p-4 shadow-sm ${isActive ? "ring-1 ring-amber-500/50" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">
            {isActive && <span className="text-amber-500">● </span>}
            {org.name}
            {org.carrier && (
              <span className="ml-1.5 rounded-full bg-muted px-2 py-0.5 align-middle text-[10px] font-medium text-muted-foreground">
                {org.carrier}
              </span>
            )}
            {isOwnOrg && (
              <span className="ml-1.5 rounded-full bg-accent/15 px-2 py-0.5 align-middle text-[10px] font-medium text-accent">
                {t("ownOrgBadge")}
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            <AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {vehicles}/{org.vehicle_limit} · <AppIcon name="users" className="inline size-3.5 -translate-y-px" /> {members}
          </p>
        </div>
        {entry === "pending" ? (
          <span className="shrink-0 rounded-full bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
            <AppIcon name="clock" className="inline size-3.5 -translate-y-px" /> {t("supportRequestPendingBadge")}
          </span>
        ) : (
          <button
            type="button"
            disabled={pending || isActive}
            onClick={() => {
              if (entry === "own") {
                start(async () => {
                  const r = await setActiveOrg(org.id, "");
                  if (!r.ok) alert(t(r.error ?? "error"));
                });
                return;
              }
              setDialog(entry);
            }}
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium disabled:opacity-50 ${
              entry === "request"
                ? "border border-border text-foreground"
                : "bg-accent text-accent-foreground"
            }`}
          >
            {entry === "request" ? t("requestSupportAccessBtn") : t("enterAsOrg")}
          </button>
        )}
        <AccessReasonDialog
          open={dialog !== null}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => {
            const mode = dialog;
            setDialog(null);
            start(async () => {
              if (mode === "request") {
                const r = await requestSupportAccess(org.id, reason);
                if (!r.ok) alert(t(r.error ?? "error"));
                else if (!r.alreadyEnabled) setRequested(true);
                return;
              }
              const r = await setActiveOrg(org.id, reason);
              if (!r.ok && r.error === "supportDisabledMsg") setDialog("request");
              else if (!r.ok) alert(t(r.error ?? "error"));
            });
          }}
        />
      </div>

      {/* Поля-настройки (сохраняются одной кнопкой снизу) */}
      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground">{t("vehicleLimit")}</label>
        <input
          type="number"
          min={1}
          value={limit}
          onChange={(e) => {
            setLimit(e.target.value);
            setSaved(false);
          }}
          className={`${inputCls} w-20`}
        />
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            if (!(await confirm(t("deleteOrgConfirm")))) return;
            start(async () => {
              await deleteOrganization(org.id);
            });
          }}
          className="ml-auto min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
        >
          {t("deleteOrg")}
        </button>
        {confirmDialog}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="shrink-0 text-xs text-muted-foreground"><AppIcon name="truck" className="inline size-3.5 -translate-y-px" /> {t("carrier")}</label>
        <input
          list="carrier-presets-platform"
          value={carrier}
          onChange={(e) => {
            setCarrier(e.target.value);
            setSaved(false);
          }}
          maxLength={40}
          placeholder="GLS"
          title={t("carrierHint")}
          className={`${inputCls} w-28`}
        />
        <datalist id="carrier-presets-platform">
          {CARRIER_PRESETS.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground"><AppIcon name="sparkles" className="inline size-3.5 -translate-y-px" /> {t("aiMonthlyLimit")}</label>
        <span className="text-xs tabular-nums text-muted-foreground">
          {aiUsed}/{org.ai_monthly_limit}
        </span>
        <span className="h-1 w-20 overflow-hidden rounded-full bg-border">
          <span
            className={`block h-full ${aiBarColor}`}
            style={{ width: `${usagePercent(aiUsed, org.ai_monthly_limit)}%` }}
          />
        </span>
        <input
          type="number"
          min={0}
          value={aiLimit}
          onChange={(e) => {
            setAiLimit(e.target.value);
            setSaved(false);
          }}
          className={`${inputCls} w-20`}
        />
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground"><AppIcon name="chart" className="inline size-3.5 -translate-y-px" /> {t("aiTokensMonth")}</label>
        <span className="text-xs tabular-nums text-muted-foreground">
          {fmtTokens(tokensUsed)}/{fmtTokens(org.ai_token_limit)}
          {tokensUsed > 0 && (
            <> (↓{fmtTokens(aiTokens.input)} ↑{fmtTokens(aiTokens.output)})</>
          )}
        </span>
        <span className="h-1 w-20 overflow-hidden rounded-full bg-border">
          <span
            className={`block h-full ${tokenBarColor}`}
            style={{ width: `${usagePercent(tokensUsed, org.ai_token_limit)}%` }}
          />
        </span>
        <input
          type="number"
          min={0}
          step={100000}
          value={aiTokenLimit}
          onChange={(e) => {
            setAiTokenLimit(e.target.value);
            setSaved(false);
          }}
          className={`${inputCls} w-28`}
        />
      </div>

      {/* Блок подписки — контролируемый, без своих кнопок сохранения */}
      <SubscriptionRow
        orgId={org.id}
        subscription={subscription}
        charges={charges}
        locale={locale}
        form={subForm}
        onChange={updateSub}
      />

      {/* Одна общая кнопка сохранения всех полей */}
      <div className="mt-3 flex items-center gap-3 border-t border-border pt-3">
        <button
          type="button"
          disabled={pending}
          onClick={saveAll}
          className="min-h-10 flex-1 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("orgSaveAll")}
        </button>
        {saved && <span className="shrink-0 text-xs text-success"><AppIcon name="ok" className="inline size-3.5 -translate-y-px" /> {t("save")}</span>}
      </div>

      {/* Отдельные ДЕЙСТВИЯ (не поля): ключ Anthropic, владелец */}
      <form className="mt-3 flex items-center gap-2 border-t border-border pt-3" onSubmit={(e) => e.preventDefault()}>
        <label className="shrink-0 text-xs text-muted-foreground"><AppIcon name="key" className="inline size-3 -translate-y-px" /> {t("orgAiKey")}</label>
        {anthropicKeyMask ? (
          <>
            <span className="text-xs tabular-nums text-success">{anthropicKeyMask}</span>
            <button
              type="button"
              disabled={pending}
              onClick={() => start(async () => {
                const r = await deleteOrgSecret(org.id, "ANTHROPIC_API_KEY");
                if (!r.ok) alert(t(r.error ?? "error"));
              })}
              className="min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
            >
              {t("secretRemove")}
            </button>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{t("orgAiKeyShared")}</span>
        )}
        <input
          type="password"
          value={orgKey}
          onChange={(e) => setOrgKey(e.target.value)}
          placeholder={t("secretPlaceholder")}
          autoComplete="off"
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending || !orgKey.trim()}
          onClick={() => start(async () => {
            const r = await setOrgSecret(org.id, "ANTHROPIC_API_KEY", orgKey);
            if (!r.ok) alert(t(r.error ?? "error"));
            else setOrgKey("");
          })}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {t("save")}
        </button>
      </form>

      {ownerEmail && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground"><AppIcon name="user" className="inline size-3 -translate-y-px" /> {t("owner")}</p>
          <CredentialField
            label={t("accountEmail")}
            type="email"
            initial={ownerEmail}
            action={(v) => setOwnerEmail(org.id, v)}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await resetOwnerPassword(org.id);
                if (r.ok && r.password) setNewPassword(r.password);
              })
            }
            className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
          >
            <AppIcon name="key" className="inline size-3.5 -translate-y-px" /> {t("resetPassword")}
          </button>
          {newPassword && (
            <div className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-xs text-muted-foreground">{t("accountPassword")}</span>
              <input
                readOnly
                value={newPassword}
                onFocus={(e) => e.target.select()}
                className="min-h-9 flex-1 rounded-lg border border-border bg-card px-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(newPassword).catch(() => {})}
                className="min-h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground"
              >
                {t("copyLink")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
