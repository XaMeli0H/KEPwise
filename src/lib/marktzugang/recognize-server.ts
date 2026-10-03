// src/lib/marktzugang/recognize-server.ts — вызов модели и разрезка PDF для
// распознавания пакета Marktzugang (этап 3, спек § 10). Только сервер.
//
// Модели: Haiku 4.5 → при неизвестном типе или низкой уверенности Sonnet 5.
// Opus запрещён ТЗ (§ 13) — поэтому модели зафиксированы здесь, а не берутся из
// настройки кабинета, где Opus есть в списке.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { aiModelId, createOrgAiClient } from "@/lib/ai/client";
import { PDFDocument } from "pdf-lib";
import type { MaDocType } from "@/types/database";
import {
  CHUNK_MAX_BYTES,
  joinChunkSeam,
  needsStrongerModel,
  planChunks,
  normalizeRecognition,
  recognitionSystemPrompt,
  recognitionTool,
  type RecognizedDoc,
} from "./recognition";

export const MA_MODEL_PRIMARY = "claude-haiku-4-5";
export const MA_MODEL_STRONG = "claude-sonnet-5";

/** Один вызов модели дольше этого не ждём (у SDK по умолчанию 10 мин). */
const CALL_TIMEOUT_MS = 110_000;
/** Сильной модели нужен запас: без него лучше оставить ответ первой. */
const STRONG_MIN_LEFT_MS = 100_000;
/** Кусок без такого запаса не начинаем — функция оборвалась бы на полпути. */
const CHUNK_MIN_LEFT_MS = 60_000;

export type RecognitionTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
};

export type RecognitionResult = {
  docs: RecognizedDoc[];
  model: string;
  tokens: RecognitionTokens;
};

function addTokens(a: RecognitionTokens, u: Anthropic.Usage | undefined): RecognitionTokens {
  return {
    inputTokens: a.inputTokens + (u?.input_tokens ?? 0),
    outputTokens: a.outputTokens + (u?.output_tokens ?? 0),
    cacheReadTokens: a.cacheReadTokens + (u?.cache_read_input_tokens ?? 0),
    cacheCreationTokens: a.cacheCreationTokens + (u?.cache_creation_input_tokens ?? 0),
  };
}

/**
 * Разбор пакета: PDF (целиком или кусками) или одно фото. Модель посильнее —
 * только для куска, где первая не уверена; токены — сумма всех вызовов.
 */
export async function recognizePackage(args: {
  /** Фирма, чьи документы распознаём: фабрика проверит её выключатель ИИ (216). */
  organizationId: string;
  bytes: Uint8Array;
  contentType: string;
  pageCount: number;
  types: readonly MaDocType[];
  today: string;
  minConfidence: number;
  /**
   * Момент, к которому распознавание должно закончиться (лимит функции минус
   * разрезка): сорок страниц кусками с сильной моделью иначе не укладываются в
   * 300 с, и Vercel обрывает функцию без статуса «сбой» (QA этапа 3).
   */
  deadline: number;
  /** Токены каждого вызова — сразу, чтобы сбой на третьем куске тоже попал в учёт. */
  onUsage?: (model: string, u: RecognitionTokens) => void;
}): Promise<RecognitionResult> {
  const client = await createOrgAiClient(args.organizationId, { timeout: CALL_TIMEOUT_MS, maxRetries: 1 });
  const active = args.types.filter((t) => t.active_to === null);
  const codes = active.map((t) => t.code);
  const typeCodes = new Set(codes);
  const system = recognitionSystemPrompt(active);
  const tool = recognitionTool(codes) as unknown as Anthropic.Tool;
  const isPdf = args.contentType.includes("pdf");

  let tokens: RecognitionTokens = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
  const usedModels = new Set<string>();

  const call = async (model: string, bytes: Uint8Array, pages: number, note: string) => {
    const base64 = Buffer.from(bytes).toString("base64");
    const source: Anthropic.ContentBlockParam = isPdf
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
      : { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64 } };
    const res = await client.messages.create({
      model: aiModelId(model),
      max_tokens: 8000,
      // Промпт со справочником одинаковый для всех фирм — кэшируется (спек Р15).
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: [tool],
      tool_choice: { type: "tool", name: tool.name },
      messages: [
        {
          role: "user",
          content: [source, { type: "text", text: `This upload has ${pages} page(s). Today is ${args.today}. ${note}Split and classify it.` }],
        },
      ],
    });
    tokens = addTokens(tokens, res.usage);
    usedModels.add(model);
    args.onUsage?.(model, addTokens({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }, res.usage));
    const block = res.content.find((c): c is Anthropic.ToolUseBlock => c.type === "tool_use");
    return normalizeRecognition(block?.input ?? {}, { pageCount: pages, typeCodes, today: args.today });
  };

  const recognizeChunk = async (bytes: Uint8Array, pages: number, note: string) => {
    if (Date.now() > args.deadline - CHUNK_MIN_LEFT_MS) throw new Error("timeout");
    let docs = await call(MA_MODEL_PRIMARY, bytes, pages, note);
    if (needsStrongerModel(docs, args.minConfidence) && Date.now() < args.deadline - STRONG_MIN_LEFT_MS) {
      try {
        docs = await call(MA_MODEL_STRONG, bytes, pages, note);
      } catch (e) {
        // Сильная модель недоступна — остаётся ответ первой (всё равно «проверить»).
        console.error("[marktzugang] stronger model failed:", e instanceof Error ? e.message : e);
      }
    }
    return docs;
  };

  let docs: RecognizedDoc[];
  if (!isPdf || args.bytes.byteLength <= CHUNK_MAX_BYTES) {
    docs = await recognizeChunk(args.bytes, args.pageCount, "");
  } else {
    const src = await loadPdf(args.bytes);
    const sizes: number[] = [];
    for (let p = 1; p <= args.pageCount; p++) sizes.push((await extractPages(src, p, p)).byteLength);
    docs = [];
    for (const chunk of planChunks(sizes)) {
      const part = await extractPages(src, chunk.from, chunk.to);
      const local = await recognizeChunk(
        part,
        chunk.to - chunk.from + 1,
        `These are pages ${chunk.from}-${chunk.to} of a larger package; number pages from 1 within this part. ` +
          (chunk.from > 1
            ? "The first page may continue a document that started in the previous part; if so, report it with that document's type. "
            : ""),
      );
      docs = joinChunkSeam(
        docs,
        local.map((d) => ({ ...d, pageFrom: d.pageFrom + chunk.from - 1, pageTo: d.pageTo + chunk.from - 1 })),
      );
    }
  }
  const model = usedModels.has(MA_MODEL_STRONG) ? MA_MODEL_STRONG : MA_MODEL_PRIMARY;
  return { docs, model, tokens };
}

/** Страниц в PDF; битый/зашифрованный — null. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

/** Вырезать страницы `from..to` (1-based) в отдельный PDF. */
export async function extractPages(src: PDFDocument, from: number, to: number): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const idx = Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
  const pages = await out.copyPages(src, idx);
  for (const p of pages) out.addPage(p);
  return out.save();
}

export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
}
