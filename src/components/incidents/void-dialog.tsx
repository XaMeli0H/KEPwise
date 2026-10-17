"use client";

// Два необратимых действия карточки штрафа, оба в два шага.
//
// «Ошибочный» — основной путь: штраф на чужую машину находят уже после отправки
// Anhörungsbogen, и след правки должен остаться. Причина обязательна: пометка
// без причины — то же молчаливое стирание, через полгода никто не вспомнит,
// почему штраф выпал из счётчиков.
//
// «Удалить» — узкая дверь: только запись без файлов и без единой даты исхода.
// Это держит страж в базе, а не только экран, и его отказ мы доносим словами —
// «удалить нельзя, есть файлы; пометь ошибочным», а не «Ошибка».
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { deleteFine, unvoidFine, voidFine } from "@/lib/actions/fines";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function VoidDialog({ fineId }: { fineId: string }) {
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

  if (!open) {
    return (
      <Button
        ref={toggle}
        type="button"
        variant="secondary"
        className="w-full border border-danger/40 bg-transparent! text-danger!"
        onClick={() => setOpen(true)}
      >
        {t("fineVoid")}
      </Button>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason.trim() || pending) return;
        setError(null);
        startTransition(async () => {
          try {
            await voidFine(fineId, reason);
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
        <Label htmlFor={`void-reason-${fineId}`}>{t("fineVoidReason")}</Label>
        <Input
          autoFocus
          id={`void-reason-${fineId}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">{t("fineVoidHint")}</p>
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
          {t("fineVoid")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Возврат помеченного штрафа в работу — второй шаг того же разговора.
 *
 * Пометку ставят по чужой подсказке («этот штраф не наш»), а через час
 * выясняется, что наш. Кнопка в два шага, как «Удалить»: возврат меняет
 * счётчики, статистику и напоминания у всей фирмы, и случайного нажатия здесь
 * быть не должно. Причина пометки исчезает вместе с ней, но обе отметки
 * остаются в истории карточки.
 */
export function UnvoidFineButton({ fineId }: { fineId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      {armed && <p className="text-sm">{t("fineUnvoidConfirm")}</p>}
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
                await unvoidFine(fineId);
                setArmed(false);
                router.refresh();
              } catch (e) {
                setArmed(false);
                setError(errorCode(e) ?? "error");
              }
            });
          }}
        >
          {t("fineUnvoid")}
        </Button>
      </div>
    </div>
  );
}

export function DeleteFineButton({ fineId }: { fineId: string }) {
  const { t, tError } = useI18n();
  const leave = useLeave();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("fineDeleteHint")}</p>
      {armed && <p className="text-sm text-danger">{t("fineDeleteConfirm")}</p>}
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
          className="flex-1 border border-danger/40 bg-transparent! text-danger!"
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            setError(null);
            startTransition(async () => {
              try {
                await deleteFine(fineId);
                // Штрафа больше нет — шаг назад к списку (с его фильтрами), а не replace: тот
                // клал список в историю второй раз (17.10).
                leave.back("/incidents/fines", { refresh: true });
              } catch (e) {
                setArmed(false);
                setError(errorCode(e) ?? "error");
              }
            });
          }}
        >
          {t("delete")}
        </Button>
      </div>
    </div>
  );
}
