// Импорт-анализ файла: guard → лимит ИИ → Claude → учёт вызова и токенов.
// Любой вызов ИИ (Vision, импорт) проходит через квоту организации.
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { detectKind, extract } from "@/lib/import/extract";
import { analyze, importConfigured } from "@/lib/import/ai";
import { getUsageStatus } from "@/lib/ai/usage-server";

export const maxDuration = 60;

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
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "no_file" }, { status: 400 });
  }

  const kind = detectKind(file.name, file.type);
  if (kind === "unsupported") {
    return Response.json({ error: "unsupported" }, { status: 415 });
  }

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const content = await extract(buf, kind);
    const { tokens, ...result } = await analyze(content, orgId);

    // Считаем только успешные анализы; ошибка учёта не роняет ответ.
    const supabase = await createClient();
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.inputTokens,
      out_tokens: tokens.outputTokens,
    });
    if (rpcError) {
      console.error("increment_ai_usage failed:", rpcError.message);
    }

    return Response.json(result);
  } catch (e) {
    return Response.json(
      { error: "analyze_failed", detail: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
