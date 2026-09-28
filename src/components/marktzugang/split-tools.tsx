"use client";

// Исправление разрезки ИИ (этап 3, прогулка п. 2): исходник пакета удалён, и
// ошибку «две справки в одном документе» / «одна справка в двух» исправляют
// здесь — по собственному PDF документа.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { mergeMaDocuments, splitMaDocument } from "@/lib/actions/marktzugang";

export function MaSplitTools({
  id,
  pages,
  siblings,
}: {
  id: string;
  /** Страниц в файле документа; одностраничный (и фото) делить нечего. */
  pages: number;
  siblings: { id: string; label: string }[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [at, setAt] = useState("");
  const [withId, setWithId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();

  function run(fn: () => Promise<unknown>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e) ?? "error"));
      }
    });
  }

  return (
    <div className="space-y-3">
      {pages > 1 && (
      <form
        className="flex items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!(await confirm(t("maSplitConfirm"), t("maSplitAction")))) return;
          run(() => splitMaDocument({ id, atPage: Number(at) }));
        }}
      >
        <div className="flex-1">
          <Label htmlFor={`split-${id}`}>{t("maSplitAt")}</Label>
          <Input id={`split-${id}`} type="number" inputMode="numeric" min={2} max={pages} value={at} onChange={(e) => setAt(e.target.value)} required />
        </div>
        <Button type="submit" variant="secondary" loading={pending}>
          {t("maSplitAction")}
        </Button>
      </form>
      )}
      {siblings.length > 0 && (
        <form
          className="flex items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!withId || !(await confirm(t("maMergeConfirm"), t("maMergeAction")))) return;
            run(() => mergeMaDocuments({ id, withId }));
          }}
        >
          <div className="min-w-0 flex-1">
            <Label htmlFor={`merge-${id}`}>{t("maMergeWith")}</Label>
            <Select id={`merge-${id}`} value={withId} onChange={(e) => setWithId(e.target.value)} required>
              <option value="">—</option>
              {siblings.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" variant="secondary" loading={pending}>
            {t("maMergeAction")}
          </Button>
        </form>
      )}
      <p className="text-[11px] text-muted-foreground">{t("maSplitHint")}</p>
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
