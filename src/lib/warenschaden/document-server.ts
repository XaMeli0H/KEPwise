// Разбор одной бумаги по посылке: «текстовый слой → ИИ → честный отказ».
// Текстовый PDF читается шаблоном и без права на ИИ; скан и фото — только через
// Vision, и только если вызывающий проверил право, фирму, ключ и лимит.
import { NoTextLayerError, PdfUnreadableError, pageLines, readPdfTextPages } from "@/lib/pdf/text";
import { extractWarenschadenFromFile } from "@/lib/assistant/warenschaden-photo";
import { classifyDocumentText, parcelFromFileName, parcelFromText } from "./classify-document";
import { parseUhbText, type UhbExtraction } from "./parse-uhb";
import type { WarenschadenFileKind } from "@/types/database";

export type DocumentInput = { data: Buffer; mediaType: string; fileName: string };

export type DocumentReadResult = {
  source: "text" | "ai" | "none";
  kind: WarenschadenFileKind | "unknown";
  parcelNumber?: string;
  /** Поля Haftungsanerkenntnis — только для `kind: "uhb"`. */
  extraction?: UhbExtraction;
  error?: "ai_unavailable" | "unreadable";
  tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  model?: string;
};

const HEIC_TYPES = ["image/heic", "image/heif"];

/** Пустая карточка: распознать не вышло, номер посылки — хотя бы из имени файла. */
export function emptyDocumentResult(fileName: string): DocumentReadResult {
  return { source: "none", kind: "unknown", parcelNumber: parcelFromFileName(fileName) };
}

/**
 * Только текстовый слой. `null` — читать нечего (картинка или скан без слоя),
 * дальше решает вызывающий; битый PDF — отказ `unreadable`, к ИИ его не несём.
 */
export async function readDocumentText(input: DocumentInput): Promise<DocumentReadResult | null> {
  if (input.mediaType !== "application/pdf") return null;
  let lines: string[];
  try {
    lines = (await readPdfTextPages(input.data)).flatMap(pageLines);
  } catch (e) {
    if (e instanceof NoTextLayerError) return null;
    if (e instanceof PdfUnreadableError) return { source: "none", kind: "unknown", error: "unreadable" };
    throw e;
  }
  const kind = classifyDocumentText(lines);
  const extraction = kind === "uhb" ? parseUhbText(lines) : undefined;
  const parcelNumber = extraction?.parcelNumber ?? parcelFromText(lines) ?? parcelFromFileName(input.fileName);
  return { source: "text", kind, parcelNumber, ...(extraction ? { extraction } : {}) };
}

/** Скан или фото через Vision. Права и лимиты проверяет вызывающий — здесь их нет. */
export async function readDocumentWithAi(
  input: DocumentInput,
  ai: { orgId: string; today: string },
): Promise<DocumentReadResult> {
  let file = { data: input.data, mediaType: input.mediaType };
  if (HEIC_TYPES.includes(input.mediaType)) {
    // Фото с айфона: Vision HEIC не принимает.
    const { default: convert } = await import("heic-convert");
    const jpeg = await convert({ buffer: input.data, format: "JPEG", quality: 0.85 });
    file = { data: Buffer.from(jpeg), mediaType: "image/jpeg" };
  }
  const { extraction, tokens, model } = await extractWarenschadenFromFile(ai.orgId, file, ai.today);
  const { documentKind, ...fields } = extraction;
  return {
    source: "ai",
    kind: documentKind,
    parcelNumber: fields.parcelNumber ?? parcelFromFileName(input.fileName),
    ...(documentKind === "uhb" ? { extraction: fields } : {}),
    tokens,
    model,
  };
}

export async function readWarenschadenDocument(
  input: DocumentInput,
  ai: { allowed: boolean; orgId: string; today: string },
): Promise<DocumentReadResult> {
  const text = await readDocumentText(input);
  if (text) return text;
  if (ai.allowed) return readDocumentWithAi(input, ai);
  return { ...emptyDocumentResult(input.fileName), error: "ai_unavailable" };
}
