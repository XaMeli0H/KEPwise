"use client";

// Последний шаг: Europäischer Unfallbericht в PDF.
//
// ПОЧЕМУ ПРИЧИНА СТОИТ У КНОПКИ, А НЕ ПРИХОДИТ ПОСЛЕ НАЖАТИЯ. Без подписи
// водителя бланк не документ, а черновик, и отказ после нажатия человек читает
// как поломку. Поэтому кнопка выключена, а рядом написано, чего не хватает
// (спек § 5.3, шаг 8 плана).
//
// Прежний файл новой сборкой НЕ стирается: он мог уже уйти страховой. Ссылка
// всегда ведёт на последний собранный.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { buildUnfallbericht } from "@/lib/actions/accidents";
import { StepCard } from "@/components/incidents/accident-steps";
import { Button } from "@/components/ui/button";

export function AccidentReportBlock({
  accidentId,
  canEdit,
  active,
  ready,
  /** Ключ причины из reportReadiness — переводится как отказ экшена. */
  reasonKey,
  /** Подписанная ссылка на последний собранный PDF; `null` — ещё не собирали. */
  reportUrl,
  /** «собран 20.09.2026 10:15» — собрал сервер в поясе фирмы. */
  builtAtLabel,
  /**
   * Имя файла для человека («Unfallbericht – K-AB 123 – Фирма – 20.09.2026.pdf»).
   * Ссылка Storage кросс-доменная, и `download` браузер у неё пропускает — имя
   * понадобится общему пути скачивания (спек 02.10 § 1).
   */
  reportFileName = null,
}: {
  accidentId: string;
  canEdit: boolean;
  active: boolean;
  ready: boolean;
  reasonKey: string | null;
  reportUrl: string | null;
  builtAtLabel: string | null;
  reportFileName?: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <StepCard step="report" active={active} title={t("accReport")}>
      {reportUrl ? (
        <p className="text-sm">
          <a href={reportUrl} target="_blank" rel="noopener" download={reportFileName ?? undefined} className="text-blue-600 hover:underline">
            📄 {t("accReportOpen")}
          </a>
          {builtAtLabel && (
            <span className="text-xs text-muted-foreground">
              {" · "}
              {t("accReportBuiltAt").replace("{date}", builtAtLabel)}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("accReportHint")}</p>
      )}

      {canEdit && (
        <>
          <Button
            type="button"
            loading={pending}
            disabled={!ready}
            onClick={() => {
              setError(null);
              startTransition(async () => {
                try {
                  await buildUnfallbericht(accidentId);
                  router.refresh();
                } catch (e) {
                  setError(errorCode(e) ?? "error");
                }
              });
            }}
          >
            {reportUrl ? t("accReportRebuild") : t("accReportBuild")}
          </Button>
          {/* Чего не хватает — словами и ДО нажатия. */}
          {!ready && reasonKey && (
            <p className="text-[11px] leading-snug text-muted-foreground">{tError(reasonKey)}</p>
          )}
          {reportUrl && (
            <p className="text-[11px] leading-snug text-muted-foreground">{t("accReportHint")}</p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {tError(error)}
            </p>
          )}
        </>
      )}
    </StepCard>
  );
}
