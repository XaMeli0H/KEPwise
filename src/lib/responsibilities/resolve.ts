// src/lib/responsibilities/resolve.ts
// Чистая логика маршрутизации: кто отвечает за категорию работ. Без I/O.
import type { OrgResponsibility, ResponsibilityCategory } from "@/types/database";

/**
 * Вернуть member_id ответственного за категорию. Если явного ответственного нет —
 * фолбэк на админа (передаётся вызывающим). Возвращает null, если и фолбэка нет.
 */
export function resolveResponsible(
  category: ResponsibilityCategory,
  rows: Pick<OrgResponsibility, "category" | "member_id">[],
  fallbackAdminMemberId: string | null,
): string | null {
  const hit = rows.find((r) => r.category === category);
  return hit?.member_id ?? fallbackAdminMemberId ?? null;
}

/** Удобная map категория → member_id для UI. */
export function responsibilityMap(
  rows: Pick<OrgResponsibility, "category" | "member_id">[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) out[r.category] = r.member_id;
  return out;
}
