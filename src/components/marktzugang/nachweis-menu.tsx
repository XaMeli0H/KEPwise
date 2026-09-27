"use client";

// Меню «⋯» карточки документа Marktzugang: добавить версию (панель снизу с
// датами, заметкой и файлом), история (все записи, свежайшая первой; удаление
// любой — admin), «Nicht zutreffend». Карточка остаётся короткой — всё, что внутри документа,
// живёт здесь. Панель — портал в body, непрозрачный фон (glass делает .bg-card
// полупрозрачным), блокировка скролла страницы, как у MoveToLocation.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui/app-icon";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DirectFileInput, useDirectFile, useUploadErrorText } from "@/components/ui/direct-upload-form";
import { uploadThenSave } from "@/lib/storage/direct-upload";
import { addMaDocument, deleteMaDocument, markMaNotApplicable } from "@/lib/actions/marktzugang";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { downloadUrl } from "@/lib/marktzugang/files";
import type { MaDocumentType } from "@/types/database";

export type NachweisEntry = {
  id: string;
  issued_on: string;
  valid_until: string | null;
  note: string;
  notApplicable: boolean;
  /** Свежайшая запись типа — та, что показана в карточке. */
  latest: boolean;
  url: string | null;
  fileName: string;
};

type Sheet = "add" | "history" | null;

