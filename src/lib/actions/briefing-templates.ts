// src/lib/actions/briefing-templates.ts — библиотека общих образцов (спек § 5, § 6).
//
// Одно действие: `briefingTemplateDownloadUrl` — ссылка на бланк для печати и
// раздачи, право `compliance` на просмотр.
//
// Списка реестра эндпоинтом здесь НЕТ (ревью 20.09): экраны библиотеки и
// мастера читают редакции на сервере, через `listTemplates`, и отдают в браузер
// `toBrowserRow` — без пути в бакете. Открытый эндпоинт, который отдавал
// `storage_path`, был лишней дверью к тем же данным.
//
// Копии образца в хранилище фирмы здесь тоже нет: её делает сервер при создании
// ведомости (`createBriefing`, `createHiringBriefings`). Отдельная кнопка
// «Взять» копировала файл сразу, и каждое раздумье оставляло в бакете фирмы
// объект, на который никто не ссылается.
//
// Действие не работает с персональными данными: в реестре лежат бланки,
// одинаковые для всех фирм. Поэтому в журнал активности уходит только ФАКТ
// («скачал образец»), без темы, языка и тем более сотрудника.
//
// Путь к файлу НИКОГДА не приходит от клиента: на входе только id редакции, а
// путь читается из реестра. Иначе подписанную ссылку можно было бы выпросить на
// произвольный объект платформенного бакета.
"use server";

import { storageDownloadName } from "@/lib/export/file-name";
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { trackAction } from "@/lib/activity/track-server";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { findTemplate, TEMPLATE_BUCKET } from "@/lib/briefings/template-copy-server";

/** Подписанная ссылка живёт 10 минут (спек § 5): скачать хватает, из истории гаснет. */
const SIGNED_URL_SECONDS = 600;

const UUID_RE = /^[0-9a-f-]{36}$/i;

async function requireLibraryRead() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "compliance")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Ссылка на сам бланк — для печати и раздачи.
 *
 * Бакет `briefing-templates` приватный и без клиентских политик, так что
 * подписать ссылку может только сервисный ключ — и только ПОСЛЕ проверки права.
 */
export async function briefingTemplateDownloadUrl(templateId: string): Promise<string> {
  const session = await requireLibraryRead();
  if (!UUID_RE.test(templateId)) throw new ActionError("errValueUnsupported");

  const supabase = await createClient();
  const template = await findTemplate(supabase, templateId);
  if (!template) throw new ActionError("errTemplateMissing");

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    throw new ActionError("serviceKeyMissing");
  }
  const { data, error } = await admin.storage
    .from(TEMPLATE_BUCKET)
    .createSignedUrl(template.storage_path, SIGNED_URL_SECONDS, { download: storageDownloadName(template.file_name) });
  if (error || !data?.signedUrl) {
    console.error(
      "briefingTemplateDownloadUrl: ссылка не подписалась",
      template.storage_path,
      error?.message,
    );
    throw new ActionError("errTemplateMissing");
  }

  // Только факт: кто и когда брал образец. Ни темы, ни языка — это общий бланк,
  // а не документ фирмы.
  await trackAction(session, "downloadBriefingTemplate", "ok");
  return data.signedUrl;
}
