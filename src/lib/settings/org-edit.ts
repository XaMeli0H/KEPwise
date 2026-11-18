// Кто что видит на «Компания» и «Правила»: формы открыты, закрыты «нет права» или закрыты
// подпиской. Раньше это было одно булево, и сотрудник с правом «Настройки компании» при
// подписке «только чтение» читал «нет прав, их выдаёт администратор» — хотя право есть,
// закрыта подписка (17.11.2026).
export type OrgEditState = "edit" | "no_right" | "subscription";

export function orgEditState(input: {
  /** `canEditModule(session, "org")`: право на правку и подписка вместе. */
  canEdit: boolean;
  /** `hasModuleEditRight(session, "org")`: право без биллинг-гейта. */
  hasRight: boolean;
  isAdmin: boolean;
  /** `canWrite(session)`. */
  canWrite: boolean;
}): OrgEditState {
  if (input.canEdit) return "edit";
  // Админ при «только чтение» видит формы открытыми: причину (подписку) называет сохранение.
  if (input.isAdmin && !input.canWrite) return "edit";
  if (input.hasRight && !input.canWrite) return "subscription";
  return "no_right";
}
