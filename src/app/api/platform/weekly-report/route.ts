// Vercel Cron (пн 05:00 UTC): отчёт за прошлую завершённую неделю.
// Защита: CRON_SECRET (Vercel подставляет его в Authorization сам).
import { generateWeeklyReport } from "@/lib/platform/weekly-report";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  try {
    const { id } = await generateWeeklyReport();
    return Response.json({ ok: true, id });
  } catch (e) {
    console.error("[platform/weekly-report] failed:", e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
