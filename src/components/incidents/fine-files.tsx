// Файлы штрафа: сам Bußgeldbescheid, Anhörungsbogen, ответ органа. Несколько на
// один штраф — переписка с органом идёт письмами, и каждое письмо остаётся.
//
// Серверный компонент: ссылки на файлы приватные и подписываются на сервере, а
// в браузер уезжает только готовый адрес с коротким сроком жизни.
import { addFineFile, deleteFineFile } from "@/lib/actions/fines";
import { Input, Label } from "@/components/ui/input";
import { DirectUploadForm } from "@/components/ui/direct-upload-form";
import { t, type Locale } from "@/lib/i18n/messages";
import type { FineFile } from "@/types/database";

export function FineFiles({
  orgId,
  fineId,
  files,
  urls,
  locale,
  canEdit,
}: {
  /** Организация — первый сегмент папки файла в бакете (прямая загрузка). */
  orgId: string;
  fineId: string;
  files: Pick<FineFile, "id" | "file_path" | "title">[];
  urls: Map<string, string>;
  locale: Locale;
  canEdit: boolean;
}) {
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "insFiles")}</p>

      {files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "filesNone")}</p>
      ) : (
        <ul className="space-y-1.5">
          {files.map((f) => {
            const url = urls.get(f.file_path);
            const name = f.title || f.file_path.split("/").pop() || "—";
            return (
              <li
                key={f.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border p-2 text-sm"
              >
                {url ? (
                  // Имя — только заголовок: путь хранилища с префиксом и «_» именем не бывает;
                  // расширение потом ставит тип файла.
                  <a href={url} target="_blank" rel="noopener" data-file-name={f.title || undefined} className="min-w-0 truncate">
                    📎 {name}
                  </a>
                ) : (
                  <span className="min-w-0 truncate text-muted-foreground">📎 {name}</span>
                )}
                {canEdit && (
                  <form
                    action={async () => {
                      "use server";
                      await deleteFineFile(f.id, fineId);
                    }}
                  >
                    <button type="submit" className="text-xs text-muted-foreground hover:text-danger">
                      ✕
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        // Файл браузер кладёт в бакет сам, действию уходит только путь: у server
        // action лимит тела 2 МБ, а снимок письма с телефона тяжелее.
        <DirectUploadForm
          action={async (formData: FormData) => {
            "use server";
            await addFineFile(fineId, formData);
          }}
          folder={`${orgId}/incidents/fines/${fineId}/`}
          target="fine_file"
          entityId={fineId}
          fileId="fine_file"
          fileLabel={t(locale, "insFileAdd")}
          fileHint={t(locale, "docScanHint")}
          fileRequired
          submitLabel={t(locale, "save")}
          submitVariant="secondary"
          className="mt-4 space-y-2 border-t border-border pt-4"
        >
          <div>
            <Label htmlFor="fine_file_title">{t(locale, "insFileTitle")}</Label>
            <Input id="fine_file_title" name="title" />
          </div>
        </DirectUploadForm>
      )}
    </section>
  );
}
