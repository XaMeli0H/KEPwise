// Разбор счёта поставщика (спек 2026-11-01): Claude извлекает строки и шапку счёта
// строго структурированным tool-вызовом. PDF идёт как document-блок, фото — как image.
// Образец интеграции: damage-vision.ts. Fail-soft: вызывающий код переживает отсутствие
// ключа (aiOrgConfigured) и любые ошибки. Сопоставление с позициями склада — НЕ здесь
// (на сервере приложения, по артикулу/имени): названия склада модели не отправляем.
import type Anthropic from "@anthropic-ai/sdk";
import { aiModelId, createOrgAiClient } from "@/lib/ai/client";
import { getFeatureModel } from "@/lib/ai/feature-models";
import { normalizeInvoice, type ParsedInvoice, type ParsedInvoiceRaw } from "@/lib/workshop/invoice";
import type { AiTokenUsage } from "@/lib/ai/damage-vision";

/** Файл счёта для модели: PDF или изображение (1–3 страницы одним разбором). */
export interface InvoiceFileInput {
  data: Buffer;
  /** application/pdf | image/jpeg | image/png */
  mediaType: string;
}

const TOOL: Anthropic.Tool = {
  name: "report_invoice",
  description:
    "Report the supplier invoice as structured data: header and one entry per line item. " +
    "Extract exactly what is printed; do not invent values.",
  input_schema: {
    type: "object",
    properties: {
      supplier: { type: "string", description: "Supplier / vendor company name as printed" },
      invoice_number: { type: "string", description: "Invoice number (Rechnungsnummer)" },
      invoice_date: { type: "string", description: "Invoice date, ISO YYYY-MM-DD if possible" },
      currency: { type: "string", description: "ISO currency code, e.g. EUR" },
      prices_are_gross: {
        type: "boolean",
        description:
          "true ONLY if the line prices printed are gross (incl. VAT), e.g. a simple cash receipt. German supplier invoices usually print NET line prices with VAT shown separately — then false.",
      },
      totals: {
        type: "object",
        properties: {
          net: { type: "number", description: "Net total (Nettobetrag / Zwischensumme)" },
          vat: { type: "number", description: "VAT amount (MwSt / USt)" },
          gross: { type: "number", description: "Gross total (Gesamtbetrag / Bruttobetrag)" },
        },
      },
      lines: {
        type: "array",
        description: "One entry per invoice line, in printed order.",
        items: {
          type: "object",
          properties: {
            description: { type: "string", description: "Article name as printed, without the leading part number (e.g. 'Motoröl 5W-30 20L', 'Wellendichtring Nockenwelle')" },
            part_number: {
              type: "string",
              description:
                "Manufacturer part number (Hersteller-Nr.), e.g. 05020LE, 538 0807 10. NOT the supplier's own number (LKQ-Nr.) and NOT the EAN. Empty if none.",
            },
            quantity: { type: "number", description: "Quantity (Menge)" },
            unit: { type: "string", description: "Unit as printed (Maß-Einheit): Stk, Satz, l, kg, … (empty if none)" },
            unit_price: {
              type: "number",
              description:
                "Per-unit price AFTER any discount and WITHOUT VAT. On LKQ/Stahlgruber notes this is the 'Netto-Preis' column (the discounted unit price), NOT 'Brutto-Preis' (which is the list price BEFORE discount, also without VAT).",
            },
            line_total: {
              type: "number",
              description: "Line total without VAT ('Gesamt (ohne MwSt.)' column) = unit_price × quantity.",
            },
            is_goods: {
              type: "boolean",
              description:
                "false for non-goods lines: Versand/Fracht (shipping), Pfand (deposit), Arbeitszeit (labor), Gutschrift/Rabatt/Skonto (credit/discount). true for actual parts/materials.",
            },
            category_guess: {
              type: "string",
              enum: ["tires", "brakes", "fluids", "filters", "chassis", "engine", "electrical", "other"],
              description: "Best-guess stock category for this article; 'other' when unsure.",
            },
          },
          required: ["description", "quantity"],
        },
      },
    },
    required: ["lines"],
  },
};

const SYSTEM = `You read a supplier invoice, delivery note (Lieferschein) or receipt for a vehicle workshop (German market, often German language) and return its contents as structured data. Documents vary a lot in layout — read what is actually printed, do not assume a fixed template.

Rules:
- Extract EXACTLY what is printed. Never invent prices, quantities or article numbers. Leave a field empty/omitted when it is not on the document.
- One "lines" entry per article, in printed order.
- unit_price = the price of ONE unit, AFTER any discount, WITHOUT VAT. line_total = that line's sum without VAT (unit_price × quantity).
- Money-column cases you may meet (pick the right value, don't copy the wrong column):
  • Columns "Brutto-Preis", "Rabatt %", "Netto-Preis", "Gesamt (ohne MwSt.)": here "Brutto-Preis" is the LIST price before discount (still without VAT) and "Netto-Preis" is the discounted per-unit price. Use "Netto-Preis" as unit_price and "Gesamt (ohne MwSt.)" as line_total; prices_are_gross=false.
  • A single "Einzelpreis"/"Preis" column with VAT shown once at the bottom (typical invoice): that price is the net unit price; prices_are_gross=false.
  • A simple cash receipt (Kassenbon) where line prices already include VAT and there is NO separate net column: prices_are_gross=true.
- totals: net = sum without VAT, vat = VAT amount, gross = total incl. VAT — only if a summary prints them; otherwise omit.
- Mark non-goods lines (shipping/Versand/Fracht, deposit/Pfand, labor/Arbeitszeit, Gutschrift/Rabatt/Skonto) with is_goods=false.
- part_number = the manufacturer part number (Hersteller-Nr./Art.-Nr.) when present; prefer it over a supplier's own internal number or the EAN.
- description = the readable article name without the leading part number.
- Always call report_invoice. No prose.`;

export async function analyzeInvoice(
  organizationId: string,
  files: InvoiceFileInput[],
): Promise<ParsedInvoice & { tokens: AiTokenUsage; model: string }> {
  const client = await createOrgAiClient(organizationId);

  const content: Anthropic.ContentBlockParam[] = [
    ...files.map((f): Anthropic.ContentBlockParam =>
      f.mediaType === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data.toString("base64") } }
        : {
            type: "image",
            source: {
              type: "base64",
              media_type: (f.mediaType === "image/png" ? "image/png" : "image/jpeg") as "image/png" | "image/jpeg",
              data: f.data.toString("base64"),
            },
          },
    ),
    {
      type: "text",
      text:
        (files.length > 1 ? "The pages belong to the SAME invoice — combine them into one result. " : "") +
        "Read the invoice and call report_invoice.",
    },
  ];

  const model = await getFeatureModel("invoice");
  const msg = await client.messages.create({
    model: aiModelId(model),
    max_tokens: 4000,
    system: SYSTEM,
    tools: [TOOL],
    tool_choice: { type: "tool", name: "report_invoice" },
    messages: [{ role: "user", content }],
  });

  const block = msg.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error("Model did not return structured invoice data");
  }
  return {
    ...normalizeInvoice(block.input as ParsedInvoiceRaw),
    model,
    tokens: {
      inputTokens: msg.usage?.input_tokens ?? 0,
      outputTokens: msg.usage?.output_tokens ?? 0,
      cacheReadTokens: msg.usage?.cache_read_input_tokens ?? 0,
      cacheCreationTokens: msg.usage?.cache_creation_input_tokens ?? 0,
    },
  };
}
