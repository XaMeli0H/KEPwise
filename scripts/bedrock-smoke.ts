/**
 * Живая проверка Claude через Amazon Bedrock (ЕС) — ДО включения `AI_PROVIDER=bedrock` на проде.
 *
 *   npm run qa:bedrock
 *
 * Идёт тем же путём, что приложение: фабрика `src/lib/ai/client.ts` (точка bedrock-runtime во
 * Франкфурте, профиль `eu.`). Проверяет каждую модель из белого списка и каждую форму запроса,
 * которой пользуются ИИ-функции: текст, обязательный инструмент, фото, PDF, запрет инструментов,
 * кэш промпта. Данных фирм не трогает и базу не читает; расход — несколько центов.
 *
 * Ключ пользователя IAM берётся из окружения или из `.env.local`:
 *   AI_BEDROCK_ACCESS_KEY_ID, AI_BEDROCK_SECRET_ACCESS_KEY  (регион — AI_BEDROCK_REGION, по умолчанию Франкфурт)
 * Ключи на экран не выводятся.
 */
import { existsSync, readFileSync } from "node:fs";
import nodeModule from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type Anthropic from "@anthropic-ai/sdk";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) {
      process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
}
loadEnv();
process.env.AI_PROVIDER = "bedrock";

if (!process.env.AI_BEDROCK_ACCESS_KEY_ID || !process.env.AI_BEDROCK_SECRET_ACCESS_KEY) {
  console.error(
    "Нет ключа IAM. Положи в .env.local две строки:\n  AI_BEDROCK_ACCESS_KEY_ID=…\n  AI_BEDROCK_SECRET_ACCESS_KEY=…",
  );
  process.exit(1);
}

// Модули приложения тянут «server-only» и next/headers — подменяем только эти два пакета
// (как scripts/seed-showcase.ts).
const STUBS: Record<string, string> = {
  "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
  "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
};
type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };
registerHooks({
  resolve(specifier, context, next) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, shortCircuit: true, format: "commonjs" };
    return next(specifier, context);
  },
});

type Params = Anthropic.MessageCreateParamsNonStreaming;
type Result = { ok: boolean; note: string };

/** Одностраничный PDF с одной строкой текста — без библиотек, со своей таблицей ссылок. */
function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 18 Tf 40 780 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const REPORT_TOOL: Anthropic.Tool = {
  name: "report",
  description: "Meldet das Ergebnis.",
  input_schema: {
    type: "object",
    properties: { answer: { type: "string" } },
    required: ["answer"],
  },
};

