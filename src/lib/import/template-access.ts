// src/lib/import/template-access.ts — кому какие листы шаблона импорта.
//
// Шаблон приходит ВСЕГДА с данными фирмы (выгрузка штата с реквизитами, парка,
// карт), поэтому он не бланк, а выгрузка — и гард у него как у выгрузки (спек
// 02.10 § 4, П6). До 02.10 маршрут проверял лишь «есть fleet или fuel», и
// человек с одним «топливом» получал по адресу ?sheet=employees весь штат, а
// наблюдатель провайдера без сессии поддержки — всё сразу.
import type { SessionContext } from "@/types/database";
import { canEditModule } from "@/lib/auth/session";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import type { ImportSection } from "./schema";
import { TEMPLATE_SHEETS, type TemplateSheetKey } from "./template-schema";

/**
 * Разделы импорта по праву ЗАПИСИ — то же правило, что и в самом импорте:
 * роль «топливо» не должна получать шаблон сотрудников, который потом откажет.
 * Одна функция на мастер (`/import`) и на маршрут шаблона — иначе они разъедутся.
 */
export function allowedImportSections(session: SessionContext): ImportSection[] {
  return [
    ...(canEditModule(session, "fleet") ? (["vehicles"] as const) : []),
    ...(canEditModule(session, "hr") ? (["employees"] as const) : []),
    ...(canEditModule(session, "fuel") ? (["cards"] as const) : []),
    ...(canEditModule(session, "scheduling") ? (["leaves"] as const) : []),
    ...(canEditModule(session, "inspection") || canEditModule(session, "fleet") ? (["damages"] as const) : []),
    // «Инвентарь» (225): лист шаблона — по праву правки раздела.
    ...(canEditModule(session, "inventory") ? (["inventory"] as const) : []),
    // «Bußgelder»: история штрафов фирмы — по праву правки «ДТП и штрафы».
    ...(canEditModule(session, "incidents") ? (["fines"] as const) : []),
  ];
}

/**
 * Какие листы положить в файл. `asked` — `?sheet=` из адреса: чужой лист —
 * отказ, а не молча другой файл; без `?sheet` — только разрешённые листы.
 * `null` — файла нет вовсе (403).
 */
export function templateSheetsFor(session: SessionContext, asked: string | null): TemplateSheetKey[] | null {
  if (!session.organization || isObserverWithoutSupport(session)) return null;
  const allowed = new Set<string>(allowedImportSections(session));
  const mine = TEMPLATE_SHEETS.map((s) => s.key).filter((key) => allowed.has(key));
  if (asked) {
    const one = TEMPLATE_SHEETS.find((s) => s.key === asked)?.key;
    // Неизвестный лист раньше означал «все листы» — оставляем так, но только свои.
    if (!one) return mine.length ? mine : null;
    return mine.includes(one) ? [one] : null;
  }
  return mine.length ? mine : null;
}
