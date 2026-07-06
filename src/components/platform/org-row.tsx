"use client";

import { useState, useTransition } from "react";
import {
  setActiveOrg,
  setOrgLimit,
  setOrgAiLimit,
  setOrgAiTokenLimit,
  setOrgSecret,
  deleteOrgSecret,
  deleteOrganization,
  setOwnerEmail,
  resetOwnerPassword,
  setMemberAiModel,
} from "@/lib/actions/platform";
import { AI_MODEL_TIERS, type AiModelTier } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { usagePercent, usageStatus } from "@/lib/ai/usage";
import { CredentialField } from "@/components/settings/credential-field";

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function OrgRow({
  org,
  vehicles,
  members,
  aiUsed,
  aiTokens,
  anthropicKeyMask,
  ownerEmail,
  isActive,
  memberModels,
}: {
  org: {
    id: string;
    name: string;
    vehicle_limit: number;
    ai_monthly_limit: number;
    ai_token_limit: number;
  };
  vehicles: number;
  members: number;
  aiUsed: number;
  aiTokens: { input: number; output: number };
  /** Маска per-org ключа Anthropic; null — у орги нет своего ключа. */
  anthropicKeyMask: string | null;
  ownerEmail: string;
  isActive: boolean;
  /** Аккаунты орги с их версией ИИ — виден только платформенному админу. */
  memberModels: { id: string; name: string; aiModel: AiModelTier | null }[];
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [limit, setLimit] = useState(String(org.vehicle_limit));
  const [aiLimit, setAiLimit] = useState(String(org.ai_monthly_limit));
  const [aiTokenLimit, setAiTokenLimit] = useState(String(org.ai_token_limit));
  const [orgKey, setOrgKey] = useState("");
  const [newPassword, setNewPassword] = useState<string | null>(null);

  const aiStatus = usageStatus(aiUsed, org.ai_monthly_limit);
  const aiBarColor =
    aiStatus === "blocked" ? "bg-danger" : aiStatus === "warning" ? "bg-warning" : "bg-success";
  const tokensUsed = aiTokens.input + aiTokens.output;
  const tokenStatus = usageStatus(tokensUsed, org.ai_token_limit);
  const tokenBarColor =
    tokenStatus === "blocked" ? "bg-danger" : tokenStatus === "warning" ? "bg-warning" : "bg-success";

  return (
    <div className={`rounded-2xl bg-card p-4 shadow-sm ${isActive ? "ring-1 ring-amber-500/50" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">
            {isActive && <span className="text-amber-500">● </span>}
            {org.name}
          </p>
          <p className="text-xs text-muted-foreground">
            🚚 {vehicles}/{org.vehicle_limit} · 👥 {members}
          </p>
        </div>
        <button
          type="button"
          disabled={pending || isActive}
          onClick={() => {
            const reason = prompt(t("accessReasonPrompt"));
            if (!reason || !reason.trim()) return;
            start(async () => {
              const r = await setActiveOrg(org.id, reason.trim());
              if (!r.ok) alert(t(r.error ?? "error"));
            });
          }}
          className="shrink-0 rounded-xl bg-accent px-3 py-2 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("enterAsOrg")}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground">{t("vehicleLimit")}</label>
        <input
          type="number"
          min={1}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className="min-h-9 w-20 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => setOrgLimit(org.id, Number(limit) || 1))}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {t("save")}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (!confirm(t("deleteOrgConfirm"))) return;
            start(async () => {
              await deleteOrganization(org.id);
            });
          }}
          className="ml-auto min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
        >
          {t("deleteOrg")}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground">🤖 {t("aiMonthlyLimit")}</label>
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
          onChange={(e) => setAiLimit(e.target.value)}
          className="min-h-9 w-20 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => setOrgAiLimit(org.id, Number(aiLimit) || 0))}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-muted-foreground">🎟️ {t("aiTokensMonth")}</label>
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
          onChange={(e) => setAiTokenLimit(e.target.value)}
          className="min-h-9 w-28 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => setOrgAiTokenLimit(org.id, Number(aiTokenLimit) || 0))}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="shrink-0 text-xs text-muted-foreground">🔑 {t("orgAiKey")}</label>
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
      </div>

      {memberModels.length > 0 && (
        <details className="mt-3 border-t border-border pt-3">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            🧠 {t("aiModelLabel")}
          </summary>
          <div className="mt-2 space-y-1.5">
            {memberModels.map((m) => (
              <label key={m.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate">{m.name}</span>
                <select
                  defaultValue={m.aiModel ?? ""}
                  disabled={pending}
                  onChange={(e) =>
                    start(() =>
                      setMemberAiModel(
                        org.id,
                        m.id,
                        (e.target.value || null) as AiModelTier | null,
                      ).catch(() => {}),
                    )
                  }
                  className="min-h-9 shrink-0 rounded-lg border border-border bg-card px-2 text-xs"
                >
                  <option value="">{t("aiModelDefault")}</option>
                  {AI_MODEL_TIERS.map((tier) => (
                    <option key={tier} value={tier}>
                      {t(`aiModel_${tier}`)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      {ownerEmail && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground">👤 {t("owner")}</p>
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
            🔑 {t("resetPassword")}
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
