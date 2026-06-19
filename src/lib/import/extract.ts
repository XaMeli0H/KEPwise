// src/lib/import/extract.ts — turn an uploaded file into content Claude can read.
import ExcelJS from "exceljs";
import mammoth from "mammoth";

export type FileKind = "excel" | "csv" | "word" | "pdf" | "unsupported";

// What we hand to the model: either flattened text (spreadsheet/word/csv) or a
// raw PDF that Claude reads natively via a document block.
export type ExtractedContent =
  | { kind: "text"; text: string }
  | { kind: "pdf"; base64: string };

export function detectKind(filename: string, mime: string): FileKind {
  const n = filename.toLowerCase();
  if (n.endsWith(".xlsx") || n.endsWith(".xls") || mime.includes("spreadsheet") || mime.includes("excel"))
    return "excel";
  if (n.endsWith(".csv") || mime === "text/csv") return "csv";
  if (n.endsWith(".docx") || n.endsWith(".doc") || mime.includes("word") || mime.includes("officedocument.wordprocessing"))
    return "word";
  if (n.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  return "unsupported";
}

const MAX_ROWS = 1000;
const MAX_TEXT = 60_000; // keep the prompt bounded

function cellText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    if (typeof o.result !== "undefined") return String(o.result);
    if (o.richText && Array.isArray(o.richText))
      return (o.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return JSON.stringify(v);
  }
  return String(v);
}

async function excelToText(buf: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  // @types/node Buffer generic differs from exceljs's expected Buffer; cast to its param type.
  await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    out.push(`# Sheet: ${ws.name}`);
    let count = 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (count++ > MAX_ROWS) return;
      const cells = (row.values as unknown[]).slice(1).map(cellText);
      out.push(cells.join(" | "));
    });
  });
  return out.join("\n").slice(0, MAX_TEXT);
}

export async function extract(
  buf: Buffer,
  kind: FileKind,
): Promise<ExtractedContent> {
  switch (kind) {
    case "excel":
      return { kind: "text", text: await excelToText(buf) };
    case "csv":
      return { kind: "text", text: buf.toString("utf8").slice(0, MAX_TEXT) };
    case "word": {
      const { value } = await mammoth.extractRawText({ buffer: buf });
      return { kind: "text", text: value.slice(0, MAX_TEXT) };
    }
    case "pdf":
      return { kind: "pdf", base64: buf.toString("base64") };
    default:
      throw new Error("unsupported file type");
  }
}
