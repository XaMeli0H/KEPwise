"use client";

// Перемещение машины или сотрудника в другую локацию компании (132).
// Открывается из меню «⋯» карточки (последний пункт: редкое действие),
// адрес `?move=1`; панель снизу через портал, как у Tourenplanung.
// Подтверждение словами: что уедет вместе с объектом и что оборвётся.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { createPortal } from "react-dom";
import { moveEmployeeToLocation, moveImpactPreview, moveVehicleToLocation, type MoveImpact } from "@/lib/actions/depots";
import { MoveImpactLines } from "@/components/locations/move-impact-lines";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import { startBulkSelection } from "@/components/locations/bulk-select";
import { BULK_LIST_PATH } from "@/lib/locations/bulk";

const subscribeNoop = () => () => {};

export function MoveToLocation({
  kind,
  id,
  name,
  currentId,
  locations,
  basePath,
}: {
  kind: "vehicle" | "employee";
  id: string;
  name: string;
  currentId: string;
  locations: DepotInfo[];
  /** Куда вернуться после закрытия — карточка без `?move=1`. */
  basePath: string;
}) {
  const { t, tf, tError } = useI18n();
  const [target, setTarget] = useState("");
  // Что поедет вместе и что не поедет (291) — до подтверждения, как в массовом переводе.
  const [impact, setImpact] = useState<{ target: string; impact: MoveImpact } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Переезд прошёл, но возврат карты не попал в журнал: панель не закрываем, иначе
  // человек уйдёт с мыслью «всё хорошо», а в истории карты останется дыра.
  const [warning, setWarning] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Переезд уже случился: карточки переехавшего в ЭТОЙ локации больше нет,
  // поэтому закрывать панель надо в список, а не на карточку — иначе человек
  // упирается в «не найдено» на странице того, кого сам только что перевёл.
  const [moved, setMoved] = useState(false);
  const router = useRouter();
  const leave = useLeave();
  const others = locations.filter((l) => l.id !== currentId);
  const current = locations.find((l) => l.id === currentId);
  const label = (l: DepotInfo) => depotLabel(l, t("depotHead"));
  // Список своей локации: переводят пачкой, и следующий человек — здесь же.
  const listPath = BULK_LIST_PATH[kind];
  // Панель открыта переходом из меню «⋯» — закрывает её шаг назад, а не replace: тот клал
  // карточку в историю второй раз (17.10). Перевели — карточки здесь больше нет, в список.
  const close = () => (moved ? router.replace(listPath) : leave.back(basePath));
  // Портал в document.body на сервере не отрисовать: без этой защиты страница
  // с открытой панелью в адресе отдаёт React #419 и дорисовывается уже клиентом.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const backdrop = useBackdropDismiss(close);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/60" {...backdrop} role="dialog" aria-modal="true">
      <div
        className="w-full max-w-lg rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-base font-semibold">{t("locMoveTo")}</p>
            <p className="truncate text-xs text-muted-foreground">
              {name} · {t("locCurrent")}: {current ? label(current) : "—"}
            </p>
          </div>
          <button type="button" onClick={close} aria-label={t("cancel")} className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">✕</button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t(kind === "vehicle" ? "locMoveVehicleHint" : "locMoveEmployeeHint")}</p>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        {warning && (
          <p role="status" className="mt-2 text-sm text-warning">
            {warning}
          </p>
        )}
        {/* Отсюда же — переход к выбору нескольких (просьба владельца 23.09):
            человек уже нажал «Переместить в…», и мысль «их тут не один» приходит
            именно здесь. Объект, с карточки которого пришли, отмечаем сразу,
            чтобы не искать его в списке заново. */}
        {others.length > 0 && (
          <button
            type="button"
            onClick={() => {
              // Режим включается здесь, а запись в историю хук делает уже на
              // корне раздела — иначе на ПК pushState колонки обрывал этот replace (D1).
              startBulkSelection(kind, [id], currentId);
              router.replace(listPath);
            }}
            className="mt-3 min-h-11 w-full rounded-xl border border-border px-3 text-sm text-foreground hover:bg-muted"
          >
            {t("bulkPickSeveral")}
          </button>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={target}
            onChange={(e) => {
              const next = e.target.value;
              setTarget(next);
              setImpact(null);
              if (!next) return;
              // Предпросмотр — подсказка: не прочитался, значит переезд всё равно скажет
              // причину отказа сам, а окно не ломаем.
              moveImpactPreview(kind, [id], next)
                .then((res) => setImpact({ target: next, impact: res }))
                .catch(() => setImpact(null));
            }}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
            aria-label={t("locMoveTo")}
          >
            <option value="">{t("locMoveTo")}</option>
            {others.map((l) => (
              <option key={l.id} value={l.id}>{label(l)}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!target || pending}
            onClick={() => {
              const to = others.find((l) => l.id === target);
              if (!to) return;
              if (!window.confirm(tf("locMoveConfirm", { name, location: label(to) }))) return;
              setError(null);
              setWarning(null);
              start(async () => {
                try {
                  const res =
                    kind === "vehicle"
                      ? await moveVehicleToLocation(id, target)
                      : await moveEmployeeToLocation(id, target);
                  // Переезд состоялся; карты сняты, а записи о возврате нет — говорим об
                  // этом и оставляем панель открытой (сам переезд уже не отменить).
                  setMoved(true);
                  // Жалобы, чья Task Auftraggeber уже есть в новой локации, остались в старой
                  // (иначе unique уронил бы весь перевод) — человек должен это знать.
                  const kept = Number(res?.complaints_kept ?? 0);
                  // Требования Warenschaden — то же: остались в старом депо (Schaden-Nr. уже
                  // есть в новом или их жалоба не переехала, 267/268).
                  const wsKept = Number(res?.warenschaden_kept ?? 0);
                  const warnings = [
                    res?.cards_journal_unread || res?.cards_journal_missing ? t("locMoveCardsJournalWarn") : "",
                    kept > 0 ? tf("locMoveComplaintsKept", { n: kept }) : "",
                    wsKept > 0 ? tf("uhbMoveKept", { n: wsKept }) : "",
                  ].filter(Boolean);
                  if (warnings.length) {
                    // Панель держим открытой: человек обязан прочитать про дыру
                    // в журнале карты и про оставшиеся жалобы. Страницу под ней НЕ
                    // обновляем — карточки переехавшего в этой локации уже нет, и
                    // refresh увёл бы с предупреждения на «не найдено». Закроет —
                    // уйдёт в список.
                    setWarning(warnings.join(" "));
                    return;
                  }
                  router.replace(listPath);
                  router.refresh();
                } catch (e) {
                  setError(tError(errorCode(e)));
                }
              });
            }}
            className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("locMove")}
          </button>
        </div>
        {/* Ответ для прежнего выбора (человек успел сменить локацию) не показываем. */}
        {impact && impact.target === target && (
          <div className="mt-3">
            <MoveImpactLines impact={impact.impact} kind={kind} locations={locations} currentId={currentId} />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
