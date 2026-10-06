// Скачивание шаблона импорта: xlsx собирается на лету на языке скачавшего.
// ИИ здесь не участвует — файл детерминированный, поэтому роут доступен и тем
// организациям, у которых ИИ-импорт не настроен.
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { createClient } from "@/lib/supabase/server";
import { xlsxResponse } from "@/lib/export/workbook";
import { buildTemplateWorkbook, type TemplateSuggestions } from "@/lib/import/template-file";
import { templateSheetsFor } from "@/lib/import/template-access";
import type { TemplateSheetKey } from "@/lib/import/template-schema";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { listVehicleCatalog } from "@/lib/import/catalog";
import { exportRows } from "@/lib/import/export-rows";

/**
 * Списки-подсказки из данных самой организации: её марки и модели, госномера и
 * водители. Пустой парк — не беда: марки и годы всё равно предложит базовый
 * список, а имена клиент впишет и они появятся в следующем шаблоне.
 */
async function suggestionsFor(orgId: string, withPlaces: boolean): Promise<TemplateSuggestions> {
  const supabase = await createClient();
  const [catalog, vehicles, employees, places] = await Promise.all([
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
    // Места «Инвентаря» — подсказкой в колонке «Ort»: новое имя вписать можно,
    // импорт заведёт место сам. Без права на раздел — пусто (RLS), и не просим.
    withPlaces
      ? supabase
          .from("inventory_places")
          .select("name")
          .eq("organization_id", orgId)
          .is("archived_at", null)
          .order("name")
          .limit(500)
      : Promise.resolve({ data: [] as { name: string }[] }),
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
    places: clean((places.data ?? []).map((p) => p.name)),
  };
}

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization) return new Response("Forbidden", { status: 403 });

  // ?sheet=employees — отдельный файл на направление: кто заполняет по очереди,
  // получает во втором файле уже готовый список водителей из первого.
  // Листы — по праву записи на каждый (как в мастере), наблюдатель провайдера без
  // сессии поддержки не получает ничего: файл несёт данные фирмы (спек 02.10 § 4).
  const sheets = templateSheetsFor(session, new URL(req.url).searchParams.get("sheet"));
  if (!sheets) return new Response("Forbidden", { status: 403 });

  // Файл ВСЕГДА приходит с тем, что уже заведено в компании: отдельного пустого
  // бланка нет — у новой компании данных просто нет, и файл выходит пустым.
  // Возврат того же файла обновляет строки по скрытому идентификатору.
  const orgId = session.organization.id;
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const buffer = await buildTemplateWorkbook(
    locale,
    await suggestionsFor(orgId, sheets.includes("inventory")),
    sheets,
    // Кадровые номера и реквизиты — только тем, у кого есть право кадров.
    await exportRows(supabase, orgId, sheets, isAdmin(session) || hasModuleAccess(session, "hr")),
    session.organization.name,
  );
  // Один лист — его имя («Mitarbeiter»), несколько — «Stammdaten». Язык — тот же,
  // что у подписей внутри файла.
  const what = t(locale, sheets.length === 1 ? SHEET_FILE_WORD[sheets[0]] : "fileNameImportAll");
  const fileName = exportFileName({
    what,
    company: fileCompanyLabel(session),
    date: todayIn(session.organization.timezone),
    ext: "xlsx",
  });
  return xlsxResponse(buffer, fileName);
}

/** «Что» для файла с одним листом. */
const SHEET_FILE_WORD: Record<TemplateSheetKey, string> = {
  employees: "importSecEmployees",
  vehicles: "importSecVehicles",
  cards: "fcTitle",
  inventory: "inventory",
};
