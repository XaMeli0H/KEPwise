"use client";

// «Куда печатаем» → выбор вещей → PDF (лента с телефона — картинки для приложения Brother)
// → «Наклейки наклеены» (спек «Инвентарь» § 9;
// спек 2026-10-07-ptouch-labels § 8). Лента Brother P-touch — по профилю фирмы, с превью
// наклейки; лист A4 — как раньше, со стартовой позицией и рамками. Выбор цели помнит
// устройство (по компании). PDF ничего не отмечает: отметку ставит только человек, когда
// наклейки действительно наклеены, и её можно сбросить. С лентой печатают по одной, а
// клеят потом, поэтому отметить выбранные можно и без PDF.
import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markLabelsApplied } from "@/lib/actions/inventory";
import { BrotherShare } from "@/components/inventory/brother-share";
import { PrintTargetPicker } from "@/components/inventory/print-target-picker";
import { PrinterProfiles, type PrinterFormState } from "@/components/inventory/printer-profiles";
import { TapeHints, TapePreview } from "@/components/inventory/tape-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadSigned, gestureStart } from "@/lib/download/client";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { labelsPerPage } from "@/lib/inventory/label-sheet";
import {
  defaultTarget,
  readStoredTarget,
  storageKey,
  writeStoredTarget,
  type StoredTarget,
} from "@/lib/inventory/print-target-store";
import { PTOUCH_MODELS, isPtouchModel, tapeProblem } from "@/lib/inventory/ptouch-models";
import type { InventoryLabelProfile } from "@/types/inventory";

export interface LabelRow {
  id: string;
  number: string;
  name: string;
  place: string;
  /** Свой номер (наклейка, скорее всего, уже есть). */
  own: boolean;
  /** Отметка «Наклейки наклеены» стоит. */
  applied: boolean;
  /** Код короткой ссылки в QR — для превью наклейки на ленте. */
  qrCode: string;
}

/** Сенсорный экран (телефон, планшет): первым идёт путь картинкой через приложение Brother. */
const COARSE = "(pointer: coarse)";

function subscribeCoarse(onChange: () => void) {
  const mq = window.matchMedia?.(COARSE);
  mq?.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}
const coarseSnapshot = () => window.matchMedia?.(COARSE).matches ?? false;
/** На сервере и до гидратации — компьютер: PDF первым, без расхождения разметки. */
const coarseServerSnapshot = () => false;

/** Событие внутри вкладки: `storage` приходит только из других вкладок. */
const TARGET_EVENT = "kepwise:inv-print-target";

function subscribeTarget(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(TARGET_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(TARGET_EVENT, onChange);
  };
}

/** Ответы маршрута, после которых список профилей на экране устарел. */
const PROFILE_STALE = new Set(["invLblProfileChanged", "invLblProfileGone", "invLblProfileUnsupported"]);

