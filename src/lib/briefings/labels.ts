// Названия тем и состояний инструктажа → ключи словаря. Одно место на все
// экраны: список, карточка, обход и PDF печатают одни и те же подписи, а
// дублированная карта разъезжается при добавлении темы (образец — labels.ts
// в мастерской).
import type { BriefingCategory, BriefingParticipantStatus, BriefingStatus } from "@/types/database";

export const BRIEFING_CATEGORY_KEY: Record<BriefingCategory, string> = {
  // Обязательный годовой цикл (см. BRIEFING_PRESETS).
  gesamtunterweisung: "briefingCatGesamtunterweisung",
  gleichbehandlung: "briefingCatGleichbehandlung",
  ausweispflicht: "briefingCatAusweispflicht",
  fahrer_jahresunterweisung: "briefingCatFahrerJahres",
  arbeitsschutz: "briefingCatArbeitsschutz",
  datenschutz: "briefingCatDatenschutz",
  fahrer_uvv: "briefingCatFahrerUvv",
  ladungssicherung: "briefingCatLadungssicherung",
  brandschutz: "briefingCatBrandschutz",
  gefahrstoffe: "briefingCatGefahrstoffe",
};

export const BRIEFING_STATUS_KEY: Record<BriefingStatus, string> = {
  draft: "briefingStatusDraft",
  closed: "briefingStatusClosed",
  annulled: "briefingStatusAnnulled",
};

export const BRIEFING_PARTICIPANT_STATUS_KEY: Record<BriefingParticipantStatus, string> = {
  signed: "briefingStatusSigned",
  paper: "briefingStatusPaper",
  absent: "briefingStatusAbsent",
  pending: "briefingStatusPending",
  // Отменённая подпись остаётся в ведомости следом правки, и называть её надо
  // состоянием («подпись отменена»), а не действием («отменить подпись») —
  // иначе в Nachweis у проверяющего окажется кнопка вместо факта.
  voided: "briefingStatusVoided",
};
