"use client";

// «Пересчитать аудит» — единственный способ догнать находки вручную (решение 26): экран
// сам НИЧЕГО не считает и не пишет на открытии, иначе у права «просмотр» и у организации
// в режиме чтения обычный GET молча отказывал бы на записи.
//
// Числа ответа показываем человеку: он нажал кнопку и ждёт. «Готово» без чисел не
// отличает «пересчитал 400 находок» от «пересчитал ноль, потому что данных нет».
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { errorCode } from "@/lib/i18n/action-errors";
import { recomputeAuditNow } from "@/lib/actions/fuel-audit";
import { Button } from "@/components/ui/button";

export function AuditRecomputeButton() {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);

  const click = () =>
    run(async () => {
      setStatus(null);
      try {
        const r = await recomputeAuditNow();
        const done = interpolate(t("auditRecomputeDone"), { n: r.written ?? 0 });
        if (!r.ok) {
          // Часть находок не записалась — это не «готово»: молчание здесь означало бы,
          // что человек считает список полным.
          setStatus({ text: `${done} · ${tError(r.error)}`, warn: true });
          router.refresh();
          return;
        }
        setStatus({ text: done, warn: false });
        router.refresh();
      } catch (e) {
        setStatus({ text: tError(errorCode(e)), warn: true });
      }
    });

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" onClick={click} loading={pending} disabled={pending}>
        {t("auditRecompute")}
      </Button>
      {status && (
        <p role="status" className={`text-right text-xs ${status.warn ? "text-warning" : "text-muted-foreground"}`}>
          {status.text}
        </p>
      )}
    </div>
  );
}
