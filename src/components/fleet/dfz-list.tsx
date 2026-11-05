"use client";

// Список «Digitaler Fahrzeugschein» по фирме (спек §6.4): три группы и действия на выбранные
// строки — «Уже в приложении» (с галочкой «копия у закреплённого уже есть») и «QR-код получен»
// для группы «Нет цифрового», «Отсканирован» для группы «QR ждёт». Отчёт — честный: машина,
// у которой записан оригинал, но не копия водителю, попадает и в «готово», и в пропущенные
// с причиной. «Телефон держателя сменился» — в шапке, с подтверждением; спрашиваем ДО
// транзишена (React 19 прячет setState внутри start(async)).
import { useState, useTransition } from "react";
import Link from "next/link";
import {
  activateDfzMany,
  markDfzActivatedMany,
  markDfzHolderPhoneChanged,
  markDfzQrIssuedMany,
} from "@/lib/actions/dfz";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";

export type DfzListItem = {
  vehicleId: string;
  plate: string;
  group: "none" | "qr" | "active";
  /** Строка под номером — готова на сервере ("" — нет). */
  line: string;
  /** Вторая строка-предупреждение («закреплён, копии нет»). */
  warnLine?: string | null;
  warn: boolean;
  location: string | null;
  /** Галочка: право правки и машина активной организации. */
  selectable: boolean;
};

type Group = DfzListItem["group"];
type Mode = null | "activate" | "qr" | "scanned";
type Report = { done: number; skipped: { plate: string; reason: string }[] } | { phone: number } | { error: string };

const HEAD: Record<Group, string> = { none: "dfzListNone", qr: "dfzListQr", active: "dfzListActive" };

