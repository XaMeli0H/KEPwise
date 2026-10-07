"use client";

// Лист печати одной наклейки из карточки вещи (спек 2026-10-07-ptouch-labels § 8, карточка):
// добавили вещь → открыли → сразу напечатали. Нижний лист на телефоне, окно на компьютере.
//
// 1. «Куда печатаем» — профили фирмы и A4. Выбран последний выбор устройства; если его нет
//    (или запомненного принтера уже нет) — не выбрано ничего, и печать закрыта, пока человек
//    не выберет: молча взятый первый профиль ушёл бы на ленту не того размера.
// 2. Лента — превью этой наклейки, строка про кассету; с телефона главное — картинка для
//    приложения Brother (`BrotherShare`), с компьютера — PDF для драйвера.
// 3. A4 — стартовая позиция на начатом листе: одна наклейка не тратит целый лист.
// 4. После печати (PDF скачан или картинка отдана) с правом правки — «Наклеено»: та же
//    отметка `label_applied_at`, что на экране наклеек. Без права и при подписке только
//    для чтения кнопки нет — печать при этом работает.
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { markLabelsApplied } from "@/lib/actions/inventory";
import { BrotherShare } from "@/components/inventory/brother-share";
import { PrintTargetPicker } from "@/components/inventory/print-target-picker";
import { TapeHints, TapePreview } from "@/components/inventory/tape-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadSigned, gestureStart } from "@/lib/download/client";
import { useCoarsePointer } from "@/lib/hooks/use-coarse-pointer";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { labelsPerPage } from "@/lib/inventory/label-sheet";
import type { StoredTarget } from "@/lib/inventory/print-target-store";
import { PTOUCH_MODELS, isPtouchModel, tapeProblem } from "@/lib/inventory/ptouch-models";
import { useStoredPrintTarget } from "@/lib/inventory/use-print-target";
import type { InventoryLabelProfile } from "@/types/inventory";

/** Ответы маршрута, после которых список профилей на экране устарел. */
const PROFILE_STALE = new Set(["invLblProfileChanged", "invLblProfileGone", "invLblProfileUnsupported"]);

export interface PrintLabelItem {
  id: string;
  number: string;
  name: string;
  qrCode: string;
}

