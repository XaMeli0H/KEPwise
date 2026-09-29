"use server";

// Кабинет платформы: «Demo jetzt neu aufbauen» (212). Тот же запуск, что у
// ночного крона (`resetDemo`), только без окна «02–05 по Берлину» и проверки
// «не чаще раза в 20 часов» — владелец нажал, значит, нужно сейчас.
import { revalidatePath } from "next/cache";
import { requirePlatform } from "@/lib/auth/platform-guard";
import { resetDemo } from "@/lib/demo/reset-server";

export async function rebuildDemoNow(): Promise<{ ok: boolean; error?: string; durationMs?: number }> {
  await requirePlatform();
  try {
    const res = await resetDemo({ force: true });
    if (!res.ok) {
      // Подробность — в лог функции; на экран только код словаря.
      console.error("[platform/rebuildDemoNow]", res.error ?? "failed");
      return { ok: false, error: "errDemoResetFailed", durationMs: res.durationMs };
    }
    revalidatePath("/platform");
    return { ok: true, durationMs: res.durationMs };
  } catch (e) {
    console.error("[platform/rebuildDemoNow]", e instanceof Error ? e.message : String(e));
    return { ok: false, error: "errDemoResetFailed" };
  }
}
