// Список мест с действиями (спек 5.1). У каждого действия — обратный путь:
// «В архив» ↔ «Вернуть из архива»; заведённое по ошибке — «Удалить», пока на
// место никто не ссылается. Отказ базы объясняется словами (invErrPlace…).
"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { archivePlace, createPlace, deletePlace, renamePlace, unarchivePlace } from "@/lib/actions/inventory";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import type { PlaceView } from "@/lib/inventory/query";

export function PlacesManager({ places, canEdit }: { places: PlaceView[]; canEdit: boolean }) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  const active = places.filter((p) => !p.archived_at);
  const archived = places.filter((p) => p.archived_at);

  const run = (id: string, fn: () => Promise<unknown>, after?: () => void) => {
    setError(null);
    start(async () => {
      try {
        await fn();
        after?.();
        router.refresh();
      } catch (e) {
        setError({ id, text: tError(errorCode(e)) });
      }
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const small = "min-h-9 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted disabled:opacity-50";

  const row = (p: PlaceView) => (
    <li key={p.id} className="px-4 py-3">
      {editing === p.id ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(p.id, () => renamePlace(p.id, draft), () => setEditing(null));
          }}
          className="flex gap-2"
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} className={field} autoFocus />
          <button
            type="submit"
            disabled={pending}
            className="min-h-11 shrink-0 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("save")}
          </button>
          <button type="button" onClick={() => setEditing(null)} className="min-h-11 shrink-0 px-2 text-sm text-muted-foreground">
            {t("cancel")}
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <Link prefetch={false} href={`/inventory?place=${p.id}`} className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{p.name}</span>
            <span className="block text-xs text-muted-foreground">
              {tf("invPlaceItems", { n: String(p.activeItems) })}
              {p.totalItems > p.activeItems && ` · ${tf("invPlaceDisposedItems", { n: String(p.totalItems - p.activeItems) })}`}
            </span>
          </Link>
          {canEdit && !p.archived_at && (
            <>
              <button
                type="button"
                className={small}
                disabled={pending}
                onClick={() => {
                  setEditing(p.id);
                  setDraft(p.name);
                  setError(null);
                }}
              >
                {t("invRename")}
              </button>
              {p.activeItems === 0 && (
                <button type="button" className={small} disabled={pending} onClick={() => run(p.id, () => archivePlace(p.id))}>
                  {t("invArchive")}
                </button>
              )}
            </>
          )}
          {canEdit && p.archived_at && (
            <button type="button" className={small} disabled={pending} onClick={() => run(p.id, () => unarchivePlace(p.id))}>
              {t("invUnarchive")}
            </button>
          )}
          {canEdit && p.totalItems === 0 && (
            <button
              type="button"
              className={`${small} text-danger`}
              disabled={pending}
              onClick={async () => {
                if (!(await confirm(tf("invPlaceDeleteConfirm", { name: p.name }), t("delete")))) return;
                run(p.id, () => deletePlace(p.id));
              }}
            >
              {t("delete")}
            </button>
          )}
        </div>
      )}
      {error?.id === p.id && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {error.text}
        </p>
      )}
    </li>
  );

  return (
    <div className="space-y-3">
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            run("new", () => createPlace({ kind: "room", name }), () => setName(""));
          }}
          className="space-y-1 rounded-2xl bg-card p-4 shadow-sm"
        >
          <label htmlFor="inv-new-place" className="text-sm font-medium">
            {t("invNewPlace")}
          </label>
          <div className="flex gap-2">
            <input
              id="inv-new-place"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder={t("invNewPlacePlaceholder")}
              className={field}
            />
            <button
              type="submit"
              disabled={pending || !name.trim()}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {pending && <Spinner />}
              {t("invAddPlace")}
            </button>
          </div>
          {error?.id === "new" && (
            <p role="alert" className="text-xs text-danger">
              {error.text}
            </p>
          )}
        </form>
      )}

      {active.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
          {t(canEdit ? "invNoPlacesEdit" : "invNoPlacesView")}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-card shadow-sm">{active.map(row)}</ul>
      )}
      {canEdit && active.some((p) => p.activeItems > 0) && (
        <p className="px-1 text-xs text-muted-foreground">{t("invArchiveOnlyEmpty")}</p>
      )}

      {archived.length > 0 && (
        <>
          <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t("invArchivedPlaces")}
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-card opacity-80 shadow-sm">
            {archived.map(row)}
          </ul>
        </>
      )}
      {dialog}
    </div>
  );
}
