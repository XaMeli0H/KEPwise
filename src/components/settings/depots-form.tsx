"use client";

// Список депо компании: счётчики, создание, переименование дочерних,
// переход в депо. Головная не переименовывается отсюда (её имя — имя компании).
import { useState, useTransition } from "react";
import { createDepot, renameDepot, switchDepot } from "@/lib/actions/depots";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface DepotRow {
  id: string;
  name: string;
  isHead: boolean;
  vehicles: number;
  employees: number;
}

export function DepotsForm({ depots, activeId }: { depots: DepotRow[]; activeId: string }) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    start(async () => {
      try {
        await fn();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const counts = (d: DepotRow) =>
    t("depotCounts").replace("{vehicles}", String(d.vehicles)).replace("{employees}", String(d.employees));

  return (
    <div className="space-y-3">
      {error && <p className="rounded-2xl bg-card p-3 text-sm text-danger">{error}</p>}

      <ul className="space-y-2">
        {depots.map((d) => (
          <li key={d.id} className="rounded-2xl bg-card p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {renameId === d.id ? (
                  <Input
                    autoFocus
                    defaultValue={d.name}
                    disabled={pending}
                    className="min-h-9 text-sm"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setRenameId(null);
                      if (e.key === "Enter") {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      setRenameId(null);
                      if (name && name !== d.name) run(() => renameDepot({ id: d.id, name }));
                    }}
                  />
                ) : (
                  <p className="truncate text-sm font-semibold">
                    {d.name}
                    {d.isHead && (
                      <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                        {t("depotHead")}
                      </span>
                    )}
                    {d.id === activeId && <span className="ml-2 text-xs text-muted-foreground">✓</span>}
                  </p>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">{counts(d)}</p>
                {d.isHead && depots.length > 1 && (
                  <p className="mt-1 text-[11px] text-muted-foreground">{t("depotHeadRenameHint")}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!d.isHead && (
                  <button
                    type="button"
                    aria-label={t("depotRename")}
                    disabled={pending}
                    onClick={() => setRenameId(d.id)}
                    className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
                  >
                    <AppIcon name="pencil" className="size-4.5" />
                  </button>
                )}
                {d.id !== activeId && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => run(() => switchDepot(d.id))}
                    className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                  >
                    {t("depotSwitch")}
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t("depotCreate")}</p>
        <div className="flex items-center gap-2">
          <Input
            value={newName}
            disabled={pending}
            placeholder={t("depotName")}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newName.trim()) {
                e.preventDefault();
                run(async () => {
                  await createDepot({ name: newName });
                  setNewName("");
                });
              }
            }}
            className="min-h-10 text-sm"
          />
          <Button
            disabled={pending || !newName.trim()}
            onClick={() =>
              run(async () => {
                await createDepot({ name: newName });
                setNewName("");
              })
            }
            className="min-h-10 shrink-0 px-3"
          >
            +
          </Button>
        </div>
      </section>
    </div>
  );
}
