"use client";

// Список локаций компании: счётчики, создание, переименование (у основной —
// своё имя локации, 133; имя фирмы остаётся в настройках компании), переход.
import { useState, useTransition } from "react";
import { createDepot, renameDepot, setDepotFederalState, setDepotGemeinde, switchDepot } from "@/lib/actions/depots";
import { FEDERAL_STATE_LABEL_KEY } from "@/lib/scheduling/holidays";
import { FEDERAL_STATES } from "@/types/database";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { depotLabel } from "@/lib/auth/active-org";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface DepotRow {
  id: string;
  name: string;
  isHead: boolean;
  /** Своя земля (148); null у депо — земля компании. */
  federal_state: string | null;
  /** Община площадки (210) — для справки Gemeindesteueramt (Marktzugang). */
  gemeinde: string;
  /** null — права видеть машины/людей нет: «—», а не ложный ноль. */
  vehicles: number | null;
  employees: number | null;
}

export function DepotsForm({
  depots,
  activeId,
  canEdit = true,
}: {
  depots: DepotRow[];
  activeId: string;
  /** Право «Локации: изменять» (B3): без него — список и переход, без правки. */
  canEdit?: boolean;
}) {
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
    t("depotCounts").replace("{vehicles}", d.vehicles == null ? "—" : String(d.vehicles)).replace("{employees}", d.employees == null ? "—" : String(d.employees));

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
                    // У основной поле показывает своё имя (сырое): пусто =
                    // «Основная» подсказкой, и стереть имя — вернуть умолчание.
                    defaultValue={d.name}
                    placeholder={d.isHead ? t("depotHead") : t("depotName")}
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
                      // Пустое имя у основной — тоже изменение (возврат к «Основная»).
                      if (name !== d.name && (name || d.isHead)) run(() => renameDepot({ id: d.id, name }));
                    }}
                  />
                ) : (
                  <p className="truncate text-sm font-semibold">
                    {depotLabel(d, t("depotHead"))}
                    {d.isHead && d.name && (
                      <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                        {t("depotHead")}
                      </span>
                    )}
                    {d.id === activeId && <span className="ml-2 text-xs text-muted-foreground">✓</span>}
                  </p>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">{counts(d)}</p>
                {/* Земля (148): праздники земли не списываются из отпуска. У депо
                    пустой выбор = земля компании, у основной — «не задана». */}
                <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0">{t("federalState")}</span>
                  <select
                    aria-label={t("federalState")}
                    value={d.federal_state ?? ""}
                    disabled={pending || !canEdit}
                    onChange={(e) => run(() => setDepotFederalState({ id: d.id, state: e.target.value || null }))}
                    className="min-h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-xs text-foreground"
                  >
                    <option value="">{d.isHead ? t("federalStateNone") : t("federalStateInherit")}</option>
                    {FEDERAL_STATES.map((s) => (
                      <option key={s} value={s}>{t(FEDERAL_STATE_LABEL_KEY[s])}</option>
                    ))}
                  </select>
                </label>
                <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0">{t("depotGemeinde")}</span>
                  <input
                    aria-label={t("depotGemeinde")}
                    defaultValue={d.gemeinde}
                    disabled={pending || !canEdit}
                    maxLength={120}
                    placeholder={t("depotGemeindePlaceholder")}
                    onBlur={(e) => {
                      const value = e.target.value.trim();
                      if (value !== d.gemeinde) run(() => setDepotGemeinde({ id: d.id, gemeinde: value }));
                    }}
                    className="min-h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-base text-foreground sm:text-xs"
                  />
                </label>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {canEdit && (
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

      {canEdit && (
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
      )}
    </div>
  );
}