export function LabelsClient({
  items,
  canEdit,
  readOnly,
  profiles,
  companyId,
  observer,
  preselect,
}: {
  items: LabelRow[];
  canEdit: boolean;
  /** Право правки есть, но подписка только для чтения: причина — оплата, строки про права не показываем. */
  readOnly: boolean;
  profiles: InventoryLabelProfile[];
  companyId: string;
  observer: boolean;
  preselect: string | null;
}) {
  const { t, tf, tError, locale } = useI18n();
  const tapeMmFmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Цель печати: выбор в этой вкладке → запомненный устройством → первый профиль → A4 70×37.
  // До гидратации хранилища нет (сервер рендерит выбор по умолчанию).
  const storedRaw = useSyncExternalStore(
    subscribeTarget,
    () => {
      try {
        return localStorage.getItem(storageKey(companyId));
      } catch {
        return null;
      }
    },
    () => null,
  );
  const [chosen, setChosen] = useState<StoredTarget | null>(null);
  const [start, setStart] = useState("1");
  const stored = useMemo(() => readStoredTarget({ getItem: () => storedRaw }, companyId), [storedRaw, companyId]);
  const target = defaultTarget(chosen ?? stored, profiles);
  const profile = target.kind === "tape" ? (profiles.find((p) => p.id === target.profileId) ?? null) : null;

  function chooseTarget(next: StoredTarget) {
    // Другой лист — другая сетка: стартовая позиция снова с первой (как было до ленты).
    if (next.kind !== target.kind || (next.kind === "sheet" && target.kind === "sheet" && next.format !== target.format)) {
      setStart("1");
    }
    setChosen(next);
    try {
      writeStoredTarget(localStorage, companyId, next);
      window.dispatchEvent(new Event(TARGET_EVENT));
    } catch {
      // Хранилище закрыто — выбор живёт до перезагрузки.
    }
  }

  // Выбор по умолчанию: из карточки вещи — только она; лента — всё без отметки «наклеены»,
  // независимо от того, чей номер; A4 — номера от программы без отметки (спек § 8).
  const defaults = useMemo(() => {
    if (preselect) return new Set([preselect]);
    const pick = target.kind === "tape" ? (i: LabelRow) => !i.applied : (i: LabelRow) => !i.own && !i.applied;
    return new Set(items.filter(pick).map((i) => i.id));
  }, [items, preselect, target.kind]);
  /** Ручной выбор; null — выбор по умолчанию для текущей цели. */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const selected = picked ?? defaults;

  const [frame, setFrame] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Вещи, попавшие в последний созданный PDF: именно их отмечает «Наклейки наклеены». */
  const [printed, setPrinted] = useState<string[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printersOpen, setPrintersOpen] = useState(false);
  const [printerForm, setPrinterForm] = useState<PrinterFormState>(null);

  const perPage = target.kind === "sheet" ? labelsPerPage(target.format) : 1;
  const startNum = Math.min(perPage, Math.max(1, Math.floor(Number(start)) || 1));
  const sheets = selected.size ? Math.ceil((startNum - 1 + selected.size) / perPage) : 0;
  // В порядке реестра, а не порядке кликов.
  const selectedRows = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);
  const appliedSelected = selectedRows.filter((i) => i.applied).map((i) => i.id);
  const unappliedSelected = selectedRows.filter((i) => !i.applied).map((i) => i.id);
  const profileBroken = profile ? tapeProblem(profile.model, profile.tape_mm) !== null : false;
  /** Лента и модель, которую приложение Brother видит с телефона: даём путь картинкой. */
  const phonePath =
    target.kind === "tape" && profile !== null && !profileBroken && isPtouchModel(profile.model) && PTOUCH_MODELS[profile.model].phoneApp;
  const touch = useSyncExternalStore(subscribeCoarse, coarseSnapshot, coarseServerSnapshot);
  /** На телефоне главное — картинки для приложения Brother, на компьютере — PDF для драйвера. */
  const phoneFirst = phonePath && touch;
  const selectedIds = useMemo(() => selectedRows.map((i) => ({ id: i.id })), [selectedRows]);

  // Превью — первая выбранная вещь (иначе первая в реестре); длина — по всей пачке, как в PDF.
  const previewRow = selectedRows[0] ?? items[0] ?? null;
  const previewOthers = useMemo(
    () => selectedRows.slice(1).map((i) => ({ number: i.number, name: i.name })),
    [selectedRows],
  );

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev ?? defaults);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function createPdf() {
    if (busy || !selected.size || observer) return;
    if (target.kind === "tape" && (!profile || profileBroken)) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    const started = gestureStart();
    const ids = selectedRows.map((i) => i.id);
    const body =
      target.kind === "tape"
        ? { ids, target: { kind: "tape", profileId: profile!.id, profileUpdatedAt: profile!.updated_at } }
        : { ids, target: { kind: "sheet", format: target.format, start: startNum, frame } };
    try {
      const res = await fetch("/api/inventory/labels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) {
        if (await downloadSigned(json.url, json.fileName, started)) setPrinted(ids);
      } else {
        const code = json?.error ?? "rptErrBuild";
        setError(tError(code));
        // Профиль изменили или удалили, пока экран открыт: показать новый список и превью.
        if (PROFILE_STALE.has(code)) router.refresh();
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

  function addPrinter() {
    setPrintersOpen(true);
    setPrinterForm("new");
    requestAnimationFrame(() => document.getElementById("inv-printers")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const field = "block space-y-1";
  const brother =
    phonePath && profile ? (
      <BrotherShare
        items={selectedIds}
        profile={profile}
        primary={phoneFirst}
        // Картинки ушли в приложение — эти вещи можно отмечать «Наклейки наклеены».
        onDelivered={(ids) => setPrinted((prev) => [...new Set([...prev, ...ids])])}
      />
    ) : null;
  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="text-base font-semibold">{t("invLblTarget")}</h2>
        {observer ? (
          <p className="text-sm text-muted-foreground">{t("invLblObserver")}</p>
        ) : (
          <>
            {readOnly && (
              <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
                {t("invLblBillingReadOnly")}
              </p>
            )}
            {profiles.length === 0 &&
              !readOnly &&
              (canEdit ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border p-3">
                  <p className="min-w-0 flex-1 text-sm">{t("invLblNoPrinters")}</p>
                  <Button variant="secondary" onClick={addPrinter}>
                    {t("invLblPrinterAdd")}
                  </Button>
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">
                  {t("invLblNoPrintersView")}
                </p>
              ))}
            <PrintTargetPicker profiles={profiles} value={target} onChange={chooseTarget} />
            {target.kind === "tape" && profile ? (
              <div className="space-y-3">
                {previewRow ? (
                  <TapePreview
                    profile={profile}
                    label={{ number: previewRow.number, name: previewRow.name, qrCode: previewRow.qrCode }}
                    others={previewOthers}
                  />
                ) : null}
                <TapeHints model={profile.model} />
              </div>
            ) : (
              <>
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
                <p className="text-xs text-muted-foreground">{t("invLblStartHint")}</p>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input type="checkbox" className="size-5" checked={frame} onChange={(e) => setFrame(e.target.checked)} />
                  <span>{t("invLblFrame")}</span>
                </label>
                <p className="rounded-xl bg-muted p-3 text-sm font-medium">{t("invLblPrint100")}</p>
              </>
            )}
          </>
        )}
      </section>

      {items.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("invLblEmpty")}</p>
      ) : (
        <section className="rounded-2xl bg-card shadow-sm">
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setPicked(null)}>
              {t("invLblSelectNew")}
            </button>
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setPicked(new Set(items.map((i) => i.id)))}>
              {t("invLblSelectAll")}
            </button>
            <button type="button" className="min-h-11 rounded-xl bg-muted px-3 text-sm" onClick={() => setPicked(new Set())}>
              {t("invLblSelectNone")}
            </button>
            <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">
              {target.kind === "tape"
                ? tf("invLblTapeSummary", { n: selected.size })
                : tf("invLblSummary", { n: selected.size, sheets })}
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
        {!observer && target.kind === "tape" && profile && !profileBroken && (
          <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm font-semibold" role="note">
            {tf("invLblTapeCassette", { mm: tapeMmFmt.format(profile.tape_mm) })}
          </p>
        )}
        {!observer && phoneFirst && brother}
        {!observer && (
          <Button
            className="w-full"
            variant={phoneFirst ? "secondary" : "primary"}
            onClick={createPdf}
            disabled={!selected.size || (target.kind === "tape" && (!profile || profileBroken))}
            loading={busy}
          >
            {busy ? t("invLblCreating") : t(target.kind === "tape" ? "invLblCreateComputer" : "invLblCreate")}
          </Button>
        )}
        {!observer && !phoneFirst && brother}
        {canEdit && printed.length > 0 && (
          <div className="space-y-1">
            <Button className="w-full" variant="secondary" onClick={() => mark(printed, true)} loading={pending}>
              {t("invLblApplied")} ({printed.length})
            </Button>
            <p className="text-xs text-muted-foreground">{t("invLblAppliedHint")}</p>
          </div>
        )}
        {canEdit && printed.length === 0 && unappliedSelected.length > 0 && (
          <div className="space-y-1">
            <Button className="w-full" variant="secondary" onClick={() => mark(unappliedSelected, true)} loading={pending}>
              {t("invLblMarkSelected")} ({unappliedSelected.length})
            </Button>
            <p className="text-xs text-muted-foreground">{t("invLblAppliedHint")}</p>
          </div>
        )}
        {canEdit && appliedSelected.length > 0 && (
          <Button className="w-full" variant="ghost" onClick={() => mark(appliedSelected, false)} loading={pending}>
            {t("invLblReset")} ({appliedSelected.length})
          </Button>
        )}
        {!canEdit && !observer && !readOnly && <p className="text-xs text-muted-foreground">{t("invLblReadOnly")}</p>}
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

      {!observer && (
        <PrinterProfiles
          profiles={profiles}
          canEdit={canEdit}
          readOnly={readOnly}
          open={printersOpen}
          onOpenChange={setPrintersOpen}
          form={printerForm}
          onFormChange={setPrinterForm}
          onSaved={(id, created) => {
            // Новый принтер сразу становится целью; правка существующего выбор не меняет.
            if (created) chooseTarget({ kind: "tape", profileId: id });
          }}
        />
      )}
      <p className="text-xs text-muted-foreground">{t("invLblScanHint")}</p>
    </div>
  );
}
