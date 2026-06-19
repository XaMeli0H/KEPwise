// src/components/import/import-wizard.tsx
"use client";

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { importVehicles, importFuel } from "@/lib/actions/import";
import type {
  AnalyzeResult,
  ImportSummary,
  VehicleCandidate,
  FuelCandidate,
} from "@/lib/import/schema";

const ACCEPT = ".xlsx,.xls,.csv,.pdf,.docx,.doc";

export function ImportWizard() {
  const { t } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [pending, startTransition] = useTransition();

  function reset() {
    setResult(null);
    setError(null);
    setSummary(null);
    setExcluded(new Set());
  }

  async function onAnalyze() {
    if (!file) return;
    setAnalyzing(true);
    reset();
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/import/analyze", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        const map: Record<string, string> = {
          not_configured: "importNotConfigured",
          unsupported: "importUnsupported",
        };
        setError(t(map[data?.error] ?? "importFailed"));
        return;
      }
      setResult(data as AnalyzeResult);
    } catch {
      setError(t("importFailed"));
    } finally {
      setAnalyzing(false);
    }
  }

  function toggle(i: number) {
    setExcluded((prev) => {
      const n = new Set(prev);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }

  function onImport() {
    if (!result) return;
    startTransition(async () => {
      if (result.entity === "vehicles") {
        const rows = result.vehicles.filter((_, i) => !excluded.has(i));
        setSummary(await importVehicles(rows));
      } else if (result.entity === "fuel") {
        const rows = result.fuel.filter((_, i) => !excluded.has(i));
        setSummary(await importFuel(rows));
      }
    });
  }

  const entityLabel =
    result?.entity === "vehicles"
      ? t("fleet")
      : result?.entity === "fuel"
        ? t("fuel")
        : t("importUnknown");

  const rows =
    result?.entity === "vehicles"
      ? result.vehicles
      : result?.entity === "fuel"
        ? result.fuel
        : [];

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
          <input
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              reset();
            }}
          />
          {file ? file.name : t("importPickFile")}
        </label>
        <Button onClick={onAnalyze} disabled={!file || analyzing} className="w-full">
          {analyzing ? t("importAnalyzing") : t("importAnalyze")}
        </Button>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>

      {result && (
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
            <span>
              {t("importDetected")}: <strong>{entityLabel}</strong>
            </span>
            <span className="text-muted-foreground">
              {t("importConfidence")}: {Math.round(result.confidence * 100)}%
            </span>
          </div>
          {result.notes && (
            <p className="text-xs text-muted-foreground">
              {t("importNotes")}: {result.notes}
            </p>
          )}

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("importNoRows")}</p>
          ) : (
            <>
              <p className="text-sm font-semibold">
                {t("importPreview")} ({rows.length - excluded.size})
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-muted-foreground">
                      <th className="p-1"></th>
                      {result.entity === "vehicles" ? (
                        <>
                          <th className="p-1">{t("fleetNumber")}</th>
                          <th className="p-1">{t("plateNumber")}</th>
                          <th className="p-1">{t("vin")}</th>
                          <th className="p-1">{t("make")}</th>
                          <th className="p-1">{t("model")}</th>
                          <th className="p-1">{t("vehicleClass")}</th>
                          <th className="p-1">{t("year")}</th>
                          <th className="p-1">{t("fuelOdometer")}</th>
                        </>
                      ) : (
                        <>
                          <th className="p-1">{t("plateNumber")}</th>
                          <th className="p-1">{t("fuelMonth")}</th>
                          <th className="p-1">{t("fuelOdometer")}</th>
                          <th className="p-1">{t("fuelLiters")}</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const off = excluded.has(i);
                      const v = row as VehicleCandidate;
                      const f = row as FuelCandidate;
                      return (
                        <tr
                          key={i}
                          className={`border-t border-border ${off ? "opacity-40" : ""}`}
                        >
                          <td className="p-1">
                            <input
                              type="checkbox"
                              checked={!off}
                              onChange={() => toggle(i)}
                            />
                          </td>
                          {result.entity === "vehicles" ? (
                            <>
                              <td className="p-1">{v.fleet_number}</td>
                              <td className="p-1">{v.plate_number}</td>
                              <td className="p-1">{v.vin}</td>
                              <td className="p-1">{v.make}</td>
                              <td className="p-1">{v.model}</td>
                              <td className="p-1">{v.vehicle_class}</td>
                              <td className="p-1">{v.year}</td>
                              <td className="p-1">{v.current_odometer}</td>
                            </>
                          ) : (
                            <>
                              <td className="p-1">{f.vehicle_ref}</td>
                              <td className="p-1">{f.period_month}</td>
                              <td className="p-1">{f.odometer}</td>
                              <td className="p-1">{f.liters}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Button
                onClick={onImport}
                disabled={pending || rows.length - excluded.size === 0}
                className="w-full"
              >
                {pending ? t("importImporting") : t("importConfirm")}
              </Button>
            </>
          )}
        </div>
      )}

      {summary && (
        <div className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="font-semibold text-success">{t("importDone")}</p>
          <p>
            {t("importInserted")}: {summary.inserted} · {t("importSkipped")}:{" "}
            {summary.skipped}
          </p>
          {summary.errors.length > 0 && (
            <details className="text-xs text-danger">
              <summary>
                {t("importErrors")} ({summary.errors.length})
              </summary>
              <ul className="mt-1 list-disc pl-4">
                {summary.errors.slice(0, 20).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
