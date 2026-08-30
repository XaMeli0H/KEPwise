// Серверная (I/O), но НЕ "use server" — переиспользуется несколькими server
// actions (vehicle-inspection-actions.ts, vehicle-handover-actions.ts). Экспорт
// из файла "use server" становится публичным action-id без гарда; здесь
// функция вызывается только изнутри уже проверенных экшенов.
import type { createClient } from "@/lib/supabase/server";

export async function photoDataUrls(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entries: { num: number; path: string | null | undefined }[],
): Promise<{ num: number; dataUrl: string }[]> {
  const out: { num: number; dataUrl: string }[] = [];
  for (const e of entries) {
    if (!e.path) continue;
    const { data: blob, error } = await supabase.storage
      .from("damage-photos")
      .download(e.path);
    if (blob) {
      out.push({
        num: e.num,
        dataUrl: `data:image/jpeg;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`,
      });
    } else {
      // Диагностика «фото нет в отчёте»: путь есть, но объект не скачался
      console.error("[damage-report] photo download failed:", e.path, error?.message);
    }
  }
  return out;
}
