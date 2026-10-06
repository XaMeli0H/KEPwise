// src/lib/fuel-audit/fuel-org.ts — чьё топливо: организация, под которой лежат данные топлива.
//
// С 06.10 топливо ОБЩЕЕ НА ФИРМУ (спек docs/superpowers/specs/2026-10-06-fuel-company-wide-design.md):
// выписки, счета, заправки, станции, цены, находки и настройки аудита хранятся под
// ГОЛОВНОЙ организацией компании, из какой бы локации человек ни работал. Счёт Hoyer
// приходит на фирму, разбивки по депо в нём нет. Карты и машины остаются в локациях.
//
// Каждое чтение и каждая запись восьми таблиц данных топлива идут через `fuelOrgId`.
// Забытый вызов — это не ошибка компиляции, а заправка в депо, которую никто не увидит;
// поэтому база (миграция 230) сама отклоняет строку топлива с id депо.
import type { SessionContext } from "@/types/database";

/** Головная организация компании текущей локации — владелец данных топлива. */
export function fuelOrgId(session: Pick<SessionContext, "company" | "organization">): string {
  const id = session.company?.id ?? session.organization?.id;
  if (!id) throw new Error("fuelOrgId: no organization in session");
  return id;
}
