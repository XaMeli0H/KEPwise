// src/lib/reminders/company-link-block.ts — напоминание «Платформа предлагает
// связать фирму с “Б”» (связанные фирмы, 236).
//
// Одна жёлтая строка на каждую связку, которая ждёт ответа ИМЕННО нашей стороны.
// Адресат — собственник фирмы: подтверждать и отклонять может только он (функция
// базы `respond_company_link`), поэтому остальным строка была бы просьбой о том,
// чего они сделать не могут. Категория «company_link» личная: движок ответственных её
// не маршрутизирует, строку добавляет `routedReminders` зрителю-собственнику.
//
// Подписка «только чтение» (canWrite = false): подтвердить связку нельзя, строка
// объясняет «после оплаты» и не требует действия.
//
// Подпись — ключами словаря: язык зрителя знает `reminderDetail(r, locale)`.
import type { CompanyLinkView } from "@/lib/actions/company-links";
import type { Reminder } from "./query";

export interface CompanyLinkReminderInput {
  /** Связки активной головной фирмы (`listCompanyLinks`). */
  links: Pick<CompanyLinkView, "id" | "status" | "otherCompany" | "myConfirmedAt">[];
  /** Зритель — собственник фирмы (`membership.is_owner`). */
  isOwner: boolean;
  /** `canWrite(session)`: false — подписка только для чтения. */
  canWrite: boolean;
}

export function companyLinkReminders(input: CompanyLinkReminderInput): Reminder[] {
  if (!input.isOwner) return [];
  return input.links
    .filter((l) => l.status === "proposed" && l.myConfirmedAt == null)
    .map((l) => ({
      key: `company-link-${l.id}`,
      category: "company_link" as const,
      title: "",
      titleKey: "remLinkProposedTitle",
      titleParams: { name: l.otherCompany.name },
      detail: "",
      detailKey: input.canWrite ? "remLinkProposedDetail" : "remLinkProposedPaid",
      href: "/settings/linked",
      severity: "yellow" as const,
      actionRequired: input.canWrite,
    }));
}
