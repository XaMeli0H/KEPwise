// Импорт-анализ файла: guard → лимит ИИ → Claude → учёт вызова и токенов.
// Любой вызов ИИ (Vision, импорт) проходит через квоту организации.
import { getSessionContext, hasModuleAccess, isAdmin, hasAiAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { detectKind, extract } from "@/lib/import/extract";
import { analyze, importConfigured } from "@/lib/import/ai";
import { getUsageStatus } from "@/lib/ai/usage-server";
import {
  markDuplicates,
  normRef,
  type ExistingData,
} from "@/lib/import/duplicates";
import { markMissing } from "@/lib/import/completeness";
import { logAiUsage } from "@/lib/ai/usage-log";

// Существующие данные организации для разметки дублей в предпросмотре.
async function loadExisting(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
): Promise<ExistingData> {
  const [vehicles, employees, fuel, leaves, marks] = await Promise.all([
    supabase.from("vehicles").select("id, plate_number, fleet_number").eq("organization_id", orgId),
    supabase.from("employees").select("id, full_name, employee_code").eq("organization_id", orgId),
    supabase.from("fuel_entries").select("vehicle_id, period_month").eq("organization_id", orgId),
    supabase.from("leaves").select("employee_id, starts_on").eq("organization_id", orgId),
    supabase.from("vehicle_damage_marks").select("comment, inspection_id, organization_id").eq("organization_id", orgId),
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
  };
}

// Большие/многофайловые импорты на Opus могут думать дольше минуты.
export const maxDuration = 300;

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) &&
      !hasModuleAccess(session, "fleet") &&
      !hasModuleAccess(session, "fuel")) ||
    !hasAiAccess(session)
  ) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const orgId = session.organization.id;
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

  try {
    const parts = await Promise.all(
      files.map(async (file) =>
        extract(
          Buffer.from(await file.arrayBuffer()),
          detectKind(file.name, file.type),
          file.name,
          file.type,
        ),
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
