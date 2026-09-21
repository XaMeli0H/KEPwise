// src/lib/briefings/template-copy-server.ts — реестр редакций и КОПИЯ образца
// в хранилище фирмы.
//
// Не "use server" намеренно: это не эндпоинт, а общий кусок для двух действий —
// «Использовать» в мастере (`useBriefingTemplate`) и приёмного потока
// (`createHiringBriefings`, копия делается на отправке). Гард стоит в каждом из
// них; здесь его нет и быть не может, поэтому функции отсюда нельзя вызывать
// раньше проверки права.
//
// Почему КОПИЯ, а не ссылка на платформенный бакет (спек § 5): материал живёт в
// доказательной папке фирмы рядом с ведомостью и подписями. Платформа выложит
// редакцию 2027.1 — у фирмы за 2026 год обязан остаться тот файл, по которому
// учили. Ссылка бы переписалась вместе с библиотекой, копия — нет.
import { createAdminClient } from "@/lib/supabase/admin";
import { ActionError } from "@/lib/actions/action-error";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { templateFileLabel, type TemplateRegistryRow } from "./template-library";
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Бакет образцов — приватный, без клиентских политик (166). Читает только сервисный ключ. */
export const TEMPLATE_BUCKET = "briefing-templates";

/**
 * Реестр редакций под ПОЛЬЗОВАТЕЛЬСКИМ клиентом.
 *
 * Через `briefing_templates_list()`, а не `.from("briefing_templates")`: у
 * таблицы RLS включена и политик нет, напрямую её не прочитает никто. Право
 * проверяет сама функция (модуль `compliance`), то есть второй слой стоит в
 * базе — гард в действии его дублирует, а не заменяет.
 *
 * Без `readAll` намеренно, хотя PostgREST отдаёт не больше 1000 строк и молча:
 * реестр общий для всех фирм и растёт только редакциями — шесть тем на четыре
 * языка, то есть 24 строки на редакцию. До потолка сорок с лишним выпусков
 * библиотеки, а страничного чтения у RPC нет вовсе. Появится седьмая тема —
 * запас всё равно остаётся десятками лет.
 */
export async function listTemplates(supabase: Db): Promise<TemplateRegistryRow[]> {
  const { data, error } = await supabase.rpc("briefing_templates_list");
  if (error) {
    console.error("listTemplates: реестр редакций не прочитан", error.message);
    return [];
  }
  return (data ?? []) as TemplateRegistryRow[];
}

/** Одна редакция по id — из того же реестра. Пути из браузера не принимаем никогда. */
export async function findTemplate(
  supabase: Db,
  templateId: string,
): Promise<TemplateRegistryRow | null> {
  const list = await listTemplates(supabase);
  return list.find((x) => x.id === templateId) ?? null;
}

export interface CopiedTemplateMaterial {
  /** Путь в бакете `documents` — уже в форме, которую пропускает проверка createBriefing. */
  path: string;
  /** Говорящее имя: оно печатается в Nachweis, поэтому немецкое. */
  name: string;
  templateId: string;
  editionDate: string;
  versionLabel: string;
}

/**
 * Копия образца в бакет фирмы.
 *
 * Имя объекта складывается ТОЛЬКО из наших значений (метка времени, тема,
 * вариант, язык) — ничего из браузера в путь не попадает, и проверка
 * `createBriefing` (`<org>/briefings/`, расширение .pdf) проходит по
 * построению, а не по совпадению.
 *
 * `upsert: false`: два человека, нажавшие «Использовать» в одну миллисекунду,
 * получат каждый свой файл или честный отказ, но не перезапишут чужой материал
 * под уже созданной ведомостью.
 */
export async function copyTemplateToOrg(
  orgId: string,
  template: TemplateRegistryRow,
): Promise<CopiedTemplateMaterial> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }

  const source = await admin.storage.from(TEMPLATE_BUCKET).download(template.storage_path);
  if (source.error || !source.data) {
    console.error(
      "copyTemplateToOrg: образец не скачался",
      template.storage_path,
      source.error?.message,
    );
    throw new ActionError("errTemplateMissing");
  }

  const suffix = template.variant ? `-${template.variant}` : "";
  const path = `${orgId}/briefings/${Date.now()}-vorlage-${template.category}${suffix}-${template.locale}.pdf`;
  const up = await admin.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, source.data, { contentType: "application/pdf", upsert: false });
  if (up.error) {
    console.error("copyTemplateToOrg: копия не записалась", path, up.error.message);
    throw new ActionError("errUploadFailed");
  }

  return {
    path,
    name: templateFileLabel(template),
    templateId: template.id,
    editionDate: template.edition_date,
    versionLabel: template.version_label,
  };
}
