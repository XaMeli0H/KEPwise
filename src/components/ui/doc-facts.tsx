// Раскрытый документ (сотрудника или машины): сначала факты и кнопка «Открыть
// документ», правка — отдельно за карандашом. Решение 12.09: заполненный
// документ чаще смотрят, чем правят, а раньше раскрытие сразу показывало форму.
//
// Серверный компонент без состояния: правка живёт во вложенном <details>, так
// что и без JS всё работает.
import type { ReactNode } from "react";
import { AppIcon } from "@/components/ui/app-icon";

export interface DocFactRow {
  label: string;
  value: ReactNode;
}

export function DocFacts({
  rows,
  fileUrl,
  fileName,
  openLabel,
  noFileLabel,
  editLabel,
  edit,
}: {
  rows: DocFactRow[];
  fileUrl?: string | null;
  /** Имя файла для просмотра/скачивания на телефоне (`data-file-name` читает NativeLinks). */
  fileName?: string;
  openLabel: string;
  noFileLabel: string;
  editLabel: string;
  /** Форма правки и удаление; нет — раздел только для чтения. */
  edit?: ReactNode;
}) {
  return (
    <div className="space-y-3 border-t border-border p-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows
          .filter((r) => r.value !== null && r.value !== undefined && r.value !== "")
          .map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-xs text-muted-foreground">{r.label}</dt>
              <dd className="min-w-0 break-words">{r.value}</dd>
            </div>
          ))}
      </dl>

      {fileUrl ? (
        <a
          href={fileUrl}
          target="_blank"
          rel="noopener"
          data-file-name={fileName}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
        >
          <AppIcon name="file" className="size-4.5" />
          {openLabel}
        </a>
      ) : (
        <p className="text-xs text-muted-foreground">{noFileLabel}</p>
      )}

      {edit && (
        <details className="group/edit rounded-xl border border-dashed border-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <AppIcon name="pencil" className="size-4" />
            {editLabel}
          </summary>
          <div className="border-t border-dashed border-border p-3">{edit}</div>
        </details>
      )}
    </div>
  );
}
