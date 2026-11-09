"use client";

// Кнопки оригинала Digitaler Fahrzeugschein на карточке машины (спек §6.1): переходы
// состояния, меню «⋯» (оригинал удалён, на каком телефоне, история) и «Это ошибка» в
// истории блока. Рисуется только тому, у кого право правки автопарка (`canEditRight`):
// на архивной машине остаются уборка («Оригинал удалён», отмена ошибки), выдачи нет (`grow`).
import { useEffect, useState, useTransition } from "react";
import {
  markDfzActivated,
  markDfzInvalidated,
  markDfzQrDiscarded,
  markDfzQrIssued,
  updateDfzHolderNote,
  voidDfzEvent,
} from "@/lib/actions/dfz";
import type { DfzBlockKind } from "@/lib/dfz/block-text";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

type Res = { ok: boolean; error?: string };

/** Запуск действия DFZ: ответ `{ ok:false }` и брошенный ActionError — одна строка ошибки. */
export function useDfzRun() {
  const { tError } = useI18n();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(fn: () => Promise<Res>, onOk?: () => void) {
    setError(null);
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) onOk?.();
        else setError(tError(r.error));
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }
  return { pending, error, run, setError };
}

/** Строка истории блока: заголовок готов на сервере. */
export type DfzHistoryRow = {
  id: string;
  date: string;
  title: string;
  detail: string;
  voided: boolean;
  /** Человеческая, не отменённая запись — её можно отменить («Это ошибка»). */
  canVoid: boolean;
};

type Mode = null | "qr" | "activate" | "already" | "discard" | "invalidate" | "holder" | "history";

/** Прокрутка к блоку по `?dfz=1` (из акта передачи, спек §6.2). */
export function DfzScrollIntoView() {
  useEffect(() => {
    document.getElementById("veh-dfz")?.scrollIntoView({ block: "start" });
  }, []);
  return null;
}

/** «Это ошибка» с причиной — обязательной, как у остальных отмен в журнале. */
export function DfzVoidButton({ eventId, label, ariaLabel }: { eventId: string; label?: string; ariaLabel?: string }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useDfzRun();
  if (!asking) {
    return (
      <Button type="button" variant="ghost" className="min-h-9 px-3 text-xs" aria-label={ariaLabel} onClick={() => setAsking(true)}>
        {label ?? t("dfzBtnVoid")}
      </Button>
    );
  }
  const id = `dfz-void-${eventId}`;
  return (
    <div className="mt-2 w-full space-y-2">
      <Label htmlFor={id}>{t("dfzVoidReason")}</Label>
      <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={() => setAsking(false)} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          variant="danger"
          className="flex-1"
          loading={pending}
          disabled={!reason.trim()}
          onClick={() => run(() => voidDfzEvent({ eventId, reason }), () => setAsking(false))}
        >
          {t("dfzBtnVoid")}
        </Button>
      </div>
    </div>
  );
}

