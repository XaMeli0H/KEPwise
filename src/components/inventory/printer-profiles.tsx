"use client";

// «Принтеры фирмы» (спек 2026-10-07-ptouch-labels § 5, § 8): раскрывающийся блок на экране
// наклеек. Список виден всем с правом просмотра «Инвентаря», кнопки — только с правкой
// (`canEdit` = право + подписка). Форма: модель по группам dpi → лента из каталога модели
// (3,5 и 6 мм неактивны: QR не помещается) → название → «Печатать название вещи» (от 18 мм).
// Удаление — окном приложения, не window.confirm. Открытие блока и форма — у родителя:
// карточка «Добавь принтер» в «Куда печатаем» открывает ту же форму.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createLabelProfile, deleteLabelProfile, updateLabelProfile } from "@/lib/actions/inventory-label-profiles";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input, Select } from "@/components/ui/input";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { LABEL_PROFILE_NAME_MAX, labelProfileInputError } from "@/lib/inventory/label-profiles";
import {
  PTOUCH_MODELS,
  PTOUCH_MODEL_KEYS,
  TAPE_WIDTHS,
  isPtouchModel,
  tapeProblem,
  type TapeMm,
} from "@/lib/inventory/ptouch-models";
import { qrTapeWidths } from "@/lib/inventory/tape-layout";
import type { InventoryLabelProfile } from "@/types/inventory";
import { NarrowTapeNote } from "./tape-preview";

/** Название вещи печатается только на ленте от 18 мм (tape-layout.ts). */
const NAME_MIN_TAPE = 18;
const DEFAULT_MODEL = "PT-P750W";
const DEFAULT_TAPE: TapeMm = 24;

/** «new» — добавление, id — правка этого профиля, null — формы нет. */
export type PrinterFormState = "new" | string | null;

function tapesOf(model: string): TapeMm[] {
  if (!isPtouchModel(model)) return [];
  return TAPE_WIDTHS.filter((w) => PTOUCH_MODELS[model].tapes[w]);
}

/** Лента, которая годится под QR у модели: прежняя, иначе 24 мм, иначе самая широкая годная. */
function fitTape(model: string, tape: number): number {
  if (!isPtouchModel(model)) return tape;
  const ok = qrTapeWidths(model);
  if (ok.includes(tape as TapeMm)) return tape;
  if (ok.includes(DEFAULT_TAPE)) return DEFAULT_TAPE;
  return ok[ok.length - 1] ?? tape;
}

