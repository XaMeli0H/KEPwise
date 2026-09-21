// Подписи значений базы для досье сотрудника — существующие ключи экранов, а не
// вторые копии. Карты, у которых уже есть общий модуль (FINE_KIND_KEY,
// ACCIDENT_FAULT_KEY, BRIEFING_CATEGORY_KEY, JOB_ROLE_KEY, TERMINATION_KEY),
// импортируются построителями напрямую — здесь только то, чего нигде нет.
import type { AbsenceKind } from "@/lib/personnel/absence-history";
import type { DocumentType } from "@/types/database";

/** Те же ключи, что у карточки сотрудника (documents-section.tsx). */
export const EMPLOYEE_DOC_KEY: Record<DocumentType, string> = {
  contract: "contractDoc",
  drivers_license: "licenseDoc",
  insurance: "insuranceDoc",
  other: "otherDoc",
};

/** Те же ключи, что у ленты отсутствий карточки (absence-history-section.tsx). */
export const ABSENCE_KIND_KEY: Record<AbsenceKind, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
  sick: "sickLeave",
};

/** Маршрут водителя (159): те же подписи, что в карточке и в шаблоне импорта. */
export const ROUTE_TYPE_KEY: Record<string, string> = {
  via_depot: "empRouteViaDepot",
  direct_home: "empRouteDirectHome",
};

/**
 * Выдача и возврат топливной карты — в ПРОШЕДШЕМ времени: в истории печатается
 * случившееся («Karte ausgegeben»), а не кнопка действия («Ausgeben»), как в реестре карт.
 */
export const CARD_ACTION_KEY: Record<string, string> = {
  issued: "rptEvCardIssued",
  returned: "rptEvCardReturned",
};
