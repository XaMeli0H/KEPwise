// Синк точек для карты KEPgeo — раз в минуту (крон Vercel, vercel.json).
// На Pro крон идёт с точностью до минуты; на Hobby такой частоты не было, и
// карта была бы невозможна. Защита: CRON_SECRET, как у остальных кронов.
import { runPositionsSweep } from "@/lib/telematics/positions-sync";

export const maxDuration = 55;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  try {
    const result = await runPositionsSweep();
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[telematics/positions] failed:", e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
