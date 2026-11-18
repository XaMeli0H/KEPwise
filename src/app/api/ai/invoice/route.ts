// Разбор загруженного счёта поставщика: guard → лимит → чтение файла из хранилища →
// Claude → учёт → строки. Файл приходит НЕ телом запроса (лимит Vercel 4.5 МБ), а путём:
// браузер уже положил его в documents/<фирма>/workshop/invoices/<имя>, сервер читает
// служебным ключом. Fail-soft: ошибка не мешает ручной закупке.
import Anthropic from "@anthropic-ai/sdk";
import { canWrite, getSessionContext, hasAiAccess, hasAiConsent, hasOrgContext } from "@/lib/auth/session";
import { hasWorkshopEditRight, workshopCompanyId } from "@/lib/workshop/require-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOwnedObjectPath } from "@/lib/storage/owned-path";
import { invoiceFolder } from "@/lib/workshop/invoice";
import { aiOrgConfigured } from "@/lib/ai/client";
import { analyzeInvoice, type InvoiceFileInput } from "@/lib/ai/invoice-vision";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { logAiUsage } from "@/lib/ai/usage-log";

export const maxDuration = 120;

/** Тип файла по расширению пути: модель принимает PDF и изображения. */
function mediaTypeOf(path: string): string | null {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return null;
}

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (!(await hasWorkshopEditRight(session)) || !canWrite(session)) {
    // canWrite: в режиме read_only счёт провести всё равно не дадут — не жжём на него токены ИИ.
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const orgId = session.organization.id;
  if (!hasAiAccess(session)) {
    // Не «forbidden»: клиент иначе назвал бы право на мастерскую, а не хватает права на ИИ (17.11.2026).
    return Response.json({ error: "aiNoAccess" }, { status: 403 });
  }
  if (!(await aiOrgConfigured(orgId))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  if (!hasAiConsent(session)) {
    return Response.json({ error: "aiConsentRequired" }, { status: 403 });
  }
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json({ error: "ai_limit_reached", usage }, { status: 429 });
  }

  let body: { paths?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "no_file" }, { status: 400 });
  }
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string") : [];
  if (paths.length === 0) return Response.json({ error: "no_file" }, { status: 400 });
  if (paths.length > 3) return Response.json({ error: "too_large" }, { status: 413 });

  // Путь обязан лежать в папке счетов ЭТОЙ фирмы, ровно одним сегментом (как при загрузке и в
  // actions): первый сегмент — companyId из СЕРВЕРНОЙ сессии, не из клиента, поэтому границу
  // арендатора пересечь нельзя. Имя дополнительно сверяем со строгим allowlist — такое имя и
  // создаёт загрузчик (storageObjectName санитизирует до [A-Za-z0-9._-]); это отсекает `%`,
  // `\` и прочие хитрые последовательности в обход служебного ключа (защита вглубь).
  const folder = invoiceFolder(workshopCompanyId(session));
  const nameOk = (p: string) => /^[A-Za-z0-9._-]+$/.test(p.slice(folder.length));
  if (!paths.every((p) => isOwnedObjectPath(p, folder) && nameOk(p))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  const files: InvoiceFileInput[] = [];
  for (const path of paths) {
    const mediaType = mediaTypeOf(path);
    if (!mediaType) return Response.json({ error: "unsupported" }, { status: 415 });
    const { data, error } = await admin.storage.from("documents").download(path);
    if (error || !data) return Response.json({ error: "no_file" }, { status: 404 });
    const buf = Buffer.from(await data.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) return Response.json({ error: "too_large" }, { status: 413 });
    files.push({ data: buf, mediaType });
  }

  try {
    const { tokens, model, ...invoice } = await analyzeInvoice(orgId, files);
    logAiUsage({
      feature: "invoice",
      model,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      cacheReadTokens: tokens.cacheReadTokens,
      cacheCreationTokens: tokens.cacheCreationTokens,
    });
    const supabase = await createClient();
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.inputTokens,
      out_tokens: tokens.outputTokens,
      feature: "invoice",
      model,
      cache_read_tokens: tokens.cacheReadTokens,
      cache_creation_tokens: tokens.cacheCreationTokens,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);
    return Response.json({ invoice, model });
  } catch (e) {
    console.error("[invoice parse]", e instanceof Error ? e.message : e);
    // Провайдер отверг ключ (401): это «ИИ не настроен для фирмы», а не «фото не прочиталось»
    // (прод 02.11: человек грешил на снимок, а ключ фирмы просто не находился под депо).
    if (e instanceof Anthropic.AuthenticationError) {
      return Response.json({ error: "not_configured" }, { status: 503 });
    }
    return Response.json({ error: "ai_failed" }, { status: 502 });
  }
}
