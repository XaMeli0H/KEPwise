"use client";

// Пометка ДТП ошибочным — единственный обратный путь, и он в два шага.
//
// КНОПКИ «УДАЛИТЬ» ЗДЕСЬ НЕТ ВОВСЕ, и это не забывчивость: страж в базе (164)
// удаление не пропустит, а кнопка, которая всегда отказывает, — худший вид
// обещания. Вместо неё рядом стоит строка, ПОЧЕМУ так: по ДТП мог уже уйти
// документ страховой.
//
// Причина обязательна: пометка без причины — то же молчаливое стирание, через
// полгода никто не вспомнит, почему происшествие выпало из счётчиков и ленты.
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { unvoidAccident, voidAccident } from "@/lib/actions/accidents";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function AccidentVoidDialog({ accidentId }: { accidentId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toggle = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    setError(null);
    requestAnimationFrame(() => toggle.current?.focus());
  };

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("accNoDeleteHint")}</p>

      {!open ? (
        <Button
          ref={toggle}
          type="button"
          variant="secondary"
          className="w-full border border-danger/40 bg-transparent! text-danger!"
          onClick={() => setOpen(true)}
        >
          {t("accVoid")}
        </Button>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim() || pending) return;
            setError(null);
            startTransition(async () => {
              try {
                await voidAccident(accidentId, reason);
                router.refresh();
              } catch (e) {
                setError(errorCode(e) ?? "error");
              }
            });
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              event.preventDefault();
              close();
            }
          }}
          className="space-y-2"
        >
          <div>
            <Label htmlFor={`acc-void-reason-${accidentId}`}>{t("accVoidReason")}</Label>
            <Input
              autoFocus
              id={`acc-void-reason-${accidentId}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">{t("accVoidHint")}</p>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {tError(error)}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={close} disabled={pending} className="shrink-0">
              {t("cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={!reason.trim()} loading={pending} className="flex-1">
              {t("accVoid")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/**
 * Возврат помеченного ДТП в работу — второй шаг того же разговора.
 *
 * Пометку ставят с обочины и по чужой подсказке («это не наша машина»), а через
 * час выясняется, что наша. Кнопка в два шага: возврат меняет счётчики, ленту
 * сроков и напоминания у всей фирмы. Подписи, акты и собранный бланк никуда не
 * девались — именно поэтому «завести заново» возвратом не заменить.
 */
export function AccidentUnvoidButton({ accidentId }: { accidentId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      {armed && <p className="text-sm">{t("accUnvoidConfirm")}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}
      <div className="flex gap-2">
        {armed && (
          <Button type="button" variant="secondary" disabled={pending} onClick={() => setArmed(false)}>
            {t("cancel")}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          loading={pending}
          className="flex-1"
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            setError(null);
            startTransition(async () => {
              try {
                await unvoidAccident(accidentId);
                setArmed(false);
                router.refresh();
              } catch (e) {
                setArmed(false);
                setError(errorCode(e) ?? "error");
              }
            });
          }}
        >
          {t("accUnvoid")}
        </Button>
      </div>
    </section>
  );
}
