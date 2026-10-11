// Пункты ремонта в меню «⋯» карточки машины (спек 2026-10-11 § 3.3, решение 15):
// «Добавить ремонт» — `maintenance: edit` ИЛИ `fleet: edit`; «Записать выполненную работу» —
// только `maintenance: edit`. Право на мастерскую — по фирме (`workshopPageRights`), а не по
// активному членству; `fleet: edit` — право самой карточки. Архивная и переданная машина
// (передача всегда архивирует) — без обоих пунктов: ремонт на ней завести нельзя.

export function repairMenuRights(input: {
  archived: boolean;
  /** `workshopPageRights(session).edit` — уже учитывает подписку «только чтение». */
  workshopEdit: boolean;
  /** `canEditModule(session, "fleet")` — тоже вместе с подпиской. */
  fleetEdit: boolean;
}): { canAddRepair: boolean; canRecordWork: boolean } {
  if (input.archived) return { canAddRepair: false, canRecordWork: false };
  return {
    canAddRepair: input.workshopEdit || input.fleetEdit,
    canRecordWork: input.workshopEdit,
  };
}
