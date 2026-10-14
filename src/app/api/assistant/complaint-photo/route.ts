// Фото/скан бумаги рекламации → Haiku извлекает поля → карточка-предложение
// add_complaint (та же ProposalCard, что в чате). Записи здесь нет — пишет
// пользователь кнопкой. Гарды по образцу /api/ai/damage-marks.
import { getSessionContext, canEditModule, editRefusalCode, hasAiAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { aiOrgStatus, isProviderLimitError } from "@/lib/ai/client";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { resolveLocale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { extractComplaintFromFile } from "@/lib/assistant/complaint-photo";
import { logAiUsage } from "@/lib/ai/usage-log";
import { notifyProviderLimit } from "@/lib/platform/provider-alert";
import { buildProposal } from "@/lib/assistant/execute";

export const maxDuration = 60;

/** Чат ассистента пока пишет по старой паре типов; пакетный экран использует kind. */
function legacyType(e: { kindSuggestion?: string }): "damage" | "loss" | "delay" | "other" {
  switch (e.kindSuggestion) {
    case "damage":
      return "damage";
    case "not_received":
    case "wrong_delivery":
    case "ase_place":
    case "parcelshop":
      return "loss";
    case "not_delivered":
    case "redirect_ignored":
      return "delay";
    default:
      return "other";
  }
}

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "claims") || !hasAiAccess(session)) {
    return Response.json({ error: editRefusalCode(session, "forbidden") }, { status: 403 });
  }
  const orgId = session.organization.id;
  const aiStatus = await aiOrgStatus(orgId);
  if (aiStatus === "off") return Response.json({ error: "ai_disabled" }, { status: 403 });
  if (aiStatus !== "ready") {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json({ error: "ai_limit_reached" }, { status: 429 });
  }

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !ALLOWED_TYPES.includes(file.type) || file.size > MAX_BYTES) {
    return Response.json({ error: "bad_file" }, { status: 400 });
  }

  const locale = resolveLocale(session.profile?.locale);
  try {
    const { extraction, tokens, model } = await extractComplaintFromFile(
      orgId,
      { data: Buffer.from(await file.arrayBuffer()), mediaType: file.type },
      todayIn(session.organization.timezone),
    );
    logAiUsage({
      feature: "complaint",
      model,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cacheReadTokens: tokens.cacheRead,
      cacheCreationTokens: tokens.cacheWrite,
    });

    const supabase = await createClient();
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.input,
      out_tokens: tokens.output,
      feature: "complaint",
      model,
      cache_read_tokens: tokens.cacheRead,
      cache_creation_tokens: tokens.cacheWrite,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);

    // Водителя на бумаге нет — определяем через Tour-Nr (реальные Task Report
    // несут только номер тура): сначала ПОСТОЯННОЕ закрепление водителя на туре
    // (tours.assigned_employee_id — водитель якорь), затем легаси-фолбэк через
    // авто. Предложение всё равно уходит в карточку на подтверждение.
    let driverName = extraction.driver;
    const supabase2 = await createClient();
    if (!driverName && extraction.tourNumber) {
      let employeeId: string | null = null;
      const { data: tour } = await supabase2
        .from("tours")
        .select("assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("tour_number", extraction.tourNumber)
        .maybeSingle();
      employeeId = tour?.assigned_employee_id ?? null;
      if (!employeeId) {
        const { data: v } = await supabase2
          .from("vehicles")
          .select("assigned_employee_id")
          .eq("organization_id", orgId)
          .eq("gls_tour_number", extraction.tourNumber)
          .eq("is_archived", false)
          .maybeSingle();
        employeeId = v?.assigned_employee_id ?? null;
      }
      if (employeeId) {
        const { data: emp } = await supabase2
          .from("employees")
          .select("full_name")
          .eq("id", employeeId)
          .maybeSingle();
        driverName = emp?.full_name ?? undefined;
      }
    }

    // Дата не прочиталась — подставляем сегодня (в карточке видно, можно отменить).
    const input: Record<string, unknown> = {
      ...extraction,
      driver: driverName,
      occurredOn: extraction.occurredOn ?? todayIn(session.organization.timezone),
      type: legacyType(extraction),
      description: extraction.description ?? "—",
      value: extraction.value ?? 0,
      comment: extraction.tourNumber ? `Tour ${extraction.tourNumber}` : undefined,
    };
    const built = await buildProposal("propose_add_complaint", input, orgId, locale);
    if (!built.ok) {
      return Response.json({ error: "extraction_failed", detail: built.error }, { status: 422 });
    }
    return Response.json({
      // Пакетный экран (photo-batch) строит карточку из extraction сам; proposal — для чата ассистента.
      extraction,
      proposal: { ...built.proposal, id: crypto.randomUUID() },
      // что не прочиталось — честно сообщаем, ассистентский текст соберёт клиент
      missing: ["parcelNumber", "occurredOn", "description", "value"].filter(
        (k) => !(k in extraction),
      ),
      // вес с бумаги — клиент сопоставляет по нему две бумаги одной жалобы
      weightKg: extraction.weightKg ?? null,
    });
  } catch (e) {
    console.error("[api/assistant/complaint-photo] failed:", e);
    // Ключ Anthropic упёрся в лимит расходов/баланс: клиенту — нейтральное
    // «ИИ временно недоступен», платформенному админу — авто-обращение.
    const msg = e instanceof Error ? e.message : "";
    if (isProviderLimitError(msg)) {
      await notifyProviderLimit(orgId, "жалоба по фото");
      return Response.json({ error: "provider_limit" }, { status: 503 });
    }
    return Response.json({ error: "failed" }, { status: 502 });
  }
}
