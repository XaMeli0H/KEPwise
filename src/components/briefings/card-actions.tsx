"use client";

// Кнопки карточки инструктажа — три обратных пути по цене ошибки (§ 7 спека):
// черновик без подписей удаляется целиком; ошибка, замеченная после закрытия,
// лечится аннулированием; отдельная подпись отменяется в обходе.
//
// Показываем только то, что состояние записи реально позволяет: закрытую
// ведомость стражи базы править не дадут, и кнопка, ведущая к отказу, — это
// обещание, которого интерфейс не сдержит.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { annulBriefing, deleteDraftBriefing, recomposeParticipants } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { CloseDialog, type CloseDialogLabels } from "./close-dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { BriefingCategory, BriefingStatus } from "@/types/database";
import { downloadSigned, gestureStart } from "@/lib/download/client";

export interface CardActionLabels {
  round: string;
  close: string;
  exportNachweis: string;
  /** Подпись кнопки, пока документ собирается. */
  exporting: string;
  recompose: string;
  annul: string;
  annulReason: string;
  delete: string;
  /** «Ещё» — редкие действия под одной кнопкой (29.09). */
  more: string;
  confirm: string;
  cancel: string;
  closeDialog: CloseDialogLabels;
}

export function BriefingCardActions({
  briefingId,
  status,
  category,
  canEdit,
  isHire = false,
  pendingCount,
  aliveCount,
  hasSignatures,
  paperSheet = false,
  instructorName = "",
  briefingDate,
  today,
  labels,
  openClose = false,
}: {
  briefingId: string;
  status: BriefingStatus;
  category: BriefingCategory;
  canEdit: boolean;
  /**
   * Приёмная ведомость — на одного человека (155). Пересборка состава на ней
   * запрещена действием, и кнопка, ведущая к отказу, — обещание, которого
   * интерфейс не сдержит (правило этого файла).
   */
  isHire?: boolean;
  /** Живые строки ведомости (без отменённых подписей) — для шага закрытия. */
  aliveCount: number;
  pendingCount: number;
  /** Есть ли хоть одна подпись, бумага, отметка отсутствия или отмена. */
  hasSignatures: boolean;
  /** В ведомости есть подписи на бумажном листе — закрытие с датой, временем и подписью (DT2). */
  paperSheet?: boolean;
  /** Проводящий — подписывает завершение. */
  instructorName?: string;
  briefingDate: string;
  today: string;
  labels: CardActionLabels;
  /** Пришли из обхода, где все отметились (`?close=1`), — окно закрытия сразу открыто. */
  openClose?: boolean;
}) {
  const { t, tError } = useI18n();
  // Удаление черновика необратимо — спрашиваем, как и у всех удалений (L, 27.09).
  const { confirm, dialog } = useConfirm();
  const router = useRouter();
  const leave = useLeave();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // `?close=1` открывает окно закрытия только тому, кто может закрыть (QA-11):
  // без права окно обещало бы действие, которое база отвергнет.
  const [closing, setClosing] = useState(openClose && canEdit && status === "draft");
  const [annulling, setAnnulling] = useState(false);
  const [reason, setReason] = useState("");
  const [exporting, setExporting] = useState(false);
  const [more, setMore] = useState(false);

  /**
   * Выгрузка Nachweis. Роут отдаёт не файл, а { url, fileName }: забираем
   * подписанную ссылку запросом и уходим по ней — файл приходит вложением,
   * страница остаётся на месте. Ошибку показываем тем же текстом, что и у
   * действий: «Ошибка» без причины здесь стоит дорого, документ нужен на
   * проверке.
   */
  async function exportNachweis() {
    if (exporting) return;
    setExporting(true);
    setError(null);
    const started = gestureStart();
    try {
      const res = await fetch(`/api/reports/briefing?briefing=${briefingId}`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) await downloadSigned(json.url, json.fileName, started);
      // Не-JSON (таймаут шлюза и прочее) — тоже «не собралось», а не безымянная ошибка.
      else setError(tError(json?.error ?? "rptErrBuild"));
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      setExporting(false);
    }
  }

  const isDraft = status === "draft";

  function run(fn: () => Promise<unknown>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
        after?.();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  // Раскладка (29.09, владелец: «слишком много кнопок, всё как будто одно»):
  // сверху две главные — «Обход» и то, что с ведомостью делают дальше
  // («Завершить инструктаж» у черновика, «Nachweis» у закрытой); редкое — под
  // «Ещё». «Удалить» и «Аннулировать» не стоят рядом никогда: черновику без
  // подписей нужно удаление (следа не остаётся), всему остальному — аннулирование
  // с причиной (след остаётся, § 7 спека).
  const canDelete = canEdit && isDraft && !hasSignatures;
  const canAnnul = canEdit && status !== "annulled" && !canDelete;
  const canRecompose = canEdit && isDraft && !isHire;
  const hasMore = canRecompose || canAnnul || canDelete;
  const main = "flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-medium";
  const item = "block w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {/* Обход — только черновику (29.09): у завершённой ведомости подписывать
            некого, а список людей и так на карточке. */}
        {isDraft && (
          <Link prefetch="auto"
            href={`/compliance-management/briefings/${briefingId}/round`}
            className={`${main} bg-accent text-accent-foreground ${canEdit ? "" : "col-span-2"}`}
          >
            {labels.round}
          </Link>
        )}

        {canEdit && isDraft && (
          <button type="button" className={`${main} border border-border`} onClick={() => setClosing((v) => !v)}>
            {labels.close}
          </button>
        )}

        {/* Выгрузка идёт запросом, а НЕ ссылкой на /api/: роут отдаёт не файл, а
            { url, fileName } — по прямой ссылке человек увидел бы голый JSON
            вместо документа. Забираем ссылку и уходим по ней: файл приходит
            вложением, страница остаётся на месте (тот же приём, что у досье
            машины). Один вызов на нажатие — каждый пишет строку в журнал
            выгрузок и кладёт файл в бакет.
            Кнопка — только с правом на изменение раздела: роут требует его же
            (плюс биллинг-гейт), и кнопка, ведущая к отказу, — обещание, которого
            интерфейс не сдержит. Черновик роут не отдаёт: состав ещё меняется, и
            такой «Nachweis» завтра был бы другим. */}
        {canEdit && status !== "draft" && (
          <button type="button" className={`${main} col-span-2 bg-accent text-accent-foreground`} disabled={exporting} onClick={exportNachweis}>
            {exporting ? labels.exporting : labels.exportNachweis}
          </button>
        )}
      </div>

      {hasMore && (
        <div>
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore((v) => !v)}
            className="min-h-9 px-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {labels.more} {more ? "▴" : "▾"}
          </button>
          {more && (
            <div className="mt-1 rounded-xl border border-border bg-card p-1">
              {canRecompose && (
                <button
                  type="button"
                  className={item}
                  disabled={pending}
                  onClick={() => run(() => recomposeParticipants({ briefingId }), () => setMore(false))}
                >
                  {labels.recompose}
                </button>
              )}
              {canAnnul && (
                <button type="button" className={`${item} text-danger`} onClick={() => setAnnulling((v) => !v)}>
                  {labels.annul}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  className={`${item} text-danger`}
                  disabled={pending}
                  onClick={async () => {
                    if (!(await confirm(t("briefingDeleteDraftConfirm")))) return;
                    run(() => deleteDraftBriefing({ briefingId }), () =>
                      // Черновика больше нет — шаг назад к списку, а не replace (второй список в истории, 17.10).
                      leave.back("/compliance-management/briefings", { refresh: true }),
                    );
                  }}
                >
                  {labels.delete}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}

      {annulling && (
        <div className="flex items-center gap-2 rounded-2xl border border-dashed border-border p-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={labels.annulReason}
            className="min-h-9 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
          />
          <button
            type="button"
            disabled={pending || !reason.trim()}
            onClick={() =>
              run(() => annulBriefing({ briefingId, reason: reason.trim() }), () => setAnnulling(false))
            }
            className="min-h-9 shrink-0 rounded-lg bg-danger px-3 text-xs font-medium text-white disabled:opacity-50"
          >
            {labels.confirm}
          </button>
        </div>
      )}

      {closing && canEdit && isDraft && (
        <CloseDialog
          briefingId={briefingId}
          category={category}
          pendingCount={pendingCount}
          aliveCount={aliveCount}
          paperSheet={paperSheet}
          instructorName={instructorName}
          briefingDate={briefingDate}
          today={today}
          labels={labels.closeDialog}
          onClose={() => setClosing(false)}
        />
      )}
    </div>
  );
}
