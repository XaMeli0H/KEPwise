"use client";

// Выбор вещей, формата и стартовой позиции → PDF → «Наклейки наклеены».
// PDF ничего не отмечает (спек § 9): отметку ставит только человек, когда наклейки
// действительно наклеены, и её можно сбросить.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markLabelsApplied } from "@/lib/actions/inventory";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { downloadSigned, gestureStart } from "@/lib/download/client";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { LABEL_FORMAT_KEYS, labelsPerPage, type LabelFormat } from "@/lib/inventory/label-sheet";

export interface LabelRow {
  id: string;
  number: string;
  name: string;
  place: string;
  /** Свой номер (наклейка, скорее всего, уже есть). */
  own: boolean;
  /** Отметка «Наклейки наклеены» стоит. */
  applied: boolean;
}

const FORMAT_KEY: Record<LabelFormat, string> = { "70x37": "invLblFormat7037", "48x25": "invLblFormat4825" };

export function LabelsClient({ items, canEdit }: { items: LabelRow[]; canEdit: boolean }) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // По умолчанию — номера от программы и без отметки о наклейке (спек § 9).
  const defaults = useMemo(() => items.filter((i) => !i.own && !i.applied).map((i) => i.id), [items]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(defaults));
  const [format, setFormat] = useState<LabelFormat>("70x37");
  const [start, setStart] = useState("1");
  const [frame, setFrame] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Вещи, попавшие в последний созданный PDF: именно их отмечает «Наклейки наклеены». */
  const [printed, setPrinted] = useState<string[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const perPage = labelsPerPage(format);
  const startNum = Math.min(perPage, Math.max(1, Math.floor(Number(start)) || 1));
  const sheets = selected.size ? Math.ceil((startNum - 1 + selected.size) / perPage) : 0;
  const appliedSelected = items.filter((i) => selected.has(i.id) && i.applied).map((i) => i.id);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function createPdf() {
    if (busy || !selected.size) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    const started = gestureStart();
    // В порядке реестра, а не порядке кликов.
    const ids = items.filter((i) => selected.has(i.id)).map((i) => i.id);
    try {
      const res = await fetch("/api/inventory/labels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids, format, start: startNum, frame }),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) {
        if (await downloadSigned(json.url, json.fileName, started)) setPrinted(ids);
      } else {
        setError(tError(json?.error ?? "rptErrBuild"));
      }
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      setBusy(false);
    }
  }

  function mark(ids: string[], applied: boolean) {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      try {
        const n = await markLabelsApplied(ids, applied);
        setInfo(tf(applied ? "invLblAppliedDone" : "invLblResetDone", { n }));
        if (applied) setPrinted([]);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  const field = "block space-y-1";
  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>
            <span className="text-sm font-medium">{t("invLblFormat")}</span>
            <Select
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as LabelFormat);
                setStart("1");
              }}
            >
              {LABEL_FORMAT_KEYS.map((k) => (
                <option key={k} value={k}>
                  {t(FORMAT_KEY[k])}
                </option>
              ))}
            </Select>
          </label>
          <label className={field}>
            <span className="text-sm font-medium">{t("invLblStart")}</span>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={perPage}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">{t("invLblStartHint")}</p>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" className="size-5" checked={frame} onChange={(e) => setFrame(e.target.checked)} />
          <span>{t("invLblFrame")}</span>
        </label>
        <p className="rounded-xl bg-muted p-3 text-sm font-medium">{t("invLblPrint100")}</p>
      </section>

      {items.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("invLblEmpty")}</p>
      ) : (
        <section className="rounded-2xl bg-card shadow-sm">
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setSelected(new Set(defaults))}>
              {t("invLblSelectNew")}
            </button>
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
              {t("invLblSelectAll")}
            </button>
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setSelected(new Set())}>
              {t("invLblSelectNone")}
            </button>
            <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">
              {tf("invLblSummary", { n: selected.size, sheets })}
            </span>
          </div>
          <ul className="divide-y divide-border">
            {items.map((i) => (
              <li key={i.id}>
                <label className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2">
                  <input type="checkbox" className="size-5 shrink-0" checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {i.number} · {i.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[i.place, i.own ? t("invLblRowOwn") : "", i.applied ? t("invLblRowApplied") : ""].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-2">
        <Button className="w-full" onClick={createPdf} disabled={!selected.size} loading={busy}>
          {busy ? t("invLblCreating") : t("invLblCreate")}
        </Button>
        {printed.length > 0 && canEdit && (
          <div className="space-y-1">
            <Button className="w-full" variant="secondary" onClick={() => mark(printed, true)} loading={pending}>
              {t("invLblApplied")} ({printed.length})
            </Button>
            <p className="text-xs text-muted-foreground">{t("invLblAppliedHint")}</p>
          </div>
        )}
        {canEdit && appliedSelected.length > 0 && (
          <Button className="w-full" variant="ghost" onClick={() => mark(appliedSelected, false)} loading={pending}>
            {t("invLblReset")} ({appliedSelected.length})
          </Button>
        )}
        {!canEdit && <p className="text-xs text-muted-foreground">{t("invLblReadOnly")}</p>}
        {info && (
          <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
            {info}
          </p>
        )}
        {error && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("invLblScanHint")}</p>
    </div>
  );
}
