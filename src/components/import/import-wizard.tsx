// src/components/import/import-wizard.tsx
"use client";

// Мастер импорта: файл → ИИ раскладывает по разделам (машины / сотрудники /
// топливо / отпуска / повреждения) → человек снимает галочки с лишнего →
// один коммит пишет всё в порядке зависимостей.

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { importAll } from "@/lib/actions/import";
import { compressImage } from "@/lib/fleet/photo-upload";
import {
  IMPORT_SECTIONS,
  type ImportSection,
  type AnalyzeResult,
  type ImportSummary,
  type ImportPayload,
} from "@/lib/import/schema";
import { MISSING_FIELD_LABEL_KEYS } from "@/lib/import/completeness";

type Annotated = { duplicate?: boolean; missing?: string[] };

// Адаптивный вход: таблицы, документы, текст и фото/скриншоты таблиц.
// HEIC с айфона конвертируется на клиенте перед отправкой.
const ACCEPT = ".xlsx,.xls,.csv,.pdf,.docx,.doc,.txt,.md,.png,.jpg,.jpeg,.webp,.heic,.heif,image/*";

const isImage = (f: File) =>
  /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|hei[cf])$/i.test(f.name);

const SECTION_TITLE_KEY: Record<ImportSection, string> = {
  vehicles: "importSecVehicles",
  employees: "importSecEmployees",
  fuel: "importSecFuel",
  leaves: "importSecLeaves",
  damages: "importSecDamages",
};

const SECTION_ICON: Record<ImportSection, AppIconName> = {
  vehicles: "truck",
  employees: "users",
  fuel: "fuel",
  leaves: "calendar",
  damages: "wrench",
};

/** Компактная строка предпросмотра — все ключевые поля одной строкой. */
function rowText(sectionKey: ImportSection, row: Record<string, unknown>): string {
  const p = (v: unknown) => (v == null || v === "" ? null : String(v));
  switch (sectionKey) {
    case "vehicles":
      return [
        p(row.fleet_number) ?? p(row.plate_number),
        p(row.plate_number),
        [p(row.make), p(row.model)].filter(Boolean).join(" "),
        p(row.year),
        p(row.current_odometer) && `${p(row.current_odometer)} km`,
        p(row.driver_ref),
        p(row.tour_number),
      ]
        .filter(Boolean)
        .join(" · ");
    case "employees":
      return [
        p(row.full_name),
        p(row.employee_code),
        p(row.employed_since),
        p(row.vehicle_ref),
      ]
        .filter(Boolean)
        .join(" · ");
    case "fuel":
      return [
        p(row.vehicle_ref),
        p(row.period_month),
        p(row.liters) && `${p(row.liters)} L`,
        p(row.odometer) && `${p(row.odometer)} km`,
      ]
        .filter(Boolean)
        .join(" · ");
    case "leaves":
      return [
        p(row.employee_ref),
        `${p(row.starts_on) ?? "?"} → ${p(row.ends_on) ?? "?"}`,
        p(row.leave_type),
        p(row.note),
      ]
        .filter(Boolean)
        .join(" · ");
    case "damages":
      return [
        p(row.vehicle_ref),
        p(row.damage_type),
        row.view && row.zone_id ? `${row.view}/${row.zone_id}` : null,
        p(row.description),
        row.resolved === true ? "✓" : null,
      ]
        .filter(Boolean)
        .join(" · ");
  }
}

