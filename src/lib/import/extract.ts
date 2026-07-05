// src/lib/import/extract.ts — turn uploaded files into content Claude can read.
// Импорт принимает НЕСКОЛЬКО файлов разных форматов за один анализ: таблицы и
// текст уходят текстовыми блоками, PDF — документом, фото/скриншоты — картинкой.
import ExcelJS from "exceljs";
import mammoth from "mammoth";

export type FileKind =
  | "excel"
  | "csv"
  | "word"
  | "pdf"
  | "image"
  | "text"
  | "unsupported";

// Один входной файл → один блок содержимого для модели.
export type ExtractedPart =
  | { kind: "text"; text: string; name: string }
  | { kind: "pdf"; base64: string; name: string }
  | { kind: "image"; base64: string; mediaType: string; name: string };

const IMAGE_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function detectKind(filename: string, mime: string): FileKind {
  const n = filename.toLowerCase();
  if (n.endsWith(".xlsx") || n.endsWith(".xls") || mime.includes("spreadsheet") || mime.includes("excel"))
    return "excel";
  if (n.endsWith(".csv") || mime === "text/csv") return "csv";
  if (n.endsWith(".docx") || n.endsWith(".doc") || mime.includes("word") || mime.includes("officedocument.wordprocessing"))
    return "word";
  if (n.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  if (Object.keys(IMAGE_EXT).some((ext) => n.endsWith(ext)) || /^image\/(png|jpe?g|webp|gif)$/.test(mime))
    return "image";
  if (n.endsWith(".txt") || n.endsWith(".md") || mime === "text/plain") return "text";
  return "unsupported";
}

const MAX_ROWS = 1000;
const MAX_TEXT = 60_000; // keep the prompt bounded (per file)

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

function imageMediaType(filename: string, mime: string): string {
  if (/^image\//.test(mime)) return mime === "image/jpg" ? "image/jpeg" : mime;
  const ext = Object.keys(IMAGE_EXT).find((e) => filename.toLowerCase().endsWith(e));
  return ext ? IMAGE_EXT[ext] : "image/jpeg";
}

export async function extract(
  buf: Buffer,
  kind: FileKind,
  filename: string,
  mime = "",
): Promise<ExtractedPart> {
  switch (kind) {
    case "excel":
      return { kind: "text", text: await excelToText(buf), name: filename };
    case "csv":
    case "text":
      return { kind: "text", text: buf.toString("utf8").slice(0, MAX_TEXT), name: filename };
    case "word": {
      const { value } = await mammoth.extractRawText({ buffer: buf });
      return { kind: "text", text: value.slice(0, MAX_TEXT), name: filename };
    }
    case "pdf":
      return { kind: "pdf", base64: buf.toString("base64"), name: filename };
    case "image":
      return {
        kind: "image",
        base64: buf.toString("base64"),
        mediaType: imageMediaType(filename, mime),
        name: filename,
      };
    default:
      throw new Error("unsupported file type");
  }
}
