"use client";
// Еженедельные AI-отчёты по всем фирмам — видит только платформенный админ
// (RLS platform_reports). Текст отчёта — русский (личная аналитика владельца).
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { generatePlatformReport } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";

export interface PlatformReportRow {
  id: string;
  period_start: string;
  period_end: string;
  content_md: string;
  model: string;
  created_at: string;
}

export function ReportsSection({ reports }: { reports: PlatformReportRow[] }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<string | null>(reports[0]?.id ?? null);

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="chart" className="inline size-4 -translate-y-px" /> {t("platformReports")}
      </summary>
      <div className="mt-3 space-y-2">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(() =>
              generatePlatformReport()
                .then(() => {})
                .catch(() => {}),
            )
          }
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {pending ? "…" : t("platformReportsGenerate")}
        </button>
        {reports.length === 0 && (
          <p className="text-xs text-muted">{t("platformReportsEmpty")}</p>
        )}
        {reports.map((r) => (
          <div key={r.id} className="rounded-lg border border-border p-2">
            <button
              type="button"
              className="w-full text-left text-xs font-medium"
              onClick={() => setOpenId(openId === r.id ? null : r.id)}
            >
              {r.period_start} — {r.period_end}{" "}
              <span className="text-muted">({r.model})</span>
            </button>
            {openId === r.id && (
              <div className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">
                {r.content_md}
              </div>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