export function DfzOriginalActions({
  vehicleId,
  kind,
  grow,
  holderNote,
  holderDefault = "",
  history,
}: {
  vehicleId: string;
  kind: DfzBlockKind;
  /** Выдача и активация — не на архивной машине. */
  grow: boolean;
  holderNote: string;
  /** Телефон, записанный у фирмы последним, — подставляется в «QR-код получен», пока у
   *  машины своего нет: документы фирмы обычно на одном телефоне (владелец 09.11). */
  holderDefault?: string;
  history: DfzHistoryRow[];
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>(null);
  const [menu, setMenu] = useState(false);
  const [on, setOn] = useState("");
  const [text, setText] = useState("");
  const { pending, error, run, setError } = useDfzRun();

  function open(m: Exclude<Mode, null>) {
    setMenu(false);
    setError(null);
    // Сегодня — по часам устройства, и только при открытии формы (на сервере его не считаем).
    setOn(localToday());
    setText(m === "qr" ? holderNote || holderDefault : m === "holder" ? holderNote : "");
    setMode((cur) => (cur === m ? null : m));
  }
  const done = () => setMode(null);

  function submit() {
    if (mode === "qr") run(() => markDfzQrIssued({ vehicleId, on, holderNote: text }), done);
    else if (mode === "activate" || mode === "already") run(() => markDfzActivated({ vehicleId, on }), done);
    else if (mode === "discard") run(() => markDfzQrDiscarded({ vehicleId, on }), done);
    else if (mode === "invalidate") run(() => markDfzInvalidated({ vehicleId, on, note: text }), done);
    else if (mode === "holder") run(() => updateDfzHolderNote({ vehicleId, holderNote: text }), done);
  }

  const stateButtons: { mode: Exclude<Mode, null>; label: string }[] = [];
  if (grow && kind === "none") {
    stateButtons.push({ mode: "qr", label: t("dfzBtnQrIssued") }, { mode: "already", label: t("dfzBtnAlreadyInApp") });
  }
  if (grow && kind === "qr") stateButtons.push({ mode: "activate", label: t("dfzBtnActivated") });
  if (grow && (kind === "qr_expired" || kind === "invalid")) stateButtons.push({ mode: "qr", label: t("dfzBtnNewQr") });
  // «QR не использован» — у любого полученного QR-кода, не только просроченного: машину
  // списали до сканирования — свежий код снимают сразу (иначе напоминание об архиве висит 10 дней).
  if (kind === "qr" || kind === "qr_expired") stateButtons.push({ mode: "discard", label: t("dfzBtnQrDiscarded") });

  const menuItems: { mode: Exclude<Mode, null>; label: string }[] = [];
  if (kind === "active") menuItems.push({ mode: "invalidate", label: t("dfzBtnInvalidate") });
  if (kind === "active" || kind === "qr" || kind === "qr_expired") menuItems.push({ mode: "holder", label: t("dfzBtnEditHolder") });
  menuItems.push({ mode: "history", label: t("dfzBtnHistory") });

  const title = [...stateButtons, ...menuItems].find((b) => b.mode === mode)?.label ?? "";
  const withDate = mode !== null && mode !== "holder" && mode !== "history";

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        {stateButtons.map((b) => (
          <Button
            key={b.mode}
            type="button"
            variant={b.mode === "discard" ? "secondary" : "primary"}
            className="min-h-10 px-4"
            onClick={() => open(b.mode)}
          >
            {b.label}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          className="ml-auto min-h-10 px-3"
          aria-label={t("more")}
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
        >
          ⋯
        </Button>
      </div>

      {menu && (
        <div className="mt-2 flex flex-col gap-1 rounded-xl border border-border p-1">
          {menuItems.map((b) => (
            <Button
              key={b.mode}
              type="button"
              variant="ghost"
              className={`min-h-10 justify-start px-3 ${b.mode === "invalidate" ? "text-danger" : ""}`}
              onClick={() => open(b.mode)}
            >
              {b.label}
            </Button>
          ))}
        </div>
      )}

      {mode === "history" && (
        <div className="mt-3 rounded-xl border border-border p-3">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">{t("dfzBtnHistory")}</p>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("dfzHistoryNone")}</p>
          ) : (
            <ul className="space-y-2">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-2 border-b border-border/60 pb-2 text-sm last:border-0">
                  <div className={`min-w-0 ${h.voided ? "text-muted-foreground line-through" : ""}`}>
                    <p className="break-words">{h.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {h.date}
                      {h.voided ? ` · ${t("dfzVoided")}` : ""}
                      {h.detail ? ` · ${h.detail}` : ""}
                    </p>
                  </div>
                  {h.canVoid && <DfzVoidButton eventId={h.id} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {mode !== null && mode !== "history" && (
        <div className="mt-3 space-y-2 rounded-xl border border-border p-3">
          <p className="text-sm font-semibold">{title}</p>
          {withDate && (
            <div>
              <Label htmlFor="dfz-original-date">{t("dfzFieldDate")}</Label>
              <Input id="dfz-original-date" type="date" value={on} onChange={(e) => setOn(e.target.value)} required />
            </div>
          )}
          {(mode === "qr" || mode === "holder") && (
            <div>
              <Label htmlFor="dfz-holder">{t("dfzHolderNote")}</Label>
              <Input id="dfz-holder" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
            </div>
          )}
          {mode === "invalidate" && (
            <div>
              <Label htmlFor="dfz-invalid-note">{t("note")}</Label>
              <Input id="dfz-invalid-note" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
            </div>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={done} disabled={pending}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant={mode === "invalidate" ? "danger" : "primary"}
              className="flex-1"
              loading={pending}
              disabled={withDate && !on}
              onClick={submit}
            >
              {t("save")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
