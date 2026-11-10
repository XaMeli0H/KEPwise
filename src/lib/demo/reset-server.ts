// src/lib/demo/reset-server.ts — вход в ночной сброс демо для крона и кнопки платформы.
// Логика — в reset.ts (без «server-only», её гоняет и `npm run qa:demo`); здесь только
// служебный клиент из env.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/site";
import { httpDemoAssets } from "./assets";
import { runDemoReset, type DemoResetResult } from "./reset";

export { DEMO_RESET_CRON_JOB, type DemoResetResult } from "./reset";

export async function resetDemo(opts?: { force?: boolean; now?: Date }): Promise<DemoResetResult> {
  const started = Date.now();
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing", durationMs: Date.now() - started };
  }
  // Файлы демо (лица, фото вещей) — со своего же сайта: у функции нет диска с репозиторием.
  return runDemoReset(admin, { ...opts, asset: httpDemoAssets(siteUrl) });
}
