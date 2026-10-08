// Места фирмы деревом (спек 2026-10-08 § 4). Несколько локаций: видимые места-локации с
// комнатами внутри («Добавить комнату» у каждой), ниже общие места фирмы («Добавить общее
// место»). Одна локация: уровня локации на экране нет — плоский список, «Добавить место»
// заводит комнату головной локации. Место-локацию не переименовать, не убрать в архив, не
// удалить и не переложить — её название идёт от локации.
//
// У каждого действия — обратный путь: «В архив» ↔ «Вернуть из архива»; заведённое по
// ошибке — «Удалить», пока на место никто не ссылается; «Изменить, где место» — тем же
// диалогом обратно. Отказ базы объясняется словами (invErr…).
"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { archivePlace, createPlace, deletePlace, renamePlace, unarchivePlace } from "@/lib/actions/inventory";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { RelocatePlaceDialog } from "@/components/inventory/relocate-place-dialog";
import type { LocationPlace, PlaceTree } from "@/lib/inventory/query";
import type { PlaceNode } from "@/lib/inventory/place-tree";

export type PlaceCountsRecord = Record<string, { active: number; total: number }>;

const ZERO = { active: 0, total: 0 };

/** Дерево без архивных мест (и всего под ними). */
function withoutArchived(nodes: PlaceNode[]): PlaceNode[] {
  return nodes.filter((n) => !n.archived_at).map((n) => ({ ...n, children: withoutArchived(n.children) }));
}

/** Архивные места плоским списком. */
function archivedOf(nodes: PlaceNode[]): PlaceNode[] {
  return nodes.flatMap((n) => [...(n.archived_at ? [n] : []), ...archivedOf(n.children)]);
}