export function ImportWizard() {
  const { t } = useI18n();
  const [files, setFiles] = useState<File[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Исключённые строки: "section:index"
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  // «Дозаполнить вручную»: импортированные строки с пустыми полезными полями
  const [fillLater, setFillLater] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  function reset() {
    setResult(null);
    setError(null);
    setSummary(null);
    setFillLater([]);
    setExcluded(new Set());
  }

  async function onAnalyze() {
    if (!files.length) return;
    setAnalyzing(true);
    reset();
    try {
      const fd = new FormData();
      for (const f of files) {
        if (isImage(f)) {
          // Фото/скриншот (в т.ч. HEIC) → сжатый JPEG: дешевле и надёжнее для модели
          const jpeg = await compressImage(f);
          fd.append("file", jpeg, f.name.replace(/\.[^.]+$/, "") + ".jpg");
        } else {
          fd.append("file", f);
        }
      }
      const res = await fetch("/api/import/analyze", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        const map: Record<string, string> = {
          not_configured: "importNotConfigured",
          unsupported: "importUnsupported",
          too_large: "importUnsupported",
          ai_limit_reached: "aiLimitReached",
        };
        setError(t(map[data?.error] ?? "importFailed"));
        return;
      }
      const analyzed = data as AnalyzeResult;
      // Дубли исключаем сразу — их видно по бейджу, галочку вернуть нельзя
      const pre = new Set<string>();
      for (const s of IMPORT_SECTIONS) {
        analyzed[s].forEach((row, i) => {
          if ((row as { duplicate?: boolean }).duplicate) pre.add(`${s}:${i}`);
        });
      }
      setExcluded(pre);
      setResult(analyzed);
    } catch {
      setError(t("importFailed"));
    } finally {
      setAnalyzing(false);
    }
  }

  function toggle(key: string) {
    setExcluded((prev) => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  const selectedCount = result
    ? IMPORT_SECTIONS.reduce(
        (sum, s) => sum + result[s].filter((_, i) => !excluded.has(`${s}:${i}`)).length,
        0,
      )
    : 0;

  function onImport() {
    if (!result) return;
    startTransition(async () => {
      const payload = Object.fromEntries(
        IMPORT_SECTIONS.map((s) => [
          s,
          result[s].filter((_, i) => !excluded.has(`${s}:${i}`)),
        ]),
      ) as unknown as ImportPayload;
      // Памятка «дозаполнить»: что из импортируемого осталось с пустыми полями
      const todo: string[] = [];
      for (const s of IMPORT_SECTIONS) {
        for (const row of payload[s]) {
          const { missing } = row as Annotated;
          if (missing?.length) {
            const ref = rowText(s, row as Record<string, unknown>).split(" · ")[0];
            todo.push(
              `${ref} — ${missing.map((f) => t(MISSING_FIELD_LABEL_KEYS[f] ?? f)).join(", ")}`,
            );
          }
        }
      }
      setFillLater(todo);
      setSummary(await importAll(payload));
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border px-4 py-3 text-center text-sm text-muted-foreground">
          <input
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []));
              reset();
            }}
          />
          {files.length === 0
            ? t("importPickFile")
            : files.length === 1
              ? files[0].name
              : `${files[0].name} +${files.length - 1}`}
        </label>
        <Button onClick={onAnalyze} disabled={!files.length || analyzing} className="w-full">
          {analyzing ? t("importAnalyzing") : t("importAnalyze")}
        </Button>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>

      {result && !summary && (
        <>
          <div className="rounded-2xl bg-card p-4 text-sm shadow-sm">
            <span className="text-muted-foreground">
              {t("importConfidence")}: {Math.round(result.confidence * 100)}%
            </span>
            {result.notes && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("importNotes")}: {result.notes}
              </p>
            )}
            {selectedCount === 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t("importNoRows")}</p>
            )}
          </div>

          {IMPORT_SECTIONS.map((s) => {
            const rows = result[s];
            if (!rows.length) return null;
            const active = rows.filter((_, i) => !excluded.has(`${s}:${i}`)).length;
            return (
              <details key={s} className="rounded-2xl bg-card p-4 shadow-sm" open>
                <summary className="cursor-pointer text-sm font-semibold">
                  <AppIcon name={SECTION_ICON[s]} className="inline size-4 -translate-y-px" />{" "}
                  {t(SECTION_TITLE_KEY[s])} ({active}/{rows.length})
                </summary>
                <ul className="mt-2">
                  {rows.map((row, i) => {
                    const key = `${s}:${i}`;
                    const off = excluded.has(key);
                    const { duplicate: dup, missing } = row as Annotated;
                    return (
                      <li
                        key={key}
                        className={`flex items-start gap-2 border-t border-border py-1.5 text-xs ${off ? "opacity-40" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={!off}
                          disabled={dup}
                          onChange={() => toggle(key)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0 break-words">
                          {dup && (
                            <span className="mr-1.5 rounded-md bg-warning/15 px-1.5 py-0.5 font-medium text-warning">
                              {t("importDuplicate")}
                            </span>
                          )}
                          {rowText(s, row as Record<string, unknown>)}
                          {!dup && missing && missing.length > 0 && (
                            <span className="ml-1.5 text-muted-foreground">
                              ✎ {t("importFillLater")}:{" "}
                              {missing
                                .map((f) => t(MISSING_FIELD_LABEL_KEYS[f] ?? f))
                                .join(", ")}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            );
          })}

          {selectedCount > 0 && (
            <Button onClick={onImport} disabled={pending} className="w-full">
              {pending
                ? t("importImporting")
                : `${t("importConfirm")} (${selectedCount})`}
            </Button>
          )}
        </>
      )}

      {summary && (
        <div className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="font-semibold text-success">{t("importDone")}</p>
          {fillLater.length > 0 && (
            <details className="rounded-xl bg-warning/10 p-2 text-xs" open>
              <summary className="cursor-pointer font-medium text-warning">
                ✎ {t("importFillLater")} ({fillLater.length})
              </summary>
              <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                {fillLater.slice(0, 30).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </details>
          )}
          {IMPORT_SECTIONS.map((s) => {
            const sec = summary[s];
            if (!sec) return null;
            return (
              <div key={s} className="border-t border-border pt-2 first:border-t-0">
                <p>
                  <AppIcon name={SECTION_ICON[s]} className="inline size-4 -translate-y-px" />{" "}
                  {t(SECTION_TITLE_KEY[s])} — {t("importInserted")}: <b>{sec.inserted}</b> ·{" "}
                  {t("importSkipped")}: {sec.skipped}
                </p>
                {sec.duplicates.length > 0 && (
                  <p className="text-xs text-warning">
                    🔁 {t("importDuplicatesSkipped")}: {sec.duplicates.join(", ")}
                  </p>
                )}
                {sec.errors.length > 0 && (
                  <details className="text-xs text-danger">
                    <summary>
                      {t("importErrors")} ({sec.errors.length})
                    </summary>
                    <ul className="mt-1 list-disc pl-4">
                      {sec.errors.slice(0, 20).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