export function NachweisMenu({
  orgId,
  docType,
  title,
  showValidUntil,
  conventionHint,
  canEdit,
  isAdmin,
  notApplicable,
  entries,
}: {
  /** Организация — первый сегмент папки файла в бакете (прямая загрузка). */
  orgId: string;
  docType: MaDocumentType;
  title: string;
  /** Срок вводится вручную (лицензии, страховки, PQ). */
  showValidUntil: boolean;
  /** Показать подпись «интервал KEPwise, не срок по закону». */
  conventionHint: boolean;
  canEdit: boolean;
  isAdmin: boolean;
  /** Свежайшая запись — «Nicht zutreffend»: пункт меню прячется. */
  notApplicable: boolean;
  /** Все записи типа, свежайшая первой (latest: true). */
  entries: NachweisEntry[];
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  // Меню — порталом в body с фиксированной позицией от кнопки: в стиле glass
  // у .bg-card стоит backdrop-filter, карточка становится контекстом наложения,
  // и выпадающий список внутри неё уходил под следующую карточку.
  const btnRef = useRef<HTMLButtonElement>(null);
  // Внизу экрана (над нижним меню) список раскрывается вверх, иначе уходил под вкладки.
  const [open, setOpen] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const filePicker = useDirectFile("image_or_pdf", `file-${docType}`);
  const uploadErrorText = useUploadErrorText();
  const item = "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted";

  useEffect(() => {
    if (!sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sheet]);

  const close = () => {
    setSheet(null);
    setError(null);
    filePicker.clear();
  };

  if (!canEdit && entries.length === 0) return null;

  function run(fn: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        close();
        router.refresh();
      } catch (e) {
        setError(uploadErrorText(e));
      }
    });
  }

  /**
   * Новая запись с файлом: файл браузер кладёт в бакет сам (`uploadThenSave`) —
   * у server action лимит тела 2 МБ, а скан PDF тяжелее; действию уходит путь.
   * Запись отказала — загруженный файл убирается, строки без файла нет.
   */
  function addDocument(formData: FormData) {
    const file = filePicker.file();
    run(() =>
      uploadThenSave({
        file,
        folder: `${orgId}/pq/`,
        target: "ma_document",
        save: async (uploaded) => {
          if (uploaded) {
            formData.set("file_path", uploaded.path);
            formData.set("file_name", uploaded.name);
          }
          await addMaDocument(formData);
        },
      }),
    );
  }

  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          if (open) return setOpen(null);
          const r = btnRef.current!.getBoundingClientRect();
          const right = window.innerWidth - r.right;
          const roomBelow = window.innerHeight - r.bottom - 96; // нижние вкладки + отступ
          setOpen(roomBelow < 150 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
        }}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        aria-label={t("more")}
        className="-mr-1 -mt-1 rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
      >
        <AppIcon name="more" className="size-5" />
      </button>
      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[60]" onClick={() => setOpen(null)} aria-hidden="true" />
            <div
              role="menu"
              className="fixed z-[61] w-60 rounded-xl border border-border p-1 shadow-lg"
              style={{ background: "var(--card)", top: open.top, bottom: open.bottom, right: open.right }}
            >
            {canEdit && (
              <button type="button" className={item} onClick={() => { setOpen(null); setSheet("add"); }}>
                <AppIcon name="file" className="size-4.5 shrink-0" /> {t("addDocument")}
              </button>
            )}
            {entries.length > 0 && (
              <button type="button" className={item} onClick={() => { setOpen(null); setSheet("history"); }}>
                <AppIcon name="clock" className="size-4.5 shrink-0" /> {t("maHistory")} ({entries.length})
              </button>
            )}
            {canEdit && !notApplicable && (
              <button
                type="button"
                className={`${item} border-t border-border text-muted-foreground`}
                onClick={() => {
                  setOpen(null);
                  if (!window.confirm(`${title}: ${t("maMarkNa")}?`)) return;
                  const fd = new FormData();
                  fd.set("doc_type", docType);
                  run(() => markMaNotApplicable(fd));
                }}
              >
                ✕ {t("maMarkNa")}
              </button>
            )}
            </div>
          </>,
          document.body,
        )}

      {sheet &&
        createPortal(
          <div className="fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/60" onClick={close} role="dialog" aria-modal="true">
            <div
              className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
              style={{ background: "var(--card)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-base font-semibold">{sheet === "add" ? t("addDocument") : t("maHistory")}</p>
                  <p className="truncate text-xs text-muted-foreground">{title}</p>
                </div>
                <button type="button" onClick={close} aria-label={t("cancel")} className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">✕</button>
              </div>
              {error && <p className="mt-2 text-sm text-danger">{error}</p>}

              {sheet === "add" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (pending) return;
                    addDocument(new FormData(event.currentTarget));
                  }}
                  className="mt-3 space-y-2"
                >
                  <input type="hidden" name="doc_type" value={docType} />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor={`issued-${docType}`}>{t("maDocIssuedOn")}</Label>
                      <Input id={`issued-${docType}`} name="issued_on" type="date" required />
                    </div>
                    {showValidUntil && (
                      <div>
                        <Label htmlFor={`valid-${docType}`}>{t("maDocValidUntilLabel")}</Label>
                        {/* Для until_expiry-типов дата обязательна: без неё цикл
                            истечения молча отключается (status ok навсегда). */}
                        <Input id={`valid-${docType}`} name="valid_until" type="date" required />
                      </div>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`note-${docType}`}>{t("note")}</Label>
                    <Input id={`note-${docType}`} name="note" />
                  </div>
                  <DirectFileInput
                    id={`file-${docType}`}
                    label={t("maDocFileLabel")}
                    hint={t("docScanHint")}
                    picker={filePicker}
                  />
                  {conventionHint && <p className="text-[11px] text-muted-foreground">{t("maCycleConvention")}</p>}
                  <Button type="submit" variant="secondary" className="w-full" loading={pending} disabled={pending}>
                    {t("maDocUpload")}
                  </Button>
                </form>
              )}

              {sheet === "history" && (
                <>
                  {/* Удаление — только admin: редактору говорим это здесь, а не
                      кнопкой, которая ответит отказом. */}
                  {canEdit && !isAdmin && (
                    <p className="mt-2 text-xs text-muted-foreground">{t("maDeleteAdminOnly")}</p>
                  )}
                  <ul className="mt-3 space-y-2 text-sm">
                    {entries.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                        <div className="min-w-0">
                          {c.latest && <p className="text-[11px] font-medium text-accent">{t("maLatestEntry")}</p>}
                          <p className="truncate text-xs">
                            {formatDate(c.issued_on, null, locale)}
                            {c.valid_until ? ` → ${formatDate(c.valid_until, null, locale)}` : ""}
                            {c.notApplicable ? ` · ${t("maMarkNa")}` : ""}
                          </p>
                          {c.note && <p className="truncate text-xs text-muted-foreground">{c.note}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          {c.url && (
                            <>
                              <a href={c.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">{t("maDocOpenFile")}</a>
                              <a href={downloadUrl(c.url, c.fileName)} className="text-xs font-medium text-accent hover:underline">{t("maDocDownload")}</a>
                            </>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => {
                                if (!window.confirm(`${t("maDocDelete")}: ${formatDate(c.issued_on, null, locale)}?`)) return;
                                run(() => deleteMaDocument({ id: c.id }));
                              }}
                              className="text-xs text-muted-foreground hover:text-red-600"
                            >
                              ✕ {t("maDocDelete")}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