function ProfileForm({
  initial,
  onDone,
  onCancel,
}: {
  initial: InventoryLabelProfile | null;
  onDone: (id: string, created: boolean) => void;
  onCancel: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const mm = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const [model, setModel] = useState(initial?.model ?? DEFAULT_MODEL);
  const [tape, setTape] = useState<number>(initial?.tape_mm ?? DEFAULT_TAPE);
  const [name, setName] = useState(initial?.name ?? "");
  const [showName, setShowName] = useState(initial?.show_name ?? false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nameAllowed = tape >= NAME_MIN_TAPE;
  const legacyModel = !isPtouchModel(model);
  const groups: { label: string; dpi: 180 | 360 }[] = [
    { label: t("invLblModelGroup180"), dpi: 180 },
    { label: t("invLblModelGroup360"), dpi: 360 },
  ];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = { name, model, tapeMm: tape, showName: nameAllowed && showName };
    const problem = labelProfileInputError(input);
    if (problem) {
      setError(tError(problem));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        if (initial) {
          await updateLabelProfile(initial.id, input);
          onDone(initial.id, false);
        } else {
          const { id } = await createLabelProfile(input);
          onDone(id, true);
        }
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  }

  const field = "block space-y-1";
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={field}>
          <span className="text-sm font-medium">{t("invLblPrinterModel")}</span>
          <Select
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setTape((prev) => fitTape(e.target.value, prev));
            }}
          >
            {legacyModel && (
              <option value={model} disabled>
                {model} — {t("invLblUnsupportedShort")}
              </option>
            )}
            {groups.map((g) => (
              <optgroup key={g.dpi} label={g.label}>
                {PTOUCH_MODEL_KEYS.filter((k) => PTOUCH_MODELS[k].dpi === g.dpi).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="text-sm font-medium">{t("invLblPrinterTape")}</span>
          <Select value={String(tape)} onChange={(e) => setTape(Number(e.target.value))} disabled={legacyModel}>
            {!tapesOf(model).includes(tape as TapeMm) && (
              <option value={String(tape)} disabled>
                {tf("invLblTapeMm", { mm: mm.format(tape) })} — {t("invLblUnsupportedShort")}
              </option>
            )}
            {tapesOf(model).map((w) => {
              // Тот же источник, что у раскладки ленты: без QR — и без печати.
              const noQr = !qrTapeWidths(model).includes(w);
              return (
                <option key={w} value={String(w)} disabled={noQr}>
                  {tf("invLblTapeMm", { mm: mm.format(w) })}
                  {noQr ? ` — ${t("invLblTapeNoQr")}` : ""}
                </option>
              );
            })}
          </Select>
        </label>
      </div>
      <NarrowTapeNote model={model} tape={tape} />
      <label className={field}>
        <span className="text-sm font-medium">{t("invLblPrinterName")}</span>
        <Input
          value={name}
          maxLength={LABEL_PROFILE_NAME_MAX}
          placeholder={t("invLblPrinterNamePh")}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </label>
      <label className={`flex min-h-11 items-center gap-3 text-sm ${nameAllowed ? "" : "text-muted-foreground"}`}>
        <input
          type="checkbox"
          className="size-5"
          checked={nameAllowed && showName}
          disabled={!nameAllowed}
          onChange={(e) => setShowName(e.target.checked)}
        />
        <span>
          {t("invLblShowName")}
          {!nameAllowed && <span className="block text-xs">{t("invLblShowNameNarrow")}</span>}
        </span>
      </label>
      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="submit" loading={pending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function PrinterProfiles({
  profiles,
  canEdit,
  readOnly = false,
  open,
  onOpenChange,
  form,
  onFormChange,
  onSaved,
}: {
  profiles: InventoryLabelProfile[];
  canEdit: boolean;
  /** Подписка только для чтения: причину (оплату) показывает экран, строку про права не пишем. */
  readOnly?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: PrinterFormState;
  onFormChange: (f: PrinterFormState) => void;
  /** Профиль сохранён; `created` — новый (родитель делает его целью печати). */
  onSaved: (id: string, created: boolean) => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const mm = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(p: InventoryLabelProfile) {
    setInfo(null);
    setError(null);
    if (!(await confirm(tf("invLblPrinterDeleteConfirm", { name: p.name }), t("delete")))) return;
    setDeleting(p.id);
    try {
      await deleteLabelProfile(p.id);
      if (form === p.id) onFormChange(null);
      setInfo(t("invLblPrinterDeleted"));
      router.refresh();
    } catch (e) {
      setError(tError(errorCode(e)));
    } finally {
      setDeleting(null);
    }
  }

  function done(id: string, created: boolean) {
    onFormChange(null);
    setError(null);
    setInfo(t("invLblPrinterSaved"));
    onSaved(id, created);
    router.refresh();
  }

  return (
    <section id="inv-printers" className="scroll-mt-4 rounded-2xl bg-card shadow-sm">
      <button
        type="button"
        className="flex min-h-12 w-full items-center gap-2 px-4 py-3 text-left"
        aria-expanded={open}
        aria-controls="inv-printers-body"
        onClick={() => onOpenChange(!open)}
      >
        <span className="flex-1 text-base font-semibold">
          {t("invLblPrinters")}
          <span className="ml-2 text-sm font-normal text-muted-foreground">{profiles.length}</span>
        </span>
        <span className={`inline-block text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>
          ›
        </span>
      </button>
      {open && (
        <div id="inv-printers-body" className="space-y-3 border-t border-border p-4">
          {profiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("invLblPrintersEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {profiles.map((p) => (
                <li key={p.id} className="space-y-2 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[p.model, tf("invLblTapeMm", { mm: mm.format(p.tape_mm) }), p.show_name ? t("invLblWithName") : ""]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {tapeProblem(p.model, p.tape_mm) && (
                        <span className="block text-xs text-red-700 dark:text-red-300">{t("invLblUnsupportedShort")}</span>
                      )}
                    </span>
                    {canEdit && form !== p.id && (
                      <span className="flex gap-2">
                        <Button variant="secondary" className="min-h-10 px-3" onClick={() => onFormChange(p.id)}>
                          {t("edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          className="min-h-10 px-3 text-red-700 dark:text-red-300"
                          onClick={() => remove(p)}
                          loading={deleting === p.id}
                        >
                          {t("delete")}
                        </Button>
                      </span>
                    )}
                  </div>
                  {canEdit && form === p.id && (
                    <ProfileForm key={p.id + p.updated_at} initial={p} onDone={done} onCancel={() => onFormChange(null)} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit ? (
            form === "new" ? (
              <ProfileForm initial={null} onDone={done} onCancel={() => onFormChange(null)} />
            ) : (
              <Button variant="secondary" className="w-full" onClick={() => onFormChange("new")}>
                {t("invLblPrinterAdd")}
              </Button>
            )
          ) : readOnly ? null : (
            <p className="text-xs text-muted-foreground">{t("invLblPrintersViewOnly")}</p>
          )}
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
      )}
      {dialog}
    </section>
  );
}
