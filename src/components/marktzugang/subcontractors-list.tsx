"use client";

// Субподрядчики компании: правка (данные идут в Eigenerklärung PQ-KEP), архив с
// подтверждением и возврат из архива — убранного по ошибке не теряем (QA 29.09).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import {
  addMaSubcontractor,
  archiveMaSubcontractor,
  restoreMaSubcontractor,
  updateMaSubcontractor,
} from "@/lib/actions/marktzugang";
import type { MaSubcontractor } from "@/types/database";

type Values = { name: string; address: string; drivers_count: string; pq_reg_nr: string };

function toValues(s: MaSubcontractor | null): Values {
  return {
    name: s?.name ?? "",
    address: s?.address ?? "",
    drivers_count: s?.drivers_count != null ? String(s.drivers_count) : "",
    pq_reg_nr: s?.pq_reg_nr ?? "",
  };
}

export function MaSubcontractorsList({ items, canEdit }: { items: MaSubcontractor[]; canEdit: boolean }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const active = items.filter((s) => !s.archived_at);
  const archived = items.filter((s) => s.archived_at);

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

  function form(s: MaSubcontractor | null) {
    const v = toValues(s);
    const id = s?.id ?? "new";
    return (
      <form
        className="grid grid-cols-2 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const input = {
            name: String(fd.get("name") ?? ""),
            address: String(fd.get("address") ?? ""),
            drivers_count: String(fd.get("drivers_count") ?? ""),
            pq_reg_nr: String(fd.get("pq_reg_nr") ?? ""),
          };
          const form = e.currentTarget;
          run(async () => {
            if (s) await updateMaSubcontractor({ id: s.id, ...input });
            else {
              await addMaSubcontractor(input);
              form.reset();
            }
          });
        }}
      >
        <div>
          <Label htmlFor={`sub-name-${id}`}>{t("maSubName")}</Label>
          <Input id={`sub-name-${id}`} name="name" required defaultValue={v.name} />
        </div>
        <div>
          <Label htmlFor={`sub-address-${id}`}>{t("maSubAddress")}</Label>
          <Input id={`sub-address-${id}`} name="address" defaultValue={v.address} />
        </div>
        <div>
          <Label htmlFor={`sub-drivers-${id}`}>{t("maSubDrivers")}</Label>
          <Input
            id={`sub-drivers-${id}`}
            name="drivers_count"
            type="number"
            inputMode="numeric"
            min={0}
            max={10000}
            defaultValue={v.drivers_count}
          />
        </div>
        <div>
          <Label htmlFor={`sub-pq-${id}`}>{t("maPqRegNr")}</Label>
          <Input id={`sub-pq-${id}`} name="pq_reg_nr" placeholder="KEP010.12345" defaultValue={v.pq_reg_nr} />
        </div>
        <div className="col-span-2 flex gap-2">
          <Button type="submit" variant="secondary" loading={pending} className={s ? "" : "w-full"}>
            {s ? t("save") : t("maAddSubcontractor")}
          </Button>
          {s && (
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
      {active.length === 0 && <p className="text-sm text-muted-foreground">{t("maNoSubcontractors")}</p>}
      {active.map((s) => (
        <div key={s.id} className="rounded-xl border border-border p-3">
          {editing === s.id ? (
            form(s)
          ) : (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{s.name}</p>
                {s.address && <p className="truncate text-xs text-muted-foreground">{s.address}</p>}
                <p className="text-xs text-muted-foreground">
                  {[
                    s.drivers_count != null ? `${t("maSubDrivers")}: ${s.drivers_count}` : null,
                    s.pq_reg_nr ? `PQ-KEP ${s.pq_reg_nr}` : t("maSubNoPq"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {canEdit && (
                <span className="flex shrink-0 gap-3 text-xs">
                  <button type="button" className="text-accent hover:underline" onClick={() => setEditing(s.id)}>
                    {t("edit")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    className="text-muted-foreground hover:underline"
                    onClick={async () => {
                      if (!(await confirm(`${s.name}: ${t("maArchive")}?`, t("maArchive")))) return;
                      run(() => archiveMaSubcontractor({ id: s.id }));
                    }}
                  >
                    {t("maArchive")}
                  </button>
                </span>
              )}
            </div>
          )}
        </div>
      ))}
      {canEdit && editing === null && <div className="border-t border-border pt-3">{form(null)}</div>}
      {archived.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {t("maSubArchived")} ({archived.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {archived.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2">
                <span className="truncate text-muted-foreground">{s.name}</span>
                {canEdit && (
                  <button
                    type="button"
                    disabled={pending}
                    className="shrink-0 text-xs font-medium text-accent hover:underline"
                    onClick={() => run(() => restoreMaSubcontractor({ id: s.id }))}
                  >
                    {t("maSubRestore")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </div>
  );
}
