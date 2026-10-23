// Персональные подсказки welcome-экрана: компактная сводка данных пользователя
// (только доступные ему модули) → Haiku → 3 коротких вопроса. Клиент кэширует
// результат на день (localStorage), при любой ошибке молча остаются статичные
// подсказки. Гарды и учёт токенов — по образцу /api/assistant/complaint-photo.
import { getSessionContext, hasModuleAccess, hasAiAccess, hasAiConsent } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { aiOrgConfigured } from "@/lib/ai/client";
import { getUsageStatus } from "@/lib/ai/usage-server";
import { resolveLocale } from "@/lib/i18n/messages";
import { generateSuggestions, type SuggestionFacts } from "@/lib/assistant/suggestions";
import { logAiUsage } from "@/lib/ai/usage-log";
import { todayIn } from "@/lib/i18n/datetime";

export const maxDuration = 30;

export async function POST() {
  const session = await getSessionContext();
  if (!session?.organization || !hasAiAccess(session)) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const orgId = session.organization.id;
  if (!(await aiOrgConfigured(orgId))) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  // Подсказки уходят к модели с именем человека и сводкой его данных без клика —
  // без согласия (272) это и была бы передача данных без разрешения. Проверка после
  // настройки фирмы (/qa 19.10): фирме без ИИ согласие не нужно.
  if (!hasAiConsent(session)) return Response.json({ error: "aiConsentRequired" }, { status: 403 });
  let usage;
  try {
    usage = await getUsageStatus(orgId);
  } catch {
    return Response.json({ error: "usage_unavailable" }, { status: 503 });
  }
  if (usage.status === "blocked") {
    return Response.json({ error: "ai_limit_reached" }, { status: 429 });
  }

  const supabase = await createClient();
  // «Сегодня» фирмы, а не UTC: ночью по Берлину UTC-дата — вчерашняя.
  const today = todayIn(session.organization.timezone);
  const modules = ["fleet", "scheduling", "hr", "claims", "fuel"].filter((m) =>
    hasModuleAccess(session, m),
  );

  const facts: SuggestionFacts = {
    userName: session.profile?.full_name ?? null,
    modules,
  };

  try {
    if (modules.includes("fleet")) {
      const [{ count: total }, { count: inRepair }, { data: soon }] = await Promise.all([
        supabase
          .from("vehicles")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
          .eq("is_archived", false),
        supabase
          .from("vehicles")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
          .eq("is_archived", false)
          .eq("status", "in_maintenance"),
        supabase
          .from("vehicle_health")
          // Машина без внесённого первого ТО: `km_until_service` у неё считается
          // от нуля и уходит в минус на сотню тысяч, поэтому она занимала оба
          // места в подсказке — «просрочил ТО на 134 441 км» у машины, про
          // сервис которой мы ничего не знаем (прод, 23.09). Правило то же, что
          // у статуса и ленты напоминаний: нет базы — нет сигнала.
          // Машину называем госномером (23.10): номер парка людям не показываем.
          .select("plate_number, km_until_service")
          .eq("organization_id", orgId)
          .gt("last_service_odometer", 0)
          .lte("km_until_service", 2000)
          .order("km_until_service")
          .limit(2),
      ]);
      facts.fleet = {
        total: total ?? 0,
        inRepair: inRepair ?? 0,
        serviceSoon: (soon ?? []).map((v) => ({
          plate: String(v.plate_number),
          km: Number(v.km_until_service),
        })),
      };
    }

    if (modules.includes("scheduling") || modules.includes("hr")) {
      const { count } = await supabase
        .from("leaves")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .lte("starts_on", today)
        .gte("ends_on", today);
      facts.onVacationToday = count ?? 0;
    }

    if (modules.includes("claims")) {
      const { count } = await supabase
        .from("complaints")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .in("status", ["open", "waiting_client"]);
      facts.openComplaints = count ?? 0;
    }

    // Связанный сотрудник: его машина и туры — самые личные подсказки.
    const { data: me } = await supabase
      .from("employees")
      .select("id, is_driver, is_flex")
      .eq("organization_id", orgId)
      .eq("user_id", session.userId)
      .maybeSingle();
    if (me) {
      const [{ data: myVehicle }, { data: myTours }] = await Promise.all([
        supabase
          .from("vehicles")
          .select("plate_number")
          .eq("organization_id", orgId)
          .eq("assigned_employee_id", me.id)
          .eq("is_archived", false)
          .maybeSingle(),
        supabase
          .from("tours")
          .select("tour_number")
          .eq("organization_id", orgId)
          .eq("assigned_employee_id", me.id),
      ]);
      facts.me = {
        isDriver: Boolean(me.is_driver),
        isFlex: Boolean(me.is_flex),
        vehiclePlate: myVehicle ? String(myVehicle.plate_number) : null,
        tourNumbers: (myTours ?? []).map((t) => String(t.tour_number)),
      };
    }
  } catch {
    // сводка неполная — не страшно, генерируем из того, что собралось
  }

  const locale = resolveLocale(session.profile?.locale);
  try {
    const { suggestions, tokens, model } = await generateSuggestions(orgId, facts, locale);
    logAiUsage({
      feature: "suggestions",
      model,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cacheReadTokens: tokens.cacheRead,
      cacheCreationTokens: tokens.cacheWrite,
    });
    const { error: rpcError } = await supabase.rpc("increment_ai_usage", {
      org_id: orgId,
      in_tokens: tokens.input,
      out_tokens: tokens.output,
      feature: "suggestions",
      model,
      cache_read_tokens: tokens.cacheRead,
      cache_creation_tokens: tokens.cacheWrite,
    });
    if (rpcError) console.error("increment_ai_usage failed:", rpcError.message);
    return Response.json({ suggestions });
  } catch (e) {
    console.error("[api/assistant/suggestions] failed:", e);
    return Response.json({ error: "failed" }, { status: 502 });
  }
}
