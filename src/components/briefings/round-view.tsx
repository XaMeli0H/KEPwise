"use client";

// Обход со сбором подписей (§ 7.4 спека). Экран, который менеджер держит в
// руке и передаёт из рук в руки: одна колонка, прогресс сверху, «Подписать»
// у фамилии — лист подписи, «Готово» — назад к списку. Следующий лист сам НЕ
// открывается (решение владельца 29.09): люди подходят не по порядку списка,
// и всплывший чужой лист только мешал — человека ищут поиском.
//
// По умолчанию показываются только те, кто ещё не отмечен: иначе на 47
// человек менеджер листает уже подписанных и теряет место. Но только если
// отмечать есть что и есть кому (`defaultOnlyPending`): у закрытой ведомости
// и у черновика без права фильтр давал пустой экран без объяснения (QA-8).
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  markParticipantAbsent,
  markParticipantPaper,
  reopenParticipant,
  signParticipant,
  voidParticipantSignature,
} from "@/lib/actions/briefings";
import { shrinkImageToDataUrl } from "@/lib/briefings/image-shrink";
import { defaultOnlyPending, roundEmptyReason } from "@/lib/briefings/round-filter";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/messages";
import type { BriefingParticipantStatus } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";
import { ConfirmSheet, type ConfirmSheetTexts } from "./confirm-sheet";
import { SignatureCropDialog } from "./signature-crop-dialog";

export interface RoundRow {
  id: string;
  employee_name: string;
  status: BriefingParticipantStatus;
  absent_reason: string | null;
}

export interface RoundLabels {
  /** Все отметились: «что дальше» — закрыть ведомость (просьба владельца 28.09). */
  finishTitle: string;
  finishHint: string;
  finishButton: string;
  onlyPending: string;
  search: string;
  /** «{done} из {total} подписали» — уже подставлено сервером как шаблон. */
  progressTemplate: string;
  markPaper: string;
  markAbsent: string;
  /** «Подписать» — главная кнопка строки (29.09: тык по фамилии никто не находил). */
  signNow: string;
  /** «На бумаге» — короткая подпись кнопки скана; полная — в aria-label. */
  markPaperShort: string;
  /** «{name} отсутствовал(а) на инструктаже» — вопрос перед отметкой. */
  absentConfirm: string;
  cancel: string;
  confirm: string;
  /** «Вернуть в список» — обратный путь у отметки отсутствия. */
  reopen: string;
  voidSignature: string;
  reasonPlaceholder: string;
  statusSigned: string;
  statusPaper: string;
  statusAbsent: string;
  statusPending: string;
  closed: string;
  /** «Фото слишком большое» — показываем до отправки, см. PAPER_SOURCE_MAX_LENGTH. */
  scanTooLarge: string;
  /** Пустой список (QA-8): участников нет — пересобрать состав или удалить черновик. */
  emptyRoster: string;
  toCard: string;
  /** Фильтр спрятал всех: неподписавших нет. */
  noPending: string;
  showAll: string;
}

const PAPER_ACCEPT = "image/*";

/**
 * Потолок исходного кадра (длина data URL): он едет в теле server action рядом
 * с вырезкой подписи, а тело ограничено 2 МБ. Снимок с телефона ужимает
 * браузер; не уложился — человек видит понятный текст, а не безликую «Ошибку».
 */
const PAPER_SOURCE_MAX_LENGTH = 1_300_000;

