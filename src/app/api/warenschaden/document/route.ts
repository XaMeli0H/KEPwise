// Одна бумага по посылке Auftraggeber (Haftungsanerkenntnis, Paketdaten, Task Report,
// счёт, RVE) → вид бумаги, номер посылки и поля UHB. Записи здесь нет — карточку
// подтверждает человек. Текстовый PDF читается шаблоном и без права на ИИ;
// скан и фото — через Vision, и тогда гарды ИИ как у /api/assistant/complaint-photo.
// Любой ИИ-отказ — 200 с пустой карточкой и кодом `error`: человек допишет сам.
import { getSessionContext, canEditModule, editRefusalCode, hasAiAccess, hasAiConsent } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { aiOrgStatus, isProviderLimitError } from "@/lib/ai/client";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { todayIn } from "@/lib/i18n/datetime";
import { logAiUsage } from "@/lib/ai/usage-log";
import { notifyProviderLimit } from "@/lib/platform/provider-alert";
import {
  emptyDocumentResult,
  readDocumentText,
  readDocumentWithAi,
  type DocumentReadResult,
} from "@/lib/warenschaden/document-server";

export const maxDuration = 60;

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];
const MAX_BYTES = 8 * 1024 * 1024;

const reply = ({ source, kind, parcelNumber, extraction, error }: DocumentReadResult) =>
  Response.json({ source, kind, parcelNumber, extraction, error });

/** Тип файла; HEIC с айфона браузер часто отдаёт без типа — узнаём по расширению. */
function mediaTypeOf(file: File): string {
  if (file.type) return file.type;
  const ext = /\.(heic|heif)$/i.exec(file.name)?.[1];
  return ext ? `image/${ext.toLowerCase()}` : "";
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "claims")) {
    return Response.json({ error: editRefusalCode(session, "forbidden") }, { status: 403 });
  }
  const orgId = session.organization.id;

  const file = await req
    .formData()
    .then((f) => f.get("file"))
    .catch(() => null);
  const mediaType = file instanceof File ? mediaTypeOf(file) : "";
  if (!(file instanceof File) || !ALLOWED_TYPES.includes(mediaType) || file.size === 0 || file.size > MAX_BYTES) {
    return Response.json({ error: "bad_file" }, { status: 400 });
  }
  const input = { data: Buffer.from(await file.arrayBuffer()), mediaType, fileName: file.name };
  const empty = (error: string) => Response.json({ ...emptyDocumentResult(file.name), error });

  try {
    // Текстовый слой — без всяких проверок ИИ: фирма без ИИ читает текстовые PDF.
    const text = await readDocumentText(input);
    if (text) return reply(text);

    if (!hasAiAccess(session)) return empty("ai_none_user");
    const aiStatus = await aiOrgStatus(orgId);
    if (aiStatus === "off") return empty("ai_disabled");
    if (aiStatus !== "ready") return empty("not_configured");
    // Согласие человека (272) — после выключателя фирмы (/qa 19.10) и server-first
    // (прогулка, п. 1): клиент заранее не знает, уйдёт ли файл в ИИ, поэтому причина
    // приходит только для файлов, которым ИИ нужен; карточка показывает её и кнопку
    // «Zustimmen» → диалог → переобработка файла.
    if (!hasAiConsent(session)) return empty("ai_consent_required");
    const usage = await getUsageStatus(orgId);
    if (usage.status === "blocked") return empty("ai_limit_reached");

    const result = await readDocumentWithAi(input, { orgId, today: todayIn(session.organization.timezone) });
    if (result.tokens && result.model) {
      const { tokens, model } = result;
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
    }
    return reply(result);
  } catch (e) {
    console.error("[api/warenschaden/document] failed:", e);
    // Ключ Anthropic упёрся в лимит расходов/баланс: клиенту — нейтральное
    // «ИИ временно недоступен», платформенному админу — авто-обращение.
    const msg = e instanceof Error ? e.message : "";
    if (isProviderLimitError(msg)) {
      await notifyProviderLimit(orgId, "бумага Warenschaden");
      return empty("provider_limit");
    }
    return empty("failed");
  }
}