export function DfzList({
  items,
  canEdit,
  otherOrgs,
  phoneScopeMany = false,
}: {
  items: DfzListItem[];
  canEdit: boolean;
  otherOrgs: boolean;
  /** «Телефон сменился» затронет и другие локации (право правки автопарка там есть). */
  phoneScopeMany?: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<Record<Group, string[]>>({ none: [], qr: [], active: [] });
  const [mode, setMode] = useState<Mode>(null);
  const [on, setOn] = useState("");
  const [withCopies, setWithCopies] = useState(true);
  const [report, setReport] = useState<Report | null>(null);

  const plateOf = new Map(items.map((i) => [i.vehicleId, i.plate]));
  const byGroup = (g: Group) => items.filter((i) => i.group === g);
  // Строка ушла в другую группу после действия — из выбора её убираем.
  const live = (g: Group) => selected[g].filter((id) => items.some((i) => i.vehicleId === id && i.group === g));

  function toggle(g: Group, id: string) {
    setSelected((s) => ({ ...s, [g]: s[g].includes(id) ? s[g].filter((x) => x !== id) : [...s[g], id] }));
  }
  function toggleAll(g: Group) {
    const ids = byGroup(g).filter((i) => i.selectable).map((i) => i.vehicleId);
    setSelected((s) => ({ ...s, [g]: live(g).length === ids.length ? [] : ids }));
  }
  function open(m: Exclude<Mode, null>) {
    setReport(null);
    setOn(localToday());
    setMode((cur) => (cur === m ? null : m));
  }

  function submit() {
    const g: Group = mode === "scanned" ? "qr" : "none";
    const vehicleIds = live(g);
    if (!vehicleIds.length || !mode) return;
    const m = mode;
    start(async () => {
      try {
        const r =
          m === "activate"
            ? await activateDfzMany({ vehicleIds, on, withCopies })
            : m === "qr"
              ? await markDfzQrIssuedMany({ vehicleIds, on })
              : await markDfzActivatedMany({ vehicleIds, on });
        setReport({
          done: r.done,
          skipped: r.skipped.map((s) => ({ plate: plateOf.get(s.vehicleId) ?? "—", reason: tError(s.error) })),
        });
        // Пропущенные остаются выбранными — поправить дату и повторить, не отмечая заново.
        setSelected((s) => ({ ...s, [g]: r.skipped.map((x) => x.vehicleId) }));
        setMode(null);
      } catch (e) {
        setReport({ error: tError(errorCode(e)) });
      }
    });
  }

  async function phoneChanged() {
    setReport(null);
    // Действие идёт по всем локациям, где у человека право правки автопарка, — так и скажем.
    if (!(await confirm(t(phoneScopeMany ? "dfzPhoneChangedConfirmAll" : "dfzPhoneChangedConfirm"), t("confirm")))) return;
    start(async () => {
      try {
        const r = await markDfzHolderPhoneChanged({ on: localToday() });
        setReport(r.ok ? { phone: r.count ?? 0 } : { error: tError(r.error) });
      } catch (e) {
        setReport({ error: tError(errorCode(e)) });
      }
    });
  }

  const hasOriginals = items.some((i) => i.group !== "none");

  function toolbar(g: Group) {
    if (!canEdit || g === "active") return null;
    const n = live(g).length;
    // Ничего не выбрано — кнопок нет: подсказка группы говорит, что отметить.
    if (n === 0) return null;
    const buttons: { m: Exclude<Mode, null>; label: string }[] =
      g === "none"
        ? [
            { m: "activate", label: tf("dfzBulkActivate", { count: String(n) }) },
            { m: "qr", label: tf("dfzBulkQrIssued", { count: String(n) }) },
          ]
        : [{ m: "scanned", label: tf("dfzBulkActivated", { count: String(n) }) }];
    const formHere = mode !== null && buttons.some((b) => b.m === mode);
    return (
      <div className="mt-2 space-y-2 border-y border-border/60 px-4 py-3">
        <div className="flex flex-wrap gap-2">
          {buttons.map((b) => (
            <Button
              key={b.m}
              type="button"
              variant={mode === b.m ? "primary" : "secondary"}
              className="min-h-10 px-4"
              disabled={pending}
              onClick={() => open(b.m)}
            >
              {b.label}
            </Button>
          ))}
        </div>
        {formHere && (
          <div className="space-y-2">
            <div>
              <Label htmlFor={`dfz-bulk-date-${g}`}>{t("dfzFieldDate")}</Label>
              <Input id={`dfz-bulk-date-${g}`} type="date" value={on} onChange={(e) => setOn(e.target.value)} required />
            </div>
            {mode === "activate" && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-accent"
                  checked={withCopies}
                  onChange={(e) => setWithCopies(e.target.checked)}
                />
                {t("dfzBulkWithCopies")}
              </label>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="flex-1" onClick={() => setMode(null)} disabled={pending}>
                {t("cancel")}
              </Button>
              <Button type="button" className="flex-1" loading={pending} disabled={!on} onClick={submit}>
                {t("confirm")}
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {dialog}
      {canEdit && hasOriginals && (
        <div className="flex justify-end">
          <Button type="button" variant="secondary" className="min-h-10 px-4" disabled={pending} onClick={phoneChanged}>
            {t("dfzPhoneChanged")}
          </Button>
        </div>
      )}

      {report && (
        <div role="status" className="space-y-1 rounded-xl bg-card p-3 text-sm shadow-sm">
          {"error" in report ? (
            <p className="text-danger">{report.error}</p>
          ) : "phone" in report ? (
            <p>{tf("dfzPhoneChangedDone", { count: String(report.phone) })}</p>
          ) : (
            <>
              <p className="font-medium">
                {tf("dfzBulkDone", { done: String(report.done), skipped: String(report.skipped.length) })}
              </p>
              {report.skipped.map((s, k) => (
                <p key={k} className="text-xs text-warning">
                  {s.plate}: {s.reason}
                </p>
              ))}
            </>
          )}
        </div>
      )}

      {canEdit && otherOrgs && <p className="px-1 text-xs text-muted-foreground">{t("dfzListOtherOrgHint")}</p>}

      {(["none", "qr", "active"] as const).map((g) => {
        const rows = byGroup(g);
        if (!rows.length) return null;
        const selectable = rows.filter((r) => r.selectable).length;
        const picked = live(g);
        return (
          <section key={g} className="overflow-hidden rounded-2xl bg-card shadow-sm">
            <div className="flex items-center justify-between gap-2 px-4 pt-3">
              <h2 className="text-sm font-semibold">
                {t(HEAD[g])} <span className="font-normal tabular-nums text-muted-foreground">{rows.length}</span>
              </h2>
              {canEdit && g !== "active" && selectable > 0 && (
                <button type="button" className="min-h-9 shrink-0 whitespace-nowrap px-1 text-xs font-medium text-accent" onClick={() => toggleAll(g)}>
                  {picked.length === selectable ? "✓ " : ""}
                  {t("dfzListSelectAll")}
                </button>
              )}
            </div>
            {g === "none" && <p className="px-4 pt-1 text-xs text-muted-foreground">{t("dfzListNoneHint")}</p>}
            {/* Действия — над строками: в группе из 40 машин кнопки внизу не видно. */}
            {toolbar(g)}
            <ul className="mt-2 divide-y divide-border/60">
              {rows.map((r) => (
                <li key={r.vehicleId} className="flex items-center gap-3 px-4 py-2">
                  {canEdit && g !== "active" && (
                    <input
                      type="checkbox"
                      aria-label={r.plate}
                      className="size-5 shrink-0 accent-accent disabled:opacity-30"
                      disabled={!r.selectable}
                      checked={picked.includes(r.vehicleId)}
                      onChange={() => toggle(g, r.vehicleId)}
                    />
                  )}
                  <Link prefetch={false} href={`/fleet/${r.vehicleId}#veh-dfz`} className="min-w-0 flex-1 py-1">
                    <p className="truncate text-sm font-medium">
                      {r.plate}
                      {r.location && <span className="ml-2 text-xs font-normal text-muted-foreground">{r.location}</span>}
                    </p>
                    {r.line && <p className={`text-xs ${r.warn && !r.warnLine ? "text-warning" : "text-muted-foreground"}`}>{r.line}</p>}
                    {r.warnLine && <p className="text-xs text-warning">{r.warnLine}</p>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
