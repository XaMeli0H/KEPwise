// src/lib/demo/guard.ts — гарды публичного демо (212). Чистые функции без
// next/headers: их зовут server actions, страницы и тесты.
//
// Демо — компания с is_demo (и её депо). Гард действует на ВСЕХ в этой
// компании, включая платформенного админа в режиме поддержки: опасное
// (пароль, почта входа, 2FA, приглашения, письма, push) в демо закрыто
// целиком, а не по роли.
import { ActionError } from "@/lib/actions/action-error";
import { isDemoEmail } from "./constants";

type DemoSessionLike = {
  email?: string | null;
  organization?: { is_demo?: boolean | null } | null;
};

/** Сессия в демо-компании — или сам посетитель демо (даже без активной организации). */
export function isDemoSession(session: DemoSessionLike | null | undefined): boolean {
  if (!session) return false;
  return Boolean(session.organization?.is_demo) || isDemoEmail(session.email);
}

/** Отказ опасного действия в демо: ActionError("errDemoRestricted"). */
export function assertNotDemo(session: DemoSessionLike | null | undefined): void {
  if (isDemoSession(session)) throw new ActionError("errDemoRestricted");
}