export function PrintLabelSheet({
  item,
  title,
  profiles,
  companyId,
  canEdit,
  readOnly,
  onClose,
}: {
  item: PrintLabelItem;
  title: string;
  profiles: InventoryLabelProfile[];
  companyId: string;
  /** Право правки «Инвентаря» при рабочей подписке: можно отметить «Наклеено». */
  canEdit: boolean;
  /** Право правки есть, но подписка только для чтения: строк про права не показываем. */
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const tapeMmFmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);

  const { stored, save } = useStoredPrintTarget(companyId);
  const [chosen, setChosen] = useState<StoredTarget | null>(null);
  // Принтер удалили (запомненный или выбранный здесь, до 404 и обновления) — это «не
  // выбрано», а не первый попавшийся профиль: ни один вариант не отмечен, печать закрыта.
  const valid = (t: StoredTarget | null): StoredTarget | null =>
    t?.kind === "sheet" || (t?.kind === "tape" && profiles.some((p) => p.id === t.profileId)) ? t : null;
  const target = valid(chosen ?? stored);
  const profile = target?.kind === "tape" ? (profiles.find((p) => p.id === target.profileId) ?? null) : null;
  const profileBroken = profile ? tapeProblem(profile.model, profile.tape_mm) !== null : false;

  const [start, setStart] = useState("1");
  const perPage = target?.kind === "sheet" ? labelsPerPage(target.format) : 1;
  const startNum = Math.min(perPage, Math.max(1, Math.floor(Number(start)) || 1));

  const [busy, setBusy] = useState(false);
  /** Наклейку напечатали (PDF скачан или картинка ушла в приложение): можно отмечать. */
  const [printed, setPrinted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phonePath =
    target?.kind === "tape" && profile !== null && !profileBroken && isPtouchModel(profile.model) && PTOUCH_MODELS[profile.model].phoneApp;
  const touch = useCoarsePointer();
  /** На телефоне главное — картинка для приложения Brother, на компьютере — PDF для драйвера. */
  const phoneFirst = phonePath && touch;
  const shareItems = useMemo(() => [{ id: item.id }], [item.id]);
  const canPrint = target !== null && (target.kind === "sheet" || (profile !== null && !profileBroken));

  // Лист поверх карточки: прокрутка страницы под ним стоит, Escape закрывает.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  function choose(next: StoredTarget) {
    // Другой лист — другая сетка: стартовая позиция снова с первой.
    if (next.kind !== target?.kind || (next.kind === "sheet" && target?.kind === "sheet" && next.format !== target.format)) {
      setStart("1");
    }
    setError(null);
    setChosen(next);
    save(next);
  }

  async function createPdf() {
    if (busy || !canPrint || !target) return;
    setBusy(true);
    setError(null);
    const started = gestureStart();
    const body =
      target.kind === "tape"
        ? { ids: [item.id], target: { kind: "tape", profileId: profile!.id, profileUpdatedAt: profile!.updated_at } }
        : { ids: [item.id], target: { kind: "sheet", format: target.format, start: startNum, frame: false } };
    try {
      const res = await fetch("/api/inventory/labels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) {
        if (await downloadSigned(json.url, json.fileName, started)) setPrinted(true);
      } else {
        const code = json?.error ?? "rptErrBuild";
        setError(tError(code));
        // Профиль изменили или удалили, пока лист открыт: новый список и превью.
        if (PROFILE_STALE.has(code)) router.refresh();
      }
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      setBusy(false);
    }
  }

  function markApplied() {
    setError(null);
    startTransition(async () => {
      try {
        const n = await markLabelsApplied([item.id], true);
        // Ноль строк — вещь успели списать или удалить: отметка не встала.
        if (!n) {
          setError(tError("errRecordGone"));
          return;
        }
        router.refresh();
        onClose();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  const brother =
    phonePath && profile ? (
      <BrotherShare items={shareItems} profile={profile} primary={phoneFirst} onDelivered={() => setPrinted(true)} />
    ) : null;

  // Монтируется только по тапу в меню — уже после гидратации.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)] sm:rounded-3xl sm:pb-4"
        style={{ background: "var(--card)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1 w-9 rounded-full bg-border sm:hidden" aria-hidden />
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold">{title}</p>
            <p className="truncate text-sm text-muted-foreground">
              <span className="font-mono text-accent">{item.number}</span> · {item.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("dlClose")}
            className="-mr-1 -mt-1 rounded-full p-2 text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>

        {profiles.length === 0 &&
          !readOnly &&
          (canEdit ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border p-3">
              <p className="min-w-0 flex-1 text-sm">{t("invLblNoPrinters")}</p>
              <Link
                prefetch={false}
                href={`/inventory/labels?item=${item.id}`}
                className="inline-flex min-h-11 items-center rounded-xl bg-muted px-3 text-sm font-medium hover:bg-muted/70"
              >
                {t("invLblPrinterAdd")}
              </Link>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">
              {t("invLblNoPrintersView")}
            </p>
          ))}

        <PrintTargetPicker profiles={profiles} value={target} onChange={choose} />
        {target === null && <p className="text-sm text-muted-foreground">{t("invLblPickTarget")}</p>}

        {target?.kind === "tape" && profile && (
          <div className="space-y-3">
            <TapePreview profile={profile} label={{ number: item.number, name: item.name, qrCode: item.qrCode }} />
            {!phoneFirst && <TapeHints model={profile.model} />}
          </div>
        )}
        {target?.kind === "sheet" && (
          <>
            <label className="block space-y-1">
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
            <p className="rounded-xl bg-muted p-3 text-sm font-medium">{t("invLblPrint100")}</p>
          </>
        )}

        <div className="space-y-2">
          {target?.kind === "tape" && profile && !profileBroken && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm font-semibold" role="note">
              {tf("invLblTapeCassette", { mm: tapeMmFmt.format(profile.tape_mm) })}
            </p>
          )}
          {phoneFirst && brother}
          <Button
            className="w-full"
            variant={phoneFirst ? "secondary" : "primary"}
            onClick={createPdf}
            disabled={!canPrint}
            loading={busy}
          >
            {busy ? t("invLblCreating") : t(target?.kind === "tape" ? "invLblCreateComputer" : "invLblCreate")}
          </Button>
          {!phoneFirst && brother}
          {canEdit && printed && (
            <div className="space-y-1">
              <Button className="w-full" variant="secondary" onClick={markApplied} loading={pending}>
                {t("invLblAppliedOne")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("invLblAppliedOneHint")}</p>
            </div>
          )}
          {error && (
            <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
