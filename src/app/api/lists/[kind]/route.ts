// GET /api/lists/{employees|vehicles|cards} — список раздела в PDF (заявка 02.10).
//
// Лист для чтения и печати, а не для бухгалтерии: несколько колонок, которые
// помещаются на альбомный A4. Реквизиты (Steuer-ID, SV, IBAN, касса) не идут
// никогда — exportRows зовём без кадровых номеров. Excel этих разделов остаётся
// в «Импорте» (шаблон с данными — его можно вернуть).
//
// Доступ — право чтения раздела или «Отчёты»; наблюдатель провайдера — только в
// сессии поддержки. Всё это и журнал выгрузки решает beginReportExport.
//
// «Все локации» (07.10): строки всех депо из `start.orgIds` (scopeOrgIds по тому же
// праву — никогда из запроса), первой колонкой «Локация»; фирма в имени файла —
// компания. Депо читаются по одному (exportRows — на одну организацию), параллельно.
// Выбран чип локации — пункт «⋯» добавляет `?loc=<депо>` (/qa 08.10, U5), и файл —
// только по ней: beginReportExport пересекает его со списком из сессии до журнала,
// чужое или недоступное депо — 403. В обычном режиме `loc` не значит ничего.
import { getSessionContext } from "@/lib/auth/session";
import { listModuleFor } from "@/lib/export/list-access";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { exportRows } from "@/lib/import/export-rows";
import { TEMPLATE_SHEETS, type TemplateColumn, type TemplateSheetKey } from "@/lib/import/template-schema";
import { sendSheets } from "@/lib/export/send";
import { fileCompanyLabel, fileDate } from "@/lib/export/file-name";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { depotLabel } from "@/lib/auth/active-org";
import type { Cell } from "@/lib/export/workbook";

const LISTS: Record<string, { sheet: TemplateSheetKey; modules: string[]; what: string; columns: string[] }> = {
  // Раздел «Сотрудники» открывают и «Персонал», и «Автопарк» (/qa 02.10): список
  // без реквизитов выдаём по тому же правилу, иначе пункт меню обещал бы файл,
  // которого не будет.
  employees: {
    sheet: "employees",
    modules: ["hr", "fleet"],
    what: "importSecEmployees",
    columns: ["employee_code", "last_name", "first_name", "job_role", "phone", "tour_number", "vehicle_ref", "employed_since", "licence_categories"],
  },
  vehicles: {
    sheet: "vehicles",
    modules: ["fleet"],
    what: "importSecVehicles",
    columns: ["plate_number", "make", "model", "vehicle_class", "fuel_type", "status", "driver_ref", "tour_number", "tuv_until"],
  },
  cards: {
    sheet: "cards",
    modules: ["fuel"],
    what: "fcTitle",
    columns: ["card_number", "provider", "fuel_type", "status", "holder_ref", "consumption_norm", "monthly_limit_liters", "valid_until"],
  },
};

/** Значение ячейки так, как его прочтёт человек: подпись списка, дата ДД.ММ.ГГГГ, да/нет. */
function show(col: TemplateColumn, raw: unknown, locale: Locale): Cell {
  if (raw === null || raw === undefined || raw === "") return "";
  const v = String(raw);
  if (col.type === "enum") {
    const opt = col.options?.find((o) => o.value === v);
    return opt?.labelKey ? t(locale, opt.labelKey) : v;
  }
  if (col.type === "date") return fileDate(v);
  if (col.type === "bool") return v === "true" ? t(locale, "yes") : t(locale, "no");
  return v;
}

export async function GET(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const list = LISTS[kind];
  if (!list) return new Response("Not found", { status: 404 });
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  // Первое право раздела, которое у человека есть; нет ни одного — первое, и
  // beginReportExport решит по «Отчётам».
  const right = listModuleFor(session, list.modules);
  const start = await beginReportExport(session, {
    module: right,
    report: `list_${kind}`,
    details: { format: "pdf" },
    allScope: true,
    onlyOrg: new URL(req.url).searchParams.get("loc"),
  });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const sheet = TEMPLATE_SHEETS.find((s) => s.key === list.sheet)!;
  const columns = list.columns
    .map((key) => sheet.columns.find((c) => c.key === key))
    .filter((c): c is TemplateColumn => Boolean(c));
  // Без кадровых номеров и реквизитов — при любом праве (см. шапку файла).
  const perOrg = await Promise.all(
    start.orgIds.map(async (orgId) => ({
      orgId,
      data: (await exportRows(start.db, orgId, [list.sheet], false))[list.sheet] ?? [],
    })),
  );
  // Колонка локации — только когда в файле больше одной: в обычном режиме лист прежний.
  const withLoc = start.orgIds.length > 1;
  const head = t(locale, "depotHead");
  const locName = new Map(session.depots.map((d) => [d.id, depotLabel(d, head)]));
  const rows = perOrg.flatMap(({ orgId, data }) =>
    data.map((r) => {
      const cells = columns.map((c) => show(c, r[c.key], locale));
      return withLoc ? [locName.get(orgId) ?? "", ...cells] : cells;
    }),
  );
  const headers = [...(withLoc ? [t(locale, "allLocColumn")] : []), ...columns.map((c) => t(locale, c.labelKey))];
  const today = todayIn(session.organization.timezone);
  return sendSheets({
    sheets: [
      {
        sheetName: t(locale, list.what),
        headers,
        // Пустой раздел — честная строка, а не пустая таблица.
        rows: rows.length ? rows : [[t(locale, "listEmpty"), ...headers.slice(1).map(() => "")]],
      },
    ],
    format: "pdf",
    file: { what: t(locale, list.what), company: fileCompanyLabel(session, start.orgIds), date: today },
    locale,
  });
}
