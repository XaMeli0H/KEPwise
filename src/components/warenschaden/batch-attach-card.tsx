"use client";

// Группа без UHB в пачке «Из файлов»: приложить к требованию по посылке, если оно есть;
// иначе файлы не сохраняются (спек «Приход бумаги»).
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import type { BatchAttachCard } from "@/lib/warenschaden/batch";
import type { WarenschadenFileKind } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";
import { FileKindSelect, FileLine, primaryBtn, secondaryBtn } from "./batch-parts";

export function AttachCardView({
  card,
  busy,
  onKind,
  onAttach,
  onDismiss,
  onConsent,
}: {
  card: BatchAttachCard;
  busy: boolean;
  onKind: (id: string, kind: WarenschadenFileKind) => void;
  onAttach: () => void;
  onDismiss: () => void;
  /** «Zustimmen» (272): диалог согласия и переобработка файлов, которым нужен ИИ. */
  onConsent: () => void;
}) {
  const { t, tf } = useI18n();
  const saving = card.status === "saving";
  const locked = card.status !== "ready" || busy;
  const needsConsent = card.reads.some((r) => r.error === "ai_consent_required");
  return (
    <div className="space-y-3 rounded-2xl bg-card p-3 shadow-sm">
      <p className="flex items-start gap-1.5 text-sm font-medium">
        <AppIcon name="warn" className="mt-0.5 size-4 shrink-0 text-warning" />
        <span className="min-w-0 break-words">
          {card.parcelBase ? tf("uhbBatchNoUhb", { parcel: card.parcelBase }) : t("uhbBatchNoParcel")}
        </span>
      </p>
      <ul className="space-y-2">
        {card.reads.map((r) => (
          <FileLine key={r.id} read={r}>
            {card.existing && card.status === "ready" && (
              <FileKindSelect value={card.kinds[r.id] ?? "other"} disabled={locked} onChange={(k) => onKind(r.id, k)} />
            )}
          </FileLine>
        ))}
      </ul>
      {needsConsent && card.status === "ready" && (
        <button type="button" onClick={onConsent} disabled={busy} className={primaryBtn}>
          {t("aiConsentAgree")}
        </button>
      )}
      {card.status === "saved" && card.existing ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <AppIcon name="ok" className="size-4 text-success" />
          <span className="text-success">{t("uhbBatchSaved")}</span>
          <Link prefetch={false} href={`/warenschaden/${card.existing.id}`} className="font-medium underline">
            {t("cbatchOpenExisting")}
          </Link>
        </p>
      ) : card.existing ? (
        <>
          <p className="text-xs text-muted-foreground">
            <Link prefetch={false} href={`/warenschaden/${card.existing.id}`} className="font-medium underline">
              {t("uhbTitle")} · {t(`uhbStatus_${card.existing.status}`)}
            </Link>
          </p>
          {card.error && (
            <p role="alert" className="text-xs text-danger">
              {card.error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onAttach} disabled={locked} aria-busy={saving} className={primaryBtn}>
              {saving ? t("uhbSaving") : t("uhbBatchAttach")}
            </button>
            <button type="button" onClick={onDismiss} disabled={locked} className={secondaryBtn}>
              {t("uhbBatchDismiss")}
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {card.parcelBase && <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("uhbBatchNotSaved")}</p>}
          <button type="button" onClick={onDismiss} className="min-h-11 rounded-full border border-border px-4 text-sm">
            {t("uhbBatchDismiss")}
          </button>
        </div>
      )}
    </div>
  );
}
