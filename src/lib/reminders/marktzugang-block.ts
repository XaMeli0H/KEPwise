// Напоминания Marktzugang v2 — из тех же трекеров, что страница /marktzugang:
// правило одно на ленту, обзор и карточку.
//
// Что попадает в колокольчик (спек § 7, прогулка B1):
//   * просроченный документ — красная строка, по одной на документ (тип ×
//     экземпляр: справка TK и справка BARMER — разные строки и разные ключи
//     скрытия), с самым ранним сроком по спискам;
//   * истекает в пределах порога пункта — жёлтая;
//   * не загруженные — ОДНОЙ строкой «N документов не загружено», не по одной:
//     у новой фирмы их двадцать, и лента утонула бы;
//   * регистрация BNetzA — отдельной строкой, штраф упоминается только при
//     отмеченном «не подавал».
//
// Реестр читается под правами зрителя. Блок сперва спрашивает у базы, открыт
// ли зрителю реестр компании (`ma_read_company_ids`): без права трекер увидел
// бы пустой реестр и насчитал «всё не загружено» — и это было бы враньё.
import { createClient } from "@/lib/supabase/server";
import { getMaState } from "@/lib/marktzugang/query";
import { liveOpen } from "@/lib/marktzugang/finding-view";
import { canWrite, getSessionContext, hasModuleEditRight } from "@/lib/auth/session";
import type { Tracker, RegistrationView } from "@/lib/marktzugang/trackers";
import type { Reminder } from "./query";

const HREF = "/marktzugang";

export async function maReminders(companyId: string, today: string): Promise<Reminder[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("ma_read_company_ids");
  if (!((data as string[] | null) ?? []).includes(companyId)) return [];
  let state;
  try {
    state = await getMaState(companyId, today);
  } catch (e) {
    console.error("[reminders] marktzugang:", e instanceof Error ? e.message : e);
    return [];
  }
  const nameOf = (code: string) => state.catalog.docTypes.get(code)?.name_de ?? code;
  const insurerName = (code: string) => state.catalog.insurers.get(code)?.name ?? code;
  const directorName = (id: string) => state.directors.find((d) => d.id === id)?.full_name ?? "";
  const label = (docType: string, instanceKey: string | null) => {
    if (!instanceKey) return nameOf(docType);
    const kind = state.catalog.docTypes.get(docType)?.instance_kind;
    const inst = kind === "insurer" ? insurerName(instanceKey) : kind === "director" ? directorName(instanceKey) : instanceKey;
    return inst ? `${nameOf(docType)} · ${inst}` : nameOf(docType);
  };
  // Ждут подтверждения — после распознавания ИИ (этап 3). Закрытые видит в
  // счёте только админ: остальным их не подтвердить (прогулка этапа 3, п. 7).
  // Проверки этапа 4 — только тем, кто может что-то сделать (прогулка п. 17);
  // «к сведению» в ленту не идут.
  // Право записи в базе И подписка И право в активной организации (как у
  // действий): фирме в «только чтение» и зрителю отклонять и подтверждать нечего.
  const session = await getSessionContext();
  const writable =
    state.rights.canEdit && Boolean(session && canWrite(session) && hasModuleEditRight(session, "marktzugang"));
  // «Ждут подтверждения» — тоже призыв к действию: зрителю его не выполнить (R5).
  const unconfirmed = writable
    ? state.documents.filter((d) => d.status === "needs_confirmation" && !d.hiddenRestricted).length
    : 0;
  const open = writable ? liveOpen(state.findings).filter((f) => f.severity !== "info") : [];
  const checks = { total: open.length, critical: open.some((f) => f.severity === "critical") };
  return buildMaReminders(state.trackers, state.registration, label, unconfirmed, checks);
}