export function RoundView({
  briefingId,
  briefingTitle,
  briefingDate,
  instructorName,
  rows,
  editable,
  closesOnSign = false,
  locales,
  sheetTexts,
  labels,
}: {
  briefingId: string;
  briefingTitle: string;
  briefingDate: string;
  instructorName: string;
  rows: RoundRow[];
  /**
   * Подпись закроет ведомость тем же действием (приёмная): рамка бумажной
   * подписи предупреждает, что отменить её будет нельзя.
   */
  closesOnSign?: boolean;
  /** Закрытую ведомость не правят: кнопки не показываем вовсе. */
  editable: boolean;
  locales: Locale[];
  sheetTexts: Record<Locale, ConfirmSheetTexts>;
  labels: RoundLabels;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(() => defaultOnlyPending(editable, rows));
  const [search, setSearch] = useState("");
  const [signing, setSigning] = useState<RoundRow | null>(null);
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  /** Подпись на бумаге: чей снимок сейчас в рамке обрезки. */
  const [paper, setPaper] = useState<{ row: RoundRow; file: File } | null>(null);
  /** Отказ сохранить вырезку — показывается в самой рамке, снимок остаётся. */
  const [paperError, setPaperError] = useState<string | null>(null);
  const retake = useRef<HTMLInputElement>(null);
  // Причина хранится ПО СТРОКЕ, а не одна на экран: с общим полем начатая
  // отметка отсутствия теряется, стоит тронуть другую фамилию — на планшете в
  // депо это происходит постоянно (проверено живьём 17.09).
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const reasonOf = (key: string) => reasons[key] ?? "";
  const setReason = (key: string, value: string) =>
    setReasons((prev) => ({ ...prev, [key]: value }));

  const alive = useMemo(() => rows.filter((r) => r.status !== "voided"), [rows]);
  const done = alive.filter((r) => r.status === "signed" || r.status === "paper").length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alive.filter((r) => {
      if (onlyPending && r.status !== "pending") return false;
      if (q && !r.employee_name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [alive, onlyPending, search]);

  function run(fn: () => Promise<void>) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
        setSigning(null);
      }
    });
  }

  function statusLabel(status: BriefingParticipantStatus): string {
    if (status === "signed") return labels.statusSigned;
    if (status === "paper") return labels.statusPaper;
    if (status === "absent") return labels.statusAbsent;
    return labels.statusPending;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium tabular-nums">
          {labels.progressTemplate.replace("{done}", String(done)).replace("{total}", String(alive.length))}
        </p>
        {!editable && <span className="text-xs text-muted-foreground">{labels.closed}</span>}
      </div>

      {/* Все отметились — следующий шаг не угадывать (28.09): закрыть ведомость
          подписью проводящего. Кнопка ведёт в карточку с уже открытым окном закрытия. */}
      {editable && alive.length > 0 && alive.every((r) => r.status !== "pending") && (
        <div className="space-y-2 rounded-2xl border border-success/40 bg-success/10 p-4">
          <p className="text-sm font-semibold text-success">{labels.finishTitle}</p>
          <p className="text-xs text-muted-foreground">{labels.finishHint}</p>
          <Link
            href={`/compliance-management/briefings/${briefingId}?close=1`}
            prefetch={false}
            className="flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
          >
            {labels.finishButton}
          </Link>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={labels.search}
          className="min-h-10 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
        />
        <button
          type="button"
          aria-pressed={onlyPending}
          onClick={() => setOnlyPending((v) => !v)}
          className={`min-h-10 shrink-0 rounded-xl border px-3 text-xs ${
            onlyPending
              ? "border-transparent bg-accent font-medium text-accent-foreground"
              : "border-border text-muted-foreground"
          }`}
        >
          {labels.onlyPending}
        </button>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      {(() => {
        const reason = roundEmptyReason(rows, onlyPending, visible.length);
        if (reason === "no_participants")
          return (
            <div className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
              <p className="text-muted-foreground">{labels.emptyRoster}</p>
              <Link
                href={`/compliance-management/briefings/${briefingId}`}
                prefetch={false}
                className="inline-block font-medium text-accent underline"
              >
                {labels.toCard}
              </Link>
            </div>
          );
        if (reason === "all_hidden")
          return (
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
              <p className="text-muted-foreground">{labels.noPending}</p>
              <button
                type="button"
                onClick={() => setOnlyPending(false)}
                className="min-h-10 shrink-0 rounded-xl border border-border px-3 text-xs"
              >
                {labels.showAll}
              </button>
            </div>
          );
        return null;
      })()}

      <div className="space-y-2">
        {visible.map((row) => (
          <div key={row.id} className="rounded-2xl bg-card p-3 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={!editable || pending || row.status !== "pending"}
                onClick={() => setSigning(row)}
                className="min-w-0 flex-1 text-left disabled:opacity-100"
              >
                <p className="truncate font-medium">{row.employee_name}</p>
                <p className="text-xs text-muted-foreground">
                  {statusLabel(row.status)}
                  {/* Причина — только у отсутствовавшего: у подписавшего позже
                      она читалась бы как «Подписал · krank». */}
                  {row.status === "absent" && row.absent_reason ? ` · ${row.absent_reason}` : ""}
                </p>
              </button>

              {/* Обратный путь у отметки отсутствия: человек пришёл позже, и его
                  надо подписать. Без этой кнопки единственным выходом было
                  аннулировать всю ведомость и собирать подписи заново. Причину
                  действие стирает — иначе она оставалась в строке и печаталась
                  в документе как «Подписал · krank». */}
              {editable && row.status === "absent" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => reopenParticipant({ briefingId, participantId: row.id }))}
                  className="min-h-9 shrink-0 rounded-lg border border-border px-2 text-xs text-muted-foreground"
                >
                  {labels.reopen}
                </button>
              )}

              {editable && (row.status === "signed" || row.status === "paper") && (
                <button
                  type="button"
                  onClick={() => setReasonFor(`void:${row.id}`)}
                  className="min-h-9 shrink-0 rounded-lg border border-border px-2 text-xs text-muted-foreground"
                >
                  {labels.voidSignature}
                </button>
              )}
            </div>

            {/* Строка неподписавшего (29.09, владелец): «Подписать» — главной
                кнопкой, потому что тык по фамилии впервые пришедший не находил;
                рядом скан бумаги и крестик «отсутствовал» с подтверждением. */}
            {editable && row.status === "pending" && reasonFor !== row.id && (
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setSigning(row)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  <AppIcon name="pencil" className="size-4" />
                  {labels.signNow}
                </button>
                <label
                  aria-label={labels.markPaper}
                  title={labels.markPaper}
                  className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-border px-3 text-sm text-muted-foreground"
                >
                  <AppIcon name="file" className="size-4" />
                  {labels.markPaperShort}
                  <input
                    type="file"
                    accept={PAPER_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      // Дальше — рамка обрезки: в ведомость уходит только подпись.
                      // Без afterId: лист подписи открывается только после
                      // подписи. Иначе после «бумаги» или «отсутствовал» на
                      // планшете сам собой всплывает чужой лист, и подписать
                      // его может кто угодно, кто держит устройство.
                      if (file) {
                        setPaperError(null);
                        setError(null);
                        setPaper({ row, file });
                      }
                    }}
                  />
                </label>
                <button
                  type="button"
                  aria-label={labels.markAbsent}
                  title={labels.markAbsent}
                  onClick={() => setReasonFor(row.id)}
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border text-lg leading-none text-muted-foreground hover:text-danger"
                >
                  ✕
                </button>
              </div>
            )}

            {reasonFor === row.id && (
              <div className="mt-2 space-y-2 rounded-xl border border-border p-3">
                <p className="text-sm font-medium">{labels.absentConfirm.replace("{name}", row.employee_name)}</p>
                <input
                  value={reasonOf(row.id)}
                  onChange={(e) => setReason(row.id, e.target.value)}
                  placeholder={labels.reasonPlaceholder}
                  className="min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReasonFor(null)}
                    className="min-h-10 rounded-xl border border-border px-3 text-sm"
                  >
                    {labels.cancel}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      // Без afterId: после отметки отсутствия лист подписи не
                      // открываем — подписывать некому, а всплывший лист на
                      // планшете подпишет тот, кто держит устройство.
                      run(() =>
                        markParticipantAbsent({
                          briefingId,
                          participantId: row.id,
                          reason: reasonOf(row.id).trim() || undefined,
                        }).then(() => setReasonFor(null)),
                      )
                    }
                    className="min-h-10 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
                  >
                    {labels.confirm}
                  </button>
                </div>
              </div>
            )}

            {reasonFor === `void:${row.id}` && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  value={reasonOf(`void:${row.id}`)}
                  onChange={(e) => setReason(`void:${row.id}`, e.target.value)}
                  placeholder={labels.reasonPlaceholder}
                  className="min-h-9 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
                />
                <button
                  type="button"
                  disabled={pending || !reasonOf(`void:${row.id}`).trim()}
                  onClick={() =>
                    run(() =>
                      voidParticipantSignature({
                        briefingId,
                        participantId: row.id,
                        reason: reasonOf(`void:${row.id}`).trim(),
                      }).then(() => setReasonFor(null)),
                    )
                  }
                  className="min-h-9 rounded-lg bg-danger px-3 text-xs font-medium text-white disabled:opacity-50"
                >
                  {labels.voidSignature}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {paper && (
        <>
          <SignatureCropDialog
            // Новый снимок — новый диалог: рамка встаёт заново.
            key={`${paper.row.id}:${paper.file.name}:${paper.file.lastModified}:${paper.file.size}`}
            file={paper.file}
            name={paper.row.employee_name}
            busy={pending}
            onCancel={() => {
              setPaper(null);
              setPaperError(null);
            }}
            onRetake={() => retake.current?.click()}
            error={paperError}
            closesOnSave={closesOnSign}
            onSave={(crop) => {
              const { row, file } = paper;
              setPaperError(null);
              startTransition(async () => {
                try {
                  // Исходный кадр хранится рядом с вырезкой: она сама не
                  // показывает, под чем человек расписался.
                  let source: string;
                  try {
                    source = await shrinkImageToDataUrl(file, PAPER_SOURCE_MAX_LENGTH);
                  } catch {
                    setPaperError(labels.scanTooLarge);
                    return;
                  }
                  await markParticipantPaper({ briefingId, participantId: row.id, dataUrl: crop, sourceDataUrl: source });
                  setPaper(null);
                  router.refresh();
                } catch (e) {
                  // Рамка и снимок остаются: «наведи рамку и сохрани ещё раз»
                  // должно быть выполнимо (/qa 13.10).
                  setPaperError(tError(errorCode(e)));
                }
              });
            }}
          />
          <input
            ref={retake}
            type="file"
            accept={PAPER_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) {
                setPaperError(null);
                setPaper({ row: paper.row, file });
              }
            }}
          />
        </>
      )}
      {signing && (
        <ConfirmSheet
          employeeName={signing.employee_name}
          briefingTitle={briefingTitle}
          briefingDate={briefingDate}
          instructorName={instructorName}
          locales={locales}
          texts={sheetTexts}
          onClose={() => setSigning(null)}
          onSign={(dataUrl, locale) => {
            const id = signing.id;
            setSigning(null);
            run(() => signParticipant({ briefingId, participantId: id, dataUrl, locale }));
          }}
        />
      )}
    </div>
  );
}
