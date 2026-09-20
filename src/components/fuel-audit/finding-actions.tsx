"use client";

// Разбор находки: «Проверено», «Объяснено» (с заметкой) и «Вернуть в открыто» (решение 36).
//
// Почему возврат в открыто стоит рядом, а не спрятан: разобрали неверно — это чинится, а
// не остаётся закрытым навсегда. Подпись под разбором ставит сервер из сессии, клиент её
// не присылает вовсе (страж 158), поэтому здесь нет ни одного поля «кто».
//
// Заметка обязательна только для «Объяснено»: «проверено» значит «я смотрел», а
// «объяснено» — «я знаю причину», и причина без слов не существует. При «Проверено» и при
// возврате в открыто мы отправляем УЖЕ СОХРАНЁННУЮ заметку обратно: действие пишет поле
// целиком, и пустая строка стёрла бы объяснение, написанное коллегой неделю назад.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setFindingStatus } from "@/lib/actions/fuel-audit";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { FuelAuditFindingStatus } from "@/types/database";

/** Столько же, сколько принимает действие: объяснение в два-три предложения. */
const NOTE_MAX = 500;

export function FindingActions({
  id,
  status,
  note,
}: {
  id: string;
  status: FuelAuditFindingStatus;
  /** Заметка, которая уже лежит на находке: её же возвращаем при смене статуса. */
  note: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(note);
  const [error, setError] = useState<string | null>(null);

  const save = (next: FuelAuditFindingStatus, value: string) =>
    run(async () => {
      setError(null);
      try {
        const r = await setFindingStatus(id, next, value);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        setOpen(false);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });

  return (
    <div className="mt-2 space-y-2">
      {!open && (
        <div className="flex flex-wrap gap-2">
          {status !== "checked" && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => save("checked", note)}
              loading={pending}
              disabled={pending}
              className="flex-1 px-3 text-xs sm:flex-initial"
            >
              {t("auditStatusChecked")}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setError(null);
              setText(note);
              setOpen(true);
            }}
            disabled={pending}
            className="flex-1 px-3 text-xs sm:flex-initial"
          >
            {t("auditStatusExplained")}
          </Button>
          {status !== "open" && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => save("open", note)}
              loading={pending}
              disabled={pending}
              className="px-3 text-xs text-muted-foreground"
            >
              {t("auditStatusReopen")}
            </Button>
          )}
        </div>
      )}

      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) {
              setError(t("findingNoteRequired"));
              return;
            }
            save("explained", text);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pending) {
              e.preventDefault();
              setOpen(false);
            }
          }}
          className="space-y-2 rounded-xl border border-border p-3"
        >
          <div>
            <Label htmlFor={`${uid}-note`}>{t("auditNoteLabel")}</Label>
            <Input
              id={`${uid}-note`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={NOTE_MAX}
              placeholder={t("auditNoteHint")}
              autoFocus
              required
            />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending} className="shrink-0 px-3 text-xs">
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
              {t("save")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
