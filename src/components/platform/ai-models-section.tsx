"use client";
// Версии ИИ по функциям платформы — глобально, только для платформенного
// админа. Пусто = дефолт функции (показан в подписи опции).
import { useTransition } from "react";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { setAiFeatureModel } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";
import { AI_MODEL_VERSIONS } from "@/lib/assistant/model";
import { AI_FEATURES, FEATURE_DEFAULTS, type AiFeature } from "@/lib/ai/feature-models";

const FEATURE_LABEL: Record<AiFeature, { icon: AppIconName; key: string }> = {
  chat: { icon: "sparkles", key: "aiFeatChat" },
  damage: { icon: "wrench", key: "aiFeatDamage" },
  complaint: { icon: "package", key: "aiFeatComplaint" },
  import: { icon: "import", key: "assistCatImport" },
  report: { icon: "chart", key: "aiFeatReport" },
  invoice: { icon: "euro", key: "aiFeatInvoice" },
};

function defaultLabel(feature: AiFeature): string {
  return AI_MODEL_VERSIONS.find((m) => m.value === FEATURE_DEFAULTS[feature])?.label ?? "";
}

export function AiModelsSection({ settings }: { settings: Record<AiFeature, string | null> }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t("aiModelLabel")}</summary>
      <div className="mt-3 space-y-1.5">
        {AI_FEATURES.map((feature) => (
          <label key={feature} className="flex items-center justify-between gap-2 text-xs">
            <span>
              <AppIcon name={FEATURE_LABEL[feature].icon} className="inline size-3.5 -translate-y-px" />{" "}
              {t(FEATURE_LABEL[feature].key)}
            </span>
            <select
              defaultValue={settings[feature] ?? ""}
              disabled={pending}
              onChange={(e) =>
                start(() => setAiFeatureModel(feature, e.target.value || null).catch(() => {}))
              }
              className="min-h-9 shrink-0 rounded-lg border border-border bg-card px-2 text-xs"
            >
              <option value="">
                {t("aiDefault")} ({defaultLabel(feature)})
              </option>
              {AI_MODEL_VERSIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </details>
  );
}
