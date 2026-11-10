// src/lib/demo/year/people-briefings.ts — ведомости инструктажей ушедших за год.
//
// Зачем: основной сид проводит инструктажи только по нынешнему составу, а у ушедших в карточке
// стояло «Unterweisungen 0/5» красным — бывший сотрудник выглядел человеком, которого не
// проинструктировали. Здесь их вводный инструктаж в первые дни работы и (у проработавшего
// больше года) ежегодный. Подписи — те же демо-файлы, что у основного сида.
//
// Закрытая ведомость неизменяема (сторож briefing_closed_immutable), поэтому часть только
// ДОБАВЛЯЕТ: если ведомость с нашим id уже есть — пропускает; повторный запуск ничего не меняет.
import { addDaysIso } from "@/lib/marktzugang/dates";
import { germanTitle } from "@/lib/briefings/template-library";
import type { BriefingCategory } from "@/types/database";
import { must } from "./context";
import { uploadSignatures } from "../signatures";
import { bump, upsertRows, type PeopleEnv, type Row } from "./people-env";
import { LEAVERS } from "./people-cards";

type Variant = "" | "driver";
const HIRE: Array<[BriefingCategory, Variant]> = [
  ["gesamtunterweisung", "driver"],
  ["datenschutz", ""],
  ["gleichbehandlung", ""],
  ["ausweispflicht", ""],
];
/** Ежегодный раунд после первого года работы: общий и водительский. */
const ANNUAL: Array<[BriefingCategory, Variant]> = [
  ["gesamtunterweisung", "driver"],
  ["fahrer_jahresunterweisung", "driver"],
];

export async function seedLeaverBriefings(env: PeopleEnv): Promise<void> {
  const { ctx, admin, orgId } = env;
  interface Plan {
    id: string;
    emp: { id: string; full_name: string };
    category: BriefingCategory;
    variant: Variant;
    date: string;
  }
  const plans: Plan[] = [];
  for (const lv of LEAVERS) {
    const emp = env.emps.find((e) => e.id === ctx.id(lv.label));
    if (!emp) continue;
    const since = ctx.D(lv.since);
    const until = ctx.D(lv.until);
    const hireDay = addDaysIso(since, 1);
    for (const [category, variant] of HIRE) {
      plans.push({ id: ctx.id(`brief:${lv.label}:${category}:hire`), emp, category, variant, date: hireDay });
    }
    // Проработал больше года: к годовщине — повторный раунд за два месяца до ухода.
    const annualDay = addDaysIso(since, 365 + 20);
    if (annualDay < until) {
      for (const [category, variant] of ANNUAL) {
        plans.push({ id: ctx.id(`brief:${lv.label}:${category}:annual`), emp, category, variant, date: annualDay });
      }
    }
  }
  if (!plans.length) return;
  const have = (await must(admin.from("staff_briefings").select("id").in("id", plans.map((p) => p.id)).limit(plans.length), "leaver briefings existing")) as { id: string }[];
  const haveIds = new Set(have.map((h) => h.id));
  const fresh = plans.filter((p) => !haveIds.has(p.id));
  if (!fresh.length) return;

  await upsertRows(
    env,
    "staff_briefings",
    fresh.map((p) => ({
      id: p.id,
      organization_id: orgId,
      category: p.category,
      title: germanTitle(p.category, p.variant),
      content_summary: "",
      briefing_date: p.date,
      duration_minutes: p.category === "gesamtunterweisung" ? 60 : 30,
      instructor_name: env.ownerName,
      instructor_role: "Geschäftsführer",
      job_roles: ["driver"],
      delivery_mode: "praesenz",
      status: "draft",
      created_by: env.owner,
      participant_mode: "people",
      variant: p.variant,
      created_at: env.at(p.date, "08:30"),
    })),
  );
  const partRows: Row[] = fresh.map((p) => ({
    id: ctx.id(`${p.id}:part`),
    organization_id: orgId,
    briefing_id: p.id,
    employee_id: p.emp.id,
    job_role: "driver",
    status: "pending",
    cycle_months: 12,
  }));
  await upsertRows(env, "staff_briefing_participants", partRows);
  const sigPath = (p: Plan) => `${orgId}/briefing/${p.id}/demo-0.png`;
  await uploadSignatures(admin, fresh.map((p, i) => ({ path: sigPath(p), wave: i % 3 })));
  for (const p of fresh) {
    await must(
      admin
        .from("staff_briefing_participants")
        .update({ status: "signed", signer_name: p.emp.full_name, signature_path: sigPath(p), signed_at: env.at(p.date, "09:10"), confirm_locale: "de" })
        .eq("id", ctx.id(`${p.id}:part`))
        .select("id"),
      "leaver briefing signature",
    );
  }
  for (const p of fresh) {
    await must(admin.from("staff_briefings").update({ status: "closed", held_at: env.at(p.date, "09:00") }).eq("id", p.id).select("id"), "leaver briefing close");
  }
  bump(env, "briefings (leavers, signed)", fresh.length);
}
