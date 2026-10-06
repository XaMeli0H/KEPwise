"use client";

// Выгрузка Inventarverzeichnis для Steuerberater: Geschäftsjahr и формат.
// Маршрут отдаёт подписанную ссылку; файл забирает `downloadSigned`.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { downloadSigned, gestureStart } from "@/lib/download/client";
import { useI18n } from "@/lib/i18n/context";

export function ExportPanel({ years, defaultYear }: { years: number[]; defaultYear: number }) {
  const { t, tError } = useI18n();
  const [year, setYear] = useState(defaultYear);
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(format: "xlsx" | "pdf") {
    if (busy) return;
    setBusy(format);
    setError(null);
    const started = gestureStart();
    try {
      const res = await fetch(`/api/inventory/export?format=${format}&fy=${year}`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) await downloadSigned(json.url, json.fileName, started);
      else setError(tError(json?.error ?? "rptErrBuild"));
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div>
        <h2 className="text-base font-semibold">{t("invExpTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("invExpHint")}</p>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">{t("invExpFy")}</span>
        <Select value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => run("xlsx")} loading={busy === "xlsx"} disabled={busy !== null}>
          {t("invExpExcel")}
        </Button>
        <Button variant="secondary" onClick={() => run("pdf")} loading={busy === "pdf"} disabled={busy !== null}>
          {t("invExpPdf")}
        </Button>
      </div>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