export function PlacesManager({
  tree,
  counts,
  locationPlaces,
  canEdit,
}: {
  tree: PlaceTree;
  counts: PlaceCountsRecord;
  locationPlaces: LocationPlace[];
  canEdit: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  // Какая форма «новое место» открыта: id места-локации, "shared" (общее) или "flat" (одна локация).
  const [adding, setAdding] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [relocating, setRelocating] = useState<PlaceNode | null>(null);

  const active = withoutArchived(tree.roots);
  const archived = archivedOf(tree.roots).filter((n) => n.kind !== "location");
  const count = (id: string) => counts[id] ?? ZERO;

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

  /** Форма «новое место»: комната места-локации, общее место или (одна локация) просто место. */
  const addForm = (key: string, submit: () => Promise<unknown>, addLabel: string) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!newName.trim()) return;
        run(`add:${key}`, submit, () => {
          setNewName("");
          setAdding(null);
        });
      }}
      className="space-y-1 px-4 py-3"
    >
      <div className="flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          maxLength={80}
          placeholder={t("invNewPlacePlaceholder")}
          aria-label={addLabel}
          className={field}
          autoFocus
        />
        <button
          type="submit"
          disabled={pending || !newName.trim()}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("invAddPlace")}
        </button>
        <button
          type="button"
          onClick={() => {
            setAdding(null);
            setNewName("");
            setError(null);
          }}
          className="min-h-11 shrink-0 px-2 text-sm text-muted-foreground"
        >
          {t("cancel")}
        </button>
      </div>
      {error?.id === `add:${key}` && (
        <p role="alert" className="text-xs text-danger">
          {error.text}
        </p>
      )}
    </form>
  );

  const addButton = (key: string, label: string) => (
    <button
      type="button"
      className={`${small} inline-flex items-center gap-1 text-accent`}
      disabled={pending}
      onClick={() => {
        setAdding(key);
        setNewName("");
        setError(null);
      }}
    >
      <AppIcon name="plus" className="size-3.5" />
      {label}
    </button>
  );

  /** Комната или общее место: имя, счётчики и все действия. `full` — подпись целиком (архив). */
  const row = (p: PlaceNode, full = false) => {
    const c = count(p.id);
    const name = full ? p.fullLabel : p.label;
    return (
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
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link prefetch={false} href={`/inventory?place=${p.id}`} className="min-w-0 flex-1 basis-40">
              <span className="block truncate text-sm font-medium">{name}</span>
              <span className="block text-xs text-muted-foreground">
                {tf("invPlaceItems", { n: String(c.active) })}
                {c.total > c.active && ` · ${tf("invPlaceDisposedItems", { n: String(c.total - c.active) })}`}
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
                    setDraft(p.label);
                    setError(null);
                  }}
                >
                  {t("invRename")}
                </button>
                <button
                  type="button"
                  className={small}
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setRelocating(p);
                  }}
                >
                  {t("invPlaceRelocate")}
                </button>
                {c.active === 0 && (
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
            {canEdit && c.total === 0 && (
              <button
                type="button"
                className={`${small} text-danger`}
                disabled={pending}
                onClick={async () => {
                  if (!(await confirm(tf("invPlaceDeleteConfirm", { name: p.label }), t("delete")))) return;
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
  };

  /** Место-локация: только ссылка на реестр с фильтром (он включает и комнаты); действий нет. */
  const locationRow = (p: PlaceNode) => (
    <li key={p.id} className="flex items-center gap-2 px-4 py-3">
      <AppIcon name="map" className="size-4 shrink-0 text-muted-foreground" />
      <Link prefetch={false} href={`/inventory?place=${p.id}`} className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{p.label}</span>
        <span className="block text-xs text-muted-foreground">{tf("invPlaceItems", { n: String(count(p.id).active) })}</span>
      </Link>
    </li>
  );

  const card = "divide-y divide-border overflow-hidden rounded-2xl bg-card shadow-sm";

  // ── Несколько локаций: локации с комнатами, ниже общие места ────────────────────────
  const locations = active.filter((n) => n.kind === "location");
  const shared = active.filter((n) => n.kind === "shared");

  const multi = (
    <>
      {locations.map((loc) => {
        const rooms = loc.children;
        const itemsHere = count(loc.id).active + rooms.reduce((sum, r) => sum + count(r.id).active, 0);
        return (
          <section key={loc.id} className={card} aria-label={loc.label}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-muted/40 px-4 py-3">
              <AppIcon name="map" className="size-4 shrink-0 text-muted-foreground" />
              <Link prefetch={false} href={`/inventory?place=${loc.id}`} className="min-w-0 flex-1 basis-32">
                <span className="block truncate text-sm font-semibold">{loc.label}</span>
                <span className="block text-xs text-muted-foreground">{tf("invPlaceItems", { n: String(itemsHere) })}</span>
              </Link>
              {canEdit && addButton(loc.id, t("invPlaceAddRoom"))}
            </div>
            {adding === loc.id &&
              addForm(loc.id, () => createPlace({ kind: "room", parentPlaceId: loc.id, name: newName }), t("invPlaceAddRoom"))}
            {rooms.length === 0 && adding !== loc.id ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">{t("invPlaceNoRoomsYet")}</p>
            ) : (
              rooms.map((r) => row(r))
            )}
          </section>
        );
      })}

      {(canEdit || shared.length > 0) && (
      <section className={card} aria-label={t("invPlaceSharedHeading")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-muted/40 px-4 py-3">
          <div className="min-w-0 flex-1 basis-32">
            <span className="block truncate text-sm font-semibold">{t("invPlaceSharedHeading")}</span>
            <span className="block text-xs text-muted-foreground">{t("invPlaceSharedHint")}</span>
          </div>
          {canEdit && addButton("shared", t("invPlaceAddShared"))}
        </div>
        {adding === "shared" && addForm("shared", () => createPlace({ kind: "shared", name: newName }), t("invPlaceAddShared"))}
        {shared.map((s) => row(s))}
      </section>
      )}
    </>
  );

  // ── Одна локация: плоский список, «Добавить место» — комната головной локации ───────
  const headLocation = locationPlaces[0] ?? null;
  const single = (
    <>
      {canEdit && headLocation && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            run("new", () => createPlace({ kind: "room", parentPlaceId: headLocation.placeId, name: newName }), () =>
              setNewName(""),
            );
          }}
          className="space-y-1 rounded-2xl bg-card p-4 shadow-sm"
        >
          <label htmlFor="inv-new-place" className="text-sm font-medium">
            {t("invNewPlace")}
          </label>
          <div className="flex gap-2">
            <input
              id="inv-new-place"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={80}
              placeholder={t("invNewPlacePlaceholder")}
              className={field}
            />
            <button
              type="submit"
              disabled={pending || !newName.trim()}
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
        <ul className={card}>{active.map((n) => (n.kind === "location" ? locationRow(n) : row(n)))}</ul>
      )}
    </>
  );

  const hasActiveItems = [...active, ...active.flatMap((n) => n.children)].some((n) => count(n.id).active > 0);

  return (
    <div className="space-y-3">
      {tree.multiLocation ? (
        locations.length === 0 && shared.length === 0 && !canEdit ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">{t("invNoPlacesView")}</p>
        ) : (
          multi
        )
      ) : (
        single
      )}
      {canEdit && hasActiveItems && <p className="px-1 text-xs text-muted-foreground">{t("invArchiveOnlyEmpty")}</p>}

      {archived.length > 0 && (
        <>
          <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {t("invArchivedPlaces")}
          </p>
          <ul className={`${card} opacity-80`}>{archived.map((n) => row(n, true))}</ul>
        </>
      )}
      {relocating && relocating.kind !== "location" && (
        <RelocatePlaceDialog
          place={{
            id: relocating.id,
            label: relocating.fullLabel,
            kind: relocating.kind,
            locationOrgId: relocating.location_org_id,
          }}
          locations={locationPlaces.map((l) => ({ orgId: l.orgId, label: l.label }))}
          onClose={() => setRelocating(null)}
          onDone={() => {
            setRelocating(null);
            router.refresh();
          }}
        />
      )}
      {dialog}
    </div>
  );
}
