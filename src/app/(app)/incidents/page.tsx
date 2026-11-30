import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { incidentsOrgIds } from "@/lib/incidents/lookup-server";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { fineBucket } from "@/lib/incidents/fine-status";
import { fineDeadlines } from "@/lib/incidents/fine-deadlines";
import { accidentDeadlines } from "@/lib/incidents/accident-deadlines";
import { HubLink } from "@/components/ui/hub-link";

type FineLite = {
  id: string;
  driver_id: string | null;
  driver_name: string;
  driver_unresolved: boolean;
  hearing_due_on: string | null;
  payment_due_on: string | null;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  voided_at: string | null;
};
type AccidentLite = {
  id: string;
  occurred_at: string;
  insurer_reported_on: string | null;
  voided_at: string | null;
};

// Хаб раздела: штрафы — первыми, ДТП — вторыми, в одном разделе (решение 2 спека).
//
// Под плитками — живые числа, а не только названия: человек заходит сюда с
// вопросом «есть ли что-то срочное», и заставлять его открывать каждый экран,
// чтобы это узнать, значит прятать раздел за лишним нажатием. Ноль не пишем —
// пустая подпись честнее «просрочено: 0», а хаб остаётся спокойным.
export default async function IncidentsPage() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const today = todayIn(tz);
  const supabase = await createClient();
  // Числа под плитками — по тем же локациям, что списки (решение №275).
  const orgIds = await incidentsOrgIds(session);

  // Обе таблицы растущие — только readAll; обе выборки независимы — одной волной.
  const [fines, accidents] = await Promise.all([
    readAll<FineLite>((a, b) =>
      supabase
        .from("fines")
        .select(
          "id, driver_id, driver_name, driver_unresolved, hearing_due_on, payment_due_on, forwarded_on, paid_on, appealed_on, voided_at",
        )
        .in("organization_id", orgIds)
        .is("voided_at", null)
        // История (276) в подписи хаба не считается: это не очередь.
        .eq("is_history", false)
        .order("id")
        .range(a, b)
        .overrideTypes<FineLite[], { merge: false }>(),
    ),
    readAll<AccidentLite>((a, b) =>
      supabase
        .from("accidents")
        .select("id, occurred_at, insurer_reported_on, voided_at")
        .in("organization_id", orgIds)
        .is("voided_at", null)
        .is("insurer_reported_on", null)
        .order("id")
        .range(a, b)
        .overrideTypes<AccidentLite[], { merge: false }>(),
    ),
  ]);

  // Ошибка чтения — пустая подпись, а не сломанный хаб: сами экраны скажут.
  const fineRows = fines.error ? [] : fines.data;
  const needsDriver = fineRows.filter((f) => fineBucket(f) === "needs_driver").length;
  const overdue = fineRows.filter((f) => fineDeadlines(f, today).some((d) => d.severity === "red")).length;
  const toReport = accidents.error ? 0 : accidents.data.length;
  const overdueReport = accidents.error
    ? 0
    : accidents.data.filter((a) =>
        accidentDeadlines(
          { occurredDay: dateIn(a.occurred_at, tz), insurer_reported_on: null, voided_at: null },
          today,
        ).some((d) => d.severity === "red"),
      ).length;

  const parts = (xs: [string, number][]) =>
    xs.filter(([, n]) => n > 0).map(([label, n]) => `${label}: ${n}`).join(" · ") || undefined;

  return (
    <div className="space-y-3">
      <div>
        <h1 className="page-title">{t(locale, "incidents")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "incidentsSubtitle")}</p>
      </div>
      <HubLink
        href="/incidents/fines"
        icon="list"
        title={t(locale, "incFines")}
        desc={parts([
          [t(locale, "fineChipNeedsDriver"), needsDriver],
          [t(locale, "fineOverdueCount"), overdue],
        ])}
      />
      {/* «Штрафы по водителям» — вкладкой внутри «Штрафов» (29.09), не отдельной
          карточкой хаба. */}
      <HubLink
        href="/incidents/accidents"
        icon="crash"
        title={t(locale, "incAccidents")}
        desc={parts([
          [t(locale, "accInsurerDue"), toReport],
          [t(locale, "fineOverdueCount"), overdueReport],
        ])}
      />
    </div>
  );
}
