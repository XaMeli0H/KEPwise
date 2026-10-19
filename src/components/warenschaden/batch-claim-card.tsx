"use client";

// Карточка-предложение пачки «Из файлов»: группа с UHB → поля бумаги (правятся до
// подтверждения, номер посылки тоже — п. 4), автопроверка по жалобам, тур и водитель,
// бумаги с типами. Дубль Schaden-Nr. — «Приложить к существующему» (п. 12).
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { validateBatchCard, type BatchCardData, type BatchClaimCard } from "@/lib/warenschaden/batch";
import { WARENSCHADEN_KINDS } from "@/lib/warenschaden/status";
import type { WarenschadenLinkPreview } from "@/lib/actions/warenschaden";
import type { ComplaintPerson } from "@/lib/complaints/people-server";
import { AppIcon } from "@/components/ui/app-icon";
import { DateField } from "@/components/ui/date-field";
import { LinkNotice } from "./link-notice";
import { FileKindSelect, FileLine, field, label, primaryBtn, secondaryBtn } from "./batch-parts";

const AI_ERRORS = new Set([
  "ai_none_user",
  // Согласие человека на ИИ (272) не дано: причина у файла, кнопка «Zustimmen» ниже.
  "ai_consent_required",
  "ai_disabled",
  "not_configured",
  "ai_limit_reached",
  "provider_limit",
  "ai_unavailable",
]);

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
const area = "w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground";

