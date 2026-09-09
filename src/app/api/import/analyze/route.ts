// Импорт-анализ файла: guard → лимит ИИ → Claude → учёт вызова и токенов.
// Любой вызов ИИ (Vision, импорт) проходит через квоту организации.
import { getSessionContext, hasModuleAccess, isAdmin, hasAiAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { detectKind, extract } from "@/lib/import/extract";
import { parseTemplateWorkbook, type TemplateParse } from "@/lib/import/template-parse";
import { applyCatalogSpelling, listVehicleCatalog } from "@/lib/import/catalog";
import { clearableColumns, pruneCleared } from "@/lib/import/clearing";
import { analyze, importConfigured } from "@/lib/import/ai";
import { getUsageStatus } from "@/lib/ai/usage-server";
import {
  countUntouched,
  markDuplicates,
  normRef,
  type ExistingData,
} from "@/lib/import/duplicates";
import { markMissing } from "@/lib/import/completeness";
import type { AnalyzeResult } from "@/lib/import/schema";
import { logAiUsage } from "@/lib/ai/usage-log";

// Существующие данные организации для разметки дублей в предпросмотре.
async function loadExisting(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<ExistingData> {
  const [vehicles, employees, fuel, leaves, marks, cards] = await Promise.all([
    supabase.from("vehicles").select("id, plate_number, fleet_number").eq("organization_id", orgId),
    supabase.from("employees").select("id, full_name, employee_code").eq("organization_id", orgId),
    supabase.from("fuel_entries").select("vehicle_id, period_month").eq("organization_id", orgId),
    supabase.from("leaves").select("employee_id, starts_on").eq("organization_id", orgId),
    supabase.from("vehicle_damage_marks").select("comment, inspection_id, organization_id").eq("organization_id", orgId),
    supabase.from("fuel_cards").select("id, card_number").eq("organization_id", orgId),
  ]);

  const vehicleRefs = new Set<string>();
  const vehicleIdByRef = new Map<string, string>();
  for (const v of vehicles.data ?? []) {
    for (const ref of [v.plate_number, v.fleet_number]) {
      if (ref) {
        vehicleRefs.add(normRef(ref));
        vehicleIdByRef.set(normRef(ref), v.id);
      }
    }
  }
  const employeeRefs = new Set<string>();
  const employeeIdByRef = new Map<string, string>();
  for (const e of employees.data ?? []) {
    for (const ref of [e.full_name, e.employee_code]) {
      if (ref) {
        employeeRefs.add(normRef(ref));
        employeeIdByRef.set(normRef(ref), e.id);
      }
    }
  }

  // Метки → id машины через инспекции (marks не хранят vehicle_id напрямую)
  const damageKeys = new Set<string>();
  const inspectionIds = [...new Set((marks.data ?? []).map((m) => m.inspection_id))];
  if (inspectionIds.length) {
    const { data: inspections } = await supabase
      .from("vehicle_damage_inspections")
      .select("id, vehicle_id")
      .in("id", inspectionIds);
    const vehicleByInspection = new Map(
      (inspections ?? []).map((i) => [i.id, i.vehicle_id as string]),
    );
    for (const m of marks.data ?? []) {
      const vid = vehicleByInspection.get(m.inspection_id);
      if (vid && m.comment) damageKeys.add(`${vid}:${normRef(m.comment)}`);
    }
  }

  return {
    vehicleRefs,
    vehicleIdByRef,
    employeeRefs,
    employeeIdByRef,
    fuelMonths: new Set(
      (fuel.data ?? []).map((f) => `${f.vehicle_id}:${f.period_month}`),
    ),
    leaveKeys: new Set(
      (leaves.data ?? []).map((l) => `${l.employee_id}:${l.starts_on}`),
    ),
    damageKeys,
    cardNumbers: new Set((cards.data ?? []).map((c) => normRef(c.card_number ?? ""))),
    // Идентификаторы своих записей: строка, вернувшаяся из нашей выгрузки,
    // должна обновиться, а чужой идентификатор — не сработать вовсе.
    recordIds: {
      employees: new Set((employees.data ?? []).map((e) => e.id)),
      vehicles: new Set((vehicles.data ?? []).map((v) => v.id)),
      cards: new Set((cards.data ?? []).map((c) => c.id)),
    },
  };
}


/**
 * Текущие значения очищаемых колонок для строк, вернувшихся из нашей выгрузки.
 * Нужны, чтобы «будет стёрто» в предпросмотре считалось по тому, что реально
 * заполнено, а не по каждой пустой ячейке файла.
 */
async function loadClearable(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  result: AnalyzeResult,
): Promise<void> {
  const TABLES = {
    employees: "employees",
    vehicles: "vehicles",
    cards: "fuel_cards",
  } as const;

  for (const sheet of ["employees", "vehicles", "cards"] as const) {
    const rows = result[sheet] as { record_id?: string; cleared?: string[] }[];
    const ids = [...new Set(rows.filter((r) => r.cleared?.length && r.record_id).map((r) => r.record_id!))];
    if (!ids.length) continue;
    // Имена колонок берём из словаря очистки — лишнего из базы не тянем.
    const columns = clearableColumns(sheet);
    // В базе гарантия ТО зовётся иначе, чем колонка файла.
    const dbColumns = columns.map((c) => (c === "warranty_until" ? "warranty_expires_at" : c));
    const { data } = await supabase
      .from(TABLES[sheet])
      .select(["id", ...dbColumns].join(", "))
      .eq("organization_id", orgId)
      .in("id", ids);
    const current = new Map<string, Record<string, unknown>>(
      ((data ?? []) as unknown as Record<string, unknown>[]).map((row) => [
        String(row.id),
        { ...row, warranty_until: row.warranty_expires_at },
      ]),
    );
    pruneCleared(rows, current);
  }
}

/**
 * Наш шаблон разбираем без ИИ. Условие строгое: КАЖДЫЙ файл загрузки должен
 * быть нашим шаблоном. Смешанную загрузку отдаём ИИ целиком — иначе часть
 * данных молча потерялась бы.
 */
async function parseTemplates(
  files: File[],
  buffers: Buffer[],
): Promise<TemplateParse | null> {
  const parsed: TemplateParse[] = [];
  for (const [i, file] of files.entries()) {
    if (detectKind(file.name, file.type) !== "excel") return null;
    const one = await parseTemplateWorkbook(buffers[i]).catch(() => null);
    if (!one) return null;
    parsed.push(one);
  }
  if (!parsed.length) return null;
  return parsed.reduce((acc, p) => ({
    version: acc.version || p.version,
    issues: [...acc.issues, ...p.issues],
    result: {
      ...acc.result,
      vehicles: [...acc.result.vehicles, ...p.result.vehicles],
      employees: [...acc.result.employees, ...p.result.employees],
      cards: [...acc.result.cards, ...p.result.cards],
    },
  }));
}

// Большие/многофайловые импорты на Opus могут думать дольше минуты.
export const maxDuration = 300;

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) &&
      !hasModuleAccess(session, "fleet") &&
      !hasModuleAccess(session, "fuel"))
  ) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const orgId = session.organization.id;

  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return Response.json({ error: "no_file" }, { status: 400 });
  }
  // Границы запроса: до 10 файлов и ~20 МБ суммарно за один анализ.
  if (files.length > 10 || files.reduce((s, f) => s + f.size, 0) > 20 * 1024 * 1024) {
    return Response.json({ error: "too_large" }, { status: 413 });
  }
  for (const file of files) {
    if (detectKind(file.name, file.type) === "unsupported") {
      return Response.json({ error: "unsupported", detail: file.name }, { status: 415 });
    }
  }

  const buffers = await Promise.all(
    files.map(async (file) => Buffer.from(await file.arrayBuffer())),
  );

  // Шаблонная дорога: структура известна, ИИ, квота и настройка ключа не нужны.
  const template = await parseTemplates(files, buffers);
  if (template) {
    const supabase = await createClient();
    // Написание марок подтягиваем к справочнику ДО предпросмотра: человек должен
    // видеть ровно то, что уйдёт в базу.
    template.result.vehicles = applyCatalogSpelling(
      template.result.vehicles,
      await listVehicleCatalog(supabase),
    );
    const existing = await loadExisting(supabase, orgId);
    const result = markMissing(markDuplicates(template.result, existing));
    // Только после разметки дублей известно, какой record_id признан своим.
    await loadClearable(supabase, orgId, result);
    return Response.json({
      ...result,
      issues: template.issues,
      // Записи, которых в вернувшемся файле нет: не удаляем, но предупреждаем.
      untouched: countUntouched(template.result, existing),
      source: "template",
    });
  }

  // Чужой файл — дальше по прежней дороге, к ИИ: права, ключ, квота.
  if (!hasAiAccess(session)) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (!(await importConfigured(orgId))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    // fail closed: не можем прочитать квоту — ИИ не зовём
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json({ error: "ai_limit_reached", usage }, { status: 429 });
  }

  try {
    const parts = await Promise.all(
      files.map(async (file, i) =>
        extract(buffers[i], detectKind(file.name, file.type), file.name, file.type),
      ),
    );
    const { tokens, model, ...rawResult } = await analyze(parts, orgId);
    logAiUsage({
      feature: "import",
      model,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheCreationTokens: tokens.cacheCreationTokens,
    });

    // Разметка дублей: что уже есть в базе — бейдж в предпросмотре.
    const supabase = await createClient();
    const result = markMissing(
      markDuplicates(rawResult, await loadExisting(supabase, orgId)),
    );
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.inputTokens,
      out_tokens: tokens.outputTokens,
      feature: "import",
      model,
      cache_read_tokens: tokens.cacheReadTokens,
      cache_creation_tokens: tokens.cacheCreationTokens,
    });
    if (rpcError) {
      console.error("increment_ai_usage failed:", rpcError.message);
    }

    return Response.json(result);
  } catch (e) {
    // В серверный лог — точная причина (ответ Anthropic и т.п.) для диагностики
    console.error("[import/analyze] failed:", e);
    // Клиенту — только код; текст ошибки (в т.ч. ответ Anthropic) в теле не отдаём.
    return Response.json({ error: "analyze_failed" }, { status: 500 });
  }
}