/** Чистая часть: трекеры → строки ленты. */
export function buildMaReminders(
  trackers: Tracker[],
  registration: RegistrationView,
  label: (docType: string, instanceKey: string | null) => string,
  unconfirmed = 0,
  checks: { total: number; critical: boolean } = { total: 0, critical: false },
): Reminder[] {
  const out: Reminder[] = [];

  const reg = registrationReminder(registration);
  if (reg) out.push(reg);

  // Один документ — одна строка: худшее состояние и ближайший срок по спискам.
  const byDoc = new Map<string, { docType: string; instanceKey: string | null; expired: boolean; days: number; lists: string[] }>();
  const missing = new Set<string>();
  for (const tr of trackers) {
    for (const item of tr.items) {
      for (const row of item.rows) {
        const key = `${row.docType}|${row.instanceKey ?? ""}`;
        if (row.state === "missing" && item.mandatory) {
          missing.add(`${item.docTypes.join("/")}|${row.instanceKey ?? ""}`);
          continue;
        }
        if ((row.state !== "expired" && row.state !== "expiring") || row.daysLeft === null) continue;
        const prev = byDoc.get(key);
        const expired = row.state === "expired";
        if (!prev) {
          byDoc.set(key, { docType: row.docType, instanceKey: row.instanceKey, expired, days: row.daysLeft, lists: [tr.list.code] });
        } else {
          prev.expired ||= expired;
          prev.days = Math.min(prev.days, row.daysLeft);
          if (!prev.lists.includes(tr.list.code)) prev.lists.push(tr.list.code);
        }
      }
    }
  }

  for (const d of [...byDoc.values()].sort((a, b) => a.days - b.days)) {
    out.push({
      key: `ma-doc-${d.docType}-${d.instanceKey ?? "-"}`,
      category: "marktzugang",
      title: label(d.docType, d.instanceKey),
      detail: "",
      detailKey: d.expired ? "maRemExpiredShort" : "maRemExpiringShort",
      detailParams: d.expired ? undefined : { days: d.days },
      href: HREF,
      severity: d.expired ? "red" : "yellow",
      actionRequired: true,
      daysUntil: d.days,
    });
  }

  if (checks.total > 0) {
    out.push({
      key: "ma-checks",
      category: "marktzugang",
      title: "",
      titleKey: "maRemFindings",
      titleParams: { count: checks.total },
      detail: "",
      href: HREF,
      severity: checks.critical ? "red" : "yellow",
      actionRequired: true,
    });
  }

  if (unconfirmed > 0) {
    out.push({
      key: "ma-unconfirmed",
      category: "marktzugang",
      title: "",
      titleKey: "maRemUnconfirmed",
      titleParams: { count: unconfirmed },
      detail: "",
      href: "/marktzugang/documents?f=confirm",
      severity: "yellow",
      actionRequired: true,
    });
  }

  if (missing.size > 0) {
    out.push({
      key: "ma-missing",
      category: "marktzugang",
      title: "",
      titleKey: "maRemMissingCount",
      titleParams: { count: missing.size },
      detail: "",
      href: HREF,
      severity: "yellow",
      // Серая строка (B1): пустое — не нарушение, а задача «загрузить».
      actionRequired: false,
    });
  }
  return out;
}

function registrationReminder(reg: RegistrationView): Reminder | null {
  const base = { category: "marktzugang" as const, title: "", detail: "", href: "/marktzugang/lists/BNETZA" };
  switch (reg.status) {
    case "unknown":
      return { ...base, key: "ma-reg-unknown", titleKey: "maRemRegUnknown", severity: "yellow", actionRequired: false };
    case "not_submitted":
      return { ...base, key: "ma-reg-not-submitted", titleKey: "maRemRegNotSubmitted", severity: "red", actionRequired: true };
    case "rejected":
      return { ...base, key: "ma-reg-rejected", titleKey: "maRemRegRejected", severity: "red", actionRequired: true };
    case "submitted":
      return reg.checkStatus
        ? { ...base, key: "ma-reg-check", titleKey: "maRemRegCheckStatus", severity: "yellow", actionRequired: true }
        : null;
    case "provisional":
      if (reg.color === "red") {
        return { ...base, key: "ma-reg-provisional-ended", titleKey: "maRemRegProvisionalEnded", severity: "red", actionRequired: true };
      }
      if (reg.color === "yellow") {
        return {
          ...base,
          key: "ma-reg-provisional",
          titleKey: "maRemRegProvisionalEnding",
          titleParams: { days: reg.daysLeft ?? 0 },
          severity: "yellow",
          actionRequired: true,
          daysUntil: reg.daysLeft,
        };
      }
      return null;
    case "registered":
      return null;
  }
}
