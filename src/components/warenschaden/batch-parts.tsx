"use client";

// Общие кусочки карточек пачки «Из файлов»: классы полей и строка файла с источником и отказом.
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { fileErrorKey, readSourceKey, type FileRead } from "@/lib/warenschaden/batch";
import { WARENSCHADEN_FILE_KINDS } from "@/lib/warenschaden/status";
import type { WarenschadenFileKind } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";

export const field = "min-h-11 w-full min-w-0 rounded-xl border bg-card px-3 text-sm text-foreground";
export const label = "block min-w-0 space-y-1 text-xs text-muted-foreground";
export const primaryBtn =
  "min-h-11 basis-full rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50 sm:basis-0 sm:flex-1";
export const secondaryBtn = "min-h-11 flex-1 rounded-full border border-border px-4 text-sm disabled:opacity-50 sm:flex-none";

/** Строка файла: имя, откуда поля, отказ распознавания — по коду маршрута. */
export function FileLine({ read, children }: { read: FileRead; children?: ReactNode }) {
  const { t } = useI18n();
  const errKey = fileErrorKey(read.error);
  const tone = read.source === "text" ? "text-success" : "text-warning";
  return (
    <li className="space-y-1 text-xs">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2">
        <AppIcon name="file" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 break-all">{read.fileName}</span>
        <span className={`font-medium ${tone}`}>{t(readSourceKey(read.source))}</span>
      </p>
      {errKey && <p className="text-danger">{t(errKey)}</p>}
      {children}
    </li>
  );
}

/** Выбор типа бумаги. */
export function FileKindSelect({
  value,
  disabled,
  onChange,
}: {
  value: WarenschadenFileKind;
  disabled?: boolean;
  onChange: (k: WarenschadenFileKind) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      value={value}
      aria-label={t("uhbFileKind")}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as WarenschadenFileKind)}
      className={`${field} border-border`}
    >
      {WARENSCHADEN_FILE_KINDS.map((k) => (
        <option key={k} value={k}>
          {t(`uhbFile_${k}`)}
        </option>
      ))}
    </select>
  );
}
