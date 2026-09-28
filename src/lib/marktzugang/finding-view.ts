// src/lib/marktzugang/finding-view.ts — находки правил (этап 4) → строки для
// экрана: текст на языке человека (коды касс → названия, даты — по локали),
// ссылка на документ, кто может отклонить. Компонент получает готовые строки.
import { formatDate } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { MaFindingView, MaState } from "./query";
import { berlinDate } from "./rules";

export type FindingItem = {
  key: string;
  rule: string;
  severity: "info" | "warning" | "critical";
  text: string;
  docHref: string | null;
  docLabel: string | null;
  /** Кнопка «Не относится…» (право есть). */
  canDismiss: boolean;
  /** Отклонить может только админ — вместо кнопки подсказка. */
  adminOnly: boolean;
  dismissal: { id: string; line: string } | null;
  action: { rule: string; documentId: string | null; instanceKey: string | null; hash: string };
};

const DATE_PARAMS = new Set(["date", "pqUntil"]);

/** Текст находки: ключ `maRule_<код>` (с вариантами), параметры — по-человечески. */
export function findingText(locale: Locale, f: MaFindingView, state: MaState): string {
  const code = f.rule.replace(/^R-/, "");
  let key = `maRule_${code}`;
  if (f.rule === "R-A2" && f.params.variant === "has_qual") key = "maRule_A2_info";
  if (f.rule === "R-F5") {
    const pq = f.lists.includes("PQKEP");
    const bn = f.lists.includes("BNETZA");
    key = pq && f.params.overdue ? "maRule_F5_overdue" : pq && bn ? "maRule_F5" : pq ? "maRule_F5_pq" : "maRule_F5_bnetza";
  }
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(f.params)) {
    if (DATE_PARAMS.has(k) && typeof v === "string") params[k] = formatDate(v, null, locale);
    else if (k === "insurer" && typeof v === "string") params[k] = state.catalog.insurers.get(v)?.name ?? v;
    else if (k === "field" && typeof v === "string") params[k] = t(locale, `maKeyField_${v}`);
    else params[k] = v;
  }
  return tFormat(locale, key, params);
}

export function findingItems(
  locale: Locale,
  state: MaState,
  findings: MaFindingView[],
  opts: { canEdit: boolean; canSeeRestricted: boolean; inSupport: boolean },
): FindingItem[] {
  return findings.map((f) => {
    const doc = f.documentId ? state.documents.find((d) => d.id === f.documentId) : null;
    const type = doc ? state.catalog.docTypes.get(doc.doc_type) : null;
    const adminNeeded = f.dismissBy === "admin" || Boolean(doc?.restricted);
    const allowed = opts.canEdit && !opts.inSupport && f.dismissBy !== "none" && (!adminNeeded || opts.canSeeRestricted);
    return {
      key: `${f.rule}|${f.documentId ?? ""}|${f.instanceKey ?? ""}|${f.hash}`,
      rule: f.rule,
      severity: f.severity,
      text: findingText(locale, f, state),
      docHref: doc && !doc.hiddenRestricted ? `/marktzugang/documents/${doc.id}` : null,
      docLabel: type ? type.name_de : null,
      canDismiss: allowed,
      adminOnly: opts.canEdit && !opts.inSupport && f.dismissBy !== "none" && adminNeeded && !opts.canSeeRestricted,
      dismissal: f.dismissal
        ? {
            id: f.dismissal.id,
            line: tFormat(locale, "maDismissedLine", {
              date: formatDate(berlinDate(f.dismissal.dismissed_at), null, locale),
              reason: f.dismissal.reason,
            }),
          }
        : null,
      action: { rule: f.rule, documentId: f.documentId, instanceKey: f.instanceKey, hash: f.hash },
    };
  });
}

/** Открытые находки, которые идут в трекер, ⚠ и колокольчик. */
export function liveOpen(findings: MaFindingView[], list?: string): MaFindingView[] {
  return findings.filter(
    (f) => f.scope === "live" && !f.banner && !f.dismissal && (list === undefined || f.lists.length === 0 || f.lists.includes(list)),
  );
}

/** Сколько требуют внимания (без «к сведению»). */
export function attentionCount(findings: MaFindingView[], list?: string): number {
  return liveOpen(findings, list).filter((f) => f.severity !== "info").length;
}
