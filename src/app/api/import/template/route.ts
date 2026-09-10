// Скачивание шаблона импорта: xlsx собирается на лету на языке скачавшего.
// ИИ здесь не участвует — файл детерминированный, поэтому роут доступен и тем
// организациям, у которых ИИ-импорт не настроен.
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale } from "@/lib/i18n/messages";
import { createClient } from "@/lib/supabase/server";
import { xlsxResponse } from "@/lib/export/workbook";
import {
  buildTemplateWorkbook,
  templateFileName,
  type TemplateSuggestions,
} from "@/lib/import/template-file";
import { TEMPLATE_SHEETS, type TemplateSheetKey } from "@/lib/import/template-schema";
import { listVehicleCatalog } from "@/lib/import/catalog";
import { exportRows } from "@/lib/import/export-rows";

/**
 * Списки-подсказки из данных самой организации: её марки и модели, госномера и
 * водители. Пустой парк — не беда: марки и годы всё равно предложит базовый
 * список, а имена клиент впишет и они появятся в следующем шаблоне.
 */
async function suggestionsFor(orgId: string): Promise<TemplateSuggestions> {
  const supabase = await createClient();
  const [catalog, vehicles, employees] = await Promise.all([
    listVehicleCatalog(supabase),
    supabase
      .from("vehicles")
      .select("make, model, plate_number")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
    supabase
      .from("employees")
      .select("full_name")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .eq("is_driver", true),
  ]);
  const clean = (values: (string | null)[]) =>
    [...new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v)))];
  return {
    // Свой парк и общий справочник: названия, заведённые другими компаниями,
    // подсказываются и этой — см. миграцию 084.
    makes: clean([...(vehicles.data ?? []).map((v) => v.make), ...catalog.makes]),
    models: clean([...(vehicles.data ?? []).map((v) => v.model), ...catalog.models]),
    plates: clean((vehicles.data ?? []).map((v) => v.plate_number)),
    drivers: clean((employees.data ?? []).map((e) => e.full_name)),
  };
}

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) &&
      !hasModuleAccess(session, "fleet") &&
      !hasModuleAccess(session, "fuel"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  // ?sheet=employees — отдельный файл на направление: кто заполняет по очереди,
  // получает во втором файле уже готовый список водителей из первого.
  const asked = new URL(req.url).searchParams.get("sheet");
  const only = TEMPLATE_SHEETS.find((s) => s.key === asked)?.key as TemplateSheetKey | undefined;

  // Файл ВСЕГДА приходит с тем, что уже заведено в компании: отдельного пустого
  // бланка нет — у новой компании данных просто нет, и файл выходит пустым.
  // Возврат того же файла обновляет строки по скрытому идентификатору.
  const sheets = only ? [only] : TEMPLATE_SHEETS.map((s) => s.key);

  const orgId = session.organization.id;
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const buffer = await buildTemplateWorkbook(
    locale,
    await suggestionsFor(orgId),
    only ? [only] : undefined,
    // Кадровые номера и реквизиты — только тем, у кого есть право кадров.
    await exportRows(supabase, orgId, sheets, isAdmin(session) || hasModuleAccess(session, "hr")),
    session.organization.name,
  );
  return xlsxResponse(buffer, templateFileName(session.organization.name, only, locale));
}
