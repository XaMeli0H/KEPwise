"use client";

// Кабинет владельца: ключи внешних сервисов (Anthropic / DeepL / Resend).
// Значение существующего ключа никогда не показывается — только маска и источник.

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { setPlatformSecret, deletePlatformSecret } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";
import type { SecretName, SecretSource } from "@/lib/platform/secrets";

// Названия сервисов — бренды, не переводим.
const SERVICE_LABELS: Record<SecretName, string> = {
  ANTHROPIC_API_KEY: "Anthropic — Claude AI",
  DEEPL_API_KEY: "DeepL — Übersetzung / Translation",
  RESEND_API_KEY: "Resend — E-Mail",
  KEPGEO_HOST_KEY: "KEPgeo — Host-API (/h1)",
};

export interface SecretStatusItem {
  name: SecretName;
  source: SecretSource;
  mask: string | null;
}

function SecretRow({ item }: { item: SecretStatusItem }) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const statusText =
    item.source === "cabinet"
      ? `${item.mask} · ${t("secretFromCabinet")}`
      : item.source === "env"
        ? `${item.mask} · ${t("secretFromEnv")}`
        : t("secretNotSet");

  return (
    <div className="border-t border-border py-3 first:border-t-0 first:pt-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{SERVICE_LABELS[item.name]}</p>
        <p
          className={`text-xs tabular-nums ${
            item.source === "none" ? "text-muted-foreground" : "text-success"
          }`}
        >
          {statusText}
        </p>
      </div>
      {/* <form> вокруг password-поля: без него Chrome шлёт в консоль
          «Password field is not contained in a form» и хуже дружит с
          менеджерами паролей. onSubmit гасим — сохраняем по кнопке. */}
      <form className="flex items-center gap-2" onSubmit={(e) => e.preventDefault()}>
        <input
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("secretPlaceholder")}
          autoComplete="off"
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending || !value.trim()}
          onClick={() => {
            setError(null);
            start(async () => {
              const r = await setPlatformSecret(item.name, value);
              if (!r.ok) setError(tError(r.error));
              else setValue("");
            });
          }}
          className="min-h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("save")}
        </button>
        {item.source === "cabinet" && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setError(null);
              start(async () => {
                const r = await deletePlatformSecret(item.name);
                if (!r.ok) setError(tError(r.error));
              });
            }}
            className="min-h-9 shrink-0 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
          >
            {t("secretRemove")}
          </button>
        )}
      </form>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

export function IntegrationsSection({ statuses }: { statuses: SecretStatusItem[] }) {
  const { t } = useI18n();
  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="zap" className="inline size-4 -translate-y-px" /> {t("integrationsTitle")}
      </summary>
      <p className="mb-2 mt-2 text-xs text-muted-foreground">{t("integrationsHint")}</p>
      {statuses.map((s) => (
        <SecretRow key={s.name} item={s} />
      ))}
    </details>
  );
}
