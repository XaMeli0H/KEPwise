"use client";

// Один скан бумажного подписного листа на всю ведомость (ответ владельца
// 28.09, п. 7). Фирма проводит инструктаж по бумажному Teilnehmerliste или
// вносит историю до KEPwise — и сканировать один лист на каждого из сорока
// человек незачем.
//
// Файл уходит НАПРЯМУЮ в бакет подписей общим загрузчиком (`uploadThenSave`):
// тело server action ограничено 2 МБ, а скан листа — 3–10 МБ. Фото сжимается
// тем же `compressImage`, PDF идёт как есть до 15 МБ. В действие уезжает
// только путь; сервер сверяет папку, размер и первые байты файла и только тогда
// отмечает всех неотмеченных «на бумаге». Запись отказала — загруженный файл
// убирается (`discardDirectUpload`, цель `briefing_sheet`).
//
// Кто расписался на листе — человек отмечает ЯВНО (DT9): раньше лист молча
// засчитывался всему неотмеченному остатку, и тот, кого на бумаге нет,
// получал подпись «на бумаге». «Отметить всех N» — одно нажатие, но осознанное.
// Закрывает ведомость с листом подпись проводившего с датой и временем (DT2).
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { attachPaperSheet } from "@/lib/actions/briefings";
import { uploadThenSave } from "@/lib/storage/direct-upload";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { DirectFileInput, useDirectFile, useUploadErrorText } from "@/components/ui/direct-upload-form";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";

export function PaperSheetUpload({
  orgId,
  briefingId,
  pending: pendingPeople,
  labels,
}: {
  orgId: string;
  briefingId: string;
  /** Неотмеченные строки ведомости — из них выбирают, кто расписался на листе. */
  pending: { id: string; name: string }[];
  labels: {
    title: string;
    /** «Лист засчитается всем неотмеченным: {n}. …» */
    hint: string;
    file: string;
    fileHint: string;
    submit: string;
    /** «Отмечено на бумаге: {n}» */
    done: string;
    /** «Кто расписался на листе» */
    pick: string;
    /** «Отметить всех ({n})» */
    all: string;
    /** «Отметь, кто расписался на листе.» */
    pickRequired: string;
  };
}) {
  const { t } = useI18n();
  const router = useRouter();
  const picker = useDirectFile("image_or_pdf", `sheet-${briefingId}`);
  const errorText = useUploadErrorText();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const pendingCount = pendingPeople.length;
  const locked = useRef(false);
  // Свёрнуто по умолчанию (29.09): раскрытая форма повторяла список участников
  // ниже вторым списком тех же имён. Лист со сканом — не каждый раз, а по случаю.
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-card p-4 text-left hover:bg-muted"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{labels.title}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{labels.hint.replace("{n}", String(pendingCount))}</span>
        </span>
        <span aria-hidden className="shrink-0 text-muted-foreground">▾</span>
      </button>
    );
  }

  return (
    <form
      className="space-y-2 rounded-2xl border border-dashed border-border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked.current) return;
        // Файл берём и из самого поля: выбранный до гидратации в состояние не
        // попал (useDirectFile), и кнопка по `hasFile` осталась бы мёртвой.
        const file = picker.file();
        if (!file) {
          setError(labels.file);
          return;
        }
        if (chosen.length === 0) {
          setError(labels.pickRequired);
          return;
        }
        const participantIds = [...chosen];
        locked.current = true;
        setError(null);
        setMessage(null);
        setUploading(true);
        startTransition(async () => {
          try {
            const result = await uploadThenSave({
              file,
              folder: `${orgId}/briefing/${briefingId}/sheet/`,
              accept: "image_or_pdf",
              bucket: STORAGE_BUCKETS.signatures,
              target: "briefing_sheet",
              entityId: briefingId,
              onUploaded: () => setUploading(false),
              save: async (uploaded) => {
                if (!uploaded) throw new Error("upload_failed");
                return attachPaperSheet({ briefingId, path: uploaded.path, participantIds });
              },
            });
            picker.clear();
            setChosen([]);
            setMessage(labels.done.replace("{n}", String(result.marked)));
            router.refresh();
          } catch (e) {
            setError(errorText(e));
          } finally {
            setUploading(false);
            locked.current = false;
          }
        });
      }}
    >
      <p className="text-sm font-semibold">{labels.title}</p>
      <p className="text-xs text-muted-foreground">{labels.hint.replace("{n}", String(pendingCount))}</p>
      <DirectFileInput id={`sheet-${briefingId}`} label={labels.file} hint={labels.fileHint} required picker={picker} />
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{labels.pick}</legend>
        <button
          type="button"
          onClick={() => setChosen(pendingPeople.map((p) => p.id))}
          className="min-h-11 rounded-xl border border-border px-3 text-sm"
        >
          {labels.all.replace("{n}", String(pendingCount))}
        </button>
        <ul className="divide-y divide-border">
          {pendingPeople.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-[var(--accent)]"
                  checked={chosen.includes(p.id)}
                  onChange={(e) =>
                    setChosen((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                  }
                />
                <span className="min-w-0 truncate">{p.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {message && <p className="text-sm text-success">{message}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending} disabled={pending}>
          {uploading ? t("docFileUploading") : labels.submit}
        </Button>
      </div>
    </form>
  );
}