export function ClaimCardView({
  card,
  people,
  checking,
  busy,
  onData,
  onConfirm,
  onAttach,
  onDismiss,
  onConsent,
}: {
  card: BatchClaimCard;
  people: ComplaintPerson[];
  checking: boolean;
  /** Идёт «Подтвердить все» — одиночные кнопки ждут. */
  busy: boolean;
  onData: (p: Partial<BatchCardData>, manualDriver?: boolean) => void;
  onConfirm: () => void;
  onAttach: () => void;
  onDismiss: () => void;
  /** «Zustimmen» (272): диалог согласия и переобработка файлов карточки, которым нужен ИИ. */
  onConsent: () => void;
}) {
  const { t } = useI18n();
  const d = card.data;
  const bad = new Set(validateBatchCard(d));
  const saving = card.status === "saving";
  const locked = card.status !== "ready";
  const border = (k: keyof BatchCardData, warn = false) =>
    bad.has(k) ? "border-danger" : warn ? "border-warning" : "border-border";
  const uhbRead = card.reads[0];
  const aiRefused = uhbRead?.source === "none" && AI_ERRORS.has(uhbRead.error ?? "");
  const needsConsent = card.reads.some((r) => r.error === "ai_consent_required");
  const fileRead = new Map(card.reads.map((r) => [r.id, r]));
  // В карточке лежит полный ответ previewWarenschadenLink; batch.ts знает лишь нужное ему подмножество.
  const link = card.link as WarenschadenLinkPreview | null;

  if (card.status === "saved") {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-card p-3 text-sm shadow-sm">
        <AppIcon name="ok" className="size-4 text-success" />
        <span className="font-mono">{d.parcelNumber}</span>
        <span className="text-success">{t("uhbBatchSaved")}</span>
        {card.savedId && (
          <Link prefetch={false} href={`/warenschaden/${card.savedId}`} className="font-medium underline">
            {t("cbatchOpenExisting")}
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl bg-card p-3 shadow-sm">
      <label className={label}>
        {t("complaintParcel")} *
        <input
          value={d.parcelNumber}
          onChange={(e) => onData({ parcelNumber: e.target.value })}
          inputMode="numeric"
          disabled={locked}
          className={`${field} font-mono ${border("parcelNumber")}`}
        />
      </label>
      {d.parcelNumber.trim() && !card.existsId && <LinkNotice link={checking ? null : link} checking={checking} />}
      {needsConsent && !locked && (
        <button type="button" onClick={onConsent} disabled={busy} className={primaryBtn}>
          {t("aiConsentAgree")}
        </button>
      )}
      {aiRefused && (
        <p className="text-xs text-muted-foreground">
          <Link prefetch={false} href="/warenschaden/new" className="font-medium underline">
            {t("uhbEnterManually")}
          </Link>
        </p>
      )}
      {d.amountMismatch && (
        <p className="flex items-center gap-1.5 rounded-lg bg-warning/10 px-2 py-1.5 text-xs font-medium text-warning">
          <AppIcon name="warn" className="size-3.5 shrink-0" />
          {t("uhbAmountMismatch")}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("uhbClaimNo")}
          <input
            value={d.clientClaimNo}
            onChange={(e) => onData({ clientClaimNo: e.target.value })}
            disabled={locked}
            className={`${field} ${border("clientClaimNo")}`}
          />
        </label>
        <label className={label}>
          {t("uhbAmount")}, €
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={d.amountEur ?? ""}
            onChange={(e) => onData({ amountEur: num(e.target.value) })}
            disabled={locked}
            className={`${field} ${border("amountEur", d.amountEur === null)}`}
          />
        </label>
        <label className={label}>
          {t("uhbReceivedOn")} *
          <DateField
            value={d.receivedOn}
            onChange={(e) => onData({ receivedOn: e.target.value })}
            disabled={locked}
            className={`${field} ${border("receivedOn")}`}
          />
        </label>
        {/* Своя строка: «in Verlust geraten (утеряна)» в половине ширины телефона обрезается. */}
        <label className={`${label} col-span-2`}>
          {t("uhbKindOnPaper")}
          <select
            value={d.kind}
            onChange={(e) => onData({ kind: e.target.value as BatchCardData["kind"] })}
            disabled={locked}
            className={`${field} border-border`}
          >
            {WARENSCHADEN_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`uhbKind_${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <details className="group rounded-xl border border-border p-3">
        <summary className="cursor-pointer list-none text-sm font-medium">
          <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
            ›
          </span>{" "}
          {t("uhbFormPaper")}
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className={label}>
            {t("uhbLetterDate")}
            <DateField
              value={d.letterDate}
              onChange={(e) => onData({ letterDate: e.target.value })}
              disabled={locked}
              className={`${field} border-border`}
            />
          </label>
          <label className={label}>
            {t("uhbAplDate")}
            <DateField
              value={d.aplDate}
              onChange={(e) => onData({ aplDate: e.target.value })}
              disabled={locked}
              className={`${field} border-border`}
            />
          </label>
          <label className={label}>
            {t("uhbWeight")}
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={d.weightKg ?? ""}
              onChange={(e) => onData({ weightKg: num(e.target.value) })}
              disabled={locked}
              className={`${field} ${border("weightKg")}`}
            />
          </label>
          <label className={label}>
            {t("uhbDepot")}
            <input
              value={d.depotCode}
              onChange={(e) => onData({ depotCode: e.target.value })}
              disabled={locked}
              className={`${field} border-border`}
            />
          </label>
          <label className={`${label} col-span-2`}>
            {t("uhbDeliveryAddress")}
            <textarea
              value={d.deliveryAddress}
              onChange={(e) => onData({ deliveryAddress: e.target.value })}
              disabled={locked}
              rows={2}
              className={area}
            />
          </label>
          <label className={`${label} col-span-2`}>
            {t("uhbAddressee")}
            <textarea
              value={d.addressee}
              onChange={(e) => onData({ addressee: e.target.value })}
              disabled={locked}
              rows={2}
              className={area}
            />
          </label>
          <label className={label}>
            {t("uhbCreditorNo")}
            <input
              value={d.creditorNo}
              onChange={(e) => onData({ creditorNo: e.target.value })}
              disabled={locked}
              className={`${field} border-border`}
            />
          </label>
          <label className={label}>
            {t("uhbInvoiceNote")}
            <input
              value={d.invoiceNote}
              onChange={(e) => onData({ invoiceNote: e.target.value })}
              disabled={locked}
              className={`${field} border-border`}
            />
          </label>
        </div>
      </details>

      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("cformTourNo")}
          <input
            value={d.clientTourNo}
            onChange={(e) => onData({ clientTourNo: e.target.value })}
            inputMode="numeric"
            disabled={locked}
            className={`${field} border-border`}
          />
        </label>
        <label className={label}>
          {t("complaintDriver")}
          <select
            value={d.driverId}
            onChange={(e) => onData({ driverId: e.target.value, driverSource: e.target.value ? "manual" : null }, true)}
            disabled={locked}
            className={`${field} border-border`}
          >
            <option value="">—</option>
            {/* Водитель из жалобы или плана вне списка (другое депо) — виден, а не «—». */}
            {d.driverId && !people.some((p) => p.id === d.driverId) && (
              <option value={d.driverId}>{card.driverName || t("cdrvUnknown")}</option>
            )}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.is_active ? p.full_name : `${p.full_name} (${t("cformDismissed")})`}
              </option>
            ))}
          </select>
        </label>
      </div>
      {d.driverId && d.driverSource && <p className="text-xs text-muted-foreground">{t(`uhbDrvsrc_${d.driverSource}`)}</p>}

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{t("uhbFiles")}</p>
        <ul className="space-y-2">
          {d.files.map((f, i) => {
            const read = fileRead.get(f.id);
            if (!read) return null;
            return (
              <FileLine key={f.id} read={read}>
                <FileKindSelect
                  value={f.kind}
                  disabled={locked}
                  onChange={(kind) => onData({ files: d.files.map((x, j) => (j === i ? { ...x, kind } : x)) })}
                />
              </FileLine>
            );
          })}
        </ul>
      </div>

      {card.error && (
        <p role="alert" className="text-xs text-danger">
          {card.error}
          {card.existsId && (
            <>
              {" "}
              <Link prefetch={false} href={`/warenschaden/${card.existsId}`} className="font-medium underline">
                {t("cbatchOpenExisting")}
              </Link>
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {card.existsId ? (
          <button type="button" onClick={onAttach} disabled={locked || busy} aria-busy={saving} className={primaryBtn}>
            {saving ? t("uhbSaving") : t("uhbBatchAttach")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onConfirm}
            disabled={locked || busy || bad.size > 0 || checking || card.link?.tone === "other_depot"}
            aria-busy={saving}
            className={primaryBtn}
          >
            {saving ? t("uhbSaving") : `✓ ${t("uhbBatchConfirm")}`}
          </button>
        )}
        <button type="button" onClick={onDismiss} disabled={locked || busy} className={secondaryBtn}>
          {t("uhbBatchDismiss")}
        </button>
      </div>
    </div>
  );
}
