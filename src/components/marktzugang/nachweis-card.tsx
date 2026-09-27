// src/components/marktzugang/nachweis-card.tsx — короткая карточка документа
// листа заказчика (/marktzugang/documents): номер и имя с бумаги, цикл, бейдж,
// свежайшая запись одной строкой. Всё, что внутри документа (новая версия с
// датами, заметкой и файлом; история записей; «Nicht zutreffend»), — в меню «⋯»
// (NachweisMenu). Серверный компонент: подписанные ссылки считаются здесь.
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { downloadUrl, displayFileName } from "@/lib/marktzugang/files";
import {
  NACHWEIS_RULES,
  REGISTRATION_TYPES,
  latestByType,
  nachweisStatus,
  nachweisTitle,
  nachweisValidUntil,
  type NachweisStatus,
} from "@/lib/marktzugang/nachweise";
import type { ActiveMaDocumentType, MaDocument } from "@/types/database";
import { NachweisMenu, type NachweisEntry } from "./nachweis-menu";

const CYCLE_KEY = {
  quarterly: "maCycleQuarterly",
  half_yearly: "maCycleHalfYearly",
  yearly: "maCycleYearly",
  on_change: "maCycleOnChange",
  until_expiry: "maCycleUntilExpiry",
} as const;

const STATUS_BADGE: Record<NachweisStatus, string> = {
  ok: "bg-success/15 text-success",
  expiring: "bg-warning/15 text-warning",
  expired: "bg-danger/15 text-danger",
  missing: "bg-danger/15 text-danger",
  not_required: "bg-muted text-muted-foreground",
};

const STATUS_LABEL_KEY: Record<NachweisStatus, string> = {
  ok: "maStOk",
  expiring: "maStExpiring",
  expired: "maStExpired",
  missing: "maStMissing",
  not_required: "maStNotRequired",
};

export function NachweisCard({
  orgId,
  locale,
  docType,
  entries,
  required,
  today,
  signedUrls,
  canEdit,
  isAdmin,
}: {
  /** Организация — первый сегмент папки файла в бакете (прямая загрузка). */
  orgId: string;
  locale: Locale;
  docType: ActiveMaDocumentType;
  /** Все записи организации этого doc_type, свежие первыми (issued_on desc, created_at desc). */
  entries: MaDocument[];
  required: boolean;
  today: string;
  signedUrls: Map<string, string>;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  const rule = NACHWEIS_RULES[docType];
  // Свежайшую выбирает latestByType, а не первая строка выборки: документ,
  // загруженный позже отметки «Nicht zutreffend», её вытесняет — та же логика,
  // что у индекса готовности и напоминаний, иначе карточка и отчёт разошлись бы.
  const latest = latestByType(entries).get(docType) ?? null;
  const cardStatus = nachweisStatus(latest, today, required);
  const validUntil = latest ? nachweisValidUntil(latest) : null;
  // Сырой ISO («2026-08-24») в карточке документа читается как машинный вывод:
  // немецкая бумага знает 24.08.2026. Пояс компании сюда не доезжает — у даты
  // без времени он и не меняет день.
  const issuedLabel = latest ? formatDate(latest.issued_on, null, locale) : "";
  const validUntilLabel = validUntil ? formatDate(validUntil, null, locale) : "";
  const latestUrl = latest?.file_path ? signedUrls.get(latest.file_path) ?? null : null;
  const notApplicable = latest?.state === "not_applicable";
  // В историю уходят ВСЕ записи, свежайшая первой и с пометкой: удалить
  // ошибочную можно и её (раньше в меню попадали только старые копии).
  const menuEntries: NachweisEntry[] = (latest ? [latest, ...entries.filter((d) => d.id !== latest.id)] : entries).map(
    (doc) => ({
      id: doc.id,
      issued_on: doc.issued_on,
      valid_until: doc.valid_until,
      note: doc.note ?? "",
      notApplicable: doc.state === "not_applicable",
      latest: doc.id === latest?.id,
      url: doc.file_path ? signedUrls.get(doc.file_path) ?? null : null,
      fileName: displayFileName(doc.file_name, doc.file_path, doc.id),
    }),
  );

  return (
    <section className="rounded-2xl bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{nachweisTitle(docType)}</p>
          <p className="text-xs text-muted-foreground">{t(locale, CYCLE_KEY[rule.cycle])}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[cardStatus]}`}>
          {t(locale, STATUS_LABEL_KEY[cardStatus])}
        </span>
        <NachweisMenu
          orgId={orgId}
          docType={docType}
          title={nachweisTitle(docType)}
          showValidUntil={rule.cycle === "until_expiry"}
          conventionHint={rule.cycle === "yearly" || rule.cycle === "half_yearly" || rule.cycle === "quarterly"}
          canEdit={canEdit}
          isAdmin={isAdmin}
          notApplicable={notApplicable}
          entries={menuEntries}
        />
      </div>

      {/* Свежайшая запись — одной строкой. */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs">
        {!latest ? (
          <p className="text-muted-foreground">
            {/* Позиции 9–10 (BNetzA) до подачи заявления — не «этой фирме не
                требуется», а «понадобится после подачи»: иначе подпись спорит с
                красным «не подано» наверху. Ключи литералами — их сверяет keys-exist. */}
            {cardStatus !== "not_required"
              ? t(locale, "maDocNoneYet")
              : REGISTRATION_TYPES.includes(docType)
                ? t(locale, "maAfterRegistrationHint")
                : t(locale, "maNotRequiredHint")}
          </p>
        ) : notApplicable ? (
          <p className="text-muted-foreground">
            {t(locale, "maMarkNa")} · {issuedLabel}
            {latest.note ? ` · ${latest.note}` : ""}
          </p>
        ) : (
          <>
            <p className="min-w-0 truncate text-muted-foreground">
              {t(locale, "maDocIssuedOn")}: {issuedLabel}
              {validUntil ? ` · ${t(locale, "maDocValidUntilLabel")}: ${validUntilLabel}` : ""}
              {latest.note ? ` · ${latest.note}` : ""}
            </p>
            {latestUrl && (
              <span className="flex shrink-0 items-center gap-3">
                <a href={latestUrl} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
                  {t(locale, "maDocOpenFile")}
                </a>
                {/* download= в подписанной ссылке переводит просмотр в скачивание
                    под исходным именем; в пути имя санитизировано (см. files.ts). */}
                <a
                  href={downloadUrl(latestUrl, displayFileName(latest.file_name, latest.file_path, latest.id))}
                  className="font-medium text-accent hover:underline"
                >
                  {t(locale, "maDocDownload")}
                </a>
              </span>
            )}
          </>
        )}
      </div>
    </section>
  );
}
