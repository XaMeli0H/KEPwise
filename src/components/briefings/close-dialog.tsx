"use client";

// Шаг закрытия ведомости (§ 7.5 спека) — тот самый шлагбаум, из-за которого
// «раздал материал и собрал подписи» не считается инструктажем: § 4 Abs. 2
// DGUV Vorschrift 1 требует убедиться в понимании, а не только вручить бумагу.
//
// Поэтому дистанционный формат без двух отметок закрыть нельзя, а опасные
// вещества (§ 14 Abs. 2 GefStoffV) — только очно. То же правило стоит в базе;
// здесь оно живёт, чтобы человек узнал причину ДО отправки, а не после отказа.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { closeBriefing, markRemainingAbsent } from "@/lib/actions/briefings";
import { canClose } from "@/lib/briefings/rules";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { BriefingCategory, BriefingDeliveryMode } from "@/types/database";

export interface CloseDialogLabels {
  title: string;
  mode: string;
  modePraesenz: string;
  modeVideoLive: string;
  modeMaterialTalk: string;
  comprehension: string;
  questions: string;
  note: string;
  /** «{n} не отмечены» */
  pendingLeftTemplate: string;
  markRest: string;
  reasonPlaceholder: string;
  submit: string;
  cancel: string;
}

export function CloseDialog({
  briefingId,
  category,
  pendingCount,
  aliveCount,
  labels,
  onClose,
}: {
  briefingId: string;
  /** Нужна для того же правила, что проверит сервер: `gefahrstoffe` — только очно. */
  category: BriefingCategory;
  pendingCount: number;
  /**
   * Сколько в ведомости живых строк (всё, кроме отменённых подписей). Нужен,
   * чтобы клиентский вердикт совпадал с серверным на ПУСТОЙ ведомости: она
   * бывает настоящей (пересбор состава, когда все подходящие сотрудники ушли),
   * и без этого числа кнопка предлагала закрыть то, что сервер отвергнет.
   */
  aliveCount: number;
  labels: CloseDialogLabels;
  onClose: () => void;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<BriefingDeliveryMode>("praesenz");
  const [comprehension, setComprehension] = useState(false);
  const [questions, setQuestions] = useState(false);
  const [note, setNote] = useState("");
  const [restReason, setRestReason] = useState("");

  const modes: { value: BriefingDeliveryMode; label: string }[] = [
    { value: "praesenz", label: labels.modePraesenz },
    { value: "video_live", label: labels.modeVideoLive },
    { value: "material_plus_gespraech", label: labels.modeMaterialTalk },
  ];

  // То же правило, что проверит сервер и страж базы — `canClose` из rules.ts,
  // а не своя копия условий: иначе интерфейс и база разъедутся, и человек
  // узнает причину только из отказа. Участников считаем как «остаток
  // pending + хотя бы один отмеченный», этого достаточно для двух проверок,
  // которые здесь и важны: неотмеченные и полнота подтверждения.
  const verdict = canClose(
    {
      category,
      delivery_mode: mode,
      comprehension_checked: comprehension,
      questions_logged: questions,
    },
    // Ведомость собираем по числам, а не по статусам: `canClose` смотрит на
    // «есть ли pending» и «есть ли хоть одна живая строка», и этих двух чисел
    // ему достаточно. Пустая ведомость даёт пустой массив — тот же отказ, что
    // у сервера, и кнопка гаснет с причиной.
    [
      ...Array.from({ length: pendingCount }, () => ({ status: "pending" as const })),
      ...Array.from({ length: Math.max(aliveCount - pendingCount, 0) }, () => ({
        status: "signed" as const,
      })),
    ],
  );
  const blockedReason = verdict.ok ? null : tError(verdict.code);

  function run(fn: () => Promise<unknown>, close: boolean) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
        if (close) onClose();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{labels.title}</p>

      <div className="space-y-1">
        <p className="text-sm font-medium">{labels.mode}</p>
        <div className="flex flex-wrap gap-2">
          {modes.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={m.value === mode}
              onClick={() => setMode(m.value)}
              className={`min-h-9 rounded-full border px-3 text-sm ${
                m.value === mode
                  ? "border-transparent bg-accent font-medium text-accent-foreground"
                  : "border-border text-muted-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={comprehension}
          onChange={(e) => setComprehension(e.target.checked)}
          className="mt-0.5"
        />
        <span>{labels.comprehension}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={questions}
          onChange={(e) => setQuestions(e.target.checked)}
          className="mt-0.5"
        />
        <span>{labels.questions}</span>
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium">{labels.note}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
      </label>

      {/* Остаток нельзя оставить «не отмеченным»: одна подпись из 47 закрывала
          бы Nachweis, в котором 46 строк без подтверждения. Поэтому одно
          действие на всех — с общей причиной. */}
      {pendingCount > 0 && (
        <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
          <p className="text-sm tabular-nums text-warning">
            {labels.pendingLeftTemplate.replace("{n}", String(pendingCount))}
          </p>
          <div className="flex items-center gap-2">
            <input
              value={restReason}
              onChange={(e) => setRestReason(e.target.value)}
              placeholder={labels.reasonPlaceholder}
              className="min-h-9 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
            />
            <button
              type="button"
              disabled={pending || !restReason.trim()}
              onClick={() =>
                run(() => markRemainingAbsent({ briefingId, reason: restReason.trim() }), false)
              }
              className="min-h-9 shrink-0 rounded-lg border border-border px-3 text-xs"
            >
              {labels.markRest}
            </button>
          </div>
        </div>
      )}

      {/* Причина отказа — ДО отправки: человек видит, чего не хватает, пока
          кнопка ещё неактивна, и не ловит отказ от базы. */}
      {!error && blockedReason && <p className="text-sm text-muted-foreground">{blockedReason}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-10 rounded-lg border border-border px-3 text-sm text-muted-foreground"
        >
          {labels.cancel}
        </button>
        <button
          type="button"
          disabled={pending || !verdict.ok}
          onClick={() =>
            // Один вызов: формат и отметки уходят вместе с закрытием, и сервер
            // проверяет их ДО записи. Двумя шагами при отказе оставался
            // черновик с форматом, которым инструктаж не проводили.
            run(
              () =>
                closeBriefing({
                  briefingId,
                  proof: {
                    deliveryMode: mode,
                    comprehensionChecked: comprehension,
                    comprehensionNote: note.trim(),
                    questionsLogged: questions,
                  },
                }),
              true,
            )
          }
          className="min-h-10 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {labels.submit}
        </button>
      </div>
    </div>
  );
}
