"use client";

// Последние показания одометра машины на карточке обхода — и единственный способ убрать
// неверное.
//
// Почему этот список живёт здесь. С 21.09 показание снимают на обходе (решение
// владельца: отдельного экрана «Обход одометра» больше нет), и человек, ошибшийся
// цифрой, приходит чинить её туда же, где ошибся. Опечатка «999 999 км» поднимает пробег
// машины НАВСЕГДА (триггер 157 держит `current_odometer` равным максимуму живых точек),
// и других путей назад у неё нет: журнал append-only, удаление у таблицы отозвано.
//
// Аннулирование, а не правка: на точках держится расчёт расхода и история пробега, и
// «исправленное» число задним числом сделало бы прошлые отчёты невоспроизводимыми.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { voidOdometerEntry } from "@/lib/actions/fuel-odometer";
import { sourceLabelKey } from "@/lib/fuel-audit/odometer-journal";
import { Button } from "@/components/ui/button";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";
import { Input } from "@/components/ui/input";
import type { OdometerJournalEntry } from "@/lib/inspection/odometer";

type VoidAction = (id: string, reason: string) => Promise<{ ok: boolean; error?: string }>;

export function OdometerJournal({
  entries,
  canVoid,
  tz,
  title,
  voidAction = voidOdometerEntry,
}: {
  entries: OdometerJournalEntry[];
  /**
   * Чем аннулировать. По умолчанию — обычное действие (показание локации сессии); шаг
   * «Пробег» месяца аудита топлива подставляет своё, которое берёт машину любой локации
   * компании (`voidMonthOdometer`).
   */
  voidAction?: VoidAction;
  /** Ключ подписи списка; по умолчанию «Последние показания» (карточка обхода). */
  title?: string;
  /**
   * Право аннулировать: запись в «Топливе» ИЛИ в «Автопарке» — ровно то, что пускает
   * update-политика 157. У человека с одним правом «Обходы» кнопки нет: она бы отказала,
   * а кнопка, которая отказывает, хуже её отсутствия.
   */
  canVoid: boolean;
  tz: string;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  if (entries.length === 0) return null;

  // Свёрнуто — три последние строки без единой кнопки; исправления прячутся под переключатель
  // (решение владельца 18.10: красная «Аннулировать» под каждой строкой съедала экран).
  const total = entries.length;
  const shown = expanded ? entries : entries.slice(0, COLLAPSED_COUNT);
  const hasMore = total > COLLAPSED_COUNT;
  // Без права исправлять и без скрытых строк переключателю нечего открывать.
  const showToggle = hasMore || canVoid;
  const toggleLabel = expanded
    ? t("odoCollapse")
    : hasMore
      ? t(canVoid ? "odoShowAllFix" : "odoShowAll").replace("{n}", String(total))
      : t("odoFix");

  return (
    <div className="rounded-xl border border-border p-2">
      <p className="mb-1 text-[11px] font-medium text-muted-foreground">{t(title ?? "odoRecentReadings")}</p>
      <ul className="space-y-1.5">
        {shown.map((e) => (
          <li key={e.id}>
            <EntryLine entry={e} canVoid={canVoid && expanded} tz={tz} voidAction={voidAction} expanded={expanded} />
          </li>
        ))}
      </ul>
      {showToggle && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-1 inline-flex min-h-9 items-center text-[11px] text-muted-foreground underline-offset-2 hover:underline"
        >
          {toggleLabel} {expanded ? "▴" : "▾"}
        </button>
      )}
    </div>
  );
}

const COLLAPSED_COUNT = 3;

