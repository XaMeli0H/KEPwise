"use client";

// Geschäftsführer компании (209, ma_directors): для каждого — Führungszeugnis
// (BNetzA), Steuerbescheinigung законного представителя, Mitgliedsbescheinigung
// кассы. GF бывает без трудового договора, поэтому это отдельный список, а не
// сотрудники. Ушёл — «по» (история документов остаётся), удалить — только
// заведённого по ошибке, без документов.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { deleteMaDirector, saveMaDirector } from "@/lib/actions/marktzugang";

type Director = { id: string; full_name: string; since: string | null; until: string | null; fz_ordered_on: string | null };

export function MaDirectorsEditor({ directors, canEdit }: { directors: Director[]; canEdit: boolean }) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        setEditing(null);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e) ?? "error"));
      }
    });
  }

  function form(d: Director | null) {
    return (
      <form
        className="grid grid-cols-2 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(() =>
            saveMaDirector({
              id: d?.id ?? null,
              full_name: String(fd.get("full_name") ?? ""),
              since: String(fd.get("since") ?? "") || null,
              until: String(fd.get("until") ?? "") || null,
              fz_ordered_on: d?.fz_ordered_on ?? null,
            }),
          );
        }}
      >
        <div className="col-span-2">
          <Label htmlFor={`gf-name-${d?.id ?? "new"}`}>{t("maDirectorName")}</Label>
          <Input id={`gf-name-${d?.id ?? "new"}`} name="full_name" required minLength={2} defaultValue={d?.full_name ?? ""} />
        </div>
        <div>
          <Label htmlFor={`gf-since-${d?.id ?? "new"}`}>{t("maDirectorSince")}</Label>
          <Input id={`gf-since-${d?.id ?? "new"}`} name="since" type="date" defaultValue={d?.since ?? ""} />
        </div>
        <div>
          <Label htmlFor={`gf-until-${d?.id ?? "new"}`}>{t("maDirectorUntil")}</Label>
          <Input id={`gf-until-${d?.id ?? "new"}`} name="until" type="date" defaultValue={d?.until ?? ""} />
        </div>
        <div className="col-span-2 flex gap-2">
          <Button type="submit" variant="secondary" loading={pending}>
            {d ? t("save") : t("maDirectorAdd")}
          </Button>
          {d && (
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
              {t("cancel")}
            </Button>
          )}
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      {directors.length === 0 && <p className="text-sm text-muted-foreground">{t("maDirectorsEmpty")}</p>}
      <ul className="divide-y divide-border">
        {directors.map((d) => (
          <li key={d.id} className="py-2">
            {editing === d.id ? (
              form(d)
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{d.full_name}</p>
                  <p className="text-xs text-muted-foreground">
                    {d.since ? `${t("maDirectorSince")} ${formatDate(d.since, null, locale)}` : ""}
                    {d.until ? ` · ${t("maDirectorUntil")} ${formatDate(d.until, null, locale)}` : ""}
                  </p>
                </div>
                {canEdit && (
                  <span className="flex shrink-0 gap-3 text-xs">
                    <button type="button" className="text-accent hover:underline" onClick={() => setEditing(d.id)}>
                      {t("edit")}
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-danger"
                      onClick={async () => {
                        if (!(await confirm(t("maDirectorDeleteConfirm"), t("delete")))) return;
                        run(() => deleteMaDirector({ id: d.id }));
                      }}
                    >
                      {t("delete")}
                    </button>
                  </span>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {canEdit && editing === null && <div className="border-t border-border pt-3">{form(null)}</div>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
