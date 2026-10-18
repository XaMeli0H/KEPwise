"use client";

// Нижняя панель режима выбора и сам массовый перевод (23.09).
//
// Три вещи, ради которых это не «цикл по одиночному действию»:
//   1. ЦЕНА ДО ПОДТВЕРЖДЕНИЯ. Выбрал локацию — сразу видно, у скольких сменится
//      номер парка, у скольких очистится табельный, сколько карт снимется и кто
//      вообще не поедет из-за занятого номера тура. Обратный перевод ничего из
//      этого не вернёт (решение 132), поэтому цену называем ДО, а не в отчёте.
//   2. ПРОГРЕСС. Везём пачками по пять и показываем «7 из 20»: оборвалась связь —
//      человек видит, где остановилось, а не гадает.
//   3. ПРИЧИНА У КАЖДОГО. Решение владельца 23.09: кто не поехал — назван по
//      имени и с причиной, а не «часть не удалась».
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { moveImpactPreview, moveManyToLocation, type MoveImpact } from "@/lib/actions/depots";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import type { BulkExtraAction } from "@/components/locations/bulk-extra-actions";
import { BULK_MOVE_MAX, type BulkKind } from "@/lib/locations/bulk";

const CHUNK = 5;

type Row = { id: string; error: string };

export function BulkMoveBar({
  kind,
  ids,
  labels,
  locations,
  currentId,
  onCancel,
  onDone,
  dialogClassName,
  extraActions,
}: {
  kind: BulkKind;
  ids: string[];
  /** Имя объекта для отчёта: госномер или человек. Отчёт без имён нечитаем. */
  labels: Record<string, string>;
  locations: DepotInfo[];
  currentId: string;
  onCancel: () => void;
  onDone: () => void;
  /**
   * Класс корня диалога (портал в body). На ПК список страницы (xl:hidden) и
   * колонка держат по экземпляру панели, а портал под CSS списка не попадает —
   * без своего класса оба диалога встали бы в body друг на друге.
   */
  dialogClassName?: string;
  /**
   * Слот дополнительных действий (для «Связанных фирм»: «Передать пачкой»).
   * Кнопки встают рядом с «Переместить», подпись приходит уже переведённой,
   * `onRun` получает выбранные id. Без выбора кнопки недоступны.
   */
  extraActions?: BulkExtraAction[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [impact, setImpact] = useState<MoveImpact | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [failed, setFailed] = useState<Row[]>([]);
  const [moved, setMoved] = useState<number | null>(null);
  const [complaintsKept, setComplaintsKept] = useState(0);
  // Требования Warenschaden, оставшиеся в старом депо (267/268: Schaden-Nr. уже есть в
  // целевом или жалоба не переехала) — так же, как жалобы.
  const [warenschadenKept, setWarenschadenKept] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const others = locations.filter((l) => l.id !== currentId);
  const label = (l: DepotInfo) => depotLabel(l, t("depotHead"));
  const fill = (s: string, vals: Record<string, string | number>) =>
    Object.entries(vals).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), s);

  const pickTarget = (id: string) => {
    setTarget(id);
    setImpact(null);
    setError(null);
    if (!id) return;
    start(async () => {
      try {
        setImpact(await moveImpactPreview(kind, ids, id));
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const run = () => {
    setError(null);
    setDone(0);
    setComplaintsKept(0);
    setWarenschadenKept(0);
    start(async () => {
      const bad: Row[] = [];
      let ok = 0;
      let kept = 0;
      let wsKept = 0;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        try {
          const res = await moveManyToLocation(kind, part, target);
          for (const r of res) {
            if (r.ok) {
              ok += 1;
              kept += Number(r.result?.complaints_kept ?? 0);
              wsKept += Number(r.result?.warenschaden_kept ?? 0);
            } else bad.push({ id: r.id, error: r.error });
          }
        } catch (e) {
          // Пачка целиком не дошла (связь, права): остальные не пробуем —
          // иначе отчёт соврёт, будто их пытались перевезти.
          setError(tError(errorCode(e)));
          break;
        }
        setDone(Math.min(i + CHUNK, ids.length));
      }
      setMoved(ok);
      setComplaintsKept(kept);
      setWarenschadenKept(wsKept);
      setFailed(bad);
      router.refresh();
    });
  };

  // Причина с деталью (`errTourNumberTaken:T-101`) разбирает сам tError.
  const reason = (raw: string) => tError(raw);

  const finished = moved !== null;
  const backdrop = useBackdropDismiss(
    pending
      ? undefined
      : () => {
          if (finished) onDone();
          setOpen(false);
        },
  );

  return (
    <>
      {/* Панель выбора — СВЕРХУ списка и липкая (просьба владельца 23.09): внизу
          она садилась на нижнюю навигацию, и до кнопок приходилось тянуться
          мимо вкладок. `top-0` здесь — верх прокручиваемой области под шапкой
          приложения, поэтому счётчик и кнопки видны на любой прокрутке. */}
      <div className="sticky -top-4 z-30 -mx-4 mb-3 flex items-center gap-2 border-b border-border bg-card px-4 py-2.5 shadow-sm">
        <span className="text-sm font-medium">{fill(t("bulkSelected"), { n: ids.length })}</span>
        {ids.length >= BULK_MOVE_MAX && (
          <span className="text-xs text-muted-foreground">{fill(t("bulkLimitReached"), { n: BULK_MOVE_MAX })}</span>
        )}
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-10 rounded-full border border-border px-3 text-sm text-muted-foreground"
          >
            {t("cancel")}
          </button>
          {extraActions?.map((a) => (
            <button
              key={a.key}
              type="button"
              disabled={!ids.length}
              onClick={() => a.onRun(ids)}
              className="min-h-10 rounded-full border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
            >
              {a.label}
            </button>
          ))}
          <button
            type="button"
            disabled={!ids.length}
            onClick={() => setOpen(true)}
            className="min-h-10 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("locMove")}
          </button>
        </div>
      </div>

      {open &&
        createPortal(
          <div
            className={`fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60 p-0${dialogClassName ? ` ${dialogClassName}` : ""}`}
            role="dialog"
            aria-modal="true"
            {...backdrop}
          >
            <div
              className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
            >
              <p className="mb-2 text-base font-semibold">
                {fill(t("bulkSelected"), { n: ids.length })}
              </p>

              {!finished && (
                <>
                  <p className="mb-3 text-sm text-muted-foreground">{t(kind === "vehicle" ? "locMoveVehicleHint" : "locMoveEmployeeHint")}</p>
                  <select
                    value={target}
                    disabled={pending}
                    onChange={(e) => pickTarget(e.target.value)}
                    className="mb-3 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
                  >
                    <option value="">{t("locMoveTo")}</option>
                    {others.map((l) => (
                      <option key={l.id} value={l.id}>
                        {label(l)}
                      </option>
                    ))}
                  </select>

                  {impact && (
                    <div className="mb-3 space-y-1 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                      {impact.numberChanges > 0 && (
                        <p>
                          {fill(t(kind === "vehicle" ? "bulkImpactFleetNumbers" : "bulkImpactCodes"), {
                            n: impact.numberChanges,
                          })}
                        </p>
                      )}
                      {impact.cardsReleased > 0 && <p>{fill(t("bulkImpactCards"), { n: impact.cardsReleased })}</p>}
                      {impact.tourBlocked.map((b) => (
                        <p key={`${b.name}-${b.tour}`} className="text-danger">
                          {fill(t("bulkTourBlocked"), { name: b.name, tour: b.tour })}
                        </p>
                      ))}
                    </div>
                  )}

                  {done !== null && pending && (
                    <p className="mb-2 text-sm">{fill(t("bulkProgress"), { done, total: ids.length })}</p>
                  )}
                </>
              )}

              {finished && (
                <div className="mb-3 space-y-2 text-sm">
                  <p>{fill(t("bulkResultOk"), { n: moved ?? 0 })}</p>
                  {complaintsKept > 0 && (
                    <p className="text-warning">{fill(t("locMoveComplaintsKept"), { n: complaintsKept })}</p>
                  )}
                  {warenschadenKept > 0 && (
                    <p className="text-warning">{fill(t("uhbMoveKept"), { n: warenschadenKept })}</p>
                  )}
                  {failed.length > 0 && (
                    <>
                      <p className="text-danger">{fill(t("bulkResultFail"), { n: failed.length })}</p>
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {failed.map((f) => (
                          <li key={f.id}>
                            <span className="font-medium text-foreground">{labels[f.id] ?? f.id}</span> — {reason(f.error)}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}

              {error && <p className="mb-2 text-sm text-danger">{error}</p>}

              <div className="flex justify-end gap-2">
                {!finished ? (
                  <>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => setOpen(false)}
                      className="min-h-11 rounded-full border border-border px-4 text-sm text-muted-foreground"
                    >
                      {t("cancel")}
                    </button>
                    <button
                      type="button"
                      disabled={!target || pending}
                      onClick={run}
                      className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
                    >
                      {t("locMove")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onDone();
                    }}
                    className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
                  >
                    {t("cancel")}
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
