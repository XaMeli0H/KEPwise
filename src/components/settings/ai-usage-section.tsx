// Использование ИИ за текущий месяц: видят владелец/админ и обладатели права
// «Счётчик ИИ» (module_access.ai_usage = 'view'). При ошибке чтения секция просто
// скрывается (fail-soft; гейт роута всё равно fail-closed).
import { AppIcon } from "@/components/ui/app-icon";
import type { OrgSessionContext } from "@/lib/auth/session";
import { getUsageStatus, type OrgAiUsage } from "@/lib/ai/usage-server";
import { usagePercent } from "@/lib/ai/usage";
import type { Locale } from "@/lib/i18n/locales";
import { t, tFormat } from "@/lib/i18n/messages";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";

export async function AiUsageSection({ session, locale }: { session: OrgSessionContext; locale: Locale }) {
  let aiUsage: OrgAiUsage | null = null;
  try {
    aiUsage = await getUsageStatus(session.organization.id);
  } catch {
    aiUsage = null;
  }
  if (!aiUsage) return null;

  // Расход по аккаунтам за текущий месяц (журнал ai_usage_events, RLS пускает
  // только админа/обладателя права): агрегируем по пользователю, имена — из
  // profiles, фолбэк — email (как на «Команда и права»).
  const supabase = await createClient();
  let usageByAccount: { name: string; tokens: number; count: number }[] = [];
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  // Через readAll: при лимите 1500 вызовов в месяц PostgREST молча обрезал бы выборку на
  // тысяче, и таблица по аккаунтам не сходилась с итогом (17.11.2026).
  const orgForUsage = session.company?.id ?? session.organization.id;
  const { data: events, error: eventsError } = await readAll<{ user_id: string | null; input_tokens: number; output_tokens: number }>(
    (from, to) =>
      supabase
        .from("ai_usage_events")
        .select("user_id, input_tokens, output_tokens")
        // Расход ИИ — на компании (128): события лежат на головной.
        .eq("organization_id", orgForUsage)
        .gte("created_at", monthStart.toISOString())
        .order("id")
        .range(from, to),
  );
  // Чтение сорвалось посреди страниц — таблицу по аккаунтам не показываем вовсе: половина
  // строк выглядела бы как полная разбивка, не сходящаяся с итогом. Итог месяца выше — из
  // счётчиков, он от этой выборки не зависит.
  if (eventsError) console.error("[ai-usage] расход по аккаунтам не прочитан:", eventsError.message);
  const agg = new Map<string, { tokens: number; count: number }>();
  for (const ev of eventsError ? [] : (events ?? [])) {
    const key = (ev.user_id as string | null) ?? "unknown";
    const cur = agg.get(key) ?? { tokens: 0, count: 0 };
    cur.tokens += Number(ev.input_tokens) + Number(ev.output_tokens);
    cur.count += 1;
    agg.set(key, cur);
  }
  if (agg.size > 0) {
    const ids = [...agg.keys()].filter((id) => id !== "unknown");
    const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", ids);
    const nameById = new Map((profiles ?? []).map((p) => [p.id as string, p.full_name as string]));
    try {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const { emailsByUserIds } = await import("@/lib/auth/user-emails");
      // Почты ровно тех, кто без имени (M8): первая страница listUsers теряла людей.
      const nameless = ids.filter((id) => !nameById.get(id));
      const accounts = await emailsByUserIds(createAdminClient(), nameless);
      for (const [id, a] of accounts) nameById.set(id, a.email);
    } catch {
      // нет сервисного ключа — показываем без email-фолбэка
    }
    usageByAccount = [...agg.entries()]
      .map(([id, v]) => ({
        name: nameById.get(id) || t(locale, "teamMemberNoName"),
        tokens: v.tokens,
        count: v.count,
      }))
      .sort((a, b) => b.tokens - a.tokens);
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-2 text-sm font-medium"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t(locale, "aiUsageTitle")}</p>
      <div className="flex items-center gap-3">
        <span className="text-sm tabular-nums">
          {aiUsage.count} / {aiUsage.limit}
        </span>
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
          <span
            className={`block h-full ${
              aiUsage.status === "blocked" ? "bg-danger" : aiUsage.status === "warning" ? "bg-warning" : "bg-success"
            }`}
            style={{
              // Ширина — худший из двух лимитов (вызовы и токены), как и цвет:
              // иначе при перерасходе токенов полоска красная, но не полная.
              width: `${Math.max(
                usagePercent(aiUsage.count, aiUsage.limit),
                usagePercent(aiUsage.tokens, aiUsage.tokenLimit),
              )}%`,
            }}
          />
        </span>
      </div>
      <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
        <AppIcon name="chart" className="inline size-3.5 -translate-y-px" /> {t(locale, "aiTokensMonth")}: {aiUsage.tokens.toLocaleString(locale)} /{" "}
        {aiUsage.tokenLimit.toLocaleString(locale)}
      </p>
      {usageByAccount.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer select-none text-xs font-medium text-accent">
            {t(locale, "aiUsageByAccount")} ▾
          </summary>
          <ul className="mt-2 space-y-1">
            {usageByAccount.map((row) => (
              <li key={row.name} className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
                <span className="min-w-0 truncate">{row.name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {row.tokens.toLocaleString(locale)} · {tFormat(locale, "aiUsageRequests", { count: row.count })}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {aiUsage.status === "warning" && (
        <p className="mt-2 text-xs text-warning">
          {t(locale, "aiLimitWarning").replace("{count}", String(aiUsage.count)).replace("{limit}", String(aiUsage.limit))}
        </p>
      )}
      {aiUsage.status === "blocked" && <p className="mt-2 text-xs text-danger">{t(locale, "aiLimitReached")}</p>}
    </section>
  );
}
