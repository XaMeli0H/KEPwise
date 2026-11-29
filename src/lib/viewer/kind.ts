// Что умеет показать встроенный просмотр — тот же набор, что у просмотрщика сайта.
export type ViewerKind = "pdf" | "image";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif"]);

export function viewerKindOfType(type: string | null | undefined): ViewerKind | null {
  // Параметры после «;» (charset, name) к типу не относятся
  const mime = (type ?? "").split(";")[0].trim().toLowerCase();
  if (mime === "application/pdf") return "pdf";
  return IMAGE_TYPES.has(mime) ? "image" : null;
}

export function viewerKindOfName(name: string | null | undefined): ViewerKind | null {
  const dot = (name ?? "").lastIndexOf(".");
  if (dot < 0) return null;
  const ext = (name as string).slice(dot + 1).toLowerCase();
  if (ext === "pdf") return "pdf";
  return IMAGE_EXT.has(ext) ? "image" : null;
}

// `#page=N` из адреса: только целое от 1, всё остальное — как будто якоря нет
export function pageFromHash(href: string): number | null {
  const m = /#(?:.*&)?page=(\d+)(?:&|$)/.exec(href);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}
