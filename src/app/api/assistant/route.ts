// Ассистент: guard → лимит → агентный цикл Claude → учёт токенов.
// Чтение исполняется сразу, propose_* уходят карточками клиенту — записи здесь нет.
// Образец гардов: src/app/api/ai/damage-marks/route.ts.
import { notifyProviderLimit } from "@/lib/platform/provider-alert";
import type Anthropic from "@anthropic-ai/sdk";
import {
  aiModelId,
  noThinking,
  aiOrgStatus,
  createOrgAiClient,
  isPromptTooLongError,
  isProviderLimitError,
} from "@/lib/ai/client";
import { getSessionContext, canAdmin, companyModuleLevel, hasAiAccess, hasAiConsent } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { resolveLocale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { toolOffered, toolsForMode } from "@/lib/assistant/tools";
import { catalogText, closedModulesFor, datasetsFor } from "@/lib/assistant/datasets";
import { executeReadTool, buildProposal } from "@/lib/assistant/execute";
import { systemPrompt, volatileContext, type PromptMode } from "@/lib/assistant/prompt";
import { historyForMode, isGuideQuestion, maskPathIds, modeFor, trimHistory } from "@/lib/assistant/history";
import { getFeatureModel } from "@/lib/ai/feature-models";
import { logAiUsage } from "@/lib/ai/usage-log";
import type { AssistantProposal, ChatMessage } from "@/lib/assistant/chat-types";

export const maxDuration = 60;
// Режим «guide» тратит ходы на поиск по справочнику (guide_lookup) — запас на 2–3 поиска.
const MAX_TURNS = 8;
// Бюджет времени при maxDuration = 60: после 45 с новых ходов с инструментами не начинаем,
// а просим модель ответить по уже найденному (tool_choice: none). Обрыв функции Vercel на
// 60-й секунде = токены всех ходов оплачены провайдеру, но не учтены в лимите фирмы, а
// человек не получил ничего.
const DEADLINE_MS = 45_000;
// Sonnet 5 думает по умолчанию, и размышление съедало 1024 токена целиком — ответ
// приходил пустым (25.10). Запас на размышление и сам ответ — в обоих вызовах.
const MAX_TOKENS = 4096;

function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/**
 * Вход в эквиваленте обычной цены — чтобы лимиты организаций остались прокси
 * стоимости: запись в кэш ×1.25, чтение из кэша ×0.1 от цены обычного входа.
 */
function effectiveInputTokens(u: Anthropic.Usage): number {
  return Math.round(
    u.input_tokens +
      1.25 * (u.cache_creation_input_tokens ?? 0) +
      0.1 * (u.cache_read_input_tokens ?? 0),
  );
}

/**
 * Скользящая кэш-метка: переносит cache_control на последний блок последнего
 * сообщения (историю до этой точки Anthropic отдаёт из кэша за 0.1× цены).
 * Прежние метки убираем — лимит API: 4 breakpoint'а на запрос (1 занят в system).
 */
function moveCacheMarker(messages: Anthropic.MessageParam[]): void {
  type Markable = { cache_control?: { type: "ephemeral" } };
  for (const m of messages) {
    if (Array.isArray(m.content)) {
      for (const b of m.content) delete (b as Markable).cache_control;
    }
  }
  const last = messages[messages.length - 1];
  if (!last) return;
  if (typeof last.content === "string") {
    last.content = [
      { type: "text", text: last.content, cache_control: { type: "ephemeral" } },
    ];
  } else if (last.content.length > 0) {
    (last.content[last.content.length - 1] as Markable).cache_control = { type: "ephemeral" };
  }
}

export async function POST(req: Request) {
  const started = Date.now();
  const session = await getSessionContext();
  if (!session?.organization) return Response.json({ error: "failed" }, { status: 401 });
  if (!hasAiAccess(session)) return Response.json({ error: "forbidden" }, { status: 403 });
  const orgId = session.organization.id;

  // Выключатель фирмы (216) — до любых обходов ролей: админ и поддержка тоже.
  const aiStatus = await aiOrgStatus(orgId);
  if (aiStatus === "off") return Response.json({ error: "ai_disabled" }, { status: 403 });
  if (aiStatus !== "ready") {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  // РЕЖИМ ЧАТА — по согласию самого человека (272), после выключателя фирмы (/qa 19.10).
  // Есть согласие — «full»: данные фирмы, run_query, записи по правам. Нет — «guide»:
  // только справочник по программе (guide_lookup), без данных фирмы и людей, — им
  // провайдеру уходит лишь вопрос человека. Отказа «aiConsentRequired» здесь больше нет:
  // объяснить, как работает программа, можно и без согласия на данные. Окончательный
  // режим — после разбора тела (modeFor): клиент без согласия в шапке получает «guide».
  const consent = hasAiConsent(session);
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
    | { history?: ChatMessage[]; path?: string; fullMode?: boolean }
    | null;
  // Клиент думает, что согласие есть, а его уже отозвали (другая вкладка): в его
  // истории ответы полного режима с данными фирмы. Модель не зовём — клиент очистит
  // разговор и спросит согласие заново.
  if (body?.fullMode === true && !consent) {
    return Response.json({ error: "consent_revoked" }, { status: 409 });
  }
  // Согласие дали в другой вкладке, а этот клиент ещё в режиме без данных (fullMode:
  // false) — отвечаем без данных: шапка «Без данных фирмы» не врёт. Без поля — по согласию.
  const mode: PromptMode = modeFor(consent, body?.fullMode);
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
  // Без согласия к провайдеру уходит только то, что человек набрал сам — ответы
  // полного режима могут нести данные фирмы.
  const history = historyForMode(mode, trimHistory(rawHistory));
  if (history.length === 0 || history[history.length - 1].role !== "user") {
    return Response.json({ error: "failed" }, { status: 400 });
  }

  const locale = resolveLocale(session.profile?.locale);
  // Модель функции «чат»: настройка владельца платформы → env → дефолт.
  const MODEL = await getFeatureModel("chat");
  // Мастерская общая на фирму: ИНСТРУМЕНТЫ ремонтов — по праву в любой её локации (их
  // действия решают по фирме сами). Витрины данных — нет: `ai.require_org('maintenance')`
  // пускает по праву в организации запроса, и каталог, обещающий мастеру из другого депо
  // витрины мастерской, кончался бы отказом базы. Поэтому каталог и run_query идут с
  // правами активной локации (`access`), а набор инструментов — с `toolAccess`.
  const access = session.membership?.module_access ?? {};
  const workshopLevel = companyModuleLevel(session, "maintenance");
  const toolAccess = { ...access, ...(workshopLevel ? { maintenance: workshopLevel } : {}) };
  const adminBypass = canAdmin(session);
  // «guide» — один guide_lookup; «full» — модульные по правам, а run_query, list_reminders
  // и guide_lookup добавляются ПОСЛЕ фильтра: права у них не модульные — см. toolsForUser.
  // Провайдеру больничные закрыты самой базой (038): инструмент, который их
  // пишет, ему не предлагаем — иначе карточка «вот что запишу» кончалась отказом.
  const tools = toolsForMode(mode, toolAccess, adminBypass).filter(
    (tool) => !(session.isPlatformAdmin && /sick_leave/.test(tool.name)),
  );
  const anthropic = await createOrgAiClient(orgId);
  // Кэшируем стабильную часть (инструменты + промпт, ~30K токенов): метка на
  // первом блоке накрывает и tools (они в префиксе раньше system). Волатильный
  // путь страницы — отдельным блоком ПОСЛЕ метки, чтобы навигация не рушила кэш.
  const system: Anthropic.TextBlockParam[] = [
    {
      type: "text",
      text: systemPrompt({
        mode,
        locale,
        orgName: session.organization.name,
        userName: session.profile?.full_name ?? "",
        today: todayIn(session.organization.timezone),
        sickHidden: session.isPlatformAdmin,
        // Прошлые больничные (288): витрина открывается правом «Отпуска», а историю отдаёт
        // только праву «Персонал» — те же условия, что `ai.require_org('scheduling')` и
        // `ai.can('hr')` в базе, по правам активной локации. Владелец и админ — оба сразу.
        sickHistory:
          !session.isPlatformAdmin &&
          (adminBypass || (Boolean(access.scheduling) && (access.hr === "view" || access.hr === "edit"))),
        // Инструкции про ремонт называют только инструменты, которые роли реально предложены.
        toolNames: tools.map((tool) => tool.name),
        // Стабилен для пользователя, поэтому попадает в кэшируемый блок вместе
        // с промптом; меняется только когда меняют права. Без согласия витрин нет.
        dataCatalog:
          mode === "full"
            ? catalogText(datasetsFor(access, adminBypass), closedModulesFor(access, adminBypass))
            : "",
      }),
      cache_control: { type: "ephemeral" },
    },
    {
      type: "text",
      // Без согласия id в пути (карточка сотрудника, машины) — «…»: уходит только раздел.
      text: volatileContext(
        (() => {
          const path = typeof body?.path === "string" ? body.path.slice(0, 200) : "/";
          return mode === "guide" ? maskPathIds(path) : path;
        })(),
      ),
    },
  ];

  const messages: Anthropic.MessageParam[] = history.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  // В режиме «guide» propose_* не предложены, а непредложенное сервер не исполняет
  // (toolOffered в цикле) — список остаётся пустым.
  const proposals: AssistantProposal[] = [];
  // Запросы к данным доезжают до клиента ради «показать, как посчитано».
  // Владелец принимает решения по этим числам; возможность проверить одно из
  // них решает вопрос доверия ко всем остальным.
  const queries: { sql: string; rowCount: number }[] = [];
  // Сколько раз модель искала в справочнике за запрос (все ходы цикла) — в ответ и в учёт.
  let lookups = 0;
  // Что именно модель спрашивала у справочника: как `queries` для SQL — чтобы видеть
  // на проде, почему ответ «не нашёл» (25.10: Haiku искал, но отвечал «справочник не говорит»).
  const guideQueries: { query: string; section: string | null; total: number; titles: string[] }[] = [];
  let replyText = "";
  let inTok = 0;
  let outTok = 0;
  let cacheRead = 0;
  let cacheWrite = 0;

  let stopReason: string | null = null;
  let turns = 0;
  const toolDefs = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema as Anthropic.Tool["input_schema"],
  }));
  const addUsage = (u: Anthropic.Usage) => {
    inTok += effectiveInputTokens(u);
    outTok += u.output_tokens;
    cacheRead += u.cache_read_input_tokens ?? 0;
    cacheWrite += u.cache_creation_input_tokens ?? 0;
  };
  // Финальный ответ без инструментов: после предложений, по дедлайну и когда ходы кончились
  // на результатах инструментов. Инструменты запрещены через tool_choice, но остаются в
  // запросе: они — часть кэшируемого префикса, убрать их = промахнуться мимо кэша и заново
  // оплатить ~30K токенов.
  const finalReply = async () => {
    moveCacheMarker(messages);
    const final = await anthropic.messages.create({
      model: aiModelId(MODEL),
      max_tokens: MAX_TOKENS,
      ...noThinking(MODEL),
      system,
      tools: toolDefs,
      tool_choice: { type: "none" },
      messages,
    });
    turns++;
    addUsage(final.usage);
    stopReason = final.stop_reason;
    replyText = textOf(final.content) || replyText;
  };
  // Учёт пишется при любом исходе, где провайдер уже отработал: токены оплачены.
  let usageRecorded = false;
  const recordUsage = async () => {
    if (usageRecorded) return;
    usageRecorded = true;
    // Диагностика кэша: cache_read=0 при повторных запросах = кэш сломан
    // (кто-то добавил волатильное в промпт/инструменты) — см. prompt.ts.
    logAiUsage({
      feature: "chat",
      model: MODEL,
      inputTokens: inTok,
      outputTokens: outTok,
      cacheReadTokens: cacheRead,
      cacheCreationTokens: cacheWrite,
      lookups,
    });

    // Учёт: один диалоговый ход = один conversation, токены суммарные за цикл.
    const supabase = await createClient();
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: inTok,
      out_tokens: outTok,
      feature: "chat",
      model: MODEL,
      cache_read_tokens: cacheRead,
      cache_creation_tokens: cacheWrite,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);
  };

  // Вопрос «как устроено» — первый ход принудительно к guide_lookup (25.10: Haiku на проде
  // сказал «не нашёл в справочнике», не вызвав поиск ни разу; промптовое «СНАЧАЛА вызови»
  // для него не правило). Дальше — tool_choice auto, как обычно. Берём последний вопрос
  // человека из сырой истории: в режиме без данных история уже склеена в одно сообщение.
  const lastQuestion = rawHistory.filter((m) => m.role === "user").at(-1)?.content ?? "";
  const forceGuide = isGuideQuestion(lastQuestion) && toolOffered(tools, "guide_lookup");

  try {
    // Последнее сообщение — результаты инструментов, на которые модель ещё не ответила.
    let pendingResults = false;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (turn > 0 && Date.now() - started > DEADLINE_MS) break;
      moveCacheMarker(messages);
      const res = await anthropic.messages.create({
        model: aiModelId(MODEL),
        max_tokens: MAX_TOKENS,
        ...noThinking(MODEL),
        system,
        tools: toolDefs,
        messages,
        ...(turn === 0 && forceGuide ? { tool_choice: { type: "tool" as const, name: "guide_lookup" } } : {}),
      });
      turns++;
      addUsage(res.usage);
      stopReason = res.stop_reason;
      replyText = textOf(res.content) || replyText;

      const toolUses = res.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );
      if (res.stop_reason !== "tool_use" || toolUses.length === 0) {
        pendingResults = false;
        break;
      }

      messages.push({ role: "assistant", content: res.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        // Исполняем только то, что сами предложили модели: назови она чужое имя
        // (run_query в режиме «guide»), данные фирмы ушли бы провайдеру без согласия.
        if (!toolOffered(tools, tu.name)) {
          results.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: "error: tool_not_offered",
            is_error: true,
          });
          continue;
        }
        const input = (tu.input ?? {}) as Record<string, unknown>;
        if (tu.name.startsWith("propose_")) {
          const built = await buildProposal(tu.name, input, orgId, locale, todayIn(session.organization.timezone), session.organization.timezone);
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
          const r = await executeReadTool(tu.name, input, orgId, {
            access,
            adminBypass,
            userId: session.userId,
            locale,
            // Доступ к ИИ проверен выше (403); инструментам со служебным чтением он нужен явно.
            aiAccess: hasAiAccess(session),
            viewer: session,
          });
          if (tu.name === "guide_lookup") {
            lookups++;
            const j = r.ok ? (r.json as { total?: number; hits?: { title: string }[] }) : null;
            guideQueries.push({
              query: typeof input.query === "string" ? input.query.slice(0, 120) : "",
              section: typeof input.section === "string" ? input.section.slice(0, 80) : null,
              total: j?.total ?? 0,
              titles: (j?.hits ?? []).map((h) => h.title.slice(0, 60)),
            });
          }
          if (tu.name === "run_query" && r.ok) {
            const j = r.json as { sql?: string; row_count?: number };
            if (typeof j?.sql === "string") {
              queries.push({ sql: j.sql, rowCount: j.row_count ?? 0 });
            }
          }
          results.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: r.ok ? JSON.stringify(r.json) : `error: ${r.error}`,
            is_error: !r.ok,
          });
        }
      }
      messages.push({ role: "user", content: results });
      pendingResults = true;

      // Есть предложения — дальше только финальный текст.
      if (proposals.length > 0) break;
    }
    // Предложения, дедлайн или кончились ходы — модель ещё не ответила на результаты.
    if (pendingResults) await finalReply();

    await recordUsage();

    // Пустой ответ — не тишина: клиент покажет «не получилось», а не пустой пузырь.
    if (replyText.trim() === "" && proposals.length === 0) {
      console.error("[api/assistant] empty reply", { stopReason, turns });
      return Response.json({ error: "failed" }, { status: 502 });
    }

    return Response.json({ reply: replyText, proposals, queries, lookups, guideQueries });
  } catch (e) {
    console.error("[api/assistant] failed:", e);
    // Ходы до сбоя оплачены провайдеру — в лимит фирмы они попадают и при ошибке.
    if (inTok > 0 || outTok > 0) await recordUsage().catch(() => {});
    // Порядок важен. Сначала «промпт не влез»: это 400 нашего запроса, его не лечит ни
    // ожидание, ни деньги, и авто-обращение «лимит провайдера» по нему было бы ложной
    // тревогой (текст ответа мог бы задеть шаблон лимита — «too many tokens»). Затем лимит
    // провайдера, и только потом общее «failed».
    if (isPromptTooLongError(e)) {
      return Response.json({ error: "prompt_too_long" }, { status: 503 });
    }
    // Ключ Anthropic упёрся в лимит расходов/баланс: клиенту — нейтральное
    // «ИИ временно недоступен», платформенному админу — авто-обращение.
    const msg = e instanceof Error ? e.message : "";
    if (isProviderLimitError(msg)) {
      await notifyProviderLimit(session.organization.id, "чат ассистента");
      return Response.json({ error: "provider_limit" }, { status: 503 });
    }
    return Response.json({ error: "failed" }, { status: 502 });
  }
}
