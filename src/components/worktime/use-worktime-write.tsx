"use client";

// Запись «Рабочего времени» с причиной (§ 6.5 спека).
//
// Выгруженный месяц правится только с причиной — она уходит в журнал для Zoll. Если
// месяц выгружен (или изменён после выгрузки), причину спрашиваем ДО записи; если
// сервер всё же ответил errWorktimeReasonRequired (выгрузку сделали в соседней
// вкладке, перенос задел другой выгруженный месяц) — спрашиваем и повторяем.
// Последняя причина подставляется в поле: правка десяти дней подряд — десять Enter,
// а не десять раз набрать одно и то же.
import { useCallback, useRef, useState } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { WtModal, modalButton, modalPrimary } from "./modal";

export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string } | { ok: false; cancelled: true };

export interface AskOptions {
  /** Заголовок окна (уже переведён). */
  title: string;
  hint?: string;
  initial?: string;
  /** Пустую причину не принимать. */
  required?: boolean;
  confirmLabel?: string;
  /**
   * Куда вернуть фокус после окна. Не задано — элемент, активный при открытии
   * (кнопка). Строка дня передаёт цель из своего blur: в момент открытия окна
   * активен уже <body>.
   */
  returnFocus?: Element | null;
}

type Pending = Omit<AskOptions, "returnFocus"> & { resolve: (v: string | null) => void; returnFocus: Element | null };

/** Окно «укажи причину». `ask` → текст или null (отменили). */
export function useReasonPrompt() {
  const [pending, setPending] = useState<Pending | null>(null);
  const ask = useCallback(
    (opts: AskOptions) =>
      new Promise<string | null>((resolve) =>
        setPending({
          ...opts,
          resolve,
          returnFocus: opts.returnFocus ?? (typeof document === "undefined" ? null : document.activeElement),
        }),
      ),
    [],
  );
  const settle = (v: string | null) =>
    setPending((p) => {
      p?.resolve(v);
      // Фокус — туда, где он был до окна (строка дня, поле), иначе Tab начинается с начала страницы.
      const back = p?.returnFocus;
      if (back instanceof HTMLElement && back.isConnected) setTimeout(() => back.focus({ preventScroll: true }), 0);
      return null;
    });
  const dialog = pending ? <ReasonDialog pending={pending} onDone={settle} /> : null;
  return { ask, dialog };
}

function ReasonDialog({ pending, onDone }: { pending: Pending; onDone: (v: string | null) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(pending.initial ?? "");
  const blocked = pending.required !== false && text.trim() === "";
  const submit = () => {
    if (!blocked) onDone(text.trim());
  };
  return (
    <WtModal title={pending.title} onClose={() => onDone(null)}>
      {pending.hint ? <p className="mb-2 text-xs text-muted-foreground">{pending.hint}</p> : null}
      <textarea
        autoFocus
        value={text}
        maxLength={500}
        rows={3}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        aria-label={pending.title}
        className="w-full rounded-xl border border-border bg-card px-3 py-2 text-base outline-none ring-blue-500 focus:ring-2"
      />
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={() => onDone(null)} className={modalButton}>
          {t("cancel")}
        </button>
        <button type="button" onClick={submit} disabled={blocked} className={modalPrimary}>
          {pending.confirmLabel ?? t("save")}
        </button>
      </div>
    </WtModal>
  );
}

/**
 * `run(fn)` — вызвать действие с причиной, когда она нужна. Ошибка — код для tError,
 * отмена окна причины — `cancelled` (ничего не записано, сообщать нечего).
 */
export function useWorktimeWrite(needsReason: boolean) {
  const { t } = useI18n();
  const { ask, dialog } = useReasonPrompt();
  const last = useRef("");

  const askExportReason = useCallback(async (returnFocus?: Element | null) => {
    const r = await ask({
      title: t("wtReasonTitle"),
      hint: t("wtReasonHint"),
      initial: last.current,
      required: true,
      returnFocus,
    });
    if (r !== null) last.current = r;
    return r;
  }, [ask, t]);

  const run = useCallback(
    async <T,>(
      fn: (reason?: string) => Promise<T>,
      opts: { returnFocus?: Element | null } = {},
    ): Promise<WriteResult<T>> => {
      let reason: string | undefined;
      if (needsReason) {
        const r = await askExportReason(opts.returnFocus);
        if (r === null) return { ok: false, cancelled: true };
        reason = r;
      }
      try {
        return { ok: true, value: await fn(reason) };
      } catch (e) {
        const code = errorCode(e) ?? "error";
        if (code !== "errWorktimeReasonRequired" || reason !== undefined) return { ok: false, error: code };
      }
      // Сервер потребовал причину, которую мы не спросили заранее.
      const r = await askExportReason(opts.returnFocus);
      if (r === null) return { ok: false, cancelled: true };
      try {
        return { ok: true, value: await fn(r) };
      } catch (e) {
        return { ok: false, error: errorCode(e) ?? "error" };
      }
    },
    [needsReason, askExportReason],
  );

  return { run, ask, dialog };
}