function textOf(msg: Anthropic.Message): string {
  return msg.content
    .map((b) => (b.type === "text" ? b.text : b.type === "tool_use" ? JSON.stringify(b.input) : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 70);
}

function errorNote(e: unknown): string {
  const status = (e as { status?: unknown }).status;
  const message = e instanceof Error ? e.message : String(e);
  return `${typeof status === "number" ? `${status} ` : ""}${message}`.replace(/\s+/g, " ").slice(0, 320);
}

async function main() {
  const { aiModelId, bedrockRegion, createPlatformAiClient } = await import("../src/lib/ai/client");
  const { AI_MODEL_VERSIONS } = await import("../src/lib/assistant/model");
  const { FEATURE_DEFAULTS } = await import("../src/lib/ai/feature-models");
  const sharp = (await import("sharp")).default;

  const client = await createPlatformAiClient({ timeout: 60_000, maxRetries: 0 });
  const usedByFeatures = [...new Set(Object.values(FEATURE_DEFAULTS))];
  const jpeg = (
    await sharp({ create: { width: 96, height: 96, channels: 3, background: { r: 200, g: 40, b: 40 } } })
      .jpeg()
      .toBuffer()
  ).toString("base64");
  const pdf = tinyPdf("Rechnung Nr. 4711").toString("base64");
  // Кэш включается от 1024 токенов у Sonnet/Opus и от 4096 у Haiku 4.5 — берём с запасом.
  const longSystem = `Du bist ein Testlauf. ${"KEPwise prueft den Prompt-Cache in der EU. ".repeat(900)}`;

  let failed = 0;
  async function check(label: string, model: string, run: (id: string) => Promise<Result>) {
    const id = aiModelId(model);
    const started = Date.now();
    let res: Result;
    try {
      res = await run(id);
    } catch (e) {
      res = { ok: false, note: errorNote(e) };
    }
    if (!res.ok) failed++;
    console.log(
      `${res.ok ? "✓" : "✗"} ${label.padEnd(18)} ${model.padEnd(18)} ${String(Date.now() - started).padStart(6)} мс  ${res.note}`,
    );
  }
  const call = (params: Params) => client.messages.create(params);
  const hello: Anthropic.MessageParam[] = [{ role: "user", content: "Antworte nur mit dem Wort OK." }];

  console.log(`Bedrock, регион входа ${bedrockRegion()}, профиль eu. Моделей в списке: ${AI_MODEL_VERSIONS.length}\n`);

  for (const { value: model } of AI_MODEL_VERSIONS) {
    await check("текст", model, async (id) => {
      const msg = await call({ model: id, max_tokens: 300, messages: hello });
      return { ok: msg.stop_reason === "end_turn", note: `${msg.stop_reason} «${textOf(msg)}» → ${id}` };
    });
  }

  for (const model of usedByFeatures) {
    await check("обязат. инструмент", model, async (id) => {
      const msg = await call({
        model: id,
        max_tokens: 300,
        tools: [REPORT_TOOL],
        tool_choice: { type: "tool", name: REPORT_TOOL.name },
        messages: [{ role: "user", content: "Melde answer = OK." }],
      });
      const used = msg.content.some((b) => b.type === "tool_use" && b.name === REPORT_TOOL.name);
      return { ok: used, note: `${msg.stop_reason} ${textOf(msg)}` };
    });
    await check("фото", model, async (id) => {
      const msg = await call({
        model: id,
        max_tokens: 300,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg } },
              { type: "text", text: "Welche Farbe hat das Bild? Ein Wort." },
            ],
          },
        ],
      });
      return { ok: /rot|red/i.test(textOf(msg)), note: `«${textOf(msg)}»` };
    });
    await check("PDF", model, async (id) => {
      const msg = await call({
        model: id,
        max_tokens: 300,
        messages: [
          {
            role: "user",
            content: [
              { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
              { type: "text", text: "Welche Rechnungsnummer steht im Dokument? Nur die Nummer." },
            ],
          },
        ],
      });
      return { ok: textOf(msg).includes("4711"), note: `«${textOf(msg)}»` };
    });
    await check("кэш промпта", model, async (id) => {
      const params: Params = {
        model: id,
        max_tokens: 300,
        system: [{ type: "text", text: longSystem, cache_control: { type: "ephemeral" } }],
        messages: hello,
      };
      const first = await call(params);
      const second = await call(params);
      const written = first.usage.cache_creation_input_tokens ?? 0;
      const read = second.usage.cache_read_input_tokens ?? 0;
      return { ok: read > 0, note: `записано ${written}, прочитано ${read} токенов` };
    });
  }

  await check("запрет инструм.", FEATURE_DEFAULTS.chat, async (id) => {
    const msg = await call({
      model: id,
      max_tokens: 300,
      tools: [REPORT_TOOL],
      tool_choice: { type: "none" },
      messages: hello,
    });
    const used = msg.content.some((b) => b.type === "tool_use");
    return { ok: !used && msg.stop_reason === "end_turn", note: `${msg.stop_reason} «${textOf(msg)}»` };
  });

  console.log(failed ? `\nНе прошло: ${failed}. Включать Bedrock на проде рано.` : "\nВсё прошло: Bedrock в ЕС готов к включению.");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(errorNote(e));
  process.exit(1);
});
