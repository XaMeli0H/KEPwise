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
    const { tokens, ...result } = await analyze(parts, orgId);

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
