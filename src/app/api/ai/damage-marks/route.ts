// Vision-анализ фото повреждения: guard → лимит → Claude → учёт → предложения.
// Fail-soft: любая ошибка не мешает ручному потоку в мастере осмотра.
import { canEditModule, editRefusalCode, getSessionContext, hasAiAccess, hasAiConsent } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { analyzeDamagePhoto, damageAiConfigured } from "@/lib/ai/damage-vision";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { usageStatus } from "@/lib/ai/usage";
import { logAiUsage } from "@/lib/ai/usage-log";
import type { VehicleView } from "@/types/vehicle-inspection";

export const maxDuration = 120;

const VIEWS: VehicleView[] = ["front", "rear", "left", "right", "top"];

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) ||
    !hasAiAccess(session)
  ) {
    return Response.json({ error: editRefusalCode(session, "forbidden") }, { status: 403 });
  }
  const orgId = session.organization.id;
  if (!(await damageAiConfigured(orgId))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  // Согласие самого человека (272), после настройки фирмы (/qa 19.10): фото повреждения
  // уходит провайдеру только после него.
  if (!hasAiConsent(session)) return Response.json({ error: "aiConsentRequired" }, { status: 403 });
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    // fail closed: не можем прочитать квоту — ИИ не зовём
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json(
      { error: "ai_limit_reached", usage },
      { status: 429 },
    );
  }

  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return Response.json({ error: "no_file" }, { status: 400 });
  }
  if (files.length > 3 || files.reduce((s, f) => s + f.size, 0) > 5 * 1024 * 1024) {
    return Response.json({ error: "too_large" }, { status: 413 });
  }
  const viewRaw = form.get("view");
  const viewHint =
    typeof viewRaw === "string" && VIEWS.includes(viewRaw as VehicleView)
      ? (viewRaw as VehicleView)
      : undefined;

  try {
    const bufs = await Promise.all(
      files.map(async (f) => Buffer.from(await f.arrayBuffer())),
    );
    const { tokens, model, ...result } = await analyzeDamagePhoto(orgId, bufs, viewHint);
    logAiUsage({
      feature: "damage",
      model,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheCreationTokens: tokens.cacheCreationTokens,
    });

    // Считаем только успешные анализы. Ошибка учёта не должна ронять ответ,
    // но обязана попасть в логи.
    let count = usage.count + 1;
    const supabase = await createClient();
    const { data: newCount, error: rpcError } = await supabase.rpc(
      "increment_ai_usage",
      {
        org_id: orgId,
        in_tokens: tokens.inputTokens,
        out_tokens: tokens.outputTokens,
        feature: "damage",
        model,
        cache_read_tokens: tokens.cacheReadTokens,
        cache_creation_tokens: tokens.cacheCreationTokens,
      },
    );
    if (rpcError) {
      console.error("increment_ai_usage failed:", rpcError.message);
    } else if (typeof newCount === "number") {
      count = newCount;
    }

    return Response.json({
      ...result,
      usage: {
        count,
        limit: usage.limit,
        status: usageStatus(count, usage.limit),
      },
    });
  } catch (e) {
    // В серверный лог — точная причина (ответ Anthropic и т.п.) для диагностики
    console.error("[ai/damage-marks] analyze failed:", e);
    // Клиенту — только код; текст ошибки (в т.ч. ответ Anthropic) в теле не отдаём.
    return Response.json({ error: "analyze_failed" }, { status: 500 });
  }
}