function EntryLine({
  entry,
  canVoid,
  tz,
  voidAction,
  expanded,
}: {
  entry: OdometerJournalEntry;
  /** Уже учитывает «список раскрыт»: свёрнутая строка не показывает действий. */
  canVoid: boolean;
  tz: string;
  voidAction: VoidAction;
  expanded: boolean;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const voidable = !entry.voidedAt && canVoid && entry.canVoid;

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <p className={`text-xs tabular-nums ${entry.voidedAt ? "text-muted-foreground line-through" : ""}`}>
          {formatNumber(entry.odometer, locale, 0)} km · {formatDate(entry.recordedAt, tz, locale)}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {t(sourceLabelKey(entry.source))}
          {entry.authorName ? ` · ${entry.authorName}` : ""}
          {entry.trace && (
            <span className="ml-1.5">
              <OdometerTraceBadge trace={entry.trace} />
            </span>
          )}
          {voidable && !open && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ml-2 inline-flex min-h-8 items-center text-[11px] font-medium text-danger underline"
            >
              {t("fuelTxVoid")}
            </button>
          )}
        </p>
      </div>

      {!expanded ? null : entry.voidedAt ? (
        <p className="text-[11px] text-muted-foreground">
          {t("fuelTxVoided")}
          {entry.voidReason ? `: ${entry.voidReason}` : ""}
        </p>
      ) : voidable ? (
        open ? <VoidEntryForm id={entry.id} voidAction={voidAction} onClose={() => setOpen(false)} /> : null
      ) : canVoid && entry.source === "handover" ? (
        // Пробег из акта (221) исправляют на самом акте — с верным числом: голое
        // аннулирование не опускает пробег, если точка акта у машины единственная.
        // Раньше здесь стояло «не аннулируется — внеси новое», а «внеси новое» отказывало
        // как «ниже текущего» — петля без выхода (KW BL 421, 05.10).
        <p className="text-[11px] text-muted-foreground">{t("odoActFixOnAct")}</p>
      ) : canVoid && entry.source === "transfer" ? (
        // Точка передачи в связанную фирму (237): общее «показание телематики» было бы
        // неправдой — число записала сама передача.
        <p className="text-[11px] text-muted-foreground">{t("lnkOdoTransferFixed")}</p>
      ) : canVoid && entry.source === "repair" ? (
        // Точку записал ремонт (248): она уходит вместе с его шагом назад, отменой или
        // удалением. «Показание телематики» здесь было бы неправдой, а «внеси новое» —
        // тупиком: меньшее показание журнал не примет.
        <p className="text-[11px] text-muted-foreground">{t("odoRepairFixInRepair")}</p>
      ) : canVoid ? (
        // Причина видна СРАЗУ, а не отказом после нажатия: показание телематики пришло
        // от прибора (решение 31), и человек должен понимать это до того, как начнёт
        // искать пропавшую кнопку.
        <p className="text-[11px] text-muted-foreground">{t("odoNotVoidable")}</p>
      ) : null}
    </div>
  );
}

function VoidEntryForm({ id, voidAction, onClose }: { id: string; voidAction: VoidAction; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, run] = useGuardedSubmit();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("fuelVoidReasonRequired"));
      return;
    }
    if (pending || confirming) return;
    setError(null);
    // Подтверждение — ДО перехода: окно внутри `run` попадает в тот же переход, а переход
    // ждёт ответа из окна, и кнопка крутится вечно (поймано на аннулировании заправки).
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("fuelTxVoidHint"));
    } finally {
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      try {
        const r = await voidAction(id, reason);
        if (!r.ok) {
          setError(tError(r.error));
          // Отказ часто значит, что экран устарел (показание уже аннулировали, месяц закрыли).
          router.refresh();
          return;
        }
        onClose();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-danger/40 p-2">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("fuelTxVoidHint")}</p>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={300}
        placeholder={t("reasonLabel")}
        aria-label={t("reasonLabel")}
        autoFocus
        required
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          disabled={pending || confirming}
          className="shrink-0"
        >
          {t("cancel")}
        </Button>
        <Button type="submit" variant="danger" loading={pending} disabled={pending || confirming} className="flex-1">
          {t("fuelTxVoid")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
