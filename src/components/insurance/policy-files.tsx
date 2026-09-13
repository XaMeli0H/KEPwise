// Файлы полиса: сам полис, условия, счёт, подтверждение для заказчика.
// Подтверждение Verkehrshaftung водитель по закону обязан возить с собой —
// поэтому важно, чтобы его можно было открыть с телефона за два нажатия.
import { addInsuranceFile, deleteInsuranceFile } from "@/lib/actions/insurance";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { InsuranceFile } from "@/types/database";

export function PolicyFiles({
  policyId,
  files,
  urls,
  locale,
  canEdit,
  canDelete,
}: {
  policyId: string;
  files: InsuranceFile[];
  urls: Map<string, string>;
  locale: Locale;
  canEdit: boolean;
  /** Удаление скана — право администратора: это доказательный документ (101). */
  canDelete: boolean;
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
                  <a href={url} target="_blank" rel="noopener" className="min-w-0 truncate">
                    📎 {name}
                  </a>
                ) : (
                  <span className="min-w-0 truncate text-muted-foreground">📎 {name}</span>
                )}
                {canDelete && (
                  <form
                    action={async () => {
                      "use server";
                      await deleteInsuranceFile(f.id, policyId);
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
        <form
          action={async (formData: FormData) => {
            "use server";
            await addInsuranceFile(policyId, formData);
          }}
          className="mt-4 space-y-2 border-t border-border pt-4"
        >
          <div>
            <Label htmlFor="file_title">{t(locale, "insFileTitle")}</Label>
            <Input id="file_title" name="title" placeholder={t(locale, "insFileTitlePlaceholder")} />
          </div>
          <div>
            <Label htmlFor="policy_file">{t(locale, "insFileAdd")}</Label>
            <input
              id="policy_file"
              name="file"
              type="file"
              accept="image/*,application/pdf"
              required
              className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
          </div>
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
