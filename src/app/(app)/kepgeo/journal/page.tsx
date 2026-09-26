import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { formatDateTime } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { createClient } from "@/lib/supabase/server";
import { journalOutcome } from "@/lib/telematics/kepgeo-log";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import type { KepgeoCommand, KepgeoCommandOutcome } from "@/types/database";
import { AppIcon } from "@/components/ui/app-icon";
import { KepgeoTabs } from "@/components/kepgeo/kepgeo-tabs";

// Журнал команд KEPgeo (стыки этапов 3–6, 26.09): до сих пор у журнала
// `kepgeo_command_log` (183) не было экрана — справочник и заметки обещали
// «кто нажал, какая машина, что, чем кончилось», а посмотреть было негде.
// Минимально и только чтение: последние 100 строк активной организации.
//
// Гард — как у событий: право «KEPgeo» (просмотр) и флаг платформы. Читает
// обычный клиент под RLS: политика 183 пускает select держателю права в его
// организации — сервисный ключ здесь не нужен. Строки не меняются (append-only).

const JOURNAL_LIMIT = 100;

const COMMAND_LABEL: Record<KepgeoCommand, string> = {
  block: "kgBlock",
  unblock: "kgUnblock",
  refresh: "kgRefreshVehicle",
  share: "kgShare",
  share_revoke: "kgJournalShareRevoke",
  zone: "kgTabZones",
  schedule: "kgPlanTitle",
  tracker: "kgTrkTitle",
};

// «unknown» — `pending` старше пяти минут: функцию оборвал лимит времени, исход
// никто не записал (/qa 26.09, T5). Вечное «выполняется» врало бы.
const OUTCOME: Record<KepgeoCommandOutcome | "unknown", { key: string; tone: string }> = {
  pending: { key: "kgJournalPending", tone: "text-muted-foreground" },
  unknown: { key: "kgJournalUnknown", tone: "text-warning" },
  ok: { key: "kgJournalOk", tone: "text-success" },
  queued: { key: "kgJournalQueued", tone: "text-warning" },
  refused: { key: "kgJournalRefused", tone: "text-warning" },
  unconfirmed: { key: "kgJournalUnconfirmed", tone: "text-warning" },
  error: { key: "kgJournalError", tone: "text-danger" },
};

export default async function KepgeoJournalPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const now = new Date();
  const supabase = await createClient();
  const { data } = await supabase
    .from("kepgeo_command_log")
    .select("id, requested_at, plate, external_id, command, outcome, actor_name, message")
    .eq("organization_id", orgId)
    .order("requested_at", { ascending: false })
    .limit(JOURNAL_LIMIT);
  const rows = (data ?? []) as {
    id: string;
    requested_at: string;
    plate: string;
    external_id: string;
    command: KepgeoCommand;
    outcome: KepgeoCommandOutcome;
    actor_name: string;
    message: string;
  }[];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        <AppIcon name="list" className="inline size-5 -translate-y-px" /> KEPgeo · {t(locale, "kgTabJournal")}
      </h1>
      <KepgeoTabs current="journal" />
      <p className="text-sm text-muted-foreground">{t(locale, "kgJournalIntro")}</p>

      {rows.length === 0 ? (
        <div className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground">{t(locale, "kgJournalEmpty")}</div>
      ) : (
        <ul className="divide-y divide-foreground/10 rounded-2xl bg-card">
          {rows.map((r) => {
            const outcome = OUTCOME[journalOutcome(r.outcome, r.requested_at, now)] ?? OUTCOME.error;
            const command = COMMAND_LABEL[r.command];
            return (
              <li key={r.id} className="space-y-0.5 px-3 py-2.5">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[13.5px]">
                  <span className="font-semibold">{r.plate || r.external_id || "—"}</span>
                  <span>{command ? t(locale, command) : r.command}</span>
                  <span className={`text-xs ${outcome.tone}`}>{t(locale, outcome.key)}</span>
                  <time className="ml-auto shrink-0 tabular-nums text-xs text-muted-foreground" dateTime={r.requested_at}>
                    {formatDateTime(r.requested_at, tz, locale)}
                  </time>
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {r.actor_name || "—"}
                  {r.message ? ` · ${r.message}` : ""}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
