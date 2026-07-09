// Ассистент: guard → лимит → агентный цикл Claude → учёт токенов.
// Чтение исполняется сразу, propose_* уходят карточками клиенту — записи здесь нет.
// Образец гардов: src/app/api/ai/damage-marks/route.ts.
import { notifyProviderLimit } from "@/lib/platform/provider-alert";
import Anthropic from "@anthropic-ai/sdk";
import { getSessionContext, canAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getOrgSecret, orgSecretConfigured } from "@/lib/platform/secrets";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { resolveLocale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { TOOLS, filterTools } from "@/lib/assistant/tools";
import { executeReadTool, buildProposal } from "@/lib/assistant/execute";
import { systemPrompt } from "@/lib/assistant/prompt";
import { trimHistory } from "@/lib/assistant/history";
import { getFeatureModel } from "@/lib/ai/feature-models";
import type { AssistantProposal, ChatMessage } from "@/lib/assistant/chat-types";

export const maxDuration = 60;
const MAX_TURNS = 6;

function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization) return Response.json({ error: "failed" }, { status: 401 });
  const orgId = session.organization.id;

  if (!(await orgSecretConfigured(orgId, "ANTHROPIC_API_KEY"))) {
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
    return Response.json({ error: "ai_limit_reached" }, { status: 429 });
  }

  const body = (await req.json().catch(() => null)) as
    | { history?: ChatMessage[]; path?: string }
    | null;
  const rawHistory = Array.isArray(body?.history)
    ? body.history.filter(
        (m): m is ChatMessage =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.length > 0 &&
          m.content.length <= 4000,
      )
    : [];
  const history = trimHistory(rawHistory);
  if (history.length === 0 || history[history.length - 1].role !== "user") {
    return Response.json({ error: "failed" }, { status: 400 });
  }

  const locale = resolveLocale(session.profile?.locale);
  // Модель функции «чат»: настройка владельца платформы → env → дефолт.
  const MODEL = await getFeatureModel("chat");
  const tools = filterTools(TOOLS, session.membership?.module_access ?? {}, canAdmin(session));
  const apiKey = await getOrgSecret(orgId, "ANTHROPIC_API_KEY");
  const anthropic = new Anthropic({ apiKey: apiKey! });
  const system = systemPrompt({
    locale,
    orgName: session.organization.name,
    userName: session.profile?.full_name ?? "",
    today: todayIn(session.organization.timezone),
    currentPath: typeof body?.path === "string" ? body.path.slice(0, 200) : "/",
  });

  const messages: Anthropic.MessageParam[] = history.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  const proposals: AssistantProposal[] = [];
  let replyText = "";
  let inTok = 0;
  let outTok = 0;

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system,
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema as Anthropic.Tool["input_schema"],
        })),
        messages,
      });
      inTok += res.usage.input_tokens;
      outTok += res.usage.output_tokens;
      replyText = textOf(res.content) || replyText;

      const toolUses = res.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );
      if (res.stop_reason !== "tool_use" || toolUses.length === 0) break;

      messages.push({ role: "assistant", content: res.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        const input = (tu.input ?? {}) as Record<string, unknown>;
        if (tu.name.startsWith("propose_")) {
          const built = await buildProposal(tu.name, input, orgId, locale);
          if (built.ok) {
            proposals.push({ ...built.proposal, id: tu.id });
            results.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content:
                "Карточка показана пользователю; он подтвердит или отменит сам. Кратко сообщи, что именно предложено.",
            });
          } else {
            results.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content: `error: ${built.error}`,
              is_error: true,
            });
          }
        } else {
          const r = await executeReadTool(tu.name, input, orgId);
          results.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: r.ok ? JSON.stringify(r.json) : `error: ${r.error}`,
            is_error: !r.ok,
          });
        }
      }
      messages.push({ role: "user", content: results });

      // Есть предложения — финальный текст без инструментов и наружу.
      if (proposals.length > 0) {
        const final = await anthropic.messages.create({
          model: MODEL,
          max_tokens: 512,
          system,
          messages,
        });
        inTok += final.usage.input_tokens;
        outTok += final.usage.output_tokens;
        replyText = textOf(final.content) || replyText;
        break;
      }
    }

    // Учёт: один диалоговый ход = один conversation, токены суммарные за цикл.
    const supabase = await createClient();
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: inTok,
      out_tokens: outTok,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);

    return Response.json({ reply: replyText, proposals });
  } catch (e) {
    console.error("[api/assistant] failed:", e);
    // Ключ Anthropic упёрся в лимит расходов/баланс: клиенту — нейтральное
    // «ИИ временно недоступен», платформенному админу — авто-обращение.
    const msg = e instanceof Error ? e.message : "";
    if (/usage limits|credit balance|billing/i.test(msg)) {
      await notifyProviderLimit(session.organization.id, "чат ассистента");
      return Response.json({ error: "provider_limit" }, { status: 503 });
    }
    return Response.json({ error: "failed" }, { status: 502 });
  }
}
