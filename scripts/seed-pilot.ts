/**
 * Seed pilot data for local development.
 * Usage: npx tsx scripts/seed-pilot.ts
 *
 * Requires SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL in .env.local
 *
 * Повторный запуск (мастерская, 246–248): блок возобновляем, а не «всё или ничего».
 *   • позиции склада — по артикулу; приходы позиции кладутся, только если у неё ещё нет
 *     ни одного прихода/расхода вне ремонтов; оборудование — по названию; проверки — по предмету;
 *   • ремонты — по точному тексту описания (маркер сценария): нет — создаётся и доводится
 *     до целевого этапа, есть на целевом этапе — пропускается, есть, но оборван (другой
 *     этап или не хватает запчастей) — печатается `Workshop repairs WARNING: repair <id> …`,
 *     сид его не трогает. Повтор после сбоя создаёт только недостающее и не дублирует.
 *   • ремонты идут ПОСЛЕДНИМ шагом сида (после журнала пробега и топлива).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "fs";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { resolve } from "path";
import { sealFilePaths, sealPayload, type SealCount, type SealEntry, type SealLine, type SealSignature } from "../src/lib/inventory/seal";
import { publicHolidays } from "../src/lib/scheduling/holidays";
import { compatModel, finishPayload, recordedPayload } from "../src/lib/workshop/seed-shapes";
import { planKey } from "../src/lib/workshop/service-plan";
import { readAll } from "../src/lib/supabase/paged";
import { todayIn } from "../src/lib/i18n/datetime";
import { endOfDayIn } from "../src/lib/complaints/deadline";
import { addDaysIso } from "../src/lib/marktzugang/dates";
import { addWorkingDays } from "../src/lib/scheduling/working-days";
import type { FederalState } from "../src/types/database";
import { seedFuelMonths } from "./seed-fuel-months";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

loadEnv();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const USERS = [
  { email: "admin@kepwise.local", password: "kepwise-demo", isOwner: true, name: "Admin User", modules: {} },
  { email: "petru@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Petru Coordinator", modules: { fleet: "edit", scheduling: "edit", fuel: "view" } },
  { email: "ciprian@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Ciprian Fleet", modules: { fleet: "edit", inspection: "edit" } },
  // Для eval-прогона ассистента (scripts/assistant-eval.ts) и для обхода маршрутов
  // (scripts/qa-routes.mjs): все прикладные модули, без 2FA. Забыть здесь модуль
  // значит не проверить ни одного его экрана: обходчик молча уводит с закрытой
  // страницы на домашнюю и пишет «проверено».
  { email: "eval@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Eval Bot", modules: { fleet: "edit", inspection: "edit", scheduling: "edit", fuel: "edit", claims: "edit", hr: "edit", maintenance: "edit", compliance: "edit", marktzugang: "edit", insurance: "edit", incidents: "edit", kepgeo: "view", inventory: "edit", worktime: "edit" } },
  // Оформляет ДТП на дороге и БОЛЬШЕ НИЧЕГО не умеет. Ради него он здесь и
  // появился: шаг «Повреждения» в ДТП обязателен, а права на автопарк у такого
  // человека нет — и без такого аккаунта не проверить, что схему кузова он всё
  // же открывает (через `?accident=`), а ремонт — уже нет. Под админом и под
  // Eval Bot'ом эта разница не видна вовсе: у них есть всё.
  { email: "sergiu@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Sergiu Roadside", modules: { incidents: "edit" } },
  // Только смотрит: страховая спрашивает по телефону, она отвечает. Пара к
  // Sergiu — «просмотр» отдельно от «правки»: кнопки связи и отметки «своих
  // повреждений нет» ей показывать нельзя.
  { email: "iulia@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Iulia Office", modules: { incidents: "view", fleet: "view" } },
  // Marktzugang (207) — своё право отдельно от compliance: Mara видит реестр
  // и трекеры без правки; Bogdan ведёт инструктажи, а реестр компании (налоговые
  // справки) ему закрыт. Без этой пары разделение П1 на стенде не проверить.
  { email: "mara@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Mara Office", modules: { marktzugang: "view" } },
  { email: "bogdan@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Bogdan Foreman", modules: { compliance: "edit" } },
  // «Инвентарь» (223): офис ведёт реестр и считает, второй только смотрит. Пара
  // нужна, чтобы проверить экраны без кнопок записи («просмотр» ≠ «правка») и что
  // счёт и подписи открыты только правке. Оба — только в головной локации: место
  // Depot Süd с его комнатами и вещами им не видно (240: видимость по членству).
  { email: "inv-office@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Ines Office", modules: { inventory: "edit" } },
  { email: "inv-view@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Volker View", modules: { inventory: "view" } },
  // «Рабочее время» (232): бухгалтер с ОДНИМ правом worktime (у неё нет hr — политики
  // employees/leaves ей ничего не отдают, экраны читают функциями) и второй,
  // который только смотрит (кнопок записи и ставок с правкой у него нет).
  { email: "wt-office@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Wanda Office", modules: { worktime: "edit" } },
  { email: "wt-view@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Walter View", modules: { worktime: "view" } },
  // Reklamationen GLS: ТОЛЬКО claims: edit — ни hr, ни scheduling, ни fleet. Ради него:
  // водителей и туры для формы жалобы такой человек читает функциями базы
  // (complaint_people / complaint_tours), а не таблицами. Под админом и Eval Bot'ом
  // это не видно: у них права на всё.
  { email: "claims@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Carla Claims", modules: { claims: "edit" } },
] as const;

const DRIVER_NAMES = [
  "Mihai Ionescu", "Ion Popescu", "Andrei Stan", "Vasile Marin",
  "George Radu", "Dan Enache", "Florin Matei", "Cristian Dobre",
  "Alexandru Neagu", "Bogdan Ilie", "Marian Toma", "Sorin Lupu",
  "Adrian Costea", "Razvan Pavel", "Victor Dumitru",
];

// Курьерская фирма — это не только водители. Без этих людей должности,
// заведённые миграцией 086, негде посмотреть после сброса базы: список из
// десяти ролей есть, а данных под него нет.
const OFFICE_STAFF: { name: string; role: string }[] = [
  { name: "Petra Lange", role: "dispatcher" },
  { name: "Jens Wolter", role: "fleet_manager" },
  { name: "Halil Demir", role: "mechanic" },
  { name: "Agnieszka Nowak", role: "accountant" },
  { name: "Sabine Kern", role: "hr" },
  { name: "Tomasz Wójcik", role: "warehouse" },
  { name: "Marius Ilie", role: "foreman" },
  { name: "Katrin Vogel", role: "transport_manager" },
];

const MAKES = ["Mercedes-Benz", "Ford", "Volkswagen", "Fiat", "Renault"];
const MODELS = ["Sprinter", "Transit", "Crafter", "Ducato", "Master"];
// Часть парка — электрическая (для демонстрации фильтра по типу топлива).
const ELECTRIC = [
  { make: "Mercedes-Benz", model: "eSprinter" },
  { make: "Ford", model: "E-Transit" },
  { make: "Renault", model: "Master E-Tech" },
  { make: "Fiat", model: "E-Ducato" },
];

async function ensureUser(
  email: string,
  password: string,
  fullName: string,
) {
  const { data: list } = await supabase.auth.admin.listUsers();
  const existing = list.users.find((u) => u.email === email);
  if (existing) return existing.id;

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, locale: "de" },
  });
  if (error) throw error;
  return data.user.id;
}

/**
 * Жалобы GLS всех состояний (257/258). Даты и сроки считаются от «сегодня» в поясе
 * организации, поэтому сцены верны, когда бы ни запустили сид. Строки вставляются по
 * одной с явными kind/status (PostgREST в пакете подставил бы NULL вместо умолчания).
 * Сцены: в сроке, срок сегодня, просрочена, information без срока, due_legacy,
 * waiting_client, закрытые signature и lost, две посылки, два кандидата на тур-день,
 * переименованный тур со сменой водителя после даты, отменённый комментарий.
 */
async function seedComplaintScenes(orgId: string, recordedBy: string): Promise<void> {
  const { data: org } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  const tz = (org?.timezone as string | undefined) ?? "Europe/Berlin";
  const today = todayIn(tz);
  const day = (n: number) => addDaysIso(today, n);
  const due = (n: number) => endOfDayIn(day(n), tz).toISOString();

  const { data: drivers } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .eq("job_role", "driver")
    .is("archived_at", null)
    .neq("employee_code", "IMP01")
    .order("employee_code");
  const { data: tours } = await supabase
    .from("tours")
    .select("id, tour_number, assigned_employee_id")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .order("tour_number");
  const { data: flexRows } = await supabase
    .from("employees")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_flex", true)
    .is("archived_at", null)
    .order("employee_code");
  const driverList = drivers ?? [];
  const tourList = tours ?? [];
  const flexList = flexRows ?? [];
  if (driverList.length < 2) {
    console.warn("WARNING: complaint scenes NOT created — нужны ≥2 водителя (все сцены жалоб пропущены)");
    return;
  }

  let n = 0;
  const base = (over: Record<string, unknown>) => {
    n += 1;
    return {
      organization_id: orgId,
      parcel_number: `0071${String(2_000_000 + n * 7919).padStart(8, "0")}`,
      driver_id: null,
      occurred_on: today,
      description: "",
      value: 0,
      comment: "",
      recorded_by: recordedBy,
      client_tour_no: "",
      client_task_no: null,
      due_at: null,
      due_legacy: false,
      resolution: null,
      driver_source: null,
      ...over,
    };
  };
  const add = async (label: string, row: Record<string, unknown>): Promise<string | null> => {
    const { data, error } = await supabase.from("complaints").insert(row).select("id").single();
    if (error || !data) throw new Error(`complaint scene «${label}» failed: ${error?.message ?? "no row"}`);
    return data.id as string;
  };

  const okId = await add("in deadline", base({
    kind: "not_received", status: "open", occurred_on: day(-1), due_at: due(2), client_task_no: "T-SEED-1001",
    description: "Sendung laut Scan zugestellt, Kunde hat nichts erhalten", driver_id: driverList[0].id, driver_source: "manual",
    delivery_address: "Musterstraße 12, 10115 Berlin",
  }));
  await add("due today", base({
    kind: "wrong_delivery", status: "open", occurred_on: day(-3), due_at: due(0), client_task_no: "T-SEED-1002",
    description: "Zustellung beim falschen Nachbarn", driver_id: driverList[1].id, driver_source: "manual",
  }));
  await add("overdue", base({
    kind: "damage", status: "open", occurred_on: day(-6), due_at: due(-2), client_task_no: "T-SEED-1003",
    description: "Karton eingedrückt, Kunde sendet Fotos", driver_id: driverList[0].id, driver_source: "manual", value: 38,
  }));
  await add("information", base({
    kind: "information", status: "open", occurred_on: day(-2), client_task_no: "T-SEED-1004",
    description: "Information vom Auftraggeber ohne Frist", info_raw: "Hinweis des Depots: Kunde wünscht Abstellgenehmigung",
  }));
  await add("due_legacy", base({
    kind: "other", status: "open", occurred_on: day(-40), due_legacy: true,
    description: "Alte Reklamation aus der Zeit vor der Fristberechnung",
  }));
  await add("waiting_client", base({
    kind: "not_delivered", status: "waiting_client", occurred_on: day(-8), client_task_no: "T-SEED-1005",
    description: "Antwort an den Auftraggeber gesendet, wir warten auf Rückmeldung", driver_id: driverList[1].id, driver_source: "manual",
  }));
  await add("closed signature", base({
    kind: "not_received", status: "resolved", resolution: "signature", occurred_on: day(-20), closed_at: new Date().toISOString(),
    client_task_no: "T-SEED-1006", description: "Unterschrift des Empfängers vorgelegt, Auftraggeber hat geschlossen", driver_id: driverList[0].id, driver_source: "manual",
  }));
  await add("closed lost", base({
    kind: "not_received", status: "lost", resolution: "lost", occurred_on: day(-25), closed_at: new Date().toISOString(),
    client_task_no: "T-SEED-1007", description: "Sendung nicht auffindbar — als Verlust abgeschlossen", value: 120,
  }));

  const twoId = await add("two parcels", base({
    kind: "parcelshop", status: "open", occurred_on: day(-1), due_at: due(2), client_task_no: "T-SEED-1008",
    description: "Zwei Pakete im Paketshop nicht angekommen",
  }));
  if (twoId) {
    const { error } = await supabase.from("complaint_parcels").insert([
      { organization_id: orgId, complaint_id: twoId, parcel_number: "007120999111" },
      { organization_id: orgId, complaint_id: twoId, parcel_number: "007120999222" },
    ]);
    if (error) throw new Error(`complaint scene «two parcels» failed: ${error.message}`);
  }

  // Два кандидата на тур-день: замена по плану + помощь FLEX на том же туре и в тот же день.
  //
  // Окно поиска — от 30 до 120 дней назад. До 18.10 оно кончалось на 44-м дне, а дни
  // курьеров FLEX (245) заполняют КАЖДЫЙ будний день с 1-го числа прошлого месяца по
  // сегодня. С 14-го числа месяца всё окно 30–44 лежало внутри прошлого месяца, будни там
  // были заняты, и сид падал примерно половину каждого месяца (заметили в субботу 18.10 —
  // день недели ни при чём). 120 дней всегда заходят за начало прошлого месяца (≤ 61 день).
  const flexTour = tourList[tourList.length - 1];
  if (flexTour && flexList.length >= 2) {
    let back = 30;
    let placed = false;
    for (; back < 120 && !placed; back++) {
      const d = day(-back);
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const { count: c1 } = await supabase.from("courier_day_entries").select("*", { count: "exact", head: true })
        .eq("organization_id", orgId).eq("employee_id", flexList[0].id).eq("plan_date", d).is("removed_at", null);
      const { count: c2 } = await supabase.from("tour_plan_entries").select("*", { count: "exact", head: true })
        .eq("organization_id", orgId).eq("employee_id", flexList[1].id).eq("plan_date", d).is("removed_at", null);
      if (c1 || c2) continue;
      const { error: pe } = await supabase.from("tour_plan_entries").insert({
        organization_id: orgId, plan_date: d, tour_id: flexTour.id, employee_id: flexList[1].id, kind: "replacement",
      });
      const { error: ce } = await supabase.from("courier_day_entries").insert({
        organization_id: orgId, plan_date: d, employee_id: flexList[0].id, kind: "tour_help",
        tour_id: flexTour.id, label: flexTour.tour_number,
      });
      if (pe || ce) throw new Error(`complaint scene «two candidates» failed: ${(pe ?? ce)?.message}`);
      placed = true;
      await add("two candidates", base({
        kind: "not_received", status: "open", occurred_on: d, delivered_at: endOfDayIn(d, tz).toISOString(),
        due_at: due(1), client_task_no: "T-SEED-1009", tour_id: flexTour.id, client_tour_no: flexTour.tour_number,
        description: "Sendung vom Kunden als nicht erhalten gemeldet — mehrere Fahrer am Tag im Einsatz",
      }));
    }
    if (!placed) throw new Error("complaint scene «two candidates» failed: нет свободного будня для записей плана");
  }

  if (!flexTour || flexList.length < 2) {
    console.warn("WARNING: complaint scene «two candidates» NOT created — нужны ≥2 FLEX и хотя бы один тур");
  }

  // Тур переименован и водитель сменён ПОСЛЕ даты жалобы: в жалобе остаётся снимок номера.
  const renamed = tourList.find((t) => t.assigned_employee_id && t.id !== flexTour?.id);
  if (renamed && renamed.assigned_employee_id) {
    const d = day(-25);
    const oldNo = `9${renamed.tour_number}`;
    const prev = driverList.find((x) => x.id !== renamed.assigned_employee_id) ?? driverList[0];
    const at = (date: string) => `${date}T10:00:00Z`;
    const { error } = await supabase.from("audit_log").insert([
      { organization_id: orgId, entity_type: "tour", entity_id: renamed.id, action: "assigned", actor_id: recordedBy,
        payload: { employee_id: prev.id }, created_at: at(day(-70)) },
      { organization_id: orgId, entity_type: "tour", entity_id: renamed.id, action: "updated", actor_id: recordedBy,
        payload: { from: { tour_number: oldNo, zone: null }, to: { tour_number: renamed.tour_number, zone: null } }, created_at: at(day(-15)) },
      { organization_id: orgId, entity_type: "tour", entity_id: renamed.id, action: "assigned", actor_id: recordedBy,
        payload: { employee_id: renamed.assigned_employee_id }, created_at: at(day(-15)) },
    ]);
    if (error) throw new Error(`complaint scene «renamed tour» audit failed: ${error.message}`);
    await add("renamed tour", base({
      kind: "wrong_delivery", status: "open", occurred_on: d, delivered_at: endOfDayIn(d, tz).toISOString(),
      due_at: due(1), client_task_no: "T-SEED-1010", tour_id: renamed.id, client_tour_no: oldNo,
      description: "Tour in der Jahresübersicht noch unter alter Nummer — Fahrer inzwischen gewechselt",
    }));
  }

  if (!renamed || !renamed.assigned_employee_id) {
    console.warn("WARNING: complaint scene «renamed tour» NOT created — нет тура с закреплённым водителем");
  }

  // Лента: живой комментарий и отменённый (отмена — только служебным ключом).
  if (okId) {
    const { data: cm, error } = await supabase.from("complaint_comments").insert([
      { organization_id: orgId, complaint_id: okId, author_id: recordedBy, body: "Kunde telefonisch erreicht, Foto des Ablageorts angefordert." },
      { organization_id: orgId, complaint_id: okId, author_id: recordedBy, body: "Falscher Eintrag, bitte ignorieren." },
    ]).select("id, body");
    if (error) throw new Error(`complaint scene «comments» failed: ${error.message}`);
    {
      const wrong = cm?.find((c) => c.body.startsWith("Falscher"));
      if (wrong) {
        const { error: ue } = await supabase.from("complaint_comments")
          .update({ removed_at: new Date().toISOString(), removed_by: recordedBy, body: "", file_paths: [] })
          .eq("id", wrong.id);
        if (ue) throw new Error(`complaint scene «cancelled comment» failed: ${ue.message}`);
      }
    }
  }
  console.log("Inserted complaint scenes — claims@kepwise.local / kepwise-demo");
}

/**
 * Требования GLS (Warenschaden / UHB, 267) всех состояний — под аккаунт claims@kepwise.local.
 * Даты от «сегодня» в поясе организации. Строки разной формы — ПО ОДНОЙ: пакетная вставка
 * PostgREST подставила бы NULL в not null колонки (`no_prior_complaint`, `closing_note`…).
 * created_at задаёт сид служебным ключом (триггер штампа трогает только authenticated/anon).
 * Сцены: ожидается свежее; ожидается старше 60 дней (крон закроет «ohne Folgen»); в поиске
 * в сроке; срок сегодня; просрочено; найдено с файлом; потеряно «фирма»; потеряно 50/50
 * (`gross`); отклонено с комментарием; без жалобы; с подписью в жалобе; итог прошлого
 * месяца в warenschaden_months. Повтор сида не дублирует: вызывается, только пока у
 * организации нет ни одного требования.
 */
async function seedWarenschadenScenes(orgId: string, recordedBy: string): Promise<void> {
  const { data: org } = await supabase.from("organizations").select("timezone, federal_state").eq("id", orgId).maybeSingle();
  const tz = (org?.timezone as string | undefined) ?? "Europe/Berlin";
  const state = (org?.federal_state ?? null) as FederalState | null;
  const today = todayIn(tz);
  const day = (n: number) => addDaysIso(today, n);
  const year = Number(today.slice(0, 4));
  const holidays = state
    ? new Map([...publicHolidays(year - 1, state), ...publicHolidays(year, state), ...publicHolidays(year + 1, state)])
    : new Map<string, unknown>();
  const ts = (n: number, hour = 9) => new Date(`${day(n)}T${String(hour).padStart(2, "0")}:00:00Z`).toISOString();

  // Срок поиска — 3 рабочих дня от поступления бумаги. Ищем дату поступления, от которой
  // срок выпадает ровно на нужный день; в выходной такого дня нет — берём ближайший раньше.
  const paperFor = (dueDay: string): { received_on: string; search_due_at: string } => {
    for (let k = 1; k <= 10; k++) {
      const r = addDaysIso(dueDay, -k);
      if (addWorkingDays(r, 3, holidays) === dueDay) {
        return { received_on: r, search_due_at: endOfDayIn(dueDay, tz).toISOString() };
      }
    }
    return { received_on: addDaysIso(dueDay, -5), search_due_at: endOfDayIn(dueDay, tz).toISOString() };
  };

  const { data: drivers } = await supabase
    .from("employees")
    .select("id")
    .eq("organization_id", orgId)
    .eq("job_role", "driver")
    .is("archived_at", null)
    .neq("employee_code", "IMP01")
    .order("employee_code");
  const driverList = drivers ?? [];
  if (driverList.length < 2) {
    console.warn("WARNING: warenschaden scenes NOT created — нужны ≥2 водителя");
    return;
  }
  const [d1, d2] = [driverList[0].id as string, driverList[1].id as string];
  const d3 = (driverList[2]?.id as string | undefined) ?? d1;

  // Жалобы-источники: «потеряна» из сцен жалоб (T-SEED-1007) и «подпись» (T-SEED-1006).
  const complaintBy = async (task: string) => {
    const { data } = await supabase.from("complaints").select("id, parcel_number, driver_id, client_tour_no")
      .eq("organization_id", orgId).eq("client_task_no", task).maybeSingle();
    return data as { id: string; parcel_number: string; driver_id: string | null; client_tour_no: string } | null;
  };
  const lostComplaint = await complaintBy("T-SEED-1007");
  const signatureComplaint = await complaintBy("T-SEED-1006");

  // Вторая жалоба «потеряна» — давняя: её ожидаемое требование старше срока фирмы.
  let oldLostId: string | null = (await complaintBy("T-SEED-1011"))?.id ?? null;
  if (!oldLostId) {
    const { data, error } = await supabase.from("complaints").insert({
      organization_id: orgId, parcel_number: "007120777333", driver_id: d2, driver_source: "manual",
      occurred_on: day(-75), kind: "not_received", status: "lost", resolution: "lost",
      closed_at: ts(-70), description: "Sendung seit Wochen verschollen — als Verlust abgeschlossen",
      value: 0, comment: "", recorded_by: recordedBy, client_tour_no: "", client_task_no: "T-SEED-1011",
      due_at: null, due_legacy: false,
    }).select("id").single();
    if (error || !data) throw new Error(`warenschaden scene «old lost complaint» failed: ${error?.message ?? "no row"}`);
    oldLostId = data.id as string;
  }

  let n = 0;
  const base = (over: Record<string, unknown>) => {
    n += 1;
    return {
      organization_id: orgId,
      parcel_number: `0071${String(3_000_000 + n * 6007).padStart(8, "0")}`,
      created_by: recordedBy,
      created_at: ts(-1),
      status_changed_at: ts(-1),
      ...over,
    };
  };
  const add = async (label: string, row: Record<string, unknown>) => {
    const { error } = await supabase.from("warenschaden_claims").insert(row);
    if (error) throw new Error(`warenschaden scene «${label}» failed: ${error.message}`);
  };
  const paper = (no: string, over: Record<string, unknown> = {}) => ({
    client_claim_no: no,
    letter_date: null,
    creditor_no: "4711-0815",
    depot_code: "D-12",
    weight_kg: 2.4,
    ...over,
  });

  // Прошлый месяц: закрытые бумаги лежат в нём (месяц считается по received_on).
  const prevMonth = (() => {
    const [y, m] = today.split("-").map(Number);
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    return `${py}-${String(pm).padStart(2, "0")}`;
  })();
  const prev = (d: number) => `${prevMonth}-${String(d).padStart(2, "0")}`;
  const closedAt = (d: number) => new Date(`${prev(d)}T12:00:00Z`).toISOString();

  // 1. Ожидается — свежее, из жалобы «потеряна».
  if (lostComplaint) {
    await add("expected fresh", base({
      parcel_number: lostComplaint.parcel_number, complaint_id: lostComplaint.id, status: "expected", kind: "lost",
      driver_id: lostComplaint.driver_id, driver_source: lostComplaint.driver_id ? "complaint" : null,
      client_tour_no: lostComplaint.client_tour_no, created_at: ts(-2), status_changed_at: ts(-2),
    }));
  } else {
    console.warn("WARNING: warenschaden scene «expected fresh» NOT created — нет жалобы T-SEED-1007");
  }

  // 2. Ожидается — старше 60 дней: ночной крон закроет «ohne Folgen».
  await add("expected old", base({
    parcel_number: "007120777333", complaint_id: oldLostId, status: "expected", kind: "lost",
    driver_id: d2, driver_source: "complaint", created_at: ts(-70), status_changed_at: ts(-70),
  }));

  // 3–5. В поиске: в сроке (ещё 2 р. д.), срок сегодня, просрочено.
  await add("open in deadline", base({
    status: "open", kind: "lost", ...paperFor(addWorkingDays(today, 2, holidays)),
    ...paper("UHB-SEED-0001", { letter_date: day(-2), apl_date: day(-9) }), amount_eur: 74.99,
    driver_id: d1, driver_source: "plan", client_tour_no: "",
    delivery_address: "Musterstraße 12, 10115 Berlin", addressee: "M. Beispiel",
  }));
  await add("open due today", base({
    status: "open", kind: "damaged", ...paperFor(today),
    ...paper("UHB-SEED-0002", { letter_date: day(-4), apl_date: day(-12) }), amount_eur: 39.5,
    driver_id: d2, driver_source: "manual",
  }));
  await add("open overdue", base({
    status: "open", kind: "lost", ...paperFor(addDaysIso(today, -3)),
    ...paper("UHB-SEED-0003", { letter_date: day(-9), apl_date: day(-16) }), amount_eur: 112,
    driver_id: d3, driver_source: "manual", created_at: ts(-8), status_changed_at: ts(-8),
  }));

  // 6. Без жалобы — бумага пришла, а жалобы по посылке не было (красная пометка).
  await add("no prior complaint", base({
    status: "open", kind: "lost", ...paperFor(addWorkingDays(today, 1, holidays)),
    ...paper("UHB-SEED-0004", { letter_date: day(-3) }), amount_eur: 58.4,
    driver_id: d1, driver_source: "plan", no_prior_complaint: true,
  }));

  // 7. С подписью в жалобе — по посылке уже была жалоба, закрытая подписью клиента.
  if (signatureComplaint) {
    await add("prior signature", base({
      parcel_number: signatureComplaint.parcel_number, complaint_id: signatureComplaint.id,
      status: "open", kind: "lost", ...paperFor(addWorkingDays(today, 2, holidays)),
      ...paper("UHB-SEED-0005", { letter_date: day(-1) }), amount_eur: 89.9,
      driver_id: signatureComplaint.driver_id, driver_source: signatureComplaint.driver_id ? "complaint" : null,
      prior_signature: true,
    }));
  } else {
    console.warn("WARNING: warenschaden scene «prior signature» NOT created — нет жалобы T-SEED-1006");
  }

  // 8. Найдено — подтверждение приложено (путь-заглушка: триггер проверяет только префикс).
  await add("found with proof", base({
    status: "found", kind: "lost", received_on: prev(6), search_due_at: endOfDayIn(addWorkingDays(prev(6), 3, holidays), tz).toISOString(),
    ...paper("UHB-SEED-0006"), amount_eur: 45, driver_id: d2, driver_source: "manual",
    proof_file_paths: [`${orgId}/warenschaden/seed-proof.pdf`],
    closing_note: "Unterschrift des Nachbarn gefunden, an den Auftraggeber gesendet",
    closed_at: closedAt(8), created_at: closedAt(6), status_changed_at: closedAt(8),
  }));

  // 9. Потеряно — платит фирма целиком.
  await add("lost company", base({
    status: "lost", kind: "lost", received_on: prev(9), search_due_at: endOfDayIn(addWorkingDays(prev(9), 3, holidays), tz).toISOString(),
    ...paper("UHB-SEED-0007"), amount_eur: 64.9, driver_id: d1, driver_source: "plan",
    company_eur: 64.9, driver_eur: 0, fault_level: null,
    split_comment: "Keine Schuld des Fahrers erkennbar", split_decided_by: recordedBy, split_decided_at: closedAt(14),
    closed_at: closedAt(14), created_at: closedAt(9), status_changed_at: closedAt(14),
  }));

  // 10. Потеряно — 50/50, грубая неосторожность.
  await add("lost half gross", base({
    status: "lost", kind: "lost", received_on: prev(12), search_due_at: endOfDayIn(addWorkingDays(prev(12), 3, holidays), tz).toISOString(),
    ...paper("UHB-SEED-0008"), amount_eur: 120, driver_id: d3, driver_source: "manual",
    company_eur: 60, driver_eur: 60, fault_level: "gross",
    split_comment: "Paket ohne Abstellgenehmigung vor der Tür abgelegt", split_decided_by: recordedBy, split_decided_at: closedAt(17),
    closed_at: closedAt(17), created_at: closedAt(12), status_changed_at: closedAt(17),
  }));

  // 11. Отклонено — GLS приняла возражение.
  await add("rejected", base({
    status: "rejected", kind: "damaged", received_on: prev(15), search_due_at: endOfDayIn(addWorkingDays(prev(15), 3, holidays), tz).toISOString(),
    ...paper("UHB-SEED-0009"), amount_eur: 30, driver_id: d2, driver_source: "manual",
    closing_note: "Schaden bereits bei Übernahme im Depot dokumentiert — der Auftraggeber hat die Forderung zurückgezogen",
    closed_at: closedAt(20), created_at: closedAt(15), status_changed_at: closedAt(20),
  }));

  // 12. Итог прошлого месяца: бухгалтерия внесла, сколько фирма оплатила (доля фирмы 64,90 + 60).
  {
    const { error } = await supabase.from("warenschaden_months").insert({
      organization_id: orgId, month: `${prevMonth}-01`, company_paid_eur: 124.9,
      paid_on: prev(28), note: "Abzug laut Vergütungsabrechnung", entered_by: recordedBy,
    });
    if (error) throw new Error(`warenschaden scene «month» failed: ${error.message}`);
  }

  console.log("Inserted warenschaden scenes — claims@kepwise.local");
}

/**
 * Ремонты мастерской KEP Pilot (247–248). Таблицы ремонтов клиенту и даже служебному
 * ключу напрямую не пишутся по смыслу: ремонт рождается функциями базы, а они узнают
 * автора по `verified_uid()` — служебный ключ без JWT получит `repair_no_access`.
 * Поэтому сид входит паролем мастером (Eval Bot: `maintenance: edit`, без второго
 * фактора) и ведёт ремонты теми же вызовами, что и приложение. Склад (позиции,
 * приходы) к этому моменту уже лежит — его заводит служебный ключ в блоке «Мастерская».
 *
 * Вызывается В КОНЦЕ сида (после журнала пробега, топлива, норм и передач): ремонт
 * «Завершён» пишет точку в журнал пробега, а блок месячного обхода засевает журнал
 * только при пустом журнале организации — раньше него ремонты лишили бы его работы.
 *
 * Машины берём из хвоста парка (номер в парке 16 и выше, госномер B-KEP …), дизель, НЕ закреплённые за водителем:
 *   • блок «цепочка k-метки» (аудит топлива) выбирает первую машину С водителем и
 *     переписывает весь её журнал пробега — наши машины заведомо не она;
 *   • у первых пятнадцати водители, и другие блоки разобрали их под свои истории.
 *
 * Что остаётся после сида:
 *   • Transit        — ремонт «Новый» (машина «Сломана»);
 *   • Sprinter №1    — ДВА открытых ремонта: «В работе» (склад: сцепление уходит
 *                      в минус, масло по последней цене, позиция без цены → «цена
 *                      неизвестна»; разовая покупка) и «Новый» (машина «В ремонте»);
 *   • Sprinter №2    — «Завершён»: работа, гарантия на работу, итоговый пробег выше
 *                      стартового, «Общее ТО» и пункт «Ölwechsel» сброшены;
 *   • Crafter        — «Отменён» с причиной; и «выполненная работа» ПО ГАРАНТИИ
 *                      (under_warranty, работа 0 €) с действующей гарантией на работу;
 *   • Ducato         — «выполненная работа» задним числом, пробег ниже нынешнего
 *                      (модель без пунктов регламента — сбросов нет); и ещё одна, старая,
 *                      у которой гарантия на работу уже ИСТЕКЛА (момент «через время»);
 *   • первая машина «Depot Süd» (S-01…) — «выполненная работа» на машине ВТОРОЙ
 *                      локации: мастерская одна на фирму, ремонт виден под любой локацией,
 *                      а `repairs.organization_id` — организация самой машины. Депо нет
 *                      (или в нём нет машин) — сценарий пропускается с сообщением;
 *   • Master и вся голова парка (номера 1…15) — без единого ремонта.
 * Три последних сценария — «выполненная работа»: статус машины она не трогает, склад
 * не задевает (запчастей со склада в них нет), поэтому остатки и статусы прежние.
 * Статус машин ведёт сама база: руками его здесь не трогаем и не перезаписываем.
 *
 * ПОВТОР. Каждый сценарий опознаётся по точному тексту `description` (маркер) среди
 * ремонтов фирмы. Нет ремонта — создаётся и доводится до целевого этапа; есть и
 * на целевом этапе — пропускается; есть, но НЕ на целевом этапе (прогон оборвался
 * посреди сценария) или без части запчастей — печатается сообщение с id ремонта,
 * ремонт не пересоздаётся и не достраивается (доводить такой ремонт надо вручную в
 * приложении). Итог: повтор после сбоя создаёт только недостающие сценарии.
 */
async function seedWorkshopRepairs(headId: string): Promise<void> {
  const { data: org } = await supabase.from("organizations").select("timezone").eq("id", headId).maybeSingle();
  const today = todayIn((org?.timezone as string | undefined) ?? "Europe/Berlin");

  const { data: items, error: itemsErr } = await supabase
    .from("workshop_items")
    .select("id, part_number")
    .eq("company_id", headId);
  if (itemsErr) throw itemsErr;
  const itemByPart = new Map((items ?? []).map((i) => [i.part_number as string, i.id as string]));
  const item = (part: string): string => {
    const id = itemByPart.get(part);
    if (!id) throw new Error(`workshop seed: stock item ${part} missing`);
    return id;
  };

  const { data: fleet, error: fleetErr } = await supabase
    .from("vehicles")
    .select("id, fleet_number, model")
    .eq("organization_id", headId)
    .eq("is_archived", false)
    .eq("fuel_type", "diesel")
    .is("assigned_employee_id", null)
    .like("plate_number", "B-KEP %");
  if (fleetErr) throw fleetErr;
  // Номер в парке выдаёт триггер из счётчика локации (063) — это число, а не «B-16»:
  // хвост парка отбираем по числу и сортируем как числа, а не как строки.
  const tail = (fleet ?? [])
    .filter((v) => Number(v.fleet_number) >= 16)
    .sort((a, b) => Number(a.fleet_number) - Number(b.fleet_number));
  const byModel = (model: string) => tail.filter((x) => planKey(x.model) === planKey(model));
  const needVan = (model: string, n = 0) => {
    const v = byModel(model)[n];
    if (!v) throw new Error(`workshop seed: no free ${model} #${n + 1} among fleet numbers 16+ (B-KEP …) without a driver`);
    return v.id as string;
  };
  // Пробег — из базы прямо перед вызовом: блоки выше (обход, цепочка) его двигали.
  const odometerOf = async (vehicleId: string): Promise<number> => {
    const { data, error } = await supabase.from("vehicles").select("current_odometer").eq("id", vehicleId).single();
    if (error) throw error;
    return Number(data.current_odometer);
  };

  const { data: oilChange } = await supabase
    .from("service_plan_items")
    .select("id")
    .eq("company_id", headId)
    .eq("model_key", "sprinter")
    .eq("title_key", "ölwechsel")
    .limit(1)
    .maybeSingle();
  if (!oilChange) throw new Error("workshop seed: service plan item «Ölwechsel» (Sprinter) missing");

  // Что уже есть: ремонты фирмы по маркеру (description) + число живых запчастей.
  const { data: existing, error: existErr } = await readAll<{ id: string; description: string; status: string }>((from, to) =>
    supabase.from("repairs").select("id, description, status").eq("company_id", headId).order("id").range(from, to),
  );
  if (existErr) throw new Error(`workshop seed: repairs read failed: ${existErr.message}`);
  const found = new Map(existing.map((r) => [r.description, r]));
  const partsOf = async (repairId: string): Promise<number> => {
    const { count } = await supabase.from("repair_parts").select("*", { count: "exact", head: true }).eq("repair_id", repairId);
    return count ?? 0;
  };

  const master = await signInSeedUser("eval@kepwise.local");
  const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await master.client.rpc(fn, args);
    if (error) throw new Error(`workshop seed: ${fn} failed: ${error.message}${error.details ? ` (${error.details})` : ""}`);
    return data as T;
  };
  const create = async (vehicleId: string, description: string, cause: "breakdown" | "accident") =>
    call<string>("repair_create", {
      p_vehicle: vehicleId,
      p_odometer: await odometerOf(vehicleId),
      p_description: description,
      p_cause: cause,
    });
  const stage = (repair: string, to: "in_progress" | "done", payload: Record<string, unknown> = {}) =>
    call("repair_set_stage", { p_repair: repair, p_stage: to, p_payload: payload });
  const stockPart = (repair: string, part: string, quantity: number) =>
    call<string>("repair_add_stock_part", { p_repair: repair, p_item: item(part), p_quantity: quantity });

  const created: string[] = [];
  const interrupted: string[] = [];
  /** true — сценарий надо проводить; false — уже есть (или оборван и об этом сказано). */
  const needed = async (marker: string, target: string, expectParts = 0): Promise<boolean> => {
    const r = found.get(marker);
    if (!r) return true;
    const parts = expectParts ? await partsOf(r.id) : 0;
    if (r.status !== target || parts < expectParts) {
      interrupted.push(
        `ремонт ${r.id} «${marker}» уже существует в этапе ${r.status} (сид ждал ${target}), запчастей ${parts} из ${expectParts} — не трогаю`,
      );
    }
    return false;
  };

  try {
    // 1. «Новый»: только что заведён, машина стала «Сломана».
    const M_NEW = "Bremsen quietschen vorn rechts, Fahrer meldet längeren Bremsweg";
    if (await needed(M_NEW, "new")) {
      const stale = await create(needVan("Transit"), M_NEW, "breakdown");
      // Заведён 20 дней назад: в списке должна быть метка «Открыт N дн.» (с 14 дней). Дату
      // заведения функция ставит сама, сдвигаем её служебным клиентом.
      const { data: aged, error: agedError } = await supabase
        .from("repairs")
        .update({ recorded_at: new Date(Date.now() - 20 * 86_400_000).toISOString() })
        .eq("id", stale)
        .select("id");
      if (agedError) throw new Error(`workshop seed: ageing repair failed: ${agedError.message}`);
      if (!aged?.length) throw new Error("workshop seed: ageing repair updated no rows");
      created.push("new");
    }

    // 2. «В работе» + второй открытый ремонт на той же машине (Sprinter №1).
    const M_CLUTCH = "Kupplung rutscht bei Last";
    const M_FLAP = "Heckklappe schließt nicht richtig";
    const sprinter1 = needVan("Sprinter");
    if (await needed(M_CLUTCH, "in_progress", 4)) {
      const clutch = await create(sprinter1, M_CLUTCH, "breakdown");
      await stage(clutch, "in_progress");
      await stockPart(clutch, "KS-SPR-19", 3); // на складе пришло 2 → остаток −1
      await stockPart(clutch, "OIL-5W30", 7.5); // литры; цена — по партиям «сначала старые» (279)
      await stockPart(clutch, "DM-01", 1); // приход без цены → price_known = false
      await call<string>("repair_add_one_off_part", {
        p_repair: clutch,
        p_name: "Kupplungsausrücklager (Sonderbestellung)",
        p_quantity: 1,
        p_unit: "pcs",
        p_unit_price: 84.9,
        p_supplier: "Autoteile Krause",
      });
      created.push("in_progress");
    }
    if (await needed(M_FLAP, "new")) {
      await create(sprinter1, M_FLAP, "accident");
      created.push("second open on the same van");
    }

    // 3. «Завершён»: работа, гарантия на работу, пробег выше стартового, сбросы ТО.
    const M_SERVICE = "Ölwechsel und Inspektion nach Plan";
    if (await needed(M_SERVICE, "done", 2)) {
      const sprinter2 = needVan("Sprinter", 1);
      const service = await create(sprinter2, M_SERVICE, "breakdown");
      await stage(service, "in_progress");
      await stockPart(service, "OIL-5W30", 8);
      await stockPart(service, "OF-100", 1);
      await stage(
        service,
        "done",
        finishPayload({
          labor_cost: 185.5,
          is_external: true,
          service_name: "Werkstatt Berlin-Nord",
          invoice_number: "RE-2026-1044",
          under_warranty: false,
          work_warranty_until: addDaysIso(today, 365),
          finished_odometer: (await odometerOf(sprinter2)) + 120,
          reset_counter: true, // «Общее ТО» (vehicles.last_service_odometer)
          reset_item_ids: [oilChange.id as string],
          comment: "Ölwechsel mit Filter, Bremsflüssigkeit geprüft",
        }),
      );
      created.push("done");
    }

    // 4. «Отменён»: ремонт не понадобился, причина обязательна.
    const M_MIRROR = "Außenspiegel rechts wackelt";
    if (await needed(M_MIRROR, "cancelled")) {
      const mirror = await create(needVan("Crafter"), M_MIRROR, "breakdown");
      await call("repair_cancel", { p_repair: mirror, p_reason: "Kein Defekt: Halterung am Standort nachgezogen" });
      created.push("cancelled");
    }

    // 5. «Выполненная работа» задним числом: пробег ниже нынешнего — точка в журнал не идёт.
    const M_WIPER = "Scheibenwischer und Frostschutz erneuert";
    if (await needed(M_WIPER, "done", 2)) {
      const ducato = needVan("Ducato");
      await call<string>("repair_record_done", {
        p_vehicle: ducato,
        p_payload: recordedPayload({
          occurred_on: addDaysIso(today, -70),
          odometer: (await odometerOf(ducato)) - 4200,
          description: M_WIPER,
          labor_cost: 60,
          is_external: false,
          comment: "Nachträglich erfasst aus dem Werkstattbuch",
          parts: [
            { source: "stock", item_id: item("SW-65"), quantity: 2 },
            { source: "one_off", name: "Scheibenfrostschutz 5 l", quantity: 1, unit: "pcs", unit_price: 6.4, supplier: "Baumarkt Spandau" },
          ],
        }),
      });
      created.push("recorded work");
    }

    // 5a. «Сломана», а ремонт не заведён («Обзор» мастерской, блок «Сломаны, ремонт не
    //     заведён»): статус поставили в «Автопарке» вручную. Своя машина, а не одна из парка:
    //     остальные разобраны под ремонты, заправки и передачи, и чужой статус увёл бы их
    //     состояния. Без водителя, тура и заправок. Повторный запуск её не дублирует.
    const BROKEN_PLATE = "B-DEF 0042";
    const { data: brokenHave, error: brokenReadError } = await supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", headId)
      .eq("plate_number", BROKEN_PLATE)
      .limit(1);
    if (brokenReadError) throw new Error(`workshop seed: broken van read failed: ${brokenReadError.message}`);
    if (!brokenHave?.length) {
      const { error: brokenError } = await supabase.from("vehicles").insert({
        organization_id: headId,
        plate_number: BROKEN_PLATE,
        make: "Ford",
        model: "Transit",
        year: 2018,
        fuel_type: "diesel",
        vehicle_type: "van",
        status: "out_of_service",
      });
      if (brokenError) throw new Error(`workshop seed: broken van insert failed: ${brokenError.message}`);
      created.push("broken van without a repair");
    }

    // Пробег «задним числом»: ниже нынешнего и не ниже нуля — точка в журнал не идёт.
    const odometerBack = async (vehicleId: string, km: number) => Math.max(0, (await odometerOf(vehicleId)) - km);

    // 6. «По гарантии» + действующая гарантия на работу: обе отметки сразу в списке и в
    //    карточке, фильтр «на гарантии» не пуст. Работа не оплачивалась — 0 €.
    const M_WARRANTY = "Lichtmaschine getauscht (Garantiefall)";
    if (await needed(M_WARRANTY, "done")) {
      const crafter = needVan("Crafter");
      await call<string>("repair_record_done", {
        p_vehicle: crafter,
        p_payload: recordedPayload({
          occurred_on: addDaysIso(today, -20),
          odometer: await odometerBack(crafter, 900),
          description: M_WARRANTY,
          labor_cost: 0,
          is_external: true,
          service_name: "Volkswagen Zentrum Berlin",
          invoice_number: "GA-2026-0312",
          under_warranty: true,
          work_warranty_until: addDaysIso(today, 345),
          comment: "Herstellergarantie, keine Kosten",
        }),
      });
      created.push("under warranty + valid work warranty");
    }

    // 7. Гарантия на работу ИСТЕКЛА: работа больше года назад, гарантия была на год.
    //    Экран обязан сказать «истекла», а не «на гарантии до …»; в фильтр она не попадает.
    const M_EXPIRED = "Stoßdämpfer hinten erneuert";
    if (await needed(M_EXPIRED, "done")) {
      const ducato = needVan("Ducato");
      await call<string>("repair_record_done", {
        p_vehicle: ducato,
        p_payload: recordedPayload({
          occurred_on: addDaysIso(today, -400),
          odometer: await odometerBack(ducato, 24000),
          description: M_EXPIRED,
          labor_cost: 320,
          is_external: true,
          service_name: "Werkstatt Berlin-Nord",
          invoice_number: "RE-2025-0871",
          under_warranty: false,
          work_warranty_until: addDaysIso(today, -35),
          comment: "Nachträglich erfasst, Gewährleistung abgelaufen",
        }),
      });
      created.push("work warranty expired");
    }

    // 7б. Гарантия на работу ИСТЕКАЕТ В БЛИЖАЙШИЕ 30 ДНЕЙ: работа почти год назад, гарантия на
    //     год — осталось 25 дней. Только такая запись даёт напоминание «гарантия на работу до …»
    //     в колокольчике (окно — 30 дней вперёд); действующая на год и истёкшая его не дают.
    const M_ENDING = "Auspuffanlage hinten ersetzt";
    if (await needed(M_ENDING, "done")) {
      const ducato = needVan("Ducato");
      await call<string>("repair_record_done", {
        p_vehicle: ducato,
        p_payload: recordedPayload({
          occurred_on: addDaysIso(today, -340),
          odometer: await odometerBack(ducato, 21000),
          description: M_ENDING,
          labor_cost: 410,
          is_external: true,
          service_name: "Werkstatt Berlin-Nord",
          invoice_number: "RE-2025-1190",
          under_warranty: false,
          work_warranty_until: addDaysIso(today, 25),
          comment: "Nachträglich erfasst, Gewährleistung läuft bald ab",
        }),
      });
      created.push("work warranty ending within 30 days");
    }

    // 8. Машина второй локации (Depot Süd): ремонт лежит на организации машины, а виден
    //    всей фирме. Пробег равен текущему — точка в журнал не идёт, статус не меняется.
    const M_DEPOT = "Winterreifen montiert und ausgewuchtet";
    if (await needed(M_DEPOT, "done")) {
      const { data: depot } = await supabase
        .from("organizations")
        .select("id")
        .eq("parent_id", headId)
        .eq("name", "Depot Süd")
        .maybeSingle();
      const { data: depotVans, error: depotErr } = depot
        ? await supabase
            .from("vehicles")
            .select("id")
            .eq("organization_id", depot.id as string)
            .eq("is_archived", false)
            .order("fleet_number")
            .limit(1)
        : { data: [], error: null };
      if (depotErr) throw depotErr;
      const depotVan = depotVans?.[0]?.id as string | undefined;
      if (!depotVan) {
        console.log("Workshop repairs: no vehicle in «Depot Süd» — second-location repair skipped");
      } else {
        await call<string>("repair_record_done", {
          p_vehicle: depotVan,
          p_payload: recordedPayload({
            occurred_on: addDaysIso(today, -9),
            odometer: await odometerOf(depotVan),
            description: M_DEPOT,
            labor_cost: 80,
            is_external: false,
            comment: "Depot Süd, eigene Werkstatt",
            parts: [
              { source: "one_off", name: "Auswuchtgewichte Satz", quantity: 1, unit: "set", unit_price: 9.8, supplier: "Reifen Huber" },
            ],
          }),
        });
        created.push("second location (Depot Süd)");
      }
    }
  } finally {
    await master.client.auth.signOut();
    // Сводка печатается и при сбое: что успело лечь до исключения.
    console.log(`Workshop repairs: created [${created.join(", ") || "nothing"}]`);
    for (const line of interrupted) console.error(`Workshop repairs WARNING: ${line}`);
  }
}

async function main() {
  let orgId: string;
  const { data: existingOrg } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", "KEP Pilot")
    .maybeSingle();

  if (existingOrg) {
    orgId = existingOrg.id;
    console.log("Organization exists:", orgId);
  } else {
    const { data, error } = await supabase
      .from("organizations")
      .insert({ name: "KEP Pilot", vehicle_limit: 60, carrier: "GLS", federal_state: "BE" })
      .select("id")
      .single();
    if (error) throw error;
    orgId = data.id;
    console.log("Created organization:", orgId);
  }

  // Вторая организация «Demo Nord» — БЕЗ членства сид-админа: нужна для проверки
  // режима наблюдателя в /platform (хост видит чужую компанию, не входя в неё).
  const { data: existingNord } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", "Demo Nord")
    .maybeSingle();
  let nordId: string;
  if (existingNord) {
    nordId = existingNord.id;
    console.log("Organization exists:", existingNord.id, "(Demo Nord)");
  } else {
    const { data: nord, error: nordError } = await supabase
      .from("organizations")
      // support_access_enabled с миграции 082 и так true по умолчанию; оставляем
      // явно, чтобы сид не зависел от дефолта схемы.
      .insert({ name: "Demo Nord", vehicle_limit: 10, support_access_enabled: true, carrier: "DPD" })
      .select("id")
      .single();
    if (nordError) throw nordError;
    nordId = nord.id;
    console.log("Created organization:", nord.id, "(Demo Nord)");
  }

  // Подписки (миграция 072): KEP Pilot — активная, Demo Nord — триал (проверить оба
  // баннера). Insert терпимый: до применения миграции просто пропускаем (без падения seed).
  {
    const now = new Date();
    const plus = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
    // Отдельные upsert'ы, не батч: батч с разными наборами ключей шлёт явные NULL
    // в опущенные колонки и обходит дефолты (ловушка supabase-js).
    const { error: e1 } = await supabase.from("subscriptions").upsert(
      {
        organization_id: orgId,
        status: "active",
        billing_cycle: "monthly",
        current_period_start: now.toISOString(),
        current_period_end: plus(30),
      },
      { onConflict: "organization_id" },
    );
    const { error: e2 } = await supabase.from("subscriptions").upsert(
      { organization_id: nordId, status: "trialing", trial_ends_at: plus(30) },
      { onConflict: "organization_id" },
    );

  // Замеры парка (142/213) за прошлый и текущий месяц для KEP Pilot — без них
  // локально не видно ни «Счёт за прошлый месяц», ни дня пика, ни исключения.
  // Первые пять дней прошлого месяца — пробный период (не в счёт), 10-е —
  // ошибочный импорт (120 машин), исключённый платформой. Demo Nord замеров не
  // получает: у неё пустое состояние «ещё не измерено» (урок «голого» сида).
  {
    const { count } = await supabase
      .from("organization_vehicle_days")
      .select("day", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!count) {
      const today = new Date();
      const prevStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      const rows: { organization_id: string; day: string; live_count: number; recent_archived_count: number; counted: number; billable: boolean }[] = [];
      for (let d = new Date(prevStart); d < new Date(today.getTime() - 86_400_000); d.setUTCDate(d.getUTCDate() + 1)) {
        const dom = d.getUTCDate();
        const counted = dom === 10 && d.getUTCMonth() === prevStart.getUTCMonth() ? 120 : 30 + (dom % 7);
        rows.push({
          organization_id: orgId,
          day: d.toISOString().slice(0, 10),
          live_count: counted,
          recent_archived_count: 0,
          counted,
          billable: !(d.getUTCMonth() === prevStart.getUTCMonth() && dom <= 5),
        });
      }
      const { error } = await supabase.from("organization_vehicle_days").insert(rows);
      if (error) console.log("vehicle days skipped:", error.message);
      else {
        const { data: admin } = await supabase.from("organization_members").select("user_id").eq("organization_id", orgId).eq("is_owner", true).limit(1).maybeSingle();
        const tenth = new Date(Date.UTC(prevStart.getUTCFullYear(), prevStart.getUTCMonth(), 10)).toISOString().slice(0, 10);
        const { error: evErr } = await supabase.from("organization_vehicle_day_events").insert({
          organization_id: orgId,
          day: tenth,
          action: "exclude",
          reason: "Doppelter Import, am Folgetag zurückgerollt",
          actor_id: (admin?.user_id as string | undefined) ?? orgId,
        });
        if (evErr) console.log("vehicle day event skipped:", evErr.message);
        console.log("Inserted", rows.length, "vehicle days (prev + current month)");
      }
    }
  }

  // Demo Nord: KEPgeo включён платформой, но первый обмен упал (ключа нет) —
  // «нулевое» состояние карты, которое богатый сид KEP Pilot прячет (урок
  // 11.09 «Договор…», находка прогона 25.09). Синк локально честно падает так же.
  await supabase.from("organizations").update({ kepgeo_enabled: true }).eq("id", nordId);
  {
    const { error } = await supabase.from("telematics_connections").upsert(
      {
        organization_id: nordId,
        provider: "kepgeo",
        enabled: true,
        config: { baseUrl: "https://geo-api.kepwise.de" },
        positions_status: "error",
        positions_error_at: new Date().toISOString(),
        positions_message: "KEPgeo: kein Schlüssel",
      },
      { onConflict: "organization_id" },
    );
    if (error) throw new Error(`Demo Nord telematics connection failed: ${error.message}`);
  }
    const subErr = e1 ?? e2;
    if (subErr) console.log("subscriptions skipped (migration 072 not applied?):", subErr.message);
    else console.log("Seeded subscriptions: KEP Pilot=active, Demo Nord=trialing");

    // Демо-история списаний для KEP Pilot (миграция 073).
    const { error: chErr } = await supabase.from("subscription_charges").insert([
      { organization_id: orgId, amount_cents: 122900, status: "paid", method: "manual", charged_at: plus(-60), note: "Mai" },
      { organization_id: orgId, amount_cents: 122900, status: "paid", method: "manual", charged_at: plus(-30), note: "Juni" },
    ]);
    if (chErr) console.log("charges skipped (migration 073 not applied?):", chErr.message);
    else console.log("Seeded 2 charges for KEP Pilot");
  }

  // Демо-расход ИИ за текущий месяц — чтобы AI-панель в /platform и виджет
  // в Настройках рендерились с ненулевыми данными в dev.
  await supabase.from("ai_usage").upsert(
    {
      organization_id: orgId,
      period_month: `${new Date().toISOString().slice(0, 7)}-01`,
      conversation_count: 37,
      input_tokens: 84_000,
      output_tokens: 21_500,
    },
    { onConflict: "organization_id,period_month" },
  );

  // ——— Вход в ПУСТУЮ организацию.
  //
  // Demo Nord — ноль машин, ноль сотрудников, ничего. Без своего пользователя в
  // неё нельзя войти, а значит обходу (npm run qa:routes) негде проверить
  // экраны «когда ещё ничего нет». Именно на них ломаются пустые списки.
  {
    const emptyId = await ensureUser("empty@kepwise.local", "kepwise-demo", "Leerer Betrieb");
    await supabase.from("profiles").upsert({ id: emptyId, full_name: "Leerer Betrieb", locale: "de" });
    await supabase.from("organization_members").upsert(
      { organization_id: nordId, user_id: emptyId, is_owner: true, module_access: {}, is_active: true },
      { onConflict: "organization_id,user_id" },
    );
    // Пустое состояние QR-наклеек (235) у человека БЕЗ права правки: в Demo Nord нет
    // ни одного принтера фирмы, а «Инвентарь» только на просмотр — на /inventory/labels
    // видно «Принтеров пока нет» без кнопки «Добавить». Под владельцем это не увидеть.
    const invNordId = await ensureUser("inv-nord@kepwise.local", "kepwise-demo", "Nora Nord");
    await supabase.from("profiles").upsert({ id: invNordId, full_name: "Nora Nord", locale: "de" });
    await supabase.from("organization_members").upsert(
      { organization_id: nordId, user_id: invNordId, is_owner: false, module_access: { inventory: "view" }, is_active: true },
      { onConflict: "organization_id,user_id" },
    );
  }

  const userIdByEmail = new Map<string, string>();
  for (const user of USERS) {
    const userId = await ensureUser(user.email, user.password, user.name);
    userIdByEmail.set(user.email, userId);
    await supabase.from("profiles").upsert({
      id: userId,
      full_name: user.name,
      locale: "de",
      // Согласие на ИИ (272): дано только eval@ (прогоны ассистента и обход маршрутов
      // идут без диалога); остальным — нет, чтобы QA видел диалог первой ИИ-функции.
      ai_consent_at: user.email === "eval@kepwise.local" ? new Date().toISOString() : null,
      ai_consent_revoked_at: null,
    });

    await supabase.from("organization_members").upsert(
      {
        organization_id: orgId,
        user_id: userId,
        is_owner: user.isOwner,
        module_access: user.modules, // владелец обходит проверки — пустой объект ок
        is_active: true,
      },
      { onConflict: "organization_id,user_id" },
    );

    // Платформенный (системный) админ — для локального теста (на проде выдаётся вручную).
    if (user.email === "admin@kepwise.local") {
      await supabase.from("platform_admins").upsert({ user_id: userId }, { onConflict: "user_id" });
    }
    console.log("User ready:", user.email);
  }

  const { count: employeeCount } = await supabase
    .from("employees")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!employeeCount) {
    // Кадровые номера — синтетические, но формально валидные: IBAN проходит mod-97,
    // иначе демо спотыкается о собственную проверку в форме.
    const IBANS = [
      "DE84370400445320130000",
      "DE89370400445320130007",
      "DE94370400445320130014",
      "DE02370400445320130021",
      "DE07370400445320130028",
      "DE12370400445320130035",
      "DE17370400445320130042",
      "DE22370400445320130049",
    ];
    const KRANKENKASSEN = [
      "AOK Bayern",
      "Techniker Krankenkasse",
      "Barmer",
      "DAK-Gesundheit",
      "IKK classic",
      "Knappschaft",
    ];
    const employees = DRIVER_NAMES.map((name, i) => ({
      organization_id: orgId,
      full_name: name,
      employee_code: `D${String(i + 1).padStart(2, "0")}`,
      // Должность, а не флаг: is_driver производный, его ставит триггер (086).
      job_role: "driver",
      tax_id: String(12_345_678_901 + i * 137),
      social_security_number: `${String(12 + (i % 8)).padStart(2, "0")}${String(190555 + i).padStart(6, "0")}${name.trim().slice(-1).toUpperCase().replace(/[^A-Z]/, "M")}${String(100 + i).slice(0, 3)}`,
      health_insurance: KRANKENKASSEN[i % KRANKENKASSEN.length],
      iban: IBANS[i % IBANS.length],
      // Права: у всех B, у каждого третьего C1 (до 7,5 т), у каждого шестого
      // ещё и прицеп. Иначе фильтр «кого можно посадить за фургон» после сида
      // не на чем показать.
      licence_categories:
        i % 6 === 0 ? ["B", "C1", "C1E"] : i % 3 === 0 ? ["B", "C1"] : ["B"],
      licence_country: ["DE", "RO", "TR", "PL"][i % 4],
      // Число детей: у части не указано (null) — это отдельное состояние,
      // и его тоже надо видеть в карточке.
      children_count: i % 4 === 3 ? null : i % 3,
      // Отпуск: 24 дня — типовой договор, 30 — у двоих «стажистов».
      vacation_days_per_year: i % 7 === 0 ? 30 : 24,
      // Одному отключаем пропорцию за год приёма: галочку тоже надо видеть.
      vacation_prorated: i !== 2,
    }));
    const office = OFFICE_STAFF.map((person, i) => ({
      organization_id: orgId,
      full_name: person.name,
      employee_code: `B${String(i + 1).padStart(2, "0")}`,
      job_role: person.role,
      health_insurance: KRANKENKASSEN[i % KRANKENKASSEN.length],
      vacation_days_per_year: 28,
      vacation_prorated: true,
    }));
    // Двумя вставками, а не одной: PostgREST в пакете строит ОДИН INSERT по
    // объединению ключей и подставляет NULL там, где ключа в строке нет, —
    // значение по умолчанию из схемы не применяется. Офисный штат без
    // кадровых номеров в общем пакете ронял вставку по not null tax_id.
    for (const [what, rows] of [["drivers", employees], ["office", office]] as const) {
      const { error: empErr } = await supabase.from("employees").insert(rows);
      // Ошибку проверяем: без этого сид рапортует «Inserted N», а в базе пусто.
      if (empErr) throw new Error(`employees insert failed (${what}): ${empErr.message}`);
    }
    console.log("Inserted", employees.length + office.length, "employees");
  }

  // ——— Депо (127): «Depot Süd» — вторая площадка KEP Pilot.
  //
  // Владелец и админы компании попадают туда сами (как делает create_depot),
  // eval — в обоих депо (переключатель), petru — только в головной: на нём
  // проверяется «про второе депо не знает». Пара машин и людей — чтобы счётчики
  // в списке депо и переключение показывали разные данные.
  {
    const { data: existingDepot } = await supabase
      .from("organizations")
      .select("id")
      .eq("parent_id", orgId)
      .eq("name", "Depot Süd")
      .maybeSingle();
    let depotId = existingDepot?.id as string | undefined;
    if (!depotId) {
      const { data: dep, error: depErr } = await supabase
        .from("organizations")
        .insert({ name: "Depot Süd", parent_id: orgId, timezone: "Europe/Berlin", vehicle_limit: 60, carrier: "GLS", federal_state: "BY" })
        .select("id")
        .single();
      if (depErr) throw depErr;
      depotId = dep.id as string;
      const { data: heads } = await supabase
        .from("organization_members")
        .select("user_id, module_access, is_owner, is_active, ai_model")
        .eq("organization_id", orgId);
      const evalId = userIdByEmail.get("eval@kepwise.local");
      const rows = (heads ?? [])
        .filter((m) => m.is_owner || (m.module_access as { admin?: string })?.admin === "edit" || m.user_id === evalId)
        .map((m) => ({ ...m, organization_id: depotId }));
      const { error: memErr } = await supabase
        .from("organization_members")
        .upsert(rows, { onConflict: "organization_id,user_id" });
      if (memErr) throw memErr;
      const { error: vErr } = await supabase.from("vehicles").insert(
        [1, 2, 3].map((n) => ({
          organization_id: depotId,
          fleet_number: `S-${String(n).padStart(2, "0")}`,
          plate_number: `M-KEP ${2000 + n}`,
          vehicle_type: "van",
          make: "Ford",
          model: "Transit",
          year: 2021 + n,
          fuel_type: "diesel",
          current_odometer: 40000 + n * 3000,
          last_service_odometer: 30000 + n * 3000,
          service_interval_km: 15000,
          status: "at_base",
        })),
      );
      if (vErr) throw vErr;
      const { error: eErr } = await supabase.from("employees").insert(
        ["Sami Öztürk", "Luca Bianchi", "Ana Petrescu", "Jonas Weber"].map((name, i) => ({
          organization_id: depotId,
          full_name: name,
          employee_code: `S-D${String(i + 1).padStart(2, "0")}`,
          job_role: "driver",
          vacation_days_per_year: 24,
          vacation_prorated: true,
        })),
      );
      if (eErr) throw eErr;
      console.log("Created depot «Depot Süd» with 3 vehicles and 4 employees");
    }
  }

  // ——— Marktzugang (Postgesetz §§ 4–6): категории занятости, профиль,
  // регистрация в Anbieterverzeichnis BNetzA, Nachweise, Nachunternehmer ———
  {
    const today = new Date();
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000);

    const { data: seededEmployees } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .order("full_name");
    const list = seededEmployees ?? [];
    // Разнообразие категорий: большинство — Vollzeit, пара Teilzeit, один Minijob,
    // один GF ausführend, один неучтённый (unknown) — для демонстрации
    // unknownEmployees в индексе готовности.
    for (let i = 0; i < list.length; i++) {
      const employment_type =
        i === 0
          ? "managing_director"
          : i <= 2
            ? "part_time"
            : i === 3
              ? "mini_job"
              : i === 4
                ? "unknown"
                : "full_time";
      // Двоим ставим годовщину ровно на сегодня — иначе праздничную плашку и
      // закрепление в первой строке после сида увидеть негде. Годовщины
      // отмечаются каждый год, поэтому берём некруглые 3 и 7 лет.
      const yearsAgo = (n: number) => {
        const d = new Date();
        d.setFullYear(d.getFullYear() - n);
        return d.toISOString().slice(0, 10);
      };
      const employedSince =
        i === 0 ? yearsAgo(3) : i === 1 ? yearsAgo(7) : i % 2 === 0 ? "2024-03-01" : "2025-02-01";
      // Стажировка как две даты (12.09): один стажёр без контракта (метка в
      // списке, отпуск «начисляется с контракта»), один контрактник после
      // практики. Иначе окно «через год» проверяется только руками.
      const daysAgo = (n: number) => {
        const d = new Date();
        d.setDate(d.getDate() - n);
        return d.toISOString().slice(0, 10);
      };
      const internship = i === 5 ? daysAgo(9) : i === 6 ? daysAgo(120) : null;
      await supabase
        .from("employees")
        .update({
          employment_type,
          employed_since: i === 5 ? null : employedSince,
          internship_started_on: internship,
        })
        .eq("id", list[i].id);
    }

    // Регистрация: заявление подано, статус ещё "vorläufig" — до внесения в
    // реестр. bnetza_provisional_until специально не в ближайшие 90 дней здесь
    // (см. напоминания в /reminders — окно считается от реальной сегодняшней
    // даты, не от даты прогона сида).
    await supabase.from("ma_company_profiles").upsert(
      {
        organization_id: orgId,
        legal_form: "GmbH",
        legal_form_code: "gmbh",
        hr_registered: true,
        hr_number: "HRB 12345",
        hr_court: "Amtsgericht Dortmund",
        street: "Musterstraße 12",
        postal_code: "44135",
        city: "Dortmund",
        homepage: "www.beispiel-kurier.de",
        // «Firma» в Personalfragebogen (215) берётся отсюда: без названия анкета
        // печатает пустую графу, а блок карточки пишет «Firmenname fehlt».
        legal_name: "Beispiel Kurier GmbH",
        branches: [],
        clients: ["GLS"],
        contact_name: "Mustermann, Max",
        contact_function: "Geschäftsführer",
        contact_phone: "+49 175 000 00 00",
        contact_email: "info@beispiel-kurier.de",
        betriebsnummer: "12345678",
        ihk_ident: "445140",
        bg_number: "2264 8001 9631 001",
        has_employees: "yes",
        bnetza_route: "documents",
        elster_ready: true,
        bnetza_status: "provisional",
        bnetza_applied_on: iso(daysAgo(200)),
        bnetza_stammnummer: "812345",
        bnetza_provisional_until: null,
      },
      { onConflict: "organization_id" },
    );
    // Площадка = локация (210): община для справки Gemeindesteueramt.
    await supabase.from("organizations").update({ gemeinde: "Dortmund", site_street: "Musterstraße 12", site_postal_code: "44135", site_city: "Dortmund" }).eq("id", orgId);

    // Nachunternehmer (§ 6 gilt sinngemäß für Subunternehmer): без onConflict
    // на insert — проверяем по имени, чтобы повторный прогон seed не плодил
    // дубликаты (по образцу organizations выше).
    const { data: existingSub } = await supabase
      .from("ma_subcontractors")
      .select("id")
      .eq("organization_id", orgId)
      .eq("name", "Flink Kurier UG")
      .maybeSingle();

    if (!existingSub) {
      const { error: subError } = await supabase
        .from("ma_subcontractors")
        .insert({ organization_id: orgId, name: "Flink Kurier UG", address: "Hansastr. 8, 44137 Dortmund", drivers_count: 4 });
      if (subError) throw subError;
    }

    // Реестр v2 (207–210): документы компании с экземплярами — чтобы трекеры
    // BNetzA / PQ-KEP / GLS показывали все состояния разом: действует, истекает,
    // истекла, ждёт подтверждения (старая Anzeige § 36, как в пакете BRO),
    // справки касс по кассам (одна свежая не закрывает остальные), отметка
    // «не относится» на пункт GLS. Повторный прогон — по наличию любой записи.
    const { data: existingDocs } = await supabase
      .from("ma_documents")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!existingDocs?.length) {
      const { data: gf } = await supabase
        .from("ma_directors")
        .insert({ organization_id: orgId, full_name: "Max Mustermann", since: "2019-03-01", fz_ordered_on: iso(daysAgo(180)) })
        .select("id")
        .single();
      await supabase.from("ma_registration_events").insert([
        { organization_id: orgId, status: "submitted", happened_on: iso(daysAgo(200)), stammnummer: "", note: "seed" },
        { organization_id: orgId, status: "provisional", happened_on: iso(daysAgo(180)), stammnummer: "812345", note: "seed" },
      ]);
      // Колонки — у каждой строки явно: PostgREST строит колонки пачки по
      // объединению ключей и подставил бы NULL вместо умолчаний.
      const row = (doc_type: string, days: number | null, over: Record<string, unknown> = {}) => ({
        organization_id: orgId, doc_type, label: "", issued_on: days === null ? null : iso(daysAgo(days)), valid_until: null,
        note: "", issuer_name: "", instance_key: null, status: "ok", confirmed_at: new Date().toISOString(), legacy_doc_type: null, restricted: false, ...over,
      });
      const { error: docsError } = await supabase.from("ma_documents").insert([
        row("BNETZA_AV", 180, { issuer_name: "Bundesnetzagentur" }),
        row("BNETZA_36_OLD", 900, { status: "needs_confirmation", confirmed_at: null, issuer_name: "Bundesnetzagentur" }),
        row("PQ_CERT", 340, { issuer_name: "Zertifizierung Bau GmbH" }),
        row("HRA", 100),
        row("GEWERBE", 900),
        row("IHK", 355), // истекает через ~10 дней
        row("EIGENERKL_PQ", 60),
        row("STEUER_FA", 40, { issuer_name: "Finanzamt Dortmund-Ost" }),
        row("STEUER_GEMEINDE", 400, { instance_key: "Dortmund" }), // истекла
        row("UBB_BG_QUAL", 70, { valid_until: iso(daysAgo(-110)), issuer_name: "BG Verkehr" }),
        row("GZR", 60),
        row("SCHULDNER", 20),
        row("UB_KK", 30, { instance_key: "TK" }),
        row("UB_KK", 80, { instance_key: "BARMER" }), // истекает (3 месяца)
        row("UB_KK", 120, { instance_key: "DAK" }), // истекла
        row("UB_KK", 40, { instance_key: null, label: "AOK", status: "needs_confirmation", confirmed_at: null }),
        row("BRIEFBOGEN", 400),
        row("BONITAET", 400), // истекла
        row("FZ_FRACHTFUEHRER", 80, { instance_key: gf?.id ?? null, restricted: true }),
        row("BETRIEBSHAFTPFLICHT", 200, { valid_until: iso(daysAgo(-25)) }),
        row("OTHER", 10, { legacy_doc_type: "arbeitsschutz_koordinator", note: "M. Ionescu / A. Stan" }),
      ]);
      if (docsError) throw docsError;
      const { error: markError } = await supabase
        .from("ma_item_marks")
        .insert({ organization_id: orgId, list_code: "AUFTRAGGEBER", doc_type: "VORSTEUER", reason: "Kleinunternehmer (Demo)" });
      if (markError) throw markError;
      console.log("Seeded Marktzugang v2: 21 documents, 1 director, 1 mark");
    }

    // § 2a SchwarzArbG: журнал уведомлений — демо-покрытие ~80% водителей
    // (все, кроме последних трёх по алфавиту из `list`), чтобы /marktzugang и
    // отчёт показывали частичное покрытие, а не 0/15 или 15/15. file_path
    // остаётся null (без реального HTML-снапшота в бакете documents в сиде) —
    // карточка сотрудника это переживает: ссылка на файл просто не рендерится
    // (см. ausweis-notice-section.tsx, `{n.url && (...)}`).
    // Проверка по наличию любой записи организации — повторный прогон seed
    // не плодит дубликаты (по образцу ma_documents/subId выше).
    const { data: existingNotices } = await supabase
      .from("employee_ausweis_notices")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!existingNotices?.length) {
      const notifiedCount = Math.max(0, list.length - 3);
      const notices = list.slice(0, notifiedCount).map((emp) => ({
        organization_id: orgId,
        employee_id: emp.id,
        notified_on: iso(daysAgo(30)),
        notified_by: null,
        file_path: null,
      }));
      if (notices.length) {
        const { error: noticesError } = await supabase.from("employee_ausweis_notices").insert(notices);
        if (noticesError) throw noticesError;
        console.log("Seeded", notices.length, "ausweis notices");
      }
    }

    console.log("Seeded Marktzugang data");
  }

  // Personnel: contract documents + partial onboarding + one sick leave.
  const { count: docCount } = await supabase
    .from("employee_documents")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!docCount) {
    const { data: allEmployees } = await supabase
      .from("employees")
      .select("id")
      .eq("organization_id", orgId)
      .order("employee_code");

    if (allEmployees?.length) {
      const today = new Date();
      const plusDays = (n: number) =>
        new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

      // Договор у каждого; у каждого четвёртого — срочный, один истекает через
      // месяц, чтобы статус «истекает» было где увидеть.
      const docs = allEmployees.map((e, i) => ({
        organization_id: orgId,
        employee_id: e.id,
        doc_type: "contract" as const,
        issued_on: plusDays(-400 - i * 7),
        expires_on: i % 4 === 0 ? plusDays(i === 0 ? 30 : 200) : null,
      }));
      const { error: docError } = await supabase
        .from("employee_documents")
        .insert(docs);
      if (docError) throw docError;

      // First three drivers: partial onboarding (5 of the 19 standard items done, 172).
      // employment_type для всех сотрудников уже задан блоком Marktzugang выше —
      // здесь его не трогаем, чтобы не затирать разнообразие категорий.
      for (const e of allEmployees.slice(0, 3)) {
        const { error: updateError } = await supabase
          .from("employees")
          .update({
            onboarding: {
              contract: plusDays(-20),
              id: plusDays(-20),
              clothing: plusDays(-15),
              scanner: plusDays(-15),
              card: plusDays(-10),
            },
          })
          .eq("id", e.id);
        if (updateError) throw updateError;
      }

      // Ограничение колонки по должностям (171): операционный список — только водителям.
      // Без этой строки все прогоны и ревьюеры видели бы единственное состояние «положено
      // всем», и случай «у бухгалтера колонки нет» в проверках не появлялся бы никогда.
      const { error: groupRolesError } = await supabase.from("onboarding_group_roles").upsert(
        { organization_id: orgId, item_group: "office", roles: ["driver"] },
        { onConflict: "organization_id,item_group" },
      );
      if (groupRolesError) throw groupRolesError;

      // One closed sick leave on the first employee.
      const { error: sickError } = await supabase.from("sick_leaves").insert({
        organization_id: orgId,
        employee_id: allEmployees[0].id,
        starts_on: plusDays(-10),
        ends_on: plusDays(-7),
        note: "",
      });
      if (sickError) throw sickError;

      // Больничный без скана (186), четвёртый день и дальше: жёлтое «Krankenschein
      // fehlt» в карточке и строка в ленте ответственного за кадры. ЗАКРЫТЫЙ и
      // раньше позавчера — открытый больничный ниже (Tourenplanung, с
      // позавчера) остаётся единственным: блок штрафов ищет Stammfahrer по
      // первому открытому больничному, и второй открытый увёл бы его к другому
      // человеку. Тот, «с позавчера», и показывает серое «ждём скан»; первая
      // запись выше (−10…−7 дней, заведена сегодня задним числом) — третье
      // состояние: история, скан не ждём.
      if (allEmployees.length > 1) {
        const { error: overdueSickError } = await supabase.from("sick_leaves").insert({
          organization_id: orgId,
          employee_id: allEmployees[1].id,
          starts_on: plusDays(-6),
          ends_on: plusDays(-3),
          note: "",
        });
        if (overdueSickError) throw overdueSickError;
      }

      console.log("Inserted personnel docs, onboarding and sick leaves (history + one without Krankenschein)");
    }
  }

  const { data: employeeRows } = await supabase
    .from("employees")
    .select("id")
    .eq("organization_id", orgId)
    .limit(15);

  const { count: vehicleCount } = await supabase
    .from("vehicles")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!vehicleCount) {
    const vehicles = Array.from({ length: 35 }, (_, i) => {
      const num = i + 1;
      const odometer = 80000 + num * 1200;
      const lastService = odometer - (num % 5) * 3500;
      // Один сотрудник = одно активное авто (см. миграцию 025): закрепляем водителя
      // только за первыми N авто (по числу сотрудников), остальные — без водителя.
      const employee = i < (employeeRows?.length ?? 0) ? employeeRows?.[i] : null;
      const isElectric = i % 6 === 0;
      const ev = ELECTRIC[i % ELECTRIC.length];
      return {
        organization_id: orgId,
        fleet_number: `B-${String(num).padStart(2, "0")}`,
        plate_number: `B-KEP ${1000 + num}`,
        vehicle_type: num % 7 === 0 ? "truck_small" : "van",
        make: isElectric ? ev.make : MAKES[i % MAKES.length],
        model: isElectric ? ev.model : MODELS[i % MODELS.length],
        year: 2019 + (i % 5),
        fuel_type: isElectric ? "electric" : "diesel",
        current_odometer: odometer,
        last_service_odometer: lastService,
        service_interval_km: 15000,
        status: i % 4 === 0 ? "active" : "at_base",
        avg_fuel_consumption: isElectric ? null : 9.5 + (i % 3) * 0.4,
        assigned_employee_id: employee?.id ?? null,
        client_tour_number: `T${(i % 10) + 1}`,
        postal_code: `${10115 + (i % 20) * 111}`,
        geo_zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
        has_scanner: true,
        has_fire_extinguisher: i % 3 !== 0,
        has_cargo_net: true,
        has_blaue_mappe: i % 5 !== 0,
        has_warning_triangle: true,
        has_first_aid_kit: i % 7 !== 0,
        has_hand_truck: i % 2 === 0,
        has_safety_shoes: i % 4 !== 0,
        has_safety_vest: true,
      };
    });

    const { data: insertedVehicles, error } = await supabase
      .from("vehicles")
      .insert(vehicles)
      .select("id, assigned_employee_id");
    if (error) throw error;
    console.log("Inserted 35 vehicles");

    // История закреплений (150): каждая машина с водителем получает открытую
    // строку vehicle_assignments — сервисным ключом, мимо стража сессии, чтобы
    // assigned_at был реальным «90 дней назад», а не моментом сида. Без этого
    // раздел «Водители» в досье печатал бы водителя без единой строки истории.
    const adminId = userIdByEmail.get("admin@kepwise.local")!;
    const withDriver = (insertedVehicles ?? []).filter((v) => v.assigned_employee_id);
    if (withDriver.length) {
      const assignedAt = new Date(Date.now() - 90 * 86_400_000).toISOString();
      const { error: histErr } = await supabase.from("vehicle_assignments").insert(
        withDriver.map((v) => ({
          organization_id: orgId,
          vehicle_id: v.id,
          employee_id: v.assigned_employee_id as string,
          assigned_at: assignedAt,
          assigned_by: adminId,
          comment: "",
          start_known: true,
        })),
      );
      if (histErr) throw histErr;

      // Первой машине с водителем — вторая, ЗАКРЫТАЯ строка другого водителя
      // раньше по времени: раздел «Водители» должен показать смену, а не
      // только того, кто закреплён сейчас. Прежний водитель — обязательно
      // job_role='driver' (не офисный сотрудник, который мог попасть в первые
      // 15 employeeRows — он машину никогда не водил).
      const first = withDriver[0];
      const { data: driverEmployees } = await supabase
        .from("employees")
        .select("id")
        .eq("organization_id", orgId)
        .eq("job_role", "driver")
        .limit(20);
      const priorDriver = driverEmployees?.find((e) => e.id !== first.assigned_employee_id);
      if (priorDriver) {
        const { error: priorErr } = await supabase.from("vehicle_assignments").insert({
          organization_id: orgId,
          vehicle_id: first.id,
          employee_id: priorDriver.id,
          assigned_at: new Date(Date.now() - 200 * 86_400_000).toISOString(),
          released_at: new Date(Date.now() - 91 * 86_400_000).toISOString(),
          assigned_by: adminId,
          comment: "",
          start_known: true,
        });
        if (priorErr) throw priorErr;
      }
      console.log("Seeded vehicle_assignments history for", withDriver.length, "vehicles");
    }
  }

  // ——— Страховки фирмы ———
  // Без них раздел «Страховки» после сида пуст, и увидеть ни группировку по
  // областям, ни историю взносов, ни предупреждение о нехватке покрытия негде.
  {
    const { count } = await supabase
      .from("insurance_policies")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!count) {
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const yearsAgo = (n: number) => {
        const d = new Date();
        d.setFullYear(d.getFullYear() - n);
        return iso(d);
      };
      const inDays = (n: number) => iso(new Date(Date.now() + n * 86_400_000));

      const { data: created, error: polErr } = await supabase
        .from("insurance_policies")
        .insert([
          {
            organization_id: orgId,
            scope: "company",
            kind: "verkehrshaftung",
            insurer: "KRAVAG-LOGISTIC",
            policy_number: "VH-4711",
            broker: "Oeconomia Versicherungsmakler",
            broker_contact: "+49 30 1234567",
            // Законный минимум 600 000 €, а заказчик требует миллион — в списке
            // это подсветится предупреждением о нехватке покрытия.
            coverage_amount: 600000,
            required_coverage: 1000000,
            deductible: 2500,
            starts_on: yearsAgo(2),
            expires_on: inDays(280),
            main_due_on: inDays(281),
            notice_months: 3,
            note: "Auftraggeber verlangt 1 Mio — Deckung anheben",
          },
          {
            organization_id: orgId,
            scope: "company",
            kind: "betriebshaftpflicht",
            insurer: "Allianz",
            policy_number: "BH-2200",
            broker: "Oeconomia Versicherungsmakler",
            broker_contact: "+49 30 1234567",
            required_coverage: null,
            expires_on: null,
            note: "",
            coverage_amount: 3000000,
            deductible: 500,
            starts_on: yearsAgo(3),
            main_due_on: inDays(120),
            notice_months: 3,
          },
          {
            organization_id: orgId,
            scope: "fleet",
            kind: "kfz_haftpflicht",
            insurer: "HUK-COBURG",
            policy_number: "FL-9900",
            broker: "",
            broker_contact: "",
            required_coverage: null,
            expires_on: null,
            note: "",
            coverage_amount: 50000000,
            deductible: 1000,
            starts_on: yearsAgo(1),
            main_due_on: inDays(200),
            notice_months: 1,
          },
        ])
        .select("id, kind");
      if (polErr) console.log("insurance policies skipped:", polErr.message);
      else if (created) {
        // История взносов: три ступени, чтобы был виден рост цены год к году.
        const vh = created.find((p) => p.kind === "verkehrshaftung");
        const rows = created.flatMap((p) =>
          [
            { years: 2, amount: p.id === vh?.id ? 4200 : 1800 },
            { years: 1, amount: p.id === vh?.id ? 5100 : 1950 },
            { years: 0, amount: p.id === vh?.id ? 6800 : 2100 },
          ].map((step) => ({
            organization_id: orgId,
            policy_id: p.id,
            valid_from: yearsAgo(step.years),
            amount: step.amount,
            period: "year",
          })),
        );
        const { error: premErr } = await supabase.from("insurance_premiums").insert(rows);
        if (premErr) console.log("insurance premiums skipped:", premErr.message);
        else console.log("Inserted", created.length, "insurance policies with premium history");
      }
    }
  }

  // ——— Документы авто: страховка и техосмотр ———
  // Без этого блок «Документы» в карточке машины после сида пустой, и увидеть
  // страховку (миграция 087) можно только заведя её руками.
  {
    const { count } = await supabase
      .from("vehicle_documents")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!count) {
      const { data: fleet } = await supabase
        .from("vehicles")
        .select("id")
        .eq("organization_id", orgId)
        .order("plate_number");
      const KINDS = ["kfz_haftpflicht", "kfz_teilkasko", "kfz_vollkasko"] as const;
      const INSURERS = ["HUK-COBURG", "Allianz", "AXA", "R+V"];
      // Сроки раскидываем от «истёк на прошлой неделе» до «через год»: парк, где
      // просрочено всё, выглядит поломкой, а не демонстрацией напоминаний.
      const inDays = (n: number) =>
        new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

      // Полисы машин живут в реестре страховок рядом с полисами фирмы.
      const vehiclePolicies = (fleet ?? []).map((v, i) => ({
        organization_id: orgId,
        scope: "vehicle",
        vehicle_id: v.id,
        kind: KINDS[i % KINDS.length],
        insurer: INSURERS[i % INSURERS.length],
        policy_number: `VS-${4700 + i}-${new Date().getFullYear()}`,
        // Франшиза только у каско: у обязательной её не бывает.
        deductible: i % 3 === 0 ? null : [150, 300, 500, 1000][i % 4],
        // Один полис просрочен, два истекают на днях, остальные в порядке.
        expires_on: inDays(i === 0 ? -6 : i < 3 ? 9 + i * 5 : 40 + ((i * 37) % 320)),
        // У каждой пятой машины подходит Kündigungsfrist — чтобы в ленте
        // напоминаний было видно и этот срок, а не только истечение.
        main_due_on: i % 5 === 0 ? inDays(80 + i) : null,
        notice_months: i % 5 === 0 ? 3 : null,
      }));
      const { data: madePolicies, error: vpErr } = await supabase
        .from("insurance_policies")
        .insert(vehiclePolicies)
        .select("id");
      if (vpErr) console.log("vehicle policies skipped:", vpErr.message);
      else if (madePolicies?.length) {
        const prem = madePolicies.map((p, i) => ({
          organization_id: orgId,
          policy_id: p.id,
          valid_from: inDays(-365),
          amount: 59 + (i % 7) * 12.5,
          period: i % 4 === 0 ? "year" : "month",
        }));
        const { error: prErr } = await supabase.from("insurance_premiums").insert(prem);
        if (prErr) console.log("vehicle premiums skipped:", prErr.message);
        else console.log("Inserted", madePolicies.length, "vehicle policies with premiums");
      }

      const docs = (fleet ?? []).map((v, i) => ({
        organization_id: orgId,
        vehicle_id: v.id,
        doc_type: "tuv_hu",
        expires_on: inDays(i === 1 ? -20 : i < 5 ? 14 + i * 6 : 60 + ((i * 53) % 540)),
      }));
      // Гарантия дилера — документ warranty (123), не поле машины: у каждой
      // шестой машины, одна истекает через три недели (напоминание за 30 дней).
      for (const [i, v] of (fleet ?? []).entries()) {
        if (i % 6 !== 0) continue;
        docs.push({
          organization_id: orgId,
          vehicle_id: v.id,
          doc_type: "warranty",
          provider: "Mercedes Berlin",
          expires_on: inDays(i === 0 ? 21 : 180 + i * 10),
        } as (typeof docs)[number]);
      }
      const { error: docErr } = await supabase.from("vehicle_documents").insert(docs);
      if (docErr) console.log("vehicle documents skipped:", docErr.message);
      else console.log("Inserted", docs.length, "vehicle documents (TÜV + Garantie)");
    }
  }

  // Телематика намеренно НЕ сидится: без подключения пробеги вручную;
  // KEPgeo фирме подключает платформа («Подключить» в кабинете).

  // Scheduling: tours from distinct client_tour_number, backfill vehicle tour_id, sample leaves.
  const { count: tourCount } = await supabase
    .from("tours")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!tourCount) {
    const { data: vehicleRows } = await supabase
      .from("vehicles")
      .select("id, client_tour_number")
      .eq("organization_id", orgId);

    const tourNumbers = [
      ...new Set((vehicleRows ?? []).map((v) => v.client_tour_number).filter(Boolean)),
    ] as string[];

    if (tourNumbers.length) {
      const { data: insertedTours, error: tourError } = await supabase
        .from("tours")
        .insert(
          tourNumbers.map((n, i) => ({
            organization_id: orgId,
            tour_number: n,
            zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
            // Норма круга депо→район→депо (159). Без неё правило K не считает день
            // вовсе, и аудит после сброса базы пишет «отклонений нет» там, где
            // правда — «считать нечем»: на экране эти два состояния выглядят
            // одинаково. Последние два тура ОСТАЮТСЯ без нормы намеренно — «норму
            // ещё не завели» обязано быть видно на живых данных, иначе блок
            // «почему перепробега не видно» никто ни разу не откроет с данными.
            km_norm: i < tourNumbers.length - 2 ? 120 + (i % 4) * 20 : null,
          })),
        )
        .select("id, tour_number");
      if (tourError) throw tourError;

      const tourByNumber = new Map(
        (insertedTours ?? []).map((t) => [t.tour_number, t.id]),
      );
      for (const v of vehicleRows ?? []) {
        const tourId = v.client_tour_number ? tourByNumber.get(v.client_tour_number) : null;
        if (tourId) {
          const { error } = await supabase
            .from("vehicles")
            .update({ tour_id: tourId })
            .eq("id", v.id);
          if (error) throw error;
        }
      }
      console.log("Inserted", tourNumbers.length, "tours and backfilled vehicle tour_id");
    }

    // Sample leaves: a couple of approved vacations next week so the calendar has data.
    const { data: someEmployees } = await supabase
      .from("employees")
      .select("id")
      .eq("organization_id", orgId)
      .order("employee_code")
      .limit(2);

    const today = new Date();
    const plusDays = (n: number) =>
      new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

    if (someEmployees?.length) {
      const { error: leaveError } = await supabase.from("leaves").insert(
        someEmployees.map((e, i) => ({
          organization_id: orgId,
          employee_id: e.id,
          leave_type: "vacation" as const,
          starts_on: plusDays(7 + i),
          ends_on: plusDays(11 + i),
          status: "approved" as const,
        })),
      );
      if (leaveError) throw leaveError;
      console.log("Inserted sample leaves");
    }
  }


  // ── Tourenplanung (135): Stammfahrer у туров, FLEX, открытый больничный, записи ──
  //
  // Без этого доска после сида — 36 пунктирных flex-туров и ни одной дыры:
  // пустое состояние импорта важно, но проверять его будут на Depot Süd
  // (там записей плана нет). Здесь: у большинства туров есть ответственный,
  // трое FLEX, один Stammfahrer на открытом больничном с позавчера, замена
  // ему стоит на Пн–Ср текущей недели, на одном flex-туре стоит человек в Чт.
  const { count: planCount } = await supabase
    .from("tour_plan_entries")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if (!planCount) {
    const { data: planTours } = await supabase
      .from("tours")
      .select("id, tour_number, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .order("tour_number");
    const { data: planDrivers } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .eq("job_role", "driver")
      .is("archived_at", null)
      .not("employed_since", "is", null)
      .order("employee_code");
    const tourList = planTours ?? [];
    const driverList = planDrivers ?? [];
    if (tourList.length >= 4 && driverList.length >= 6) {
      // Ответственные: тур i → водитель i, последние два тура остаются flex.
      const stammCount = Math.min(tourList.length - 2, driverList.length - 3);
      for (let i = 0; i < stammCount; i++) {
        if (tourList[i].assigned_employee_id) continue;
        const { error } = await supabase
          .from("tours")
          .update({ assigned_employee_id: driverList[i].id })
          .eq("id", tourList[i].id);
        if (error) throw error;
      }
      // FLEX — трое последних водителей без тура.
      const flexIds = driverList.slice(-3).map((d) => d.id);
      const { error: flexErr } = await supabase.from("employees").update({ is_flex: true }).in("id", flexIds);
      if (flexErr) throw flexErr;
      // Неделя по календарю сида: понедельник текущей недели (UTC — сид локальный, час не важен).
      const now = new Date();
      const dow = now.getUTCDay() || 7;
      const monday = new Date(now.getTime() - (dow - 1) * 86400000);
      const day = (i: number) => new Date(monday.getTime() + i * 86400000).toISOString().slice(0, 10);
      // Stammfahrer второго тура болеет с позавчера, конца нет.
      const sickStamm = driverList[1].id;
      const since = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
      const { error: sickErr } = await supabase.from("sick_leaves").insert({
        organization_id: orgId,
        employee_id: sickStamm,
        starts_on: since,
        ends_on: null,
        note: "Seed: offene Krankmeldung",
      });
      if (sickErr) throw sickErr;
      // Третий Stammfahrer — в отпуске Ср–Пт этой недели: дыра от отпуска с
      // известным концом, чтобы «до конца отсутствия» было на чём проверить.
      const { error: leaveErr } = await supabase.from("leaves").insert({
        organization_id: orgId,
        employee_id: driverList[2].id,
        leave_type: "vacation",
        starts_on: day(2),
        ends_on: day(4),
        status: "approved",
        note: "Seed: Urlaub Mi–Fr",
      });
      if (leaveErr) throw leaveErr;
      const rows = [
        ...[0, 1, 2].map((i) => ({
          organization_id: orgId,
          plan_date: day(i),
          tour_id: tourList[1].id,
          employee_id: flexIds[0],
          kind: "replacement",
        })),
        {
          organization_id: orgId,
          plan_date: day(3),
          tour_id: tourList[tourList.length - 1].id,
          employee_id: flexIds[1],
          kind: "flex",
        },
      ];
      const { error: planErr } = await supabase.from("tour_plan_entries").insert(rows);
      if (planErr) throw planErr;

      // ── Дни курьеров FLEX (245): рабочие дни прошлого и текущего месяца до сегодня ──
      // Три FLEX получают записи всех видов; дни, когда курьер в отпуске, на больничном
      // или стоит на туре заменой (rows выше), пропускаем — «ведёт тур» и отсутствие
      // читаются из своих таблиц. У второго FLEX три последних прошедших дня остаются
      // пустыми («не заполнено»), у третьего — один однодневный Urlaub вперёд. IMP01 сюда
      // не попадает: у него нет employed_since, а FLEX берутся из driverList.
      // Разнородные строки вставляются раздельно по видам (NULL-подстановка PostgREST).
      {
        const [berlinY, berlinM] = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" })
          .format(now)
          .split("-")
          .map(Number);
        const berlinToday = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
        const isoAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
        const prevMonthTotal = berlinY * 12 + (berlinM - 1) - 1;
        const prevFirst = `${Math.floor(prevMonthTotal / 12)}-${String((prevMonthTotal % 12) + 1).padStart(2, "0")}-01`;
        const holidaysNear = new Set([berlinY - 1, berlinY, berlinY + 1].flatMap((y) => [...publicHolidays(y, "BE").keys()]));
        const isWorkday = (iso: string) => {
          const dow = new Date(`${iso}T12:00:00Z`).getUTCDay();
          return dow >= 1 && dow <= 5 && !holidaysNear.has(iso);
        };
        const workDays: string[] = [];
        for (let d = prevFirst; d <= berlinToday; d = isoAdd(d, 1)) if (isWorkday(d)) workDays.push(d);

        // Названия локаций: у головной — location_name (или имя фирмы), у депо — name.
        const { data: headRow } = await supabase.from("organizations").select("name, location_name").eq("id", orgId).single();
        const ownDepotName = ((headRow?.location_name as string | null) || (headRow?.name as string | undefined) || "Hauptstandort").slice(0, 60);
        const { data: sudRow } = await supabase.from("organizations").select("id").eq("parent_id", orgId).eq("name", "Depot Süd").maybeSingle();
        const sudId = (sudRow?.id as string | undefined) ?? null;

        // Отсутствия трёх FLEX и водителей туров «для помощи» — по состоянию базы сейчас.
        // Туры 0–2 заняты больничным и отпуском выше — помогать идут на следующие;
        // Stammfahrer тура i — driverList[i], если закрепление не было заведено раньше.
        const helpTours = tourList.slice(3, stammCount);
        const helpDriver = (idx: number) => tourList[3 + idx].assigned_employee_id ?? driverList[3 + idx]?.id ?? null;
        const helpDriverIds = helpTours.map((_, i) => helpDriver(i)).filter((x): x is string => Boolean(x));
        const watchIds = [...flexIds, ...helpDriverIds];
        const [{ data: leaveRead, error: leaveReadErr }, { data: sickRead, error: sickReadErr }] = await Promise.all([
          supabase.from("leaves").select("employee_id, starts_on, ends_on").eq("organization_id", orgId).in("employee_id", watchIds).limit(1000),
          supabase.from("sick_leaves").select("employee_id, starts_on, ends_on").eq("organization_id", orgId).in("employee_id", watchIds).limit(1000),
        ]);
        if (leaveReadErr) throw leaveReadErr;
        if (sickReadErr) throw sickReadErr;
        const absentOn = (id: string, iso: string) =>
          [...(leaveRead ?? []), ...(sickRead ?? [])].some(
            (r) => r.employee_id === id && (r.starts_on as string) <= iso && ((r.ends_on as string | null) ?? "9999-12-31") >= iso,
          );
        const busy = new Set(rows.map((r) => `${r.employee_id}|${r.plan_date}`));
        const free = (id: string, iso: string) => !absentOn(id, iso) && !busy.has(`${id}|${iso}`);
        /** Тур, на котором в этот день есть водитель (иначе «помогает» некому). */
        const helpTour = (iso: string, from: number) => {
          for (let i = 0; i < helpTours.length; i++) {
            const idx = (from + i) % helpTours.length;
            const driverId = helpDriver(idx);
            if (driverId && !absentOn(driverId, iso)) return helpTours[idx];
          }
          return null;
        };

        type Slot = "own" | "help" | "depot" | "koeln" | "duesseldorf" | "frei";
        const CYCLES: Slot[][] = [
          ["own", "help", "own", "depot", "own", "help", "frei"],
          ["koeln", "koeln", "own", "duesseldorf", "help", "own", "koeln"],
          ["help", "help", "own", "depot", "own", "help", "koeln"],
        ];
        const NOTES = ["Abholung 6:30 Uhr", "Paletten für Köln mitnehmen", "Übergabe an Dispo um 15 Uhr"];
        const gapDays = new Set(workDays.filter((d) => d < berlinToday && free(flexIds[1], d)).slice(-3));
        const byKind: Record<"tour_help" | "own_depot" | "place" | "free_text" | "frei" | "note", Record<string, unknown>[]> = {
          tour_help: [], own_depot: [], place: [], free_text: [], frei: [], note: [],
        };
        const base = (id: string, iso: string, note = "") => ({ organization_id: orgId, plan_date: iso, employee_id: id, note });

        flexIds.forEach((id, ci) => {
          const cycle = CYCLES[ci % CYCLES.length];
          let k = 0;
          for (const iso of workDays) {
            if (absentOn(id, iso)) continue;
            if (busy.has(`${id}|${iso}`)) {
              // Ведёт тур заменой — назначение не нужно, но о дне можно оставить заметку.
              if (k % 2 === 0) byKind.note.push({ ...base(id, iso, "Hat die Tour vertreten, Schlüssel bei der Dispo"), kind: "note", label: "" });
              k++;
              continue;
            }
            if (ci === 1 && gapDays.has(iso)) continue;
            const slot = cycle[k % cycle.length];
            const note = k % 5 === 1 ? NOTES[k % NOTES.length] : "";
            k++;
            const tour = slot === "help" ? helpTour(iso, k + ci * 3) : null;
            if (tour) {
              byKind.tour_help.push({ ...base(id, iso, note), kind: "tour_help", tour_id: tour.id, label: String(tour.tour_number) });
            } else if (slot === "frei") {
              byKind.frei.push({ ...base(id, iso, note), kind: "frei", label: "" });
            } else if (slot === "depot" && sudId) {
              byKind.place.push({ ...base(id, iso, note), kind: "other_place", place_org_id: sudId, label: "Depot Süd" });
            } else if (slot === "koeln" || slot === "duesseldorf" || slot === "depot") {
              byKind.free_text.push({ ...base(id, iso, note), kind: "other_place", label: slot === "duesseldorf" ? "Depot Düsseldorf" : "Depot Köln" });
            } else {
              byKind.own_depot.push({ ...base(id, iso, note), kind: "own_depot", place_org_id: orgId, label: ownDepotName });
            }
          }
        });

        // Один однодневный Urlaub вперёд у третьего FLEX + заметка к этому дню.
        let urlaubDay = isoAdd(berlinToday, 7);
        while (!(isWorkday(urlaubDay) && free(flexIds[2], urlaubDay))) urlaubDay = isoAdd(urlaubDay, 1);
        const { error: urlaubErr } = await supabase.from("leaves").insert({
          organization_id: orgId,
          employee_id: flexIds[2],
          leave_type: "vacation",
          starts_on: urlaubDay,
          ends_on: urlaubDay,
          status: "approved",
          note: "Seed: Urlaub 1 Tag",
        });
        if (urlaubErr) throw urlaubErr;
        byKind.note.push({ ...base(flexIds[2], urlaubDay, "Brückentag, mit der Dispo abgestimmt"), kind: "note", label: "" });

        for (const [what, kindRows] of Object.entries(byKind)) {
          if (!kindRows.length) continue;
          const { error: courierErr } = await supabase.from("courier_day_entries").insert(kindRows);
          if (courierErr) throw new Error(`courier days (${what}) failed: ${courierErr.message}`);
        }
        console.log("Tourenplanung: Kuriertage —", Object.entries(byKind).map(([k, v]) => `${k} ${v.length}`).join(", "), "+ 1 Urlaubstag");
      }
      console.log("Tourenplanung: Stammfahrer für", stammCount, "Touren, 3 FLEX, 1 Krankmeldung, 4 Planzeilen");
    }
  }

  // ── Километры вне тура (159): «Sammelpunkt → Depot → Sammelpunkt» ─────────
  //
  // Вторая половина чисел правила K: норма тура знает круг депо→район→депо, а чем
  // человек до района добирается — нет. Поля «через депо / сразу домой» нет с 15.10:
  // одно число на день, у части водителей заметно больше. Без него ожидание не
  // считается ни по одному дню.
  //
  // Заполняем БОЛЬШИНСТВУ, но не всем: трое последних остаются пустыми («ещё не
  // заполнили» — законное состояние, день в расчёт не идёт), а одному ставим
  // ЧЕСТНЫЙ НОЛЬ — «сверх тура не езжу». Ноль и пусто в этой колонке значат разное
  // (решение 49), и увидеть разницу можно только на данных.
  {
    const { count: routed } = await supabase
      .from("employees")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .not("extra_km", "is", null);

    if (!routed) {
      const { data: routeDrivers } = await supabase
        .from("employees")
        .select("id, employee_code")
        .eq("organization_id", orgId)
        .eq("job_role", "driver")
        .is("archived_at", null)
        // IMP01 — голый сотрудник, его не трогаем НИКОГДА: пустые состояния живут
        // на нём (docs/testing-policy.md).
        .neq("employee_code", "IMP01")
        .order("employee_code");
      const drivers = routeDrivers ?? [];
      const filled = drivers.slice(0, Math.max(0, drivers.length - 3));
      for (const [i, e] of filled.entries()) {
        // У каждого третьего поправка больше (дальний Sammelpunkt), у остальных —
        // скромная (заезд в депо и на заправку).
        const far = i % 3 === 2;
        const { error: routeErr } = await supabase
          .from("employees")
          .update({ extra_km: i === 1 ? 0 : far ? 34 + (i % 3) * 8 : 8 + (i % 4) * 4 })
          .eq("id", e.id);
        if (routeErr) throw routeErr;
      }
      if (filled.length) {
        console.log(
          "Extra km for", filled.length, "drivers;",
          drivers.length - filled.length, "left empty on purpose (+ IMP01)",
        );
      }
    }
  }

  // ── Норма для курьеров без тура (286) ─────────────────────────────────────
  // FLEX-курьеры сида — три последних водителя без тура, с машинами по журналу;
  // без нормы план их машин пуст. У «Depot Süd» строки нет намеренно: на живых
  // данных видны оба состояния — «задана» и «не задана». ignoreDuplicates —
  // повторный сид не затирает норму, выставленную руками на стенде.
  {
    const { error: flexNormErr } = await supabase
      .from("tour_settings")
      .upsert({ organization_id: orgId, flex_km_norm: 200 }, { onConflict: "organization_id", ignoreDuplicates: true });
    if (flexNormErr) throw flexNormErr;
  }

  // ── Регламент обслуживания (143) ──────────────────────────────────────────
  // Без сида оба новых экрана — регламент и блок в карточке машины — видно
  // только пустыми, и проверить их живьём нечем. Точки отсчёта ставим НЕ всем:
  // состояния «не задано» и «не применяется» должны быть на экране с первого
  // дня, иначе их никто не проверяет.
  const { count: servicePlanCount } = await supabase
    .from("service_plan_items")
    .select("*", { count: "exact", head: true })
    .eq("company_id", orgId);

  if (!servicePlanCount) {
    const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9äöüß]/gi, "");
    const planRows = [
      // Два поколения одной модели: рестайлинг — это диапазон годов, и у них
      // разный интервал. Машина попадает в свой пункт по `vehicles.year`.
      { make: "Mercedes-Benz", model: "Sprinter", title: "Zahnriemen", icon: "belt", interval_km: 150000, interval_months: null, year_from: 2019, year_to: null },
      { make: "Mercedes-Benz", model: "Sprinter", title: "Zahnriemen", icon: "belt", interval_km: 120000, interval_months: null, year_from: null, year_to: 2018 },
      { make: "Mercedes-Benz", model: "Sprinter", title: "Ölwechsel", icon: "oil", interval_km: 30000, interval_months: 12 },
      { make: "Ford", model: "Transit", title: "Zahnriemen", icon: "belt", interval_km: 160000, interval_months: null },
      { make: "Volkswagen", model: "Crafter", title: "Luftfilter", icon: "filter", interval_km: 60000, interval_months: null },
    ].map((r) => ({
      company_id: orgId,
      year_from: null,
      year_to: null,
      ...r,
      make_key: key(r.make),
      model_key: key(r.model),
      title_key: key(r.title),
    }));
    // Разнородных строк нет — ключи у всех одинаковые, можно пачкой.
    const { data: planItems } = await supabase.from("service_plan_items").insert(planRows).select("id, model_key, title_key, year_from, year_to, interval_km");

    const { data: planVehicles } = await supabase
      .from("vehicles")
      .select("id, make, model, year, current_odometer")
      .eq("organization_id", orgId)
      .eq("is_archived", false);

    const points: Record<string, unknown>[] = [];
    for (const item of planItems ?? []) {
      const mine = (planVehicles ?? []).filter((v) => {
        if (key(v.model ?? "") !== item.model_key) return false;
        if (item.year_from == null && item.year_to == null) return true;
        if (v.year == null) return false;
        if (item.year_from != null && v.year < item.year_from) return false;
        if (item.year_to != null && v.year > item.year_to) return false;
        return true;
      });
      // «Обзор» мастерской (спек 2026-10-12): кроме просроченных (Ölwechsel — по дате) нужен
      // пункт «скоро» — жёлтый, не красный. Luftfilter у первого Crafter с достаточным
      // пробегом: до срока 1900 км (жёлтое — до 2000, красное — с 500; запас на пробег, который
      // добавят блоки ниже), срока по времени нет.
      const soonVan =
        item.title_key === "luftfilter" ? mine.find((v) => (v.current_odometer ?? 0) >= item.interval_km) : undefined;
      mine.forEach((v, i) => {
        if (v === soonVan) {
          points.push({
            company_id: orgId,
            vehicle_id: v.id,
            item_id: item.id,
            last_done_odometer: (v.current_odometer ?? 0) - item.interval_km + 1900,
            last_done_on: new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10),
          });
          return;
        }
        // Каждая четвёртая машина остаётся «не заданной», каждая седьмая —
        // «не применяется»: оба состояния должны быть видны на экране.
        if (i % 4 === 3) return;
        if (i % 7 === 6) {
          points.push({
            company_id: orgId,
            vehicle_id: v.id,
            item_id: item.id,
            skipped_at: new Date().toISOString(),
            skip_reason: "Kette statt Riemen",
          });
          return;
        }
        // Часть машин подводим близко к сроку, чтобы в ленте были и жёлтые, и
        // красные строки, а не только зелёные.
        const gap = [150000, 148500, 149800, 151000][i % 4];
        points.push({
          company_id: orgId,
          vehicle_id: v.id,
          item_id: item.id,
          last_done_odometer: Math.max(0, (v.current_odometer ?? 0) - gap + 120000),
          last_done_on: new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10),
        });
      });
    }
    if (points.length) {
      await supabase.from("vehicle_service_points").insert(points);
      console.log(`Inserted service plan: ${planRows.length} items, ${points.length} points`);
    }
  }

  // ── Мастерская: склад, движения, оборудование, проверки ──────────────────
  // С 246 мастерская одна на фирму: строки склада и оборудования лежат на головной
  // организации (company_id = orgId, колонки organization_id больше нет). Ремонты
  // заводятся ниже, функциями базы под мастером (seedWorkshopRepairs).
  // Возобновляемо (повтор достраивает недостающее, не дублируя): позиция — по артикулу,
  // приходы — по позиции (нет ни одного прихода/расхода без ремонта → кладём все её
  // строки одной вставкой), оборудование — по названию, проверки — по предмету.
  {
    const { data: adminUser } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .maybeSingle();
    const recordedBy = adminUser?.user_id as string;
    // Совместимость — ключи planKey (246), как у сверки с машиной.
    const sprinter = compatModel("Mercedes-Benz", "Sprinter");
    const transit = compatModel("Ford", "Transit");
    const crafter = compatModel("Volkswagen", "Crafter");
    const ducato = compatModel("Fiat", "Ducato");
    const master = compatModel("Renault", "Master");
    const masterE = compatModel("Renault", "Master E-Tech");

    // Каталог склада: stock — остаток «на полке», used — сколько уже ушло на
    // машины, price — закупочная цена. Движения генерятся ниже из этих чисел,
    // поэтому шесть позиций осознанно проваливаются ниже минимума (демо закупок).
    const CATALOG = [
      // Шины
      { name: "Sommerreifen 235/65 R16C", category: "tires", unit: "pcs", min_quantity: 8, compatible_models: [sprinter, crafter], part_number: "SR-23565", stock: 16, used: 8, price: 118.5 },
      { name: "Winterreifen 235/65 R16C", category: "tires", unit: "pcs", min_quantity: 8, compatible_models: [sprinter, crafter], part_number: "WR-23565", stock: 12, used: 0, price: 132 },
      { name: "Sommerreifen 215/75 R16C", category: "tires", unit: "pcs", min_quantity: 4, compatible_models: [transit, ducato], part_number: "SR-21575", stock: 8, used: 0, price: 104 },
      { name: "Winterreifen 215/75 R16C", category: "tires", unit: "pcs", min_quantity: 4, compatible_models: [transit, ducato], part_number: "WR-21575", stock: 2, used: 6, price: 116 },
      { name: "Sommerreifen 225/65 R16C", category: "tires", unit: "pcs", min_quantity: 4, compatible_models: [master, masterE], part_number: "SR-22565", stock: 6, used: 2, price: 109 },
      { name: "Winterreifen 225/65 R16C", category: "tires", unit: "pcs", min_quantity: 4, compatible_models: [master, masterE], part_number: "WR-22565", stock: 4, used: 0, price: 121 },
      // Колодки и тормоза
      { name: "Bremsbeläge vorn (Sprinter)", category: "brakes", unit: "set", min_quantity: 3, compatible_models: [sprinter], part_number: "BB-SPR-V", stock: 4, used: 2, price: 58.9 },
      { name: "Bremsbeläge hinten (Sprinter)", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [sprinter], part_number: "BB-SPR-H", stock: 4, used: 0, price: 52.4 },
      { name: "Bremsbeläge vorn (Transit)", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [transit], part_number: "BB-TRA-V", stock: 1, used: 3, price: 54.2 },
      { name: "Bremsbeläge vorn (Crafter)", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [crafter], part_number: "BB-CRA-V", stock: 2, used: 0, price: 61 },
      { name: "Bremsscheiben vorn", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [sprinter, crafter], part_number: "BS-SPR-V", stock: 3, used: 1, price: 96 },
      // Масла и жидкости
      { name: "Motoröl 5W-30", category: "fluids", unit: "liter", min_quantity: 20, compatible_models: [], part_number: "OIL-5W30", stock: 35, used: 25, price: 6.8 },
      { name: "AdBlue", category: "fluids", unit: "liter", min_quantity: 30, compatible_models: [], part_number: "ADBLUE", stock: 25, used: 15, price: 0.9 },
      { name: "Kühlflüssigkeit G12", category: "fluids", unit: "liter", min_quantity: 10, compatible_models: [], part_number: "COOL-G12", stock: 14, used: 6, price: 4.2 },
      { name: "Bremsflüssigkeit DOT4", category: "fluids", unit: "liter", min_quantity: 5, compatible_models: [], part_number: "BF-DOT4", stock: 6, used: 2, price: 7.9 },
      { name: "Scheibenwaschkonzentrat", category: "fluids", unit: "liter", min_quantity: 10, compatible_models: [], part_number: "WW-KONZ", stock: 18, used: 4, price: 2.4 },
      { name: "Getriebeöl 75W-90", category: "fluids", unit: "liter", min_quantity: 5, compatible_models: [sprinter, crafter], part_number: "GO-7590", stock: 5, used: 0, price: 11.5 },
      // Фильтры
      { name: "Ölfilter (Sprinter/Crafter)", category: "filters", unit: "pcs", min_quantity: 5, compatible_models: [sprinter, crafter], part_number: "OF-100", stock: 10, used: 4, price: 9.5 },
      { name: "Ölfilter (Transit/Ducato)", category: "filters", unit: "pcs", min_quantity: 4, compatible_models: [transit, ducato], part_number: "OF-220", stock: 6, used: 2, price: 8.7 },
      { name: "Luftfilter (Sprinter)", category: "filters", unit: "pcs", min_quantity: 3, compatible_models: [sprinter], part_number: "LF-310", stock: 3, used: 2, price: 14.3 },
      { name: "Innenraumfilter", category: "filters", unit: "pcs", min_quantity: 4, compatible_models: [sprinter, crafter], part_number: "IF-450", stock: 7, used: 3, price: 11.2 },
      { name: "Kraftstofffilter (Sprinter)", category: "filters", unit: "pcs", min_quantity: 3, compatible_models: [sprinter], part_number: "KF-560", stock: 2, used: 3, price: 22.4 },
      // Расходники
      { name: "Scheibenwischer 60 cm", category: "consumables", unit: "pcs", min_quantity: 6, compatible_models: [], part_number: "SW-60", stock: 4, used: 8, price: 7.2 },
      { name: "Scheibenwischer 65 cm", category: "consumables", unit: "pcs", min_quantity: 4, compatible_models: [], part_number: "SW-65", stock: 6, used: 2, price: 8.1 },
      { name: "Glühlampen H7", category: "consumables", unit: "pcs", min_quantity: 10, compatible_models: [], part_number: "H7-12V", stock: 6, used: 14, price: 3.1 },
      { name: "Glühlampen W5W", category: "consumables", unit: "pcs", min_quantity: 10, compatible_models: [], part_number: "W5W-12V", stock: 24, used: 6, price: 1.2 },
      { name: "Sicherungen-Set", category: "consumables", unit: "set", min_quantity: 2, compatible_models: [], part_number: "FUSE-SET", stock: 3, used: 1, price: 12.9 },
      { name: "Bremsenreiniger 500 ml", category: "consumables", unit: "pcs", min_quantity: 6, compatible_models: [], part_number: "BR-500", stock: 9, used: 5, price: 3.6 },
      // Прочее
      { name: "Keilrippenriemen", category: "other", unit: "pcs", min_quantity: 2, compatible_models: [sprinter, crafter], part_number: "KRR-6PK", stock: 3, used: 1, price: 28.5 },
      { name: "Außenspiegelglas rechts", category: "other", unit: "pcs", min_quantity: 1, compatible_models: [sprinter], part_number: "ASG-R", stock: 2, used: 1, price: 34 },
      { name: "Türgriff außen", category: "other", unit: "pcs", min_quantity: 1, compatible_models: [sprinter], part_number: "TGA-01", stock: 1, used: 0, price: 41 },
      { name: "Wischerarm vorn", category: "other", unit: "pcs", min_quantity: 1, compatible_models: [transit], part_number: "WA-TRA", stock: 1, used: 0, price: 26.5 },
    ];
    // Позиции для сценариев ремонтов (seedWorkshopRepairs) — приходы заданы явно:
    //   • «Kupplungssatz»: привязан к модели с диапазоном лет; пришло 2 штуки по разным
    //     ценам и датам, ремонт «В работе» спишет 3 → остаток −1 (минус не запрещён);
    //   • «Dichtmasse Motor»: универсальная, приход БЕЗ цены → в ремонте «цена неизвестна».
    const EXTRA_ITEMS = [
      {
        name: "Kupplungssatz (Sprinter ab 2019)", category: "other", unit: "set", min_quantity: 1,
        compatible_models: [compatModel("Mercedes-Benz", "Sprinter", { from: 2019, to: 2024 })], part_number: "KS-SPR-19",
        receipts: [{ ago: 120, quantity: 1, price: 275 as number | null }, { ago: 40, quantity: 1, price: 289 }],
      },
      {
        name: "Dichtmasse Motor", category: "consumables", unit: "pcs", min_quantity: 2,
        compatible_models: [], part_number: "DM-01",
        receipts: [{ ago: 30, quantity: 6, price: null as number | null }],
      },
    ];
    // История цен для «закупок»: у масла и колодок есть приходы по разным ценам и датам —
    // партии (279): списание берёт сначала старую партию, стоимость склада — по партиям.
    const PRICE_HISTORY: { part: string; ago: number; quantity: number; price: number }[] = [
      { part: "OIL-5W30", ago: 150, quantity: 10, price: 6.2 },
      { part: "OIL-5W30", ago: 20, quantity: 10, price: 7.35 },
      { part: "BB-SPR-V", ago: 30, quantity: 2, price: 61.5 },
    ];
    // В таблицу — только колонки БД (stock/used/price нужны лишь для движений).
    const wsItems = [...CATALOG, ...EXTRA_ITEMS].map((c) => ({
      name: c.name,
      category: c.category,
      unit: c.unit,
      min_quantity: c.min_quantity,
      compatible_models: c.compatible_models,
      part_number: c.part_number,
    }));
    const { data: haveItems, error: haveItemsError } = await readAll<{ id: string; name: string; part_number: string }>((from, to) =>
      supabase.from("workshop_items").select("id, name, part_number").eq("company_id", orgId).order("id").range(from, to),
    );
    if (haveItemsError) throw new Error(`workshop seed: items read failed: ${haveItemsError.message}`);
    const havePart = new Set(haveItems.map((i) => i.part_number));
    const missingItems = wsItems.filter((it) => !havePart.has(it.part_number));
    let insertedItems: { id: string; name: string; part_number: string }[] = [];
    if (missingItems.length) {
      const { data, error: wsItemsError } = await supabase
        .from("workshop_items")
        .insert(missingItems.map((it) => ({ ...it, company_id: orgId })))
        .select("id, name, part_number");
      if (wsItemsError) throw wsItemsError;
      insertedItems = data ?? [];
    }
    const allItems = [...haveItems, ...insertedItems];
    const idByName = new Map(allItems.map((r) => [r.name, r.id]));
    const idByPart = new Map(allItems.map((r) => [r.part_number, r.id]));
    // Позиции, у которых приходы уже лежат (расход ремонтов — repair_part_id — не считаем).
    const { data: haveMoves, error: haveMovesError } = await readAll<{ item_id: string }>((from, to) =>
      supabase.from("workshop_movements").select("item_id").eq("company_id", orgId).is("repair_part_id", null).order("id").range(from, to),
    );
    if (haveMovesError) throw new Error(`workshop seed: movements read failed: ${haveMovesError.message}`);
    const itemsWithMoves = new Set(haveMoves.map((m) => m.item_id));
    // «Сегодня» организации (не UTC): ночью по Берлину UTC-дата — это вчера.
    const { data: wsOrg } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
    const wsToday = todayIn((wsOrg?.timezone as string | undefined) ?? "Europe/Berlin");
    const daysAgo = (n: number) => addDaysIso(wsToday, -n);
    type WsMove = {
      item: string | undefined; kind: "in" | "out"; quantity: number;
      unit_price: number | null; occurred_on: string; reason: string;
    };
    const movements: WsMove[] = CATALOG.flatMap((c, idx) => {
      const rows: WsMove[] = [
        { item: idByName.get(c.name), kind: "in", quantity: c.stock + c.used, unit_price: c.price, occurred_on: daysAgo(60 + (idx % 6) * 11), reason: "" },
      ];
      if (c.used > 0) {
        // Расход без записи о работе обязан объяснить себя (246, reason); расход на
        // машину теперь идёт только через запчасть ремонта.
        rows.push({ item: idByName.get(c.name), kind: "out", quantity: c.used, unit_price: null, occurred_on: daysAgo(2 + (idx % 21)), reason: "Werkstattverbrauch ohne Reparaturakte (Altbestand)" });
      }
      return rows;
    });
    for (const x of EXTRA_ITEMS) {
      for (const r of x.receipts) {
        movements.push({ item: idByName.get(x.name), kind: "in", quantity: r.quantity, unit_price: r.price, occurred_on: daysAgo(r.ago), reason: "" });
      }
    }
    for (const h of PRICE_HISTORY) {
      movements.push({ item: idByPart.get(h.part), kind: "in", quantity: h.quantity, unit_price: h.price, occurred_on: daysAgo(h.ago), reason: "" });
    }
    // Все строки одной формы: пакетная вставка PostgREST подставляет NULL там, где ключа нет.
    const newMovements = movements.filter((m) => m.item && !itemsWithMoves.has(m.item));
    // Закупки (252): поставщики написаны по-разному нарочно («ATU» / «A.T.U.» — одна строка
    // сводки), каждый седьмой приход — «остаток / корректировка», каждый пятый — без поставщика.
    const SUPPLIERS = ["Würth", "ATU", "Reifen Müller", "A.T.U.", "Stahlgruber"];
    let receiptNo = 0;
    const receiptMeta = (m: WsMove): { supplier: string; is_adjustment: boolean } => {
      if (m.kind !== "in") return { supplier: "", is_adjustment: false };
      receiptNo += 1;
      if (receiptNo % 7 === 0) return { supplier: "", is_adjustment: true };
      return { supplier: receiptNo % 5 === 0 ? "" : SUPPLIERS[receiptNo % SUPPLIERS.length], is_adjustment: false };
    };
    const { error: wsMovesError } = newMovements.length === 0 ? { error: null } : await supabase.from("workshop_movements").insert(
      newMovements.map((m) => ({
        company_id: orgId,
        item_id: m.item,
        kind: m.kind,
        quantity: m.quantity,
        unit_price: m.unit_price,
        occurred_on: m.occurred_on,
        note: "",
        reason: m.reason,
        recorded_by: recordedBy,
        ...receiptMeta(m),
      })),
    );
    if (wsMovesError) throw wsMovesError;

    // Ошибочная закупка и её отмена («Это ошибка»): цена упаковки вместо цены за литр.
    // Только при первом засеве склада — повторный запуск её не дублирует.
    const oilId = idByPart.get("OIL-5W30");
    if (newMovements.length > 0 && oilId) {
      const typo = {
        company_id: orgId, item_id: oilId, kind: "in", quantity: 20, unit_price: 147, occurred_on: daysAgo(4),
        note: "Rechnung 2026-1187", reason: "", recorded_by: recordedBy, supplier: "Würth", is_adjustment: false,
      };
      const { data: typoRow, error: typoError } = await supabase.from("workshop_movements").insert(typo).select("id").single();
      if (typoError) throw typoError;
      const { error: stornoError } = await supabase.from("workshop_movements").insert({
        company_id: orgId, item_id: oilId, kind: "out", quantity: 20, unit_price: null, occurred_on: daysAgo(3),
        note: "", reason: "Preis des Kanisters statt Literpreis eingetragen", recorded_by: recordedBy,
        supplier: "", is_adjustment: false, reverses_id: typoRow.id,
      });
      if (stornoError) throw stornoError;
      // Закупка без цены: на экране «Закупки» она стоит «цена не указана» и в сумму не входит.
      const cleanerId = idByPart.get("BR-500");
      if (cleanerId) {
        const { error: noPriceError } = await supabase.from("workshop_movements").insert({
          company_id: orgId, item_id: cleanerId, kind: "in", quantity: 6, unit_price: null, occurred_on: daysAgo(9),
          note: "Lieferschein ohne Preis", reason: "", recorded_by: recordedBy, supplier: "ATU", is_adjustment: false,
        });
        if (noPriceError) throw noPriceError;
      }
    }

    // Оборудование: подъёмник (UVV скоро), компрессор (UVV просрочена),
    // балансировочный станок (без проверок, на гарантии).
    const equipmentRows = ([
        {
          name: "Hebebühne Consul H300",
          description: "2-Säulen-Hebebühne, 3t",
          purchased_on: daysAgo(700),
          purchase_cost: 6400,
          supplier: "Consul",
          serial_number: "CH300-4471",
          uvv_interval_months: 12,
        },
        {
          name: "Kompressor Atlas 90L",
          description: "Druckluft für Werkstatt und Reifen",
          purchased_on: daysAgo(1100),
          purchase_cost: 890,
          supplier: "Atlas",
          serial_number: "AT90-0192",
          uvv_interval_months: 24,
        },
        {
          name: "Reifenmontiermaschine RM-500",
          description: "Montage/Demontage bis 24 Zoll",
          purchased_on: daysAgo(430),
          purchase_cost: 3250,
          supplier: "ATH-Heinl",
          serial_number: "RM500-2210",
          uvv_interval_months: 12,
        },
        {
          name: "Werkstattwagen mit Werkzeug",
          description: "7 Schubladen, Grundausstattung",
          purchased_on: daysAgo(260),
          purchase_cost: 1180,
          supplier: "Hazet",
          serial_number: "HZ-7SD-118",
        },
        {
          name: "Diagnosegerät OBD Pro",
          description: "Fehlerspeicher, Serviceintervall zurücksetzen",
          purchased_on: daysAgo(150),
          purchase_cost: 890,
          supplier: "Autel",
          serial_number: "AUT-OBD-4417",
          warranty_until: daysAgo(-210),
        },
        {
          name: "Reifenwuchtmaschine RW-200",
          description: "Auswuchten bis 24 Zoll",
          purchased_on: daysAgo(90),
          purchase_cost: 2150,
          supplier: "ATH-Heinl",
          serial_number: "RW200-7731",
          warranty_until: daysAgo(-640), // ещё ~21 месяц гарантии
        },
        // Все строки одной формы: недостающие поля — явный null, а не умолчание пакета.
      ] as Record<string, unknown>[]).map((e): Record<string, unknown> => ({ uvv_interval_months: null, warranty_until: null, ...e, company_id: orgId }));
    const { data: haveEq, error: haveEqError } = await readAll<{ id: string; name: string }>((from, to) =>
      supabase.from("workshop_equipment").select("id, name").eq("company_id", orgId).order("id").range(from, to),
    );
    if (haveEqError) throw new Error(`workshop seed: equipment read failed: ${haveEqError.message}`);
    const haveEqNames = new Set(haveEq.map((e) => e.name));
    const missingEq = equipmentRows.filter((e) => !haveEqNames.has(e.name as string));
    let insertedEq: { id: string; name: string }[] = [];
    if (missingEq.length) {
      const { data, error: wsEqError } = await supabase.from("workshop_equipment").insert(missingEq).select("id, name");
      if (wsEqError) throw wsEqError;
      insertedEq = data ?? [];
    }
    const eqByName = new Map([...haveEq, ...insertedEq].map((r) => [r.name, r.id]));
    const { data: haveChecks, error: haveChecksError } = await readAll<{ equipment_id: string }>((from, to) =>
      supabase.from("workshop_equipment_checks").select("equipment_id").eq("company_id", orgId).order("id").range(from, to),
    );
    if (haveChecksError) throw new Error(`workshop seed: checks read failed: ${haveChecksError.message}`);
    const checked = new Set(haveChecks.map((c) => c.equipment_id));
    const checkRows = [
      { name: "Hebebühne Consul H300", checked_on: daysAgo(340) }, // следующая через ~25 дней → «скоро»
      { name: "Kompressor Atlas 90L", checked_on: daysAgo(800) }, // 24 мес интервал → просрочена
      { name: "Reifenmontiermaschine RM-500", checked_on: daysAgo(60) }, // 12 мес интервал → в порядке
    ]
      .filter((c) => eqByName.get(c.name) && !checked.has(eqByName.get(c.name) as string))
      .map((c) => ({
        company_id: orgId,
        equipment_id: eqByName.get(c.name),
        checked_on: c.checked_on,
        result: "passed",
        recorded_by: recordedBy,
      }));
    if (checkRows.length) {
      const { error: wsChecksError } = await supabase.from("workshop_equipment_checks").insert(checkRows);
      if (wsChecksError) throw wsChecksError;
    }
    // Ошибочная проверка и её отмена (255): зачёркнутая строка журнала должна быть в сиде,
    // иначе прогон не увидит ни её, ни того, что срок считается без неё. Две вставки по одной
    // строке: разнородные строки пакетом получили бы NULL вместо умолчаний.
    const voidEq = eqByName.get("Reifenmontiermaschine RM-500");
    const { count: voidCount } = await supabase
      .from("workshop_equipment_checks")
      .select("id", { count: "exact", head: true })
      .eq("company_id", orgId)
      .not("voids_id", "is", null);
    if (voidEq && !voidCount) {
      const { data: wrong, error: wrongError } = await supabase
        .from("workshop_equipment_checks")
        .insert({ company_id: orgId, equipment_id: voidEq, checked_on: daysAgo(3), result: "issues", note: "Druckluft undicht", recorded_by: recordedBy })
        .select("id")
        .single();
      if (wrongError) throw wrongError;
      const { error: voidError } = await supabase.from("workshop_equipment_checks").insert({
        company_id: orgId,
        equipment_id: voidEq,
        checked_on: daysAgo(2),
        result: "issues",
        note: "Falsches Gerät – gemeint war der Kompressor",
        recorded_by: recordedBy,
        voids_id: wrong.id,
      });
      if (voidError) throw voidError;
    }
    console.log(
      `Workshop stock: +${missingItems.length} items, +${newMovements.length} movements; equipment +${missingEq.length}, checks +${checkRows.length}`,
    );
  }

  // Ремонты заводятся в самом конце сида (см. seedWorkshopRepairs): после журнала
  // пробега, топлива и передач.


  // ── Топливные карты Hoyer: реестр, передачи, PIN ─────────────────────────
  const { count: cardCount } = await supabase
    .from("fuel_cards")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!cardCount) {
    const { data: owner } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .maybeSingle();
    const by = owner?.user_id as string;
    const { data: cardDrivers } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      .eq("is_driver", true)
      .is("archived_at", null)
      .order("employee_code")
      .limit(8);
    const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const drv = (i: number) => cardDrivers?.[i]?.id ?? null;

    // Состояния подобраны так, чтобы на экране сразу были видны все случаи:
    // обычные карты на руках, одна скоро истекает, одна просрочена,
    // одна заблокирована, одна утеряна и одна свободная на базе.
    const cards = [
      { card_number: "7008 4412 0001", valid_until: day(500), holder: drv(0), status: "active", pin: "4417", norm: 9.5, limit: 200 },
      { card_number: "7008 4412 0002", valid_until: day(430), holder: drv(1), status: "active", pin: "8123", norm: 9.8, limit: 160 },
      { card_number: "7008 4412 0003", valid_until: day(365), holder: drv(2), status: "active", pin: null, norm: 10.2, limit: 220 },
      { card_number: "7008 4412 0004", valid_until: day(21), holder: drv(3), status: "active", pin: "2290", norm: 9.0, limit: 180 },
      { card_number: "7008 4412 0005", valid_until: day(-12), holder: drv(4), status: "active", pin: null, norm: 9.4, limit: 200 },
      { card_number: "7008 4412 0006", valid_until: day(280), holder: null, status: "blocked", pin: null },
      { card_number: "7008 4412 0007", valid_until: day(310), holder: null, status: "lost", pin: null },
      { card_number: "7008 4412 0008", valid_until: day(600), holder: null, status: "active", pin: "5561" },
    ];
    const { data: insertedCards, error: cardsError } = await supabase
      .from("fuel_cards")
      .insert(
        cards.map((c) => ({
          organization_id: orgId,
          provider: "Hoyer",
          card_number: c.card_number,
          valid_until: c.valid_until,
          status: c.status,
          consumption_norm: (c as { norm?: number }).norm ?? null,
          monthly_limit_liters: (c as { limit?: number }).limit ?? null,
          current_holder_id: c.holder,
        })),
      )
      .select("id, card_number");
    if (cardsError) throw cardsError;
    const cardIdByNumber = new Map((insertedCards ?? []).map((c) => [c.card_number, c.id]));

    // История передач: у кого карта на руках — была выдача; у утерянной ещё и
    // возврат «в никуда» не пишем, достаточно статуса.
    const handovers = cards
      .filter((c) => c.holder)
      .map((c, i) => ({
        organization_id: orgId,
        card_id: cardIdByNumber.get(c.card_number),
        action: "issued" as const,
        employee_id: c.holder,
        occurred_on: day(-40 - i * 9),
        note: "",
        recorded_by: by,
      }));
    if (handovers.length) {
      const { error: hError } = await supabase.from("fuel_card_handovers").insert(handovers);
      if (hError) throw hError;
    }

    const pins = cards
      .filter((c) => c.pin)
      .map((c) => ({
        card_id: cardIdByNumber.get(c.card_number),
        organization_id: orgId,
        pin: c.pin as string,
        updated_by: by,
      }));
    if (pins.length) {
      const { error: pError } = await supabase.from("fuel_card_pins").insert(pins);
      if (pError) throw pError;
    }
    console.log("Inserted fuel cards, handovers and PINs");

    // Старый ручной месячный учёт (`fuel_entries`) по машинам держателей: два месяца на
    // машину. Новых записей приложение не пишет, и полоса «факт против нормы» в реестре карт
    // считается уже по заправкам из выписок; эти строки — история, которую читают досье
    // машины и ассистент за месяцы без заправок основного топлива.
    const { count: fuelCount } = await supabase
      .from("fuel_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!fuelCount) {
      const { data: holderVehicles } = await supabase
        .from("vehicles")
        .select("id, assigned_employee_id, current_odometer")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null);
      // Целевой расход по каждому водителю: один заметно выше нормы (демо
      // перерасхода), остальные в пределах.
      const targets = [8.9, 12.4, 9.6, 8.6, 10.1, 9.2, 8.4, 9.9];
      const monthStart = (back: number) => {
        const d = new Date();
        d.setUTCDate(1);
        d.setUTCMonth(d.getUTCMonth() - back);
        return d.toISOString().slice(0, 10);
      };
      const entries: Record<string, unknown>[] = [];
      (holderVehicles ?? []).forEach((v) => {
        const idx = (cardDrivers ?? []).findIndex((d) => d.id === v.assigned_employee_id);
        if (idx < 0) return; // машины без карты не сидим
        const target = targets[idx % targets.length];
        const km = 1400 + idx * 60;
        const base = (v.current_odometer as number) - km;
        entries.push({
          organization_id: orgId,
          vehicle_id: v.id,
          period_month: monthStart(1),
          odometer: base,
          liters: Math.round(((target * km) / 100) * 0.98 * 10) / 10,
          recorded_by: by,
          comment: "",
        });
        entries.push({
          organization_id: orgId,
          vehicle_id: v.id,
          period_month: monthStart(0),
          odometer: v.current_odometer,
          liters: Math.round(((target * km) / 100) * 10) / 10,
          recorded_by: by,
          comment: "",
        });
      });
      // Две машины со СТАРОЙ историей ручного месячного учёта (`fuel_entries`). Экрана
      // этого учёта и напоминания об аномалии расхода больше нет (спек аудита по месяцам,
      // § 5): записи остались историей, её читают досье машины и ассистент. Первая:
      // только −14 и −13 месяцев (вся история старше года; у −13 км есть — соседний месяц).
      // Вторая: −14 и текущий месяц — разрыв в 13 месяцев: километры месяца берутся только
      // от показания ПРЕДЫДУЩЕГО календарного месяца (`legacyMonthsFromEntries`), поэтому
      // у текущей записи км и л/100 пусты, а не «140 л на 28 000 км = 0,5 л/100».
      const used = new Set(entries.map((e) => e.vehicle_id as string));
      const { data: spareVehicles } = await supabase
        .from("vehicles")
        .select("id, current_odometer")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("fleet_number")
        .limit(60);
      const [oldOnly, gap] = (spareVehicles ?? []).filter((v) => !used.has(v.id as string));
      // Одометр запасных машин бывает 0 — база не ниже 60 000, иначе check < 0.
      if (oldOnly) {
        const odo = Math.max(oldOnly.current_odometer as number, 60000);
        entries.push(
          { organization_id: orgId, vehicle_id: oldOnly.id, period_month: monthStart(14), odometer: odo - 31500, liters: 118.4, recorded_by: by, comment: "" },
          { organization_id: orgId, vehicle_id: oldOnly.id, period_month: monthStart(13), odometer: odo - 30000, liters: 131.9, recorded_by: by, comment: "" },
        );
      }
      if (gap) {
        const odo = Math.max(gap.current_odometer as number, 60000);
        entries.push(
          { organization_id: orgId, vehicle_id: gap.id, period_month: monthStart(14), odometer: odo - 28000, liters: 122.0, recorded_by: by, comment: "" },
          { organization_id: orgId, vehicle_id: gap.id, period_month: monthStart(0), odometer: odo, liters: 140.5, recorded_by: by, comment: "" },
        );
      }
      if (entries.length) {
        const { error: fErr } = await supabase.from("fuel_entries").insert(entries);
        if (fErr) throw fErr;
        console.log("Inserted", entries.length, "fuel entries for card holders");
      }
    }
  }

  // ── Digitaler Fahrzeugschein (283) ───────────────────────────────────────
  // Все состояния сразу на экране: зелёные копии, «ждёт подтверждения», «нет копии»,
  // тишина (отказ от копии, подмена), QR жёлтый и просроченный, копия у незакреплённого
  // и аннулированный оригинал. Выполняется ДО голой машины B-IMP 0001 и голого IMP01
  // (они заводятся ниже), так что остаются пустыми. Состояние пишем явно: RPC
  // dfz_recompute_state требует сессии, у сервисного ключа её нет.
  {
    const { count: dfzCount } = await supabase
      .from("vehicle_dfz")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (!dfzCount) {
      const { data: owner } = await supabase
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_owner", true)
        .maybeSingle();
      const by = (owner?.user_id as string | undefined) ?? null;
      const { data: dfzVehicles, error: dvErr } = await supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id, employees:assigned_employee_id(employee_code)")
        .eq("organization_id", orgId)
        .not("assigned_employee_id", "is", null)
        .neq("plate_number", "B-IMP 0001")
        .order("fleet_number")
        .limit(40);
      if (dvErr) throw dvErr;
      const assigned = (dfzVehicles ?? []).filter(
        (v) => (v.employees as unknown as { employee_code?: string } | null)?.employee_code !== "IMP01",
      );
      const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

      if (assigned.length < 12) {
        console.log(`DFZ seed: only ${assigned.length} vehicles with a driver, need 12 — skipped`);
      } else {
        const veh = assigned.slice(0, 12);
        // «Чужие» водители: сотрудники без этой машины (для stray и подмены).
        const { data: strayPool } = await supabase
          .from("employees")
          .select("id")
          .eq("organization_id", orgId)
          .neq("employee_code", "IMP01")
          .is("archived_at", null)
          .not("id", "in", `(${assigned.map((v) => v.assigned_employee_id).join(",")})`)
          .order("employee_code")
          .limit(2);
        const stray = (strayPool ?? []).map((e) => e.id as string);
        // Если свободных сотрудников нет — берём водителей машин вне матрицы (11-я/12-я не нужны).
        const fallback = assigned.slice(12).map((v) => v.assigned_employee_id as string);
        const strayA = stray[0] ?? fallback[0] ?? null;
        const strayB = stray[1] ?? fallback[1] ?? strayA;

        type Ev = {
          kind: string; employee_id?: string | null; occurred_on: string; link_sent?: boolean;
          relief_until?: string | null; note?: string; source?: "human" | "system";
        };
        const full = (v: string, e: Ev) => ({
          organization_id: orgId,
          vehicle_id: v,
          kind: e.kind,
          employee_id: e.employee_id ?? null,
          occurred_on: e.occurred_on,
          link_sent: e.link_sent ?? false,
          relief_until: e.relief_until ?? null,
          note: e.note ?? "",
          source: e.source ?? "human",
          recorded_by: by,
        });
        const drv = (i: number) => veh[i].assigned_employee_id as string;
        const active = (a: number) => ({ state: "active", qr: day(a - 1), act: day(a), inv: null as string | null });
        const confirmed = (i: number, a: number, linkSent = false): Ev[] => [
          { kind: "qr_issued", occurred_on: day(a - 1) },
          { kind: "activated", occurred_on: day(a) },
          { kind: "copy_issued", employee_id: drv(i), occurred_on: day(a + 1), link_sent: linkSent },
          { kind: "copy_confirmed", employee_id: drv(i), occurred_on: day(a + 2) },
        ];
        const plan: { i: number; st: { state: string; qr: string | null; act: string | null; inv: string | null }; ev: Ev[]; note?: string }[] = [
          { i: 0, st: active(-40), ev: confirmed(0, -40, true), note: "Офисный телефон, Диспетчер" },
          { i: 1, st: active(-35), ev: confirmed(1, -35) },
          { i: 2, st: active(-30), ev: confirmed(2, -30) },
          { i: 3, st: active(-20), ev: confirmed(3, -20) },
          { i: 4, st: active(-15), ev: [
            { kind: "qr_issued", occurred_on: day(-16) }, { kind: "activated", occurred_on: day(-15) },
            { kind: "copy_issued", employee_id: drv(4), occurred_on: day(-3) },
          ] },
          { i: 5, st: active(-14), ev: [
            { kind: "qr_issued", occurred_on: day(-15) }, { kind: "activated", occurred_on: day(-14) },
          ] },
          { i: 6, st: active(-25), ev: [
            { kind: "qr_issued", occurred_on: day(-26) }, { kind: "activated", occurred_on: day(-25) },
            { kind: "copy_waived", employee_id: drv(6), occurred_on: day(-24), note: "Водитель без смартфона" },
          ] },
          { i: 7, st: { state: "qr_issued", qr: day(-8), act: null, inv: null }, ev: [{ kind: "qr_issued", occurred_on: day(-8) }] },
          { i: 8, st: { state: "qr_issued", qr: day(-12), act: null, inv: null }, ev: [{ kind: "qr_issued", occurred_on: day(-12) }] },
          { i: 9, st: active(-22), ev: [
            { kind: "qr_issued", occurred_on: day(-23) }, { kind: "activated", occurred_on: day(-22) },
            // Закреплённый свою копию имеет — молчит только «лишняя» у чужого.
            { kind: "copy_issued", employee_id: drv(9), occurred_on: day(-22) },
            { kind: "copy_confirmed", employee_id: drv(9), occurred_on: day(-21) },
            ...(strayA ? [
              { kind: "copy_issued", employee_id: strayA, occurred_on: day(-21) },
              { kind: "copy_confirmed", employee_id: strayA, occurred_on: day(-20) },
            ] : []),
          ] },
          { i: 10, st: active(-12), ev: [
            { kind: "qr_issued", occurred_on: day(-13) }, { kind: "activated", occurred_on: day(-12) },
            { kind: "copy_issued", employee_id: drv(10), occurred_on: day(-12) },
            { kind: "copy_confirmed", employee_id: drv(10), occurred_on: day(-11) },
            ...(strayB ? [
              { kind: "copy_issued", employee_id: strayB, occurred_on: day(-2), relief_until: day(10), note: "Подмена на время отпуска" },
              { kind: "copy_confirmed", employee_id: strayB, occurred_on: day(-1) },
            ] : []),
          ] },
          { i: 11, st: { state: "invalid", qr: day(-61), act: day(-60), inv: day(-5) }, ev: [
            { kind: "qr_issued", occurred_on: day(-61) }, { kind: "activated", occurred_on: day(-60) },
            { kind: "copy_issued", employee_id: drv(11), occurred_on: day(-59) },
          ] },
        ];

        for (const p of plan) {
          const vid = veh[p.i].id as string;
          // Строки одной машины однородны по набору ключей (full), но вставляем по одной:
          // родитель нужен до системного ребёнка, порядок created_at задаёт порядок журнала.
          for (const e of p.ev) {
            const { error: evErr } = await supabase.from("vehicle_dfz_events").insert(full(vid, e));
            if (evErr) throw evErr;
          }
          if (p.i === 11) {
            const { data: inv, error: invErr } = await supabase
              .from("vehicle_dfz_events")
              .insert(full(vid, { kind: "invalidated", occurred_on: day(-5), note: "Телефон потерян" }))
              .select("id")
              .single();
            if (invErr) throw invErr;
            const { error: kidErr } = await supabase.from("vehicle_dfz_events").insert({
              ...full(vid, { kind: "copy_revoked", employee_id: drv(11), occurred_on: day(-5), source: "system" }),
              parent_event_id: inv.id,
            });
            if (kidErr) throw kidErr;
          }
          const { error: stErr } = await supabase.from("vehicle_dfz").insert({
            vehicle_id: vid,
            organization_id: orgId,
            state: p.st.state,
            qr_issued_on: p.st.qr,
            activated_on: p.st.act,
            invalidated_on: p.st.inv,
            holder_note: p.note ?? "",
            note: "",
            updated_by: by,
          });
          if (stErr) throw stErr;
        }

        // Телефоны участников: WhatsApp-путь без номера не покажешь. Один водитель — с
        // заведомо нечитаемым номером («номер не разобран»). Заполненные не трогаем.
        const phoneFor: [string | null, string][] = [
          [drv(0), "+49 176 2345 6781"], [drv(1), "0176 3456 7812"], [drv(2), "+40 722 345 678"],
          [drv(3), "+49 151 4567 8123"], [drv(4), "0171 5678 1234"], [drv(5), "0176 123 / WA 0721 55"],
          [drv(6), "+40 744 567 812"], [strayA, "+49 160 6789 1234"], [strayB, "0162 7891 2345"],
        ];
        for (const [id, phone] of phoneFor) {
          if (!id) continue;
          const { error: phErr } = await supabase
            .from("employees")
            .update({ phone })
            .eq("id", id)
            .eq("phone", "");
          if (phErr) throw phErr;
        }
        console.log("Inserted Digitaler Fahrzeugschein states on", plan.length, "vehicles");
      }
    }
  }

  // ── Заправки из выписки: станции, договорные цены, строки (151) ──────────
  //
  // Зачем в сиде: без них «Заправки», карточка заправки и блок заправок в карточке
  // карты — пустые состояния, и обход маршрутов (`npm run qa:routes`) карточку
  // /fuel/transactions/[id] не отрисовывал вовсе — подставлять было нечего. Набор
  // маленький, но со всеми состояниями, которые ломают экраны: аннулированная строка,
  // строка без цены (AdBlue — цены на него нет) и строка без машины.
  // Всё топливо — под `orgId`, то есть под ГОЛОВОЙ KEP Pilot (230: данные топлива одни на
  // фирму, строку с id депо «Depot Süd» база отклоняет — `fuel_data_head_only`).
  {
    const { count: txCount } = await supabase
      .from("fuel_transactions")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    const { data: txCards } = await supabase
      .from("fuel_cards")
      .select("id, card_number, current_holder_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .not("current_holder_id", "is", null)
      .order("card_number")
      .limit(3);

    if (!txCount && txCards && txCards.length >= 2) {
      const { data: txOwner } = await supabase
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_owner", true)
        .maybeSingle();
      const by = txOwner?.user_id as string;
      const { data: driven } = await supabase
        .from("vehicles")
        .select("id, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null);
      const vehicleOf = new Map((driven ?? []).map((v) => [v.assigned_employee_id as string, v.id as string]));
      // Дата в поясе фирмы, а не в UTC: ночью по Берлину toISOString() даёт вчерашнее
      // число (правило проекта — todayIn(tz)). «sv-SE» печатает ровно «ГГГГ-ММ-ДД».
      const dayStr = (n: number) =>
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(
          new Date(Date.now() + n * 86400000),
        );

      // Станции переживают обнуление топлива (кнопка в кабинете их не трогает:
      // на них висят договорные цены). Поэтому вставка — upsert по тому же
      // ключу, что и у разбора выписки: иначе повторный сид на такой базе падал
      // на `fuel_stations_organization_id_provider_name_raw_key`.
      const { error: stationsErr } = await supabase
        .from("fuel_stations")
        .upsert([
          {
            organization_id: orgId,
            provider: "hoyer",
            name_raw: "Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren",
            short_name: "Großbeeren",
            address: "Am Golfplatz",
            postal_code: "14979",
            city: "Großbeeren",
            is_partner: false,
          },
          {
            organization_id: orgId,
            provider: "hoyer",
            name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau",
            short_name: "Wildau",
            address: "Chausseestr. 1",
            postal_code: "15745",
            city: "Wildau",
            is_partner: true,
          },
        ], { onConflict: "organization_id,provider,name_raw" });
      if (stationsErr) throw stationsErr;
      // Читаем после записи: upsert по конфликту возвращает не все строки.
      const { data: stations, error: stationsReadErr } = await supabase
        .from("fuel_stations")
        .select("id, short_name")
        .eq("organization_id", orgId)
        .eq("provider", "hoyer");
      if (stationsReadErr) throw stationsReadErr;
      const stationId = (short: string) => (stations ?? []).find((s) => s.short_name === short)!.id as string;

      // Период — последние две недели: попадает и в половинку счёта, и в «месяц».
      const periodFrom = dayStr(-13);
      const periodTo = dayStr(0);
      // База для всех станций плюс исключение по одной — ровно тот случай, который
      // экран цен обещает («база» и строки-исключения).
      // Цены тоже переживают обнуление (их вводил человек по бумажному договору),
      // а у таблицы стоит страж пересечения периодов: повторный сид падал на
      // `fuel_prices_overlap`. Снимаем свои прежние строки за тот же период —
      // сид описывает состояние базы, а не дописывает историю.
      const { error: pricesWipeErr } = await supabase
        .from("fuel_prices")
        .delete()
        .eq("organization_id", orgId)
        .eq("provider", "hoyer");
      if (pricesWipeErr) throw pricesWipeErr;
      const { data: prices, error: pricesErr } = await supabase
        .from("fuel_prices")
        .insert([
          { organization_id: orgId, provider: "hoyer", product: "diesel", valid_from: periodFrom, valid_to: periodTo, station_id: null, net_price: 1.7719, note: "", created_by: by },
          { organization_id: orgId, provider: "hoyer", product: "diesel", valid_from: periodFrom, valid_to: periodTo, station_id: stationId("Wildau"), net_price: 1.7412, note: "", created_by: by },
        ])
        .select("id, station_id, net_price");
      if (pricesErr) throw pricesErr;
      const basePrice = (prices ?? []).find((p) => p.station_id === null)!;
      const stationPrice = (prices ?? []).find((p) => p.station_id !== null)!;

      type SeedTx = {
        card: number;
        ago: number;
        at: string;
        liters: number;
        product: "diesel" | "adblue";
        station: string;
        gross: number;
        void?: boolean;
        noVehicle?: boolean;
      };
      const plan: SeedTx[] = [
        { card: 0, ago: 12, at: "06:41", liters: 62.4, product: "diesel", station: "Großbeeren", gross: 118.65 },
        { card: 0, ago: 9, at: "17:22", liters: 58.1, product: "diesel", station: "Wildau", gross: 109.3 },
        { card: 0, ago: 5, at: "07:05", liters: 64.9, product: "diesel", station: "Großbeeren", gross: 123.4 },
        { card: 0, ago: 2, at: "19:48", liters: 9.8, product: "adblue", station: "Großbeeren", gross: 12.6 },
        { card: 1, ago: 11, at: "08:13", liters: 55.2, product: "diesel", station: "Wildau", gross: 104.8 },
        { card: 1, ago: 8, at: "06:02", liters: 61.7, product: "diesel", station: "Großbeeren", gross: 117.2 },
        { card: 1, ago: 4, at: "21:36", liters: 12.5, product: "diesel", station: "Wildau", gross: 23.9, void: true },
        { card: 1, ago: 1, at: "07:44", liters: 59.3, product: "diesel", station: "Wildau", gross: 112.6 },
        { card: 2, ago: 7, at: "09:18", liters: 48.6, product: "diesel", station: "Großbeeren", gross: 92.4, noVehicle: true },
        { card: 2, ago: 3, at: "16:55", liters: 51.2, product: "diesel", station: "Wildau", gross: 97.3, noVehicle: true },
      ];

      const { data: statement, error: statementErr } = await supabase
        .from("fuel_statements")
        .insert({
          organization_id: orgId,
          provider: "hoyer",
          file_name: "Umsatzliste_demo.xlsx",
          file_sha256: "seed".padEnd(64, "0"),
          period_from: periodFrom,
          period_to: periodTo,
          rows_total: plan.length,
          rows_new: plan.length,
          rows_known: 0,
          uploaded_by: by,
        })
        .select("id")
        .single();
      if (statementErr) throw statementErr;

      const nowIso = new Date().toISOString();
      const txRows = plan.map((p) => {
        const card = txCards[Math.min(p.card, txCards.length - 1)];
        const holder = card.current_holder_id as string;
        const vehicleId = p.noVehicle ? null : (vehicleOf.get(holder) ?? null);
        const price = p.product === "diesel" ? (p.station === "Wildau" ? stationPrice : basePrice) : null;
        const netPrice = price ? Number(price.net_price) : null;
        const local = `${dayStr(-p.ago)}T${p.at}`;
        // Привязка и цена — то же, что посчитал бы резолвер (src/lib/fuel-audit/resolve.ts):
        // карта → держатель → его машина, цена станции, иначе базовая.
        // Все строки с ОДНИМ набором ключей: PostgREST в пакетной вставке подставляет
        // NULL вместо умолчания схемы там, где ключа в строке нет (AGENTS.md).
        return {
          organization_id: orgId,
          statement_id: statement.id as string,
          provider: "hoyer",
          card_number_raw: card.card_number,
          card_label_raw: `KURIER ${p.card + 1}`,
          occurred_local: local,
          // +02:00 — берлинское лето: сид демонстрационный, важно лишь чтобы время в
          // списке совпадало с временем «из файла».
          occurred_at: new Date(`${local}:00+02:00`).toISOString(),
          liters: p.liters,
          product: p.product,
          product_raw: p.product === "adblue" ? "AdBlue" : "Diesel",
          pump_amount_gross: p.gross,
          station_id: stationId(p.station),
          card_id: card.id,
          employee_id: holder,
          vehicle_id: vehicleId,
          resolution: vehicleId ? "resolved" : "no_vehicle",
          resolved_at: nowIso,
          vehicle_override_id: null,
          override_note: "",
          override_by: null,
          override_at: null,
          price_id: price?.id ?? null,
          net_price: netPrice,
          net_amount: netPrice == null ? null : Math.round(p.liters * netPrice * 100) / 100,
          voided_at: p.void ? nowIso : null,
          voided_by: p.void ? by : null,
          void_reason: p.void ? "Doppelbuchung des Anbieters" : "",
        };
      });
      const { error: txErr } = await supabase.from("fuel_transactions").insert(txRows);
      if (txErr) throw txErr;
      console.log("Inserted", txRows.length, "fuel transactions, 1 statement, 2 stations, 2 prices");
    }
  }

  // ── Обход одометра, ёмкости и нормы по продуктам (157) ───────────────────
  //
  // Зачем в сиде: расход машины считается по ИНТЕРВАЛАМ между точками одометра, а
  // точек после сброса базы не было вовсе — ни одного интервала, ни одного расхода,
  // и аудиту нечего находить. Без этого блока фазы 2 и 3 после `npm run db:reset`
  // выглядят пустыми, будто не работают.
  //
  // Две точки за прошедшие месяцы плюс точка текущего месяца «сейчас» (обход законно
  // пишется и до конца месяца, решение 30): так последний интервал накрывает заправки
  // из выписки выше — они лежат в последних двух неделях, и без третьей точки остались
  // бы «после последнего показания», то есть без расхода.
  //
  // И ГЛАВНОЕ — часть машин остаётся ГОЛОЙ намеренно: без второй точки, без нормы и
  // без бака. Богатый сид прячет пустые состояния: ровно так пустой список «Договор…»
  // доехал до прода (docs/testing-policy.md). Экран обязан показывать «расход ещё не
  // считается, потому что…» на живых данных, а не только в теории.
  {
    const { count: odoCount } = await supabase
      .from("vehicle_odometer_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    const { data: odoOwner } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .maybeSingle();
    const odoBy = odoOwner?.user_id as string | undefined;

    const { data: roundVehicles } = await supabase
      .from("vehicles")
      .select("id, plate_number, fuel_type, current_odometer")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number")
      .limit(200);

    // Голые: две последние машины списка и машина из импорта (B-IMP 0001). Первой
    // дадим ОДНУ точку (есть показание, но интервала нет), второй и импортной — ни
    // одной: это два разных пустых состояния, и на экране они пишутся по-разному.
    // Выбор стоит ВЫШЕ проверки на пустоту журнала: голыми они обязаны остаться и
    // тогда, когда точки уже засеяны, иначе базовый сид машин (он ставит норму всем
    // подряд) молча вернул бы им норму и спрятал «норма не задана».
    const tail = (roundVehicles ?? []).slice(-2);
    const singlePoint = tail[0];
    const noPoints = new Set<string>([
      tail[1]?.id as string,
      ...(roundVehicles ?? []).filter((v) => v.plate_number === "B-IMP 0001").map((v) => v.id as string),
    ].filter(Boolean));
    const bare = new Set<string>([...noPoints, singlePoint?.id as string].filter(Boolean));

    if (!odoCount && odoBy && roundVehicles && roundVehicles.length >= 6) {
      // Машина, по которой уже есть заправки из выписки: ей дадим тесную норму, чтобы
      // расход по интервалу лёг ВЫШЕ нормы с допуском и у аудита была живая находка,
      // а не пустой экран «отклонений нет».
      const { data: txVehicles } = await supabase
        .from("fuel_transactions")
        .select("vehicle_id")
        .eq("organization_id", orgId)
        .not("vehicle_id", "is", null)
        .limit(50);
      const overspender = (txVehicles ?? []).map((r) => r.vehicle_id as string)[0] ?? null;

      // Последний день месяца, 23:59 по Берлину. Пояс демонстрационный (как у заправок
      // выше): важно, чтобы точка стояла концом своего месяца, а не серединой суток UTC.
      const monthEnd = (back: number) => {
        const now = new Date();
        const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 0));
        const mm = String(last.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(last.getUTCDate()).padStart(2, "0");
        return new Date(`${last.getUTCFullYear()}-${mm}-${dd}T23:59:00+02:00`).toISOString();
      };
      const nowIso = new Date().toISOString();

      const points: Record<string, unknown>[] = [];
      const normUpdates: { id: string; patch: Record<string, unknown> }[] = [];

      roundVehicles.forEach((v, i) => {
        const id = v.id as string;
        if (noPoints.has(id)) return; // ни одной точки — и ни нормы, ни бака
        const odo = Math.max((v.current_odometer as number) ?? 0, 60000);
        const electric = v.fuel_type === "electric";

        if (singlePoint && id === (singlePoint.id as string)) {
          // Одна точка: показание есть, интервала нет — «нужна вторая точка».
          points.push({
            organization_id: orgId, vehicle_id: id, odometer: odo,
            recorded_at: monthEnd(1), recorded_by: odoBy, comment: "", source: "monthly_round",
          });
          return;
        }

        // Пробег за месяц — разный у машин, чтобы расход не был одинаковым у всего
        // парка: от 1500 до 2600 км, детерминированно по позиции в списке.
        const kmPrev = 1500 + (i % 6) * 220;
        const kmThis = 1400 + ((i + 3) % 6) * 200;
        points.push(
          {
            organization_id: orgId, vehicle_id: id, odometer: Math.max(0, odo - kmThis - kmPrev),
            recorded_at: monthEnd(2), recorded_by: odoBy, comment: "", source: "monthly_round",
          },
          {
            organization_id: orgId, vehicle_id: id, odometer: Math.max(0, odo - kmThis),
            recorded_at: monthEnd(1), recorded_by: odoBy, comment: "", source: "monthly_round",
          },
          {
            organization_id: orgId, vehicle_id: id, odometer: odo,
            recorded_at: nowIso, recorded_by: odoBy, comment: "", source: "monthly_round",
          },
        );

        // Ёмкости и нормы по продуктам (решения 1 и 28). Голым машинам НЕ ставим —
        // именно на них видно «бак не задан» и «норма не задана».
        const patch: Record<string, unknown> = electric
          ? { battery_kwh: 60 + (i % 3) * 15, avg_kwh_consumption: 22 + (i % 4) }
          : { tank_liters: 70 + (i % 3) * 10 };
        // AdBlue есть не у каждого дизеля — у трети парка, чтобы «нет данных по AdBlue»
        // тоже было видно на живых машинах.
        if (!electric && i % 3 === 0) {
          patch.adblue_tank_liters = 20;
          patch.avg_adblue_consumption = 1.2;
        }
        // Тесная норма у машины с заправками — ради одной честной находки перерасхода.
        if (!electric && id === overspender) patch.avg_fuel_consumption = 6.5;
        normUpdates.push({ id, patch });
      });

      if (points.length) {
        const { error: odoErr } = await supabase.from("vehicle_odometer_entries").insert(points);
        if (odoErr) throw odoErr;
      }
      // По одной машине за раз: PostgREST в пакете строит один запрос по объединению
      // ключей и подставил бы NULL там, где ключа в строке нет (электро и дизель здесь
      // заполняют РАЗНЫЕ колонки).
      for (const u of normUpdates) {
        const { error: upErr } = await supabase.from("vehicles").update(u.patch).eq("id", u.id);
        if (upErr) throw upErr;
      }
      console.log(
        "Inserted", points.length, "odometer rounds;", normUpdates.length,
        "vehicles got tanks and norms;", bare.size, "left bare on purpose",
      );
    }

    // Голым машинам норму СНИМАЕМ. Базовый сид машин выдаёт `avg_fuel_consumption`
    // всем подряд, и без этого шага «норма не задана» не увидеть ни на одной машине
    // пилота, кроме импортной: экран «почему расхода ещё нет» (решение 34) считался
    // бы проверенным, ни разу не отрисовавшись с данными. Шаг идемпотентный и живёт
    // отдельно от проверки журнала: точки могли быть засеяны раньше, чем появился
    // этот блок.
    const staleNorm = (roundVehicles ?? []).filter(
      (v) => bare.has(v.id as string) && (v.fuel_type as string) !== "electric",
    );
    for (const v of staleNorm) {
      const { error: clrErr } = await supabase
        .from("vehicles")
        .update({ avg_fuel_consumption: null, avg_adblue_consumption: null, adblue_tank_liters: null })
        .eq("id", v.id)
        .not("avg_fuel_consumption", "is", null);
      if (clrErr) throw clrErr;
    }
    if (staleNorm.length) console.log("Cleared norms on", staleNorm.length, "bare vehicles");
  }

  // ── Живой перепробег: чтобы правило K было чем проверить (159) ────────────
  //
  // Правило K (с 12.10 — за КАЛЕНДАРНЫЙ МЕСЯЦ, `src/lib/fuel-audit/month-km.ts`) молчит,
  // если недостаёт любой из трёх вещей, — молча, потому что «отклонений нет» и «считать
  // нечем» в списке находок неразличимы:
  //   • норма тура и `extra_km` водителя — их ставят блоки выше; день без любого из
  //     чисел на отрезке заглушает машину целиком;
  //   • дни, в которые ЭТОТ водитель вёл СВОЙ тур, а машина была закреплена за ним;
  //   • два НАСТОЯЩИХ показания одометра вокруг месяца, между ними не меньше 14 дней,
  //     и без находки P по машине (мусор в показаниях объясняет любой перепробег).
  // Берём ПРЕДЫДУЩИЙ месяц и ставим показания на его границы: текущий месяц в первые
  // две недели даёт слишком короткий отрезок, и находки в свежем сиде не было бы.
  // Заправки внутри месяца K больше не нужны, но остаются: без правдоподобных литров
  // на эти километры сработало бы P (коридор расхода), а оно K и заглушает.
  {
    // Границы половины — в поясе фирмы, через Intl, а не прибитым «+02:00»: сид,
    // запущенный зимой, промахнулся бы мимо границы на час, интервал стал бы
    // «оценочным», и K замолчало бы — ровно тот тихий отказ, ради которого блок и
    // написан. Двухпроходный расчёт — как в src/lib/fuel-audit/normalize.ts.
    const TZ = "Europe/Berlin";
    const offsetMinutes = (at: Date) => {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: TZ, hour12: false,
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      }).formatToParts(at);
      const p = Object.fromEntries(parts.map((x) => [x.type, x.value])) as Record<string, string>;
      const asUtc = Date.UTC(
        Number(p.year), Number(p.month) - 1, Number(p.day),
        Number(p.hour) % 24, Number(p.minute), Number(p.second),
      );
      return (asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000;
    };
    const toUtcIso = (local: string) => {
      const [date, time] = local.split("T");
      const [y, m, d] = date.split("-").map(Number);
      const [h, mi] = time.split(":").map(Number);
      const guess = Date.UTC(y, m - 1, d, h, mi);
      let off = offsetMinutes(new Date(guess));
      off = offsetMinutes(new Date(guess - off * 60000));
      return new Date(guess - off * 60000).toISOString();
    };
    const pad = (n: number) => String(n).padStart(2, "0");
    const isoDay = (at: Date) =>
      `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
    const plusDaysIso = (day: string, n: number) => {
      const [y, m, d] = day.split("-").map(Number);
      return isoDay(new Date(Date.UTC(y, m - 1, d + n)));
    };

    const berlinToday = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date());
    const [ty, tm] = berlinToday.split("-").map(Number);
    // Предыдущий календарный месяц. Верхняя граница ИСКЛЮЧАЮЩАЯ: показание в полночь
    // первого числа текущего месяца — «первое не раньше последнего дня» для расчёта.
    const prevMonthFirst = new Date(Date.UTC(ty, tm - 2, 1));
    const prev = {
      from: `${prevMonthFirst.getUTCFullYear()}-${pad(prevMonthFirst.getUTCMonth() + 1)}-01`,
      toExcl: `${ty}-${pad(tm)}-01`,
    };
    const fromAt = toUtcIso(`${prev.from}T00:00`);
    const toAt = toUtcIso(`${prev.toExcl}T00:00`);

    // Идемпотентность: точка ровно на нижней границе месяца — след этого блока.
    const { data: kMark } = await supabase
      .from("vehicle_odometer_entries")
      .select("id")
      .eq("organization_id", orgId)
      .eq("recorded_at", fromAt)
      .limit(1);

    if (!kMark?.length) {
      const { data: kOwner } = await supabase
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_owner", true)
        .maybeSingle();
      const kBy = kOwner?.user_id as string | undefined;

      const { data: normTours } = await supabase
        .from("tours")
        .select("assigned_employee_id, km_norm")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .not("km_norm", "is", null)
        .not("assigned_employee_id", "is", null);
      // У водителя бывает несколько туров, и нормы за день СКЛАДЫВАЮТСЯ («водитель —
      // якорь»): ожидание считается по сумме, иначе оно занижено и находка — ложная.
      const normByDriver = new Map<string, number>();
      for (const t of normTours ?? []) {
        const id = t.assigned_employee_id as string;
        normByDriver.set(id, (normByDriver.get(id) ?? 0) + Number(t.km_norm));
      }
      const { data: extraEmp } = await supabase
        .from("employees")
        .select("id, extra_km")
        .eq("organization_id", orgId)
        .not("extra_km", "is", null);
      const extraById = new Map((extraEmp ?? []).map((e) => [e.id as string, Number(e.extra_km)]));

      // Дизель: заправку в интервал мы положим дизельную (см. про P выше).
      const { data: kVehicles } = await supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id, current_odometer")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .eq("fuel_type", "diesel")
        .not("assigned_employee_id", "is", null)
        .order("fleet_number");
      const pick = (kVehicles ?? []).find((v) => {
        const drv = v.assigned_employee_id as string;
        return normByDriver.has(drv) && extraById.has(drv) && Number(v.current_odometer) > 0;
      });

      const { data: kStatement } = await supabase
        .from("fuel_statements")
        .select("id")
        .eq("organization_id", orgId)
        .order("id")
        .limit(1)
        .maybeSingle();

      if (pick && kBy) {
        const driver = pick.assigned_employee_id as string;
        const dayKm = (normByDriver.get(driver) as number) + (extraById.get(driver) as number);
        // Рабочие дни месяца (пн–пт, как `planDays` при неделе mon_fri). Праздники
        // земли НЕ вычитаем: `expectedKm` вычтет их сам, ожидание станет меньше —
        // ошибка в безопасную сторону, находка от неё только увереннее.
        let workDays = 0;
        for (let d = prev.from; d < prev.toExcl; d = plusDaysIso(d, 1)) {
          const [yy, mm, dd] = d.split("-").map(Number);
          const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
          if (dow >= 1 && dow <= 5) workDays++;
        }
        // Факт на 40 % выше ожидания: допуск по умолчанию 15 %, и находка должна
        // пережить праздник внутри месяца, лишний день плана на границе и правку допуска.
        const overrunKm = Math.round(workDays * dayKm * 1.4);
        const nowOdo = Number(pick.current_odometer);
        const daysAfter = Math.max(1, Math.round((Date.now() - Date.parse(toAt)) / 86400000));
        const tailKm = Math.max(120, daysAfter * 85);
        const chain = [
          { at: new Date(Date.parse(fromAt) - 45 * 86400000).toISOString(), odo: nowOdo - tailKm - overrunKm - 2700 },
          { at: new Date(Date.parse(fromAt) - 15 * 86400000).toISOString(), odo: nowOdo - tailKm - overrunKm - 1200 },
          { at: fromAt, odo: nowOdo - tailKm - overrunKm },
          { at: toAt, odo: nowOdo - tailKm },
          { at: new Date().toISOString(), odo: nowOdo },
        ];

        if (workDays > 0 && chain[0].odo > 1000) {
          // Цепочку ЭТОЙ машины переписываем целиком: её километры между границами
          // месяца задаёт этот блок, а точки обхода с другими числами дали бы
          // показание меньше предыдущего. Машина одна и она — образец находки.
          // `.select("id")` обязателен: отказ прав на delete — это ноль строк БЕЗ
          // ошибки, и без проверки блок «сработал бы» на неудалённых точках.
          const { data: dropped, error: dropErr } = await supabase
            .from("vehicle_odometer_entries")
            .delete()
            .eq("organization_id", orgId)
            .eq("vehicle_id", pick.id)
            .select("id");
          if (dropErr) throw dropErr;

          const { error: kOdoErr } = await supabase.from("vehicle_odometer_entries").insert(
            chain.map((p) => ({
              organization_id: orgId,
              vehicle_id: pick.id,
              odometer: p.odo,
              recorded_at: p.at,
              recorded_by: kBy,
              comment: "",
              source: "monthly_round",
            })),
          );
          if (kOdoErr) throw kOdoErr;

          // Заправки внутри интервала. У них две работы, и обе обязательны:
          //   • без заправки своего продукта километры интервала не считаются ВООБЩЕ
          //     (`consumptionForPeriod` вернёт null) — правилу нечего сравнивать;
          //   • литров должно быть ПРАВДОПОДОБНОЕ количество. Одна заправка на три
          //     тысячи километров — это 2 л/100 км, а это коридор правила P (5…35):
          //     машина с находкой P выпадает из K целиком («мусор в показаниях
          //     объясняет любой перепробег, сначала чинят одометр»). Первая версия
          //     блока молчала ровно поэтому — и молчала ТИХО, как и всё здесь.
          // Считаем по 9,2 л/100 км — середина коридора и обычный расход фургона.
          const { data: inWindow } = await supabase
            .from("fuel_transactions")
            .select("liters")
            .eq("organization_id", orgId)
            .eq("vehicle_id", pick.id)
            .eq("product", "diesel")
            .is("voided_at", null)
            .gt("occurred_at", fromAt)
            .lte("occurred_at", toAt);
          const haveLiters = (inWindow ?? []).reduce((s, r) => s + Number(r.liters), 0);
          const needLiters = Math.round((overrunKm * 0.092 - haveLiters) * 100) / 100;

          if (needLiters > 0 && kStatement) {
            const { data: holderCard } = await supabase
              .from("fuel_cards")
              .select("id, card_number")
              .eq("organization_id", orgId)
              .eq("status", "active")
              .eq("current_holder_id", driver)
              .order("card_number")
              .limit(1)
              .maybeSingle();
            const { data: anyCard } = holderCard
              ? { data: holderCard }
              : await supabase
                  .from("fuel_cards")
                  .select("id, card_number")
                  .eq("organization_id", orgId)
                  .eq("status", "active")
                  .order("card_number")
                  .limit(1)
                  .maybeSingle();
            const { data: anyStation } = await supabase
              .from("fuel_stations")
              .select("id")
              .eq("organization_id", orgId)
              .order("id")
              .limit(1)
              .maybeSingle();

            if (anyCard) {
              // Бак фургона — около семидесяти литров: разносим по нескольким дням
              // месяца, как это и выглядит в выписке живой фирмы.
              const windowDays = Math.max(2, Math.round((Date.parse(toAt) - Date.parse(fromAt)) / 86400000));
              // Месяц — это пять-шесть сотен литров: не больше ~60 л за раз, иначе сид
              // сам родил бы «залито больше бака» (A2). Минуты в `T07:2n` — до десяти строк.
              const fills = Math.max(1, Math.min(10, Math.ceil(needLiters / 60)));
              const days = Array.from({ length: fills }, (_, n) =>
                plusDaysIso(prev.from, Math.max(1, Math.floor(((windowDays - 1) * (n + 1)) / (fills + 1)))),
              ).filter((d, i, all) => d < prev.toExcl && all.indexOf(d) === i);
              const per = days.length ? Math.round((needLiters / days.length) * 100) / 100 : 0;

              if (days.length && per > 0) {
                const kTxRows = days.map((day, n) => {
                  const local = `${day}T07:2${n}`;
                  return {
                    organization_id: orgId,
                    statement_id: kStatement.id as string,
                    provider: "hoyer",
                    card_number_raw: anyCard.card_number as string,
                    card_label_raw: "KURIER K",
                    occurred_local: local,
                    occurred_at: toUtcIso(local),
                    liters: per,
                    product: "diesel",
                    product_raw: "Diesel",
                    pump_amount_gross: Math.round(per * 1.9 * 100) / 100,
                    station_id: (anyStation?.id as string) ?? null,
                    card_id: anyCard.id as string,
                    employee_id: driver,
                    vehicle_id: pick.id as string,
                    resolution: "resolved",
                    resolved_at: new Date().toISOString(),
                    vehicle_override_id: null,
                    override_note: "",
                    override_by: null,
                    override_at: null,
                    price_id: null,
                    net_price: null,
                    net_amount: null,
                    voided_at: null,
                    voided_by: null,
                    void_reason: "",
                  };
                });
                const { error: kTxErr } = await supabase.from("fuel_transactions").insert(kTxRows);
                if (kTxErr) throw kTxErr;
              }
            }
          }

          console.log(
            "Overrun demo:", pick.plate_number, `${prev.from}…${prev.toExcl}`,
            `expected ≈ ${workDays * dayKm} km, odometer ${overrunKm} km`,
            `(replaced ${dropped?.length ?? 0} points)`,
          );
        }
      }
    }
  }

  // ── Передачи авто: выдача, возврат, замена ───────────────────────────────
  // Без них раздел «История передач» в карточках машины и сотрудника пуст, и
  // увидеть, какие машины человек брал и отдавал, после сида негде.
  {
    const { count: hCount } = await supabase
      .from("vehicle_handovers")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!hCount) {
      const { data: owner } = await supabase
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_owner", true)
        .maybeSingle();
      const by = owner?.user_id as string;
      const { data: vans } = await supabase
        .from("vehicles")
        .select("id, plate_number, current_odometer, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null)
        .order("plate_number")
        .limit(3);
      const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString();

      // У первой машины полная история: выдали давно, вернули, выдали снова —
      // ровно тот случай, ради которого историю и заводили.
      const acts = (vans ?? []).flatMap((v, i) => {
        const base = (v.current_odometer as number) ?? 100000;
        const rows = [
          {
            organization_id: orgId,
            vehicle_id: v.id,
            from_employee_id: null as string | null,
            to_employee_id: (v.assigned_employee_id as string | null),
            odometer_km: Math.max(0, base - 12000 - i * 500),
            reason: "reassignment",
            reason_note: null as string | null,
            note: "",
            status: "submitted",
            created_by: by,
            submitted_at: day(-180 - i * 10),
            fuel_percent: 80,
            fuel_liters: null as number | null,
            reading_source: "manual",
          },
        ];
        if (i === 0) {
          rows.push({
            organization_id: orgId,
            vehicle_id: v.id,
            from_employee_id: v.assigned_employee_id as string | null,
            to_employee_id: null as string | null,
            odometer_km: Math.max(0, base - 4000),
            reason: "scheduled",
            reason_note: null,
            note: "",
            status: "submitted",
            created_by: by,
            submitted_at: day(-40),
            fuel_percent: 55,
            fuel_liters: null,
            reading_source: "manual",
          });
          rows.push({
            organization_id: orgId,
            vehicle_id: v.id,
            from_employee_id: null as string | null,
            to_employee_id: v.assigned_employee_id as string | null,
            odometer_km: Math.max(0, base - 3800),
            reason: "reassignment",
            reason_note: null,
            note: "",
            status: "submitted",
            created_by: by,
            submitted_at: day(-38),
            fuel_percent: 95,
            fuel_liters: null,
            reading_source: "manual",
          });
        }
        return rows;
      });

      if (acts.length) {
        const { data: made, error: hErr } = await supabase
          .from("vehicle_handovers")
          .insert(acts)
          .select("id, to_employee_id, from_employee_id");
        if (hErr) console.log("handovers skipped:", hErr.message);
        else if (made) {
          // Подпись — росчерк-SVG в бакет signatures по боевому пути.
          const WAVE = "M 20 105 C 60 40, 100 145, 145 85 S 225 45, 262 98 S 340 128, 385 72";
          for (const act of made) {
            const png = await sharp(
              Buffer.from(
                `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${WAVE}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`,
              ),
            )
              .png()
              .toBuffer();
            const role = act.to_employee_id ? "driver_to" : "driver_from";
            const path = `${orgId}/${act.id}/${role}.png`;
            const up = await supabase.storage
              .from("signatures")
              .upload(path, png, { contentType: "image/png", upsert: true });
            if (up.error) continue;
            await supabase.from("vehicle_handover_signatures").insert({
              organization_id: orgId,
              handover_id: act.id,
              role,
              signer_employee_id: act.to_employee_id ?? act.from_employee_id,
              signer_name: "—",
              signature_path: path,
            });
          }
          console.log("Inserted", made.length, "vehicle handovers with signatures");
        }
      }
    }
  }

  // ——— По одной записи в модули, которые сид обходил стороной.
  //
  // Ремонты, рекламации и осмотры стояли пустыми, и из-за этого их страницы
  // с идентификатором (`/maintenance/[id]`, `/complaints/[id]`) не открывал
  // никто: обходу нечего было подставить в адрес. Три модуля целиком не
  // участвовали в проверке, и заметили это только сторожа.
  //
  // Правило: в сиде есть хотя бы одна запись КАЖДОГО модуля — иначе его
  // страницы не проверяет никто. См. docs/testing-system.md.
  {
    // Автор записи: владелец организации. Переменная userId объявлена выше в
    // другом блоке и сюда не дотягивается — берём из базы.
    const { data: ownerMember } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .limit(1)
      .maybeSingle();
    const recordedBy = ownerMember?.user_id as string | undefined;

    const { data: anyVehicle } = await supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1)
      .maybeSingle();

    // Ремонты здесь больше не заводим: с 248 их рождают только функции базы под
    // мастером (seedWorkshopRepairs, блок «Мастерская» выше). Страж повтора — по
    // рекламациям: «ремонтов нет» теперь не признак пустого сида.
    const { count: complaintCount } = await supabase
      .from("complaints")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (anyVehicle && recordedBy && !complaintCount) {
      const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

      await seedComplaintScenes(orgId, recordedBy);

      const { error: inspErr } = await supabase.from("vehicle_inspections").insert({
        organization_id: orgId,
        vehicle_id: anyVehicle.id,
        inspected_on: day(-3),
        notes: "Abfahrtkontrolle: замечаний нет",
      });
      if (inspErr) console.log("inspection skipped:", inspErr.message);
      else console.log("Inserted 1 vehicle inspection");
    }

    // Warenschaden (267) — свой страж повтора: база могла засеять жалобы до 267.
    const { count: wsCount } = await supabase
      .from("warenschaden_claims")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (recordedBy && !wsCount) await seedWarenschadenScenes(orgId, recordedBy);
  }

  // ——— Статистика активности (130): чтобы экраны /platform/stats на локале
  // не были пустыми. Только для двух аккаунтов, неделя событий.
  {
    const evalId = userIdByEmail.get("eval@kepwise.local");
    const petruId = userIdByEmail.get("petru@kepwise.local");
    if (evalId && petruId) {
      const paths = ["/fleet", "/employees", "/cards", "/fleet/[id]", "/employees/[id]", "/tools", "/daily", "/reminders"];
      const clicks = ["Добавить сотрудника", "link:/fleet/[id]", "Передать эту карту", "Сохранить", "link:/employees/[id]", "Записать пробег"];
      const events: Record<string, unknown>[] = [];
      for (let d = 0; d < 7; d++) {
        for (const [userId, n] of [[evalId, 6], [petruId, 3]] as [string, number][]) {
          for (let i = 0; i < n; i++) {
            const at = new Date(Date.now() - d * 86_400_000 - (i + 1) * 47 * 60_000).toISOString();
            const path = paths[(d + i) % paths.length];
            events.push({ organization_id: orgId, company_id: orgId, user_id: userId, kind: "view", name: path, path, device: i % 2 ? "phone" : "desktop", meta: {}, created_at: at });
            if (i % 2 === 0) {
              events.push({ organization_id: orgId, company_id: orgId, user_id: userId, kind: "click", name: clicks[(d + i) % clicks.length], path, device: "desktop", meta: {}, created_at: at });
            }
          }
        }
      }
      events.push({ organization_id: orgId, company_id: orgId, user_id: evalId, kind: "action", name: "addCardHandover", path: "addCardHandover", device: "desktop", meta: { result: "ok" }, created_at: new Date().toISOString() });
      const { error: evErr } = await supabase.from("usage_events").insert(events);
      if (evErr) console.log("usage_events skipped:", evErr.message);
      else console.log(`Inserted ${events.length} usage events`);
      const { error: prErr } = await supabase.from("presence").upsert([
        { user_id: evalId, organization_id: orgId, company_id: orgId, last_seen_at: new Date().toISOString(), path: "/fleet", device: "desktop" },
        { user_id: petruId, organization_id: orgId, company_id: orgId, last_seen_at: new Date(Date.now() - 3 * 3_600_000).toISOString(), path: "/cards", device: "phone" },
      ]);
      if (prErr) console.log("presence skipped:", prErr.message);
      else console.log("Inserted presence for 2 accounts");
    }
  }

  // ——— Увольнение с будущей датой (20.09): человек работает до последнего дня.
  //
  // Без этих двух записей на стенде нет НИ ОДНОГО состояния новой функции: ни
  // красной метки «Увольняется с …» в списке сотрудников, ни красной плашки с
  // «Отменить увольнение» в карточке, ни предупреждения об отпуске, который
  // заходит за дату ухода, ни кандидата для ночной задачи. Обходчик маршрутов,
  // ревьюеры /qa и проверка браузером видят ровно то, что лежит в базе, —
  // а `termination_type` после сида не стоял ни у кого.
  //
  // Первый — увольнение назначено через десять дней. Он выбран из тех, у кого
  // есть и машина, и тур, и топливная карта: суть решения владельца в том, что
  // техника остаётся за человеком до последнего дня, а не уходит в свободные в
  // момент оформления. Увидеть это можно только на том, кому есть что терять.
  //
  // Второй — дата ухода уже во вчера, а `archived_at` пуст: это кандидат для
  // `sweepDueDismissals`. Иначе ночную задачу на стенде не на ком попробовать,
  // и её первое срабатывание было бы сразу боевым, у клиента.
  //
  // `archived_by` и `archive_reason` оставляем пустыми намеренно: назначенное
  // увольнение их не заполняет (ветка `scheduled` в archiveEmployee) — их
  // проставит ночная задача. Основание обязательно: одна дата без него — это
  // конец срочного договора, и архивировать по ней нельзя (leaving.ts).
  {
    const { count: leavingCount } = await supabase
      .from("employees")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .not("termination_type", "is", null);

    if (!leavingCount) {
      // Дата в поясе фирмы, а не в UTC: ночью по Берлину toISOString() даёт
      // вчерашнее число (правило проекта — todayIn(tz)), и «сегодня + 10» стало
      // бы «сегодня + 9». «sv-SE» печатает ровно «ГГГГ-ММ-ДД».
      const dayStr = (n: number) =>
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(
          new Date(Date.now() + n * 86400000),
        );

      // Кого увольняем — спрашиваем у базы, а не считаем по номеру в списке:
      // машины, туры и карты раздают разные блоки сида и по разным сортировкам,
      // и «пятый водитель» у них не один и тот же человек.
      const { data: vehHolders } = await supabase
        .from("vehicles")
        .select("assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null);
      const { data: tourHolders } = await supabase
        .from("tours")
        .select("assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .not("assigned_employee_id", "is", null);
      const { data: cardHolders } = await supabase
        .from("fuel_cards")
        .select("current_holder_id")
        .eq("organization_id", orgId)
        .not("current_holder_id", "is", null);

      const hasTour = new Set((tourHolders ?? []).map((t) => t.assigned_employee_id as string));
      const hasCard = new Set((cardHolders ?? []).map((c) => c.current_holder_id as string));
      const equippedIds = [
        ...new Set((vehHolders ?? []).map((v) => v.assigned_employee_id as string)),
      ].filter((id) => hasTour.has(id) && hasCard.has(id));

      // Голый IMP01 сюда не попадёт по построению: у него нет ни машины, ни тура,
      // ни карты — и остаться пустым он обязан (docs/testing-policy.md).
      const { data: candidates } = equippedIds.length
        ? await supabase
            .from("employees")
            .select("id, full_name")
            .eq("organization_id", orgId)
            .is("archived_at", null)
            .in("id", equippedIds)
            .order("employee_code")
        : { data: [] as { id: string; full_name: string }[] };
      const pool = candidates ?? [];

      if (pool.length >= 2) {
        const leavesOn = dayStr(10);
        const { error: schedErr } = await supabase
          .from("employees")
          .update({ termination_type: "employer", employed_until: leavesOn })
          .eq("id", pool[0].id);
        if (schedErr) throw schedErr;

        const leftYesterday = dayStr(-1);
        const { error: dueErr } = await supabase
          .from("employees")
          .update({ termination_type: "employee", employed_until: leftYesterday })
          .eq("id", pool[1].id);
        if (dueErr) throw dueErr;

        console.log(
          `Scheduled dismissals: ${pool[0].full_name} — увольняется с ${leavesOn} (машина, тур и карта при нём); ` +
            `${pool[1].full_name} — дата ушла ${leftYesterday}, ждёт ночной задачи`,
        );
      } else {
        // Не молчим: если технику раздали иначе и пары не нашлось, состояния
        // новой функции на стенде снова нет — а это ровно то, ради чего блок.
        console.log("Scheduled dismissals skipped: нет двух сотрудников с машиной, туром и картой");
      }
    }
  }

  // ——— Годовой инструктаж: прошлогодний закрытый и черновик в работе.
  //
  // Четыре состояния, которых иначе не увидеть ни на экранах, ни в напоминаниях:
  //   • закрытая ведомость годичной давности — «просрочен» в напоминаниях (через
  //     год краснеет вся должность разом) и непустая история на карточке;
  //   • отсутствовавший в той ведомости — охваченным он НЕ считается, значит
  //     блок долгов показывает человека без охвата, а не ровный зелёный список;
  //   • черновик с частью подписей — обход, который можно продолжить, и живой
  //     шлагбаум закрытия (остальные строки ещё pending);
  //   • IMP01 в состав не попадает: он заводится ниже, последним.
  //
  // Порядок задают стражи миграции 153, и сид идёт тем же путём, что человек в
  // приложении: ведомость рождается только черновиком, участник — только в
  // 'pending', подпись появляется обновлением, а closed_at ставит сам страж при
  // переходе в 'closed'. Подписи кладём настоящими файлами в бакет signatures:
  // иначе выгрузка Nachweis честно показала бы «нет файла картинки» на каждом
  // участнике, и демо-данные выглядели бы поломкой.
  {
    const { count: briefingCount } = await supabase
      .from("staff_briefings")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (!briefingCount) {
      const adminId = userIdByEmail.get("admin@kepwise.local") ?? null;
      const { data: briefingDrivers } = await supabase
        .from("employees")
        .select("id, full_name")
        .eq("organization_id", orgId)
        .eq("job_role", "driver")
        .neq("employee_code", "IMP01")
        .limit(6);

      const roster = briefingDrivers ?? [];
      if (roster.length < 3) {
        console.log("staff briefings skipped: мало водителей в организации");
      } else {
        const iso = (d: Date) => d.toISOString().slice(0, 10);
        const SIGN_WAVE = "M 18 108 C 58 44, 98 148, 142 88 S 222 48, 258 100 S 338 130, 382 74";
        const signaturePng = async () =>
          sharp(
            Buffer.from(
              `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${SIGN_WAVE}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`,
            ),
          )
            .png()
            .toBuffer();
        const LOCALES = ["de", "ro", "ru", "pl", "tr", "en"];

        /** Подпись строки ведомости: файл в бакет по боевому пути, затем статус. */
        const sign = async (
          briefingId: string,
          participantId: string,
          employeeName: string,
          at: string,
          locale: string,
        ) => {
          const path = `${orgId}/briefing/${briefingId}/${participantId}.png`;
          const up = await supabase.storage
            .from("signatures")
            .upload(path, await signaturePng(), { contentType: "image/png", upsert: true });
          // Файл не лёг — строку всё равно подписываем: экраны читают базу, а в
          // выгрузке на месте картинки честно встанет плашка «нет файла».
          if (up.error) console.log("signature upload skipped:", up.error.message);
          const { error } = await supabase
            .from("staff_briefing_participants")
            .update({
              status: "signed",
              signature_path: path,
              signed_at: at,
              signer_name: employeeName,
              confirm_locale: locale,
            })
            .eq("id", participantId)
            .select("id");
          if (error) throw new Error(`briefing sign failed: ${error.message}`);
        };

        /** Ведомость с составом: только черновик — таким её создаёт и человек. */
        const draftBriefing = async (row: Record<string, unknown>) => {
          const { data: made, error } = await supabase
            .from("staff_briefings")
            .insert({ organization_id: orgId, created_by: adminId, job_roles: ["driver"], ...row })
            .select("id")
            .single();
          if (error || !made) throw new Error(`briefing insert failed: ${error?.message}`);
          const { data: parts, error: pErr } = await supabase
            .from("staff_briefing_participants")
            .insert(
              roster.map((e) => ({
                organization_id: orgId,
                briefing_id: made.id,
                employee_id: e.id,
                job_role: "driver",
                cycle_months: 12,
              })),
            )
            .select("id, employee_id");
          if (pErr || !parts) throw new Error(`briefing participants failed: ${pErr?.message}`);
          const named = parts.map((p) => ({
            ...p,
            name: roster.find((e) => e.id === p.employee_id)?.full_name ?? "—",
          }));
          return { id: made.id as string, participants: named };
        };

        // 1. Прошлогодняя закрытая: годовой срок вышел → напоминание «просрочен».
        const lastYear = new Date(Date.now() - 400 * 86_400_000);
        const past = await draftBriefing({
          category: "arbeitsschutz",
          title: "Jahresunterweisung Arbeitsschutz",
          content_summary:
            "Abfahrtkontrolle, Ladungssicherung, Verhalten bei Unfall und Panne, Ladungsdiebstahl",
          briefing_date: iso(lastYear),
          duration_minutes: 45,
          instructor_name: "Ruslan Chirtoaca",
          instructor_role: "Geschäftsführer",
          delivery_mode: "praesenz",
          comprehension_checked: true,
          questions_logged: true,
          material_name: "jahresunterweisung.pdf",
        });
        for (const [i, p] of past.participants.entries()) {
          if (i === past.participants.length - 1) {
            // Последний в тот день болел: отсутствие — не охват, и это видно.
            const { error } = await supabase
              .from("staff_briefing_participants")
              .update({ status: "absent", absent_reason: "krank" })
              .eq("id", p.id)
              .select("id");
            if (error) throw new Error(`briefing absent failed: ${error.message}`);
          } else {
            await sign(past.id, p.id, p.name, `${iso(lastYear)}T07:${20 + i * 4}:00Z`, LOCALES[i % LOCALES.length]);
          }
        }
        const { error: closeErr } = await supabase
          .from("staff_briefings")
          .update({ status: "closed" })
          .eq("id", past.id)
          .select("id");
        if (closeErr) throw new Error(`briefing close failed: ${closeErr.message}`);

        // 2. Черновик в работе: подписали двоих, остальные ждут обхода.
        const recent = new Date(Date.now() - 3 * 86_400_000);
        const draft = await draftBriefing({
          category: "fahrer_uvv",
          title: "UVV-Unterweisung Fahrer",
          content_summary: "Sichtprüfung, Reifen, Bremsen, Beladung, Rangieren mit Einweiser",
          briefing_date: iso(recent),
          duration_minutes: 30,
          instructor_name: "Petru Rusu",
          instructor_role: "Fuhrparkleiter",
        });
        for (const [i, p] of draft.participants.slice(0, 2).entries()) {
          await sign(draft.id, p.id, p.name, `${iso(recent)}T08:${15 + i * 7}:00Z`, LOCALES[i % LOCALES.length]);
        }
        // 3. Общий годовой инструктаж, проведён недавно и закрыт: без него
        // демо-фирма красная по главной обязательной теме, и состояние «в
        // порядке» на карточке сотрудника не отрисовывается ни разу.
        const twoMonthsAgo = new Date(Date.now() - 60 * 86_400_000);
        const general = await draftBriefing({
          category: "gesamtunterweisung",
          // Бланк Gesamt по должности состава (200): водительский.
          variant: "driver",
          title: "Jährliche Gesamtunterweisung",
          content_summary:
            "Arbeitsschutz am Arbeitsplatz, Brandschutz und Fluchtwege, sicheres Arbeiten mit Geräten, Erste Hilfe",
          briefing_date: iso(twoMonthsAgo),
          duration_minutes: 60,
          instructor_name: "Ruslan Chirtoaca",
          instructor_role: "Geschäftsführer",
          delivery_mode: "praesenz",
          comprehension_checked: true,
          questions_logged: true,
        });
        for (const [i, p] of general.participants.entries()) {
          await sign(general.id, p.id, p.name, `${iso(twoMonthsAgo)}T07:15:00Z`, LOCALES[i % LOCALES.length]);
        }
        const { error: generalCloseErr } = await supabase
          .from("staff_briefings")
          .update({ status: "closed" })
          .eq("id", general.id)
          .select("id");
        if (generalCloseErr) throw new Error(`briefing close failed: ${generalCloseErr.message}`);

        // 4. Поимённая ведомость (200): тема 8 — ежегодный инструктаж водителя
        // доставки — двум водителям по имени, черновик. Остальные водители без
        // темы 8 (жёлтое «скоро срок» до 31.12.2026), а у этих двоих в мастере
        // виден чип «в незакрытой ведомости».
        {
          const pair = roster.slice(0, 2);
          const { data: made, error } = await supabase
            .from("staff_briefings")
            .insert({
              organization_id: orgId,
              created_by: adminId,
              category: "fahrer_jahresunterweisung",
              variant: "driver",
              participant_mode: "people",
              job_roles: ["driver"],
              title: "Jährliche Unterweisung Paketzusteller und Kurierfahrer",
              content_summary: "Abfahrtkontrolle, Ladungssicherung, Parken am Zustellstopp, Heben und Tragen",
              briefing_date: iso(recent),
              instructor_name: "Petru Rusu",
              instructor_role: "Fuhrparkleiter",
              delivery_mode: "praesenz",
            })
            .select("id")
            .single();
          if (error || !made) throw new Error(`people briefing insert failed: ${error?.message}`);
          const { error: pErr } = await supabase.from("staff_briefing_participants").insert(
            pair.map((e) => ({
              organization_id: orgId,
              briefing_id: made.id,
              employee_id: e.id,
              job_role: "driver",
              cycle_months: 12,
            })),
          );
          if (pErr) throw new Error(`people briefing participants failed: ${pErr.message}`);
        }

        /**
         * Приёмная ведомость — на ОДНОГО человека (миграция 155). Отдельная
         * вставка, а не `draftBriefing`: тот раздаёт участников всему составу по
         * должности, а страж базы в приёмную ведомость никого, кроме её
         * человека, не пустит.
         */
        const hireBriefing = async (row: Record<string, unknown>, person: { id: string; name: string }) => {
          const { data: made, error } = await supabase
            .from("staff_briefings")
            .insert({
              organization_id: orgId,
              created_by: adminId,
              job_roles: ["driver"],
              hire_employee_id: person.id,
              delivery_mode: "praesenz",
              ...row,
            })
            .select("id")
            .single();
          if (error || !made) throw new Error(`hire briefing insert failed: ${error?.message}`);
          const { data: part, error: pErr } = await supabase
            .from("staff_briefing_participants")
            .insert({
              organization_id: orgId,
              briefing_id: made.id,
              employee_id: person.id,
              job_role: "driver",
              cycle_months: 12,
            })
            .select("id")
            .single();
          if (pErr || !part) throw new Error(`hire participant failed: ${pErr?.message}`);
          return { id: made.id as string, participantId: part.id as string };
        };

        // 4. Приём на работу: одна тема подписана и закрыта, вторая не
        // закончена. Оба состояния карточки сотрудника («подписано» и
        // «продолжить начатый») должны существовать в сиде — иначе их видит
        // только тот, кто пройдёт поток руками.
        const hirePerson = general.participants[0];
        if (hirePerson) {
          const hireDay = new Date(Date.now() - 20 * 86_400_000);
          const signedHire = await hireBriefing(
            {
              category: "datenschutz",
              title: "Datenschutzunterweisung",
              content_summary: "Umgang mit Empfängerdaten, Auskunftspflicht, Meldung von Vorfällen",
              briefing_date: iso(hireDay),
              duration_minutes: 30,
              instructor_name: "Ruslan Chirtoaca",
              instructor_role: "Geschäftsführer",
            },
            { id: hirePerson.employee_id as string, name: hirePerson.name },
          );
          await sign(signedHire.id, signedHire.participantId, hirePerson.name, `${iso(hireDay)}T09:00:00Z`, "ro");
          const { error: hireCloseErr } = await supabase
            .from("staff_briefings")
            .update({ status: "closed" })
            .eq("id", signedHire.id)
            .select("id");
          if (hireCloseErr) throw new Error(`hire briefing close failed: ${hireCloseErr.message}`);

          await hireBriefing(
            {
              category: "gleichbehandlung",
              title: "Gleichbehandlungsunterweisung (AGG)",
              content_summary: "Benachteiligungsverbot, Beschwerdestelle, Verpflichtungserklärung",
              briefing_date: iso(hireDay),
              duration_minutes: 20,
              instructor_name: "Ruslan Chirtoaca",
              instructor_role: "Geschäftsführer",
            },
            { id: hirePerson.employee_id as string, name: hirePerson.name },
          );
        }

        console.log(
          `Inserted 5 staff briefings: закрытая от ${iso(lastYear)} (${past.participants.length - 1} подписей, 1 отсутствие), черновик от ${iso(recent)} (2 из ${draft.participants.length}), общий годовой от ${iso(twoMonthsAgo)} и два приёмных (подписан + незакончен)`,
        );
      }
    }
  }

  // ── Длинная история отсутствий у одного водителя ──────────────────────────
  //
  // Лента отсутствий в карточке сотрудника с 20.09 показывает только три
  // последние записи, остальное прячется под «Показать ещё (N)»
  // (`absence-history-section.tsx`, PREVIEW_COUNT = 3). До этого блока в сиде
  // было пять отсутствий на всю фирму и максимум два на человека — кнопка не
  // появлялась ни у кого, и ни обходчик маршрутов, ни проверка глазами её не
  // видели. Состояние, которого нет в сиде, не проверяет никто.
  //
  // Восемь записей и обязательно в ДВУХ календарных годах: лента режется по
  // трём строкам СКВОЗЬ годы, и видно должно быть и это, и то, что спрятанная
  // часть не рвёт годовые заголовки с итогами. Смесь видов — отпуск, за свой
  // счёт, «другое», больничный — чтобы цветные метки ленты и годовые итоги
  // (отпуск считается в буднях, больничный в календарных днях) были на чём
  // посмотреть.
  {
    const { count: longAbsence } = await supabase
      .from("leaves")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("note", "Demo: Abwesenheitshistorie");

    if (!longAbsence) {
      // Год и месяц — в поясе фирмы, как у назначенных увольнений выше: в ночь
      // с 31 декабря UTC-дата уже следующего года, и «прошлый год» уехал бы.
      const [thisYear, thisMonth] = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" })
        .format(new Date())
        .split("-")
        .map(Number);
      /** Дата в месяце, отстоящем на n месяцев назад от текущего. */
      const monthsAgo = (n: number, day: number) => {
        const total = thisYear * 12 + (thisMonth - 1) - n;
        const y = Math.floor(total / 12);
        const m = (total % 12) + 1;
        return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      };
      // Отпуск и «за свой счёт» списываются только по будням (решение 12.09),
      // поэтому диапазон строится из будней, а не из календарных суток: суббота
      // в отпуске сбивала бы итог года.
      const weekday = (iso: string) => {
        const d = new Date(`${iso}T12:00:00Z`);
        while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
        return d.toISOString().slice(0, 10);
      };
      const workRange = (iso: string, workdays: number) => {
        const starts_on = weekday(iso);
        const d = new Date(`${starts_on}T12:00:00Z`);
        for (let left = workdays - 1; left > 0; ) {
          d.setUTCDate(d.getUTCDate() + 1);
          if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
        }
        return { starts_on, ends_on: d.toISOString().slice(0, 10) };
      };
      const calRange = (iso: string, days: number) => ({
        starts_on: iso,
        ends_on: new Date(Date.parse(`${iso}T12:00:00Z`) + (days - 1) * 86400000)
          .toISOString()
          .slice(0, 10),
      });

      // Кого нагружаем историей — спрашиваем у базы. Нужен человек, у которого
      // отсутствий ещё нет (иначе два блока сида дерутся за один экран), он не
      // увольняется, не в архиве и работает достаточно давно: запись раньше
      // приёма на работу — это не «длинная история», а противоречие в карточке.
      // Голый IMP01 сюда не попадёт: у него нет employed_since.
      const hiredBefore = monthsAgo(26, 1);
      const { data: busyLeaves } = await supabase
        .from("leaves")
        .select("employee_id")
        .eq("organization_id", orgId);
      const { data: busySick } = await supabase
        .from("sick_leaves")
        .select("employee_id")
        .eq("organization_id", orgId);
      const taken = new Set([
        ...(busyLeaves ?? []).map((r) => r.employee_id as string),
        ...(busySick ?? []).map((r) => r.employee_id as string),
      ]);
      const { data: drivers } = await supabase
        .from("employees")
        .select("id, full_name, employed_since")
        .eq("organization_id", orgId)
        .eq("job_role", "driver")
        .is("archived_at", null)
        .is("termination_type", null)
        .not("employed_since", "is", null)
        .order("employee_code");
      const hero = (drivers ?? []).find(
        (e) => !taken.has(e.id) && (e.employed_since as string) <= hiredBefore,
      );

      if (!hero) {
        // Не молчим: без этого человека кнопка «Показать ещё» на стенде не
        // появляется, и срез ленты снова никто не проверит.
        console.log(
          "Long absence history skipped: нет свободного водителя со стажем больше двух лет",
        );
      } else {
        const note = "Demo: Abwesenheitshistorie";
        // Этот год — три отпуска и «за свой счёт»; прошлый — отпуска, «другое»
        // и больничный. Месяцы берутся сдвигом от текущего, а не жёстко:
        // сид запускают в любое время года, и «февраль» в январе был бы будущим.
        const leaveRows = [
          { ...workRange(monthsAgo(2, 6), 5), leave_type: "vacation" },
          { ...workRange(monthsAgo(5, 14), 2), leave_type: "unpaid" },
          { ...workRange(monthsAgo(8, 9), 10), leave_type: "vacation" },
          { ...workRange(monthsAgo(14, 20), 1), leave_type: "other" },
          { ...workRange(monthsAgo(20, 11), 5), leave_type: "vacation" },
          { ...workRange(monthsAgo(23, 8), 4), leave_type: "vacation" },
        ].map((r) => ({
          organization_id: orgId,
          employee_id: hero.id,
          leave_type: r.leave_type,
          starts_on: r.starts_on,
          ends_on: r.ends_on,
          status: "approved",
          note,
        }));
        const { error: lvErr } = await supabase.from("leaves").insert(leaveRows);
        if (lvErr) throw new Error(`long absence leaves failed: ${lvErr.message}`);

        // Больничные — в календарных днях: болезнь выходных не знает.
        const sickRows = [
          calRange(monthsAgo(3, 12), 3),
          calRange(monthsAgo(17, 5), 5),
        ].map((r) => ({
          organization_id: orgId,
          employee_id: hero.id,
          starts_on: r.starts_on,
          ends_on: r.ends_on,
          note,
        }));
        const { error: skErr } = await supabase.from("sick_leaves").insert(sickRows);
        if (skErr) throw new Error(`long absence sick leaves failed: ${skErr.message}`);

        const years = [...new Set([...leaveRows, ...sickRows].map((r) => r.starts_on.slice(0, 4)))]
          .sort()
          .join(" и ");
        console.log(
          `Long absence history: ${hero.full_name} — ${leaveRows.length + sickRows.length} отсутствий за ${years} (лента режется по трём строкам, остальное под «Показать ещё»)`,
        );
      }
    }
  }

  // ── Штрафы (Bußgeld, 162): по одной строке на каждое состояние экрана ──────
  //
  // Состояние, которого нет в сиде, никто не проверяет: его не видит обходчик
  // маршрутов, не видят ревьюеры /qa и не видит человек, открывший экран. До
  // этого блока модуль на стенде был невидим — штрафов не было ни одного, и
  // список, карточка, статистика и лента напоминаний показывали пустоту.
  //
  // Поэтому строк больше, чем «для красоты»: каждая заводится ради конкретного
  // состояния, и у каждой в комментарии написано, что именно она показывает.
  // Покрыты все семь исходов fineStatus (получен, водитель определён, водитель
  // не установлен, передан в орган, оплачен, обжалован, ошибочный), все четыре
  // значения driver_source и пустое, обе корзины чипов с обеих сторон, оба
  // срока в ленте напоминаний (жёлтый и красный) и три состояния «через время»
  // из спека § 7: машина в архиве, водитель в архиве, нарушение в 23:50 по
  // Берлину.
  //
  // Голому IMP01 штрафов не заводим намеренно (docs/testing-policy.md): богатый
  // сид прячет пустые состояния.
  {
    const { count: fineCount } = await supabase
      .from("fines")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (!fineCount) {
      const adminId = userIdByEmail.get("admin@kepwise.local")!;
      // Даты — в поясе фирмы, а не в UTC: ночью по Берлину toISOString() даёт
      // вчерашнее число, и «срок через два дня» стал бы «через три». Тот же
      // способ, что у назначенных увольнений выше; «sv-SE» печатает ГГГГ-ММ-ДД.
      const fineDay = (n: number) =>
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(
          new Date(Date.now() + n * 86400000),
        );
      // Смещение Берлина на конкретный момент: летом +02:00, зимой +01:00.
      // Без него «23:50 по Берлину» после перехода на зимнее время уехало бы
      // на другие сутки — ровно тот случай, ради которого occurred_at сделан
      // timestamptz, а день считает приложение.
      const berlinOffsetMin = (at: Date) => {
        const s = new Intl.DateTimeFormat("en-US", {
          timeZone: "Europe/Berlin",
          timeZoneName: "longOffset",
        }).format(at);
        const m = s.match(/GMT([+-])(\d{2}):(\d{2})/);
        return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
      };
      /** Момент нарушения: заданное местное время заданного берлинского дня. */
      const momentOn = (date: string, hhmm: string) => {
        const [h, m] = hhmm.split(":").map(Number);
        const midnight = Date.parse(`${date}T00:00:00Z`);
        const off = berlinOffsetMin(new Date(midnight));
        return new Date(midnight + (h * 60 + m - off) * 60000).toISOString();
      };
      /** То же, но день задан сдвигом от сегодня. */
      const momentAgo = (daysAgo: number, hhmm: string) => momentOn(fineDay(-daysAgo), hhmm);

      const { data: fleetWithDriver } = await supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null)
        .order("plate_number");
      const vans = fleetWithDriver ?? [];

      if (vans.length < 5) {
        // Не молчим: без машин с водителем половина состояний не заводится.
        console.log("Fines skipped: мало машин с закреплённым водителем");
      } else {
        // Расхождение плана и закрепления (находка B1). Ищем его у базы, а не
        // считаем по номеру в списке: Stammfahrer, замену и машины раздают
        // разные блоки сида по разным сортировкам. Stammfahrer на открытом
        // больничном, его тур на эти дни отдан FLEX-водителю БЕЗ своей машины —
        // значит замена ехала на машине закреплённого, и журнал закреплений с
        // планом туров называют в этот день РАЗНЫХ людей.
        const { data: openSick } = await supabase
          .from("sick_leaves")
          .select("employee_id")
          .eq("organization_id", orgId)
          .is("ends_on", null)
          .limit(1);
        const stammId = openSick?.[0]?.employee_id ?? null;
        const { data: stammTours } = stammId
          ? await supabase
              .from("tours")
              .select("id")
              .eq("organization_id", orgId)
              .eq("assigned_employee_id", stammId)
              .limit(1)
          : { data: [] as { id: string }[] };
        const { data: replacements } = stammTours?.[0]
          ? await supabase
              .from("tour_plan_entries")
              .select("plan_date, employee_id")
              .eq("organization_id", orgId)
              .eq("tour_id", stammTours[0].id)
              .eq("kind", "replacement")
              .order("plan_date")
              .limit(1)
          : { data: [] as { plan_date: string; employee_id: string }[] };
        const replaced = replacements?.[0] ?? null;
        const stammVan = stammId ? vans.find((v) => v.assigned_employee_id === stammId) : undefined;

        // Машина в архиве со штрафом (спек § 7, «через время»). Заводим свою, а
        // не убираем в архив чужую: остальные машины сида уже разобраны под
        // заправки, передачи и обходы, и архив одной из них увёл бы за собой
        // чужие состояния.
        const { data: oldVanRows } = await supabase
          .from("vehicles")
          .insert({
            organization_id: orgId,
            plate_number: "B-ALT 0099",
            make: "Fiat",
            model: "Ducato",
            year: 2016,
            fuel_type: "diesel",
            vehicle_type: "van",
            status: "out_of_service",
            is_archived: true,
            archived_at: momentAgo(120, "09:00"),
          })
          .select("id");
        const oldVan = oldVanRows?.[0] ?? null;

        // Водитель в архиве со штрафом: статистика по водителям показывает
        // уволенных отдельной группой внизу, и группа эта не должна быть пустой.
        const { data: exRows } = await supabase
          .from("employees")
          .insert({
            organization_id: orgId,
            full_name: "Nicolae Ursu",
            employee_code: "EX01",
            job_role: "driver",
            archived_at: momentAgo(60, "17:00"),
            archived_by: adminId,
            archive_reason: "Arbeitsverhältnis beendet",
            termination_type: "employee",
          })
          .select("id");
        const exDriver = exRows?.[0] ?? null;

        // Все строки заводятся ОДНИМ набором ключей. PostgREST в пакетной
        // вставке строит один INSERT по объединению ключей и подставляет NULL
        // там, где ключа в строке нет, — умолчание схемы при этом не работает
        // (AGENTS.md, грабля с tax_id). Поэтому у каждой строки перечислено всё,
        // включая `false` и пустые строки, а не «что понадобилось».
        const base = {
          organization_id: orgId,
          created_by: adminId,
          driver_id: null as string | null,
          driver_source: null as string | null,
          driver_unresolved: false,
          received_on: null as string | null,
          hearing_due_on: null as string | null,
          payment_due_on: null as string | null,
          forwarded_on: null as string | null,
          paid_on: null as string | null,
          appealed_on: null as string | null,
          charged_to_driver: false,
          charged_amount: null as number | null,
          voided_at: null as string | null,
          voided_by: null as string | null,
          void_reason: null as string | null,
          note: "",
          // 275: снимки письма и признаки переноса из таблицы — тем же набором ключей.
          plate_text: "",
          driver_name: "",
          location: "",
          speed_excess_kmh: null as number | null,
          secondary_kind: null as string | null,
          estimated_dates: [] as string[],
        };

        const rows: Record<string, unknown>[] = [
          // 1. Письмо пришло, водитель ещё не назван, ответить органу надо
          //    через два дня. Даёт жёлтую строку в ленте напоминаний и
          //    наполняет чип «нужен водитель». У этой же строки есть файл —
          //    значит на её карточке кнопка «удалить» отключена.
          {
            ...base,
            vehicle_id: vans[0].id,
            occurred_at: momentAgo(12, "14:35"),
            kind: "speed",
            amount: 105.5,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-014782",
            received_on: fineDay(-5),
            hearing_due_on: fineDay(2),
          },
          // 2. Срок Anhörungsbogen уже прошёл: красная строка в ленте, которая
          //    не исчезает и крестиком не прячется. Пока ответа нет, штраф
          //    висит на фирме — ради этого состояния и затевался модуль.
          {
            ...base,
            vehicle_id: vans[1].id,
            occurred_at: momentAgo(30, "08:12"),
            kind: "red_light",
            amount: 200,
            authority: "Polizeipräsidium Potsdam",
            case_number: "BB-26-3391",
            received_on: fineDay(-16),
            hearing_due_on: fineDay(-9),
          },
          // 3. Журнал закреплений и план туров называют РАЗНЫХ людей: в этот
          //    день на машине закреплённого ехала замена. Единственная строка,
          //    на которой видно подстановку «по плану» и оговорку о вытесненном
          //    Stammfahrer. Не собралась — ниже подставляем обычное закрепление,
          //    но громко говорим об этом в лог.
          {
            ...base,
            vehicle_id: (stammVan ?? vans[2]).id,
            occurred_at:
              replaced && stammVan
                ? momentOn(replaced.plan_date, "09:20")
                : momentAgo(4, "09:20"),
            kind: "phone",
            amount: 128.5,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-015001",
            received_on: fineDay(-1),
            hearing_due_on: fineDay(6),
            driver_id:
              replaced && stammVan ? replaced.employee_id : (vans[2].assigned_employee_id as string),
            driver_source: replaced && stammVan ? "plan" : "assignment",
          },
          // 4. Водитель не установлен, платит фирма (Halterhaftung): машина
          //    стояла, письмо пришло поздно. Срока ответа органу у такого
          //    штрафа не бывает вовсе — пустой hearing_due_on здесь норма, а не
          //    забытое поле. Момент — 00:25 ПО БЕРЛИНУ: в UTC это ещё ПРОШЛЫЕ
          //    сутки, и экран обязан показать берлинский день, а не вчерашний.
          {
            ...base,
            vehicle_id: vans[2].id,
            occurred_at: momentAgo(45, "00:25"),
            kind: "parking",
            amount: 30,
            authority: "Ordnungsamt Berlin-Mitte",
            case_number: "OA-26-7781",
            received_on: fineDay(-8),
            payment_due_on: fineDay(5),
            driver_unresolved: true,
          },
          // 5. Оплачен и взыскан с водителя: закрытая корзина, сумма удержания
          //    и подстановка «по журналу закреплений».
          {
            ...base,
            vehicle_id: vans[3].id,
            occurred_at: momentAgo(70, "11:05"),
            kind: "speed",
            amount: 60,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-013004",
            received_on: fineDay(-40),
            hearing_due_on: fineDay(-33),
            forwarded_on: fineDay(-32),
            paid_on: fineDay(-20),
            driver_id: vans[3].assigned_employee_id as string,
            driver_source: "assignment",
            charged_to_driver: true,
            charged_amount: 60,
          },
          // 6. Нарушение РАНЬШЕ, чем начался журнал закреплений (в сиде он
          //    ведётся 90 дней): отрезка на тот момент нет, и подставлен
          //    нынешний водитель — отдельный, более слабый исход `current`.
          //    Без такой строки колонка «подставлено нынешним водителем» в
          //    статистике всегда была бы нулём. Ответ органу отправлен, поэтому
          //    просроченный срок ответа в ленте молчит — это правило видно
          //    только на такой строке.
          {
            ...base,
            vehicle_id: vans[4].id,
            occurred_at: momentAgo(150, "16:40"),
            kind: "distance",
            amount: 88.5,
            authority: "Bußgeldstelle Hamburg",
            case_number: "HH-26-20455",
            received_on: fineDay(-14),
            hearing_due_on: fineDay(-7),
            forwarded_on: fineDay(-6),
            driver_id: vans[4].assigned_employee_id as string,
            driver_source: "current",
          },
          // 7. Обжалован: водителя выбрал человек руками (`manual`) — машину в
          //    тот день брал не тот, кто за ней закреплён. Срок оплаты уже
          //    прошёл, но обжалование его гасит: красной строки в ленте нет.
          {
            ...base,
            vehicle_id: vans[0].id,
            occurred_at: momentAgo(95, "07:55"),
            kind: "speed",
            amount: 160,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-012211",
            received_on: fineDay(-30),
            hearing_due_on: fineDay(-23),
            forwarded_on: fineDay(-22),
            appealed_on: fineDay(-10),
            payment_due_on: fineDay(-2),
            driver_id: vans[1].assigned_employee_id as string,
            driver_source: "manual",
          },
          // 8. Ошибочный: штраф на чужой номер, помечен с причиной уже после
          //    отправки ответа. В счётчики, статистику и напоминания не входит,
          //    но из истории не исчезает — серая строка в корзине «закрыты».
          {
            ...base,
            vehicle_id: vans[1].id,
            occurred_at: momentAgo(20, "12:00"),
            kind: "other",
            amount: 55,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-014990",
            received_on: fineDay(-9),
            hearing_due_on: fineDay(-2),
            voided_at: momentAgo(1, "10:30"),
            voided_by: adminId,
            void_reason: "Kennzeichen gehört nicht zu uns",
          },
        ];

        // 9. Машина в архиве: штраф остаётся с ней и после вывода из парка —
        //    это расход фирмы, и удалить машину со штрафом нельзя.
        if (oldVan) {
          rows.push({
            ...base,
            vehicle_id: oldVan.id,
            occurred_at: momentAgo(200, "10:10"),
            kind: "parking",
            amount: 45,
            authority: "Ordnungsamt Berlin-Mitte",
            case_number: "OA-26-5510",
            received_on: fineDay(-190),
            payment_due_on: fineDay(-182),
            paid_on: fineDay(-183),
            driver_unresolved: true,
          });
        }
        // 10. Водитель в архиве: уволенный не пропадает из статистики, он идёт
        //     отдельной группой внизу. Штраф остаётся с ним.
        if (exDriver) {
          rows.push({
            ...base,
            vehicle_id: vans[2].id,
            occurred_at: momentAgo(120, "13:25"),
            kind: "speed",
            amount: 70,
            authority: "Bußgeldstelle Berlin",
            case_number: "BE-26-011870",
            received_on: fineDay(-100),
            hearing_due_on: fineDay(-93),
            forwarded_on: fineDay(-92),
            paid_on: fineDay(-80),
            driver_id: exDriver.id,
            driver_source: "manual",
          });
        }

        // 11. Штраф на машину не из парка (перенос из таблицы): номер текстом,
        //     водитель текстом, дата переотправки приблизительная.
        rows.push({
          ...base,
          authority: "",
          case_number: "",
          vehicle_id: null,
          plate_text: "B KW 9999",
          driver_name: "Popescu A.",
          occurred_at: momentAgo(25, "10:40"),
          kind: "parking",
          amount: 25,
          location: "Alexanderplatz 1, 10178 Berlin",
          forwarded_on: fineDay(-18),
          estimated_dates: ["forwarded_on"],
          note: "Aus Tabelle übernommen",
        });
        // 12. «Нужна сумма»: корзина «к оплате» (водитель текстом, без исходов),
        //     а суммы в письме нет.
        rows.push({
          ...base,
          authority: "",
          case_number: "",
          vehicle_id: vans[0].id,
          driver_name: "Ionescu M.",
          occurred_at: momentAgo(8, "15:15"),
          kind: "speed",
          amount: null,
        });
        // 13. Двойное нарушение: основное — скорость (+21 км/ч), второе — телефон.
        rows.push({
          ...base,
          authority: "",
          case_number: "",
          vehicle_id: vans[3].id,
          driver_id: vans[3].assigned_employee_id as string,
          driver_source: "assignment",
          occurred_at: momentAgo(10, "09:05"),
          kind: "speed",
          secondary_kind: "phone",
          speed_excess_kmh: 21,
          amount: 160,
        });
        // 14. Дата оплаты приблизительная (из таблицы взят только факт «оплачен»).
        rows.push({
          ...base,
          authority: "",
          case_number: "",
          vehicle_id: vans[4].id,
          occurred_at: momentAgo(60, "12:30"),
          kind: "parking",
          amount: 40,
          paid_on: fineDay(-35),
          estimated_dates: ["paid_on"],
        });

        const { data: madeFines, error: fineErr } = await supabase
          .from("fines")
          .insert(rows)
          .select("id, case_number");
        if (fineErr) throw new Error(`fines insert failed: ${fineErr.message}`);

        // Скан постановления у первой строки: подписанная ссылка должна вести
        // на живой файл, а карточка — отказываться удалять штраф с файлом.
        const first = (madeFines ?? []).find((f) => f.case_number === "BE-26-014782");
        if (first) {
          const path = `${orgId}/incidents/fines/${first.id}/bescheid.pdf`;
          const pdf = Buffer.from(
            "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
              "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
              "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\n" +
              "trailer<</Root 1 0 R>>\n%%EOF\n",
            "latin1",
          );
          const up = await supabase.storage
            .from("documents")
            .upload(path, pdf, { contentType: "application/pdf", upsert: true });
          // Файл не лёг — строку всё равно заводим: экраны читают базу, а
          // ссылка на отсутствующий объект честно отдаст 404.
          if (up.error) console.log("fine file upload skipped:", up.error.message);
          const { error: ffErr } = await supabase.from("fine_files").insert({
            organization_id: orgId,
            fine_id: first.id,
            file_path: path,
            title: "Bußgeldbescheid",
            created_by: adminId,
          });
          if (ffErr) throw new Error(`fine_files insert failed: ${ffErr.message}`);
        }

        if (!(replaced && stammVan)) {
          console.log(
            "Fines: расхождение плана и закрепления НЕ заведено (нет больничного Stammfahrer'а с заменой) — состояние «несколько кандидатов» на стенде не видно",
          );
        }
        console.log(
          `Inserted ${madeFines?.length ?? 0} fines: 2 «нужен водитель» (1 просрочен), 3 у органа (1 без машины в парке), ` +
            `4 к оплате (1 «нужна сумма», 1 двойное нарушение), ` +
            `${(madeFines?.length ?? 0) - 9} закрытых (оплата, ошибочный, машина в архиве, водитель в архиве, оплата с неточной датой), 1 скан`,
        );
      }
    }
  }

  // ——— ДТП (Unfallbericht) — три момента спека § 7 (план 164, задача 11) ———
  //
  // Устройство один в один со штрафами выше: count-проверка от повторного
  // сида, даты в поясе Берлина, вставка ОДНИМ набором ключей — PostgREST в
  // пакетной вставке подставляет NULL вместо умолчания схемы там, где строка
  // не назвала колонку (грабля с tax_id, AGENTS.md).
  //
  // ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ (164, комментарий в самой миграции):
  // other_name/other_address/other_insurer/witnesses — данные людей, которые в
  // фирме не работают и согласия не давали. Сид попадает на демо-стенды и в
  // скриншоты, поэтому имена здесь ЯВНО выдуманные (Max Mustermann, Erika
  // Musterfrau, Zeuge: Klaus Beispiel) — НЕ заменять настоящими именами ради
  // правдоподобия, через полгода это забудется и станет утечкой.
  //
  // Голому IMP01 ДТП не заводим (docs/testing-policy.md): богатый сид прячет
  // пустые состояния.
  {
    const { count: accidentCount } = await supabase
      .from("accidents")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (!accidentCount) {
      const adminId = userIdByEmail.get("admin@kepwise.local")!;
      // Те же способы счёта дня и момента, что у штрафов выше: sv-SE печатает
      // ГГГГ-ММ-ДД, смещение Берлина считаем на конкретный момент (лето/зима),
      // occurred_at — timestamptz, день считает приложение.
      const accDay = (n: number) =>
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(
          new Date(Date.now() + n * 86400000),
        );
      const berlinOffsetMin = (at: Date) => {
        const s = new Intl.DateTimeFormat("en-US", {
          timeZone: "Europe/Berlin",
          timeZoneName: "longOffset",
        }).format(at);
        const m = s.match(/GMT([+-])(\d{2}):(\d{2})/);
        return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
      };
      const momentOn = (date: string, hhmm: string) => {
        const [h, m] = hhmm.split(":").map(Number);
        const midnight = Date.parse(`${date}T00:00:00Z`);
        const off = berlinOffsetMin(new Date(midnight));
        return new Date(midnight + (h * 60 + m - off) * 60000).toISOString();
      };
      const momentAgo = (daysAgo: number, hhmm: string) => momentOn(accDay(-daysAgo), hhmm);

      type CarRow = { id: string; plate_number: string; assigned_employee_id: string | null };
      const { data: driverVans } = await supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .not("assigned_employee_id", "is", null)
        .order("plate_number");
      const cars = (driverVans ?? []) as CarRow[];

      if (cars.length < 5) {
        // Не молчим: без пяти машин с закреплённым водителем часть состояний
        // не заводится вовсе.
        console.log("Accidents skipped: мало машин с закреплённым водителем");
      } else {
        // Полис под ДТП: программа сама подсказывает Haftpflicht при чужой вине
        // и Vollkasko при своей (src/lib/incidents/insurer.ts) — сиду хватает
        // взять реальный непросроченный полис нужного вида у машины с
        // водителем, саму функцию подсказки не гоняем.
        const today = accDay(0);
        const { data: candidatePolicies } = await supabase
          .from("insurance_policies")
          .select("id, vehicle_id, kind, deductible")
          .eq("organization_id", orgId)
          .eq("scope", "vehicle")
          .in("kind", ["kfz_haftpflicht", "kfz_vollkasko"])
          .or(`expires_on.is.null,expires_on.gt.${today}`)
          .in(
            "vehicle_id",
            cars.map((c) => c.id),
          );
        const haftpflicht = (candidatePolicies ?? []).find((p) => p.kind === "kfz_haftpflicht");
        const vollkasko = (candidatePolicies ?? []).find((p) => p.kind === "kfz_vollkasko");
        if (!haftpflicht) console.log("Accidents: непросроченный Haftpflicht не найден среди машин с водителем");
        if (!vollkasko) console.log("Accidents: непросроченный Vollkasko не найден среди машин с водителем");
        const vehicle1 = haftpflicht ? cars.find((c) => c.id === haftpflicht.vehicle_id) : undefined;
        const vehicle3 = vollkasko ? cars.find((c) => c.id === vollkasko.vehicle_id) : undefined;

        // Раздаём машины сценариям без повторов, где это возможно.
        const usedIds = new Set<string>();
        const takeCar = (preferred?: CarRow): CarRow => {
          if (preferred && !usedIds.has(preferred.id)) {
            usedIds.add(preferred.id);
            return preferred;
          }
          const next = cars.find((c) => !usedIds.has(c.id));
          if (next) usedIds.add(next.id);
          return next ?? cars[0];
        };
        const car1 = takeCar(vehicle1);
        const car3 = takeCar(vehicle3);
        const car2 = takeCar();
        const car4 = takeCar();
        const car6 = takeCar();

        // Водитель в архиве: штраф фазы 1 уже завёл такого — переиспользуем,
        // а не заводим второго (спек § 7, «через время»).
        const { data: exRows } = await supabase
          .from("employees")
          .select("id")
          .eq("organization_id", orgId)
          .eq("employee_code", "EX01")
          .limit(1);
        const exDriver = exRows?.[0] ?? null;
        if (!exDriver) console.log("Accidents: архивный водитель EX01 не найден — переиспользовать нечего");

        // Машина в архиве: штраф фазы 1 уже завёл такую — переиспользуем.
        const { data: oldVanRows } = await supabase
          .from("vehicles")
          .select("id")
          .eq("organization_id", orgId)
          .eq("plate_number", "B-ALT 0099")
          .limit(1);
        const oldVan = oldVanRows?.[0] ?? null;
        if (!oldVan) console.log("Accidents: архивная машина B-ALT 0099 не найдена — переиспользовать нечего");

        // Имена водителей для подписи — настоящее имя из карточки, а не
        // родовое «Fahrer»: так и подписывает живой человек на бланке.
        const driverIds = [car1, car3, car4]
          .map((c) => c.assigned_employee_id)
          .filter((id): id is string => Boolean(id));
        const { data: driverEmployees } = await supabase
          .from("employees")
          .select("id, full_name")
          .in("id", driverIds.length ? driverIds : ["00000000-0000-0000-0000-000000000000"]);
        const nameOf = (id: string | null | undefined) =>
          driverEmployees?.find((e) => e.id === id)?.full_name ?? "Fahrer";

        // Все строки — ОДНИМ набором ключей (грабля с tax_id, AGENTS.md):
        // PostgREST в пакетной вставке строит один INSERT по объединению
        // ключей и подставляет NULL там, где ключа в строке нет.
        const base = {
          organization_id: orgId,
          created_by: adminId,
          driver_id: null as string | null,
          driver_source: null as string | null,
          location_text: "",
          lat: null as number | null,
          lng: null as number | null,
          description: "",
          police_called: false,
          police_case_number: "",
          other_name: "",
          other_address: "",
          other_insurer: "",
          other_policy_number: "",
          other_make: "",
          other_plate: "",
          witnesses: [] as { name: string; contact: string }[],
          fault: "unknown" as "ours" | "third_party" | "unknown",
          policy_id: null as string | null,
          deductible: null as number | null,
          insurer_amount: null as number | null,
          company_amount: null as number | null,
          insurer_reported_on: null as string | null,
          settled_on: null as string | null,
          report_path: null as string | null,
          report_built_at: null as string | null,
          voided_at: null as string | null,
          voided_by: null as string | null,
          void_reason: null as string | null,
          // Отметка «своих повреждений нет» (164) — второй честный способ
          // закрыть обязательный шаг «Повреждения». Держим её в `base`, а не
          // только в той строке, где она нужна: PostgREST в пакетной вставке
          // строит один INSERT по объединению ключей (грабля с tax_id, AGENTS.md).
          no_own_damage_at: null as string | null,
          no_own_damage_by: null as string | null,
          note: "",
        };

        // Описание — заодно и уникальный ключ строки: после вставки находим
        // свою запись по нему (тем же способом, что штраф ищет себя по
        // case_number) — порядок возврата INSERT ... RETURNING не гарантирован.
        const DESC_1 =
          "Auffahrunfall an der Ampel, Gegenverkehr bog ab und touchierte unser Heck.";
        const DESC_2 = "Parkschaden auf dem Betriebshof, Gegenseite nicht angetroffen.";
        const DESC_3 =
          "Beim Rückwärts-Einparken Außenspiegel eines fremden Fahrzeugs touchiert, kein Schaden am eigenen Fahrzeug.";
        const DESC_4 =
          "Gegenseite touchierte beim Ausparken unser Heck und fuhr weiter, bevor Angaben ausgetauscht wurden.";
        const DESC_5 = "Auffahrunfall auf dem Wertstoffhof, Fahrzeug war zum Unfallzeitpunkt bereits ausgemustert.";
        const DESC_6 = "Falsches Kennzeichen im ersten Anruf notiert — Unfall gehört zu einem anderen Fahrzeug.";

        const rows: Record<string, unknown>[] = [
          // 1. Сегодня, чужая вина, заполнено всё: вторая сторона, свидетель,
          //    полиция с номером дела, обе подписи, один связанный акт
          //    повреждений (шаг 3 ниже), полис — Haftpflicht (его номер и
          //    нужен второй стороне, спек § 5.4), франшиза снята снимком.
          //    insurer_reported_on пуст НАРОЧНО — жёлтая строка «сообщить
          //    страховой» в ленте живёт ровно на этом. report_path тоже пуст
          //    (шаг 2 задачи): кнопка «Собрать Unfallbericht» должна остаться
          //    нажимаемой на стенде — это и есть проверка.
          {
            ...base,
            vehicle_id: car1.id,
            occurred_at: momentAgo(0, "08:40"),
            driver_id: car1.assigned_employee_id,
            driver_source: "assignment",
            location_text: "Kreuzung Frankfurter Allee / Rigaer Str., Berlin",
            lat: 52.5157,
            lng: 13.4547,
            description: DESC_1,
            police_called: true,
            police_case_number: "ST/2026/041877",
            other_name: "Max Mustermann",
            other_address: "Musterstraße 1, 10115 Berlin",
            other_insurer: "R+V Versicherung",
            other_policy_number: "RV-2260-4471",
            other_make: "VW Golf",
            other_plate: "B-XY 4321",
            witnesses: [{ name: "Zeuge: Klaus Beispiel", contact: "+49 30 5551234" }],
            fault: "third_party",
            policy_id: haftpflicht?.id ?? null,
            // У обязательной Haftpflicht во флоте сида франшизы не бывает
            // (см. блок «Документы авто» выше — там i%3===0 держит её null).
            // Здесь — демонстрационное значение самого снимка, не значение
            // поля deductible живого полиса.
            deductible: 500,
          },
          // 2. Десятидневное, НЕ сообщено страховой: красная строка в ленте
          //    (момент «через время» — срок 7 дней уже прошёл на три дня).
          //    Плюс водитель в архиве — переиспользуем exDriver штрафа.
          {
            ...base,
            vehicle_id: car2.id,
            occurred_at: momentAgo(10, "09:15"),
            driver_id: exDriver?.id ?? car2.assigned_employee_id,
            driver_source: exDriver ? "manual" : "assignment",
            location_text: "Rastplatz A10, Nuthetal",
            description: DESC_2,
            fault: "unknown",
          },
          // 3. Без повреждений НАШЕЙ машины: свой водитель задел чужое зеркало
          //    на парковке. fault='ours', полис — Vollkasko (свой ущерб платит
          //    наша каско), акта повреждений нет и не будет, location_text
          //    заполнен, координат нет (GPS не брали).
          //
          //    Обязательный шаг «Повреждения» (164) закрыт ВТОРЫМ честным
          //    способом — отметкой «своих повреждений нет»: акт заводить не по
          //    чему, а без отметки шаг висел бы открытым вечно и бланк не
          //    собрался бы. Это и есть состояние, которое проверяет сценарий:
          //    карточка и Unfallbericht живут без единой отметки на схеме, а
          //    «Завести ремонт» честно говорит, что чинить нечего.
          //    Время отметки — тот же день, сразу после звонка водителя.
          {
            ...base,
            vehicle_id: car3.id,
            occurred_at: momentAgo(6, "16:20"),
            driver_id: car3.assigned_employee_id,
            driver_source: "assignment",
            location_text: "Parkplatz REWE, Frankfurter Allee 100, Berlin",
            description: DESC_3,
            fault: "ours",
            policy_id: vollkasko?.id ?? null,
            no_own_damage_at: momentAgo(6, "17:00"),
            no_own_damage_by: adminId,
          },
          // 4. Вторая сторона уехала: все other_* пустые, полиция вызвана с
          //    номером дела, подпись ТОЛЬКО водителя (шаг 2 ниже), witnesses —
          //    один свидетель. Проверяет надпись «Unterschrift der Gegenseite
          //    liegt nicht vor» в PDF и пустые блоки на карточке.
          //
          //    Шаг «Повреждения» у него ЗАКРЫТ связанным актом (шаг 3 ниже):
          //    заднее крыло помяли, и повреждения отметили. Раньше здесь стояла
          //    подпись при открытом шаге — состояние, которого продукт больше не
          //    допускает вовсе (подпись идёт только после закрытого шага), и сид
          //    показывал на стенде невозможное.
          {
            ...base,
            vehicle_id: car4.id,
            occurred_at: momentAgo(2, "19:45"),
            driver_id: car4.assigned_employee_id,
            driver_source: "assignment",
            location_text: "Aral Tankstelle, Landsberger Allee 200, Berlin",
            description: DESC_4,
            police_called: true,
            police_case_number: "ST/2026/042655",
            witnesses: [{ name: "Erika Musterfrau", contact: "+49 30 5559876" }],
            fault: "third_party",
          },
          // 6. Помеченное ошибочным: voided_at/voided_by/void_reason — серое,
          //    вне счётчиков и вне ленты (accidentBucket → closed, лента
          //    accidentDeadlines гаснет по voided_at).
          {
            ...base,
            vehicle_id: car6.id,
            occurred_at: momentAgo(15, "07:30"),
            driver_id: car6.assigned_employee_id,
            driver_source: "assignment",
            location_text: "Betriebshof, Berlin",
            description: DESC_6,
            voided_at: momentAgo(1, "09:00"),
            voided_by: adminId,
            void_reason: "Verwechslung mit anderem Fahrzeug",
          },
        ];

        // 5. Закрытое: insurer_reported_on, settled_on, insurer_amount,
        //    company_amount, deductible — чип «закрыты», в ленте молчит.
        //    Плюс машина в архиве — переиспользуем oldVan штрафа (спек § 7,
        //    «через время»). Архивная машина без истории закрепления — водителя
        //    сознательно не подставляем (тот же приём, что у штрафа oldVan:
        //    там driver_unresolved, здесь driver_id/driver_source оба null).
        rows.push({
          ...base,
          vehicle_id: (oldVan?.id ?? car6.id) as string,
          occurred_at: momentAgo(45, "10:10"),
          location_text: "Wertstoffhof Spandau, Berlin",
          description: DESC_5,
          fault: "third_party",
          insurer_reported_on: accDay(-40),
          settled_on: accDay(-10),
          insurer_amount: 2950.75,
          company_amount: 300,
          deductible: 300,
        });

        const { data: made, error: accErr } = await supabase
          .from("accidents")
          .insert(rows)
          .select("id, vehicle_id, description");
        if (accErr) throw new Error(`accidents insert failed: ${accErr.message}`);

        const byDesc = (d: string) => made?.find((r) => r.description === d) ?? null;
        const acc1 = byDesc(DESC_1);
        const acc4 = byDesc(DESC_4);

        // Шаг 2: подписи — PNG-заглушки тем же служебным клиентом, что кладёт
        // файл штрафа, в бакет signatures по пути
        // <org>/accidents/<id>/<role>-<ts>.png. Собранный PDF в сиде не
        // генерируем — report_path остаётся пустым нарочно (см. комментарий к
        // строке 1): кнопка «Собрать» на стенде должна быть нажимаема.
        const SIGN_WAVE = "M 18 108 C 58 44, 98 148, 142 88 S 222 48, 258 100 S 338 130, 382 74";
        const signaturePng = async () =>
          sharp(
            Buffer.from(
              `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${SIGN_WAVE}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`,
            ),
          )
            .png()
            .toBuffer();
        const signAccident = async (
          accidentId: string,
          role: "driver" | "other_party",
          signerName: string,
          at: string,
        ) => {
          const path = `${orgId}/accidents/${accidentId}/${role}-${Date.now()}.png`;
          const up = await supabase.storage
            .from("signatures")
            .upload(path, await signaturePng(), { contentType: "image/png", upsert: true });
          // Файл не лёг — строку всё равно подписываем: экраны читают базу, а
          // на месте картинки честно встанет плашка «нет файла».
          if (up.error) console.log("accident signature upload skipped:", up.error.message);
          const { error } = await supabase.from("accident_signatures").insert({
            organization_id: orgId,
            accident_id: accidentId,
            role,
            signer_name: signerName,
            signature_path: path,
            signed_at: at,
            created_by: adminId,
          });
          if (error) throw new Error(`accident signature insert failed: ${error.message}`);
        };

        if (acc1) {
          await signAccident(acc1.id, "driver", nameOf(car1.assigned_employee_id), momentAgo(0, "08:55"));
          await signAccident(acc1.id, "other_party", "Max Mustermann", momentAgo(0, "09:05"));
        }
        if (acc4) {
          await signAccident(acc4.id, "driver", nameOf(car4.assigned_employee_id), momentAgo(2, "20:00"));
        }

        // Шаг 2б: фото ДТП (185) — обязательный шаг: у подписанных ДТП № 1 и № 4
        // они есть, иначе стенд показывал бы подписи, которых без фото не бывает.
        // Остальные ДТП — без фото нарочно: жёлтое «без фото» в списке. Файл —
        // крошечный JPEG от sharp в documents по пути, который проверяет
        // isAccidentPhotoPath: <org>/incidents/accidents/<id>/photos/<имя>.
        const photoJpeg = (hue: string) =>
          sharp({ create: { width: 320, height: 240, channels: 3, background: hue } }).jpeg({ quality: 70 }).toBuffer();
        const addAccidentPhoto = async (
          accidentId: string,
          name: string,
          kind: string | null,
          takenAt: string | null,
          hue: string,
        ) => {
          const path = `${orgId}/incidents/accidents/${accidentId}/photos/${name}.jpg`;
          const up = await supabase.storage
            .from("documents")
            .upload(path, await photoJpeg(hue), { contentType: "image/jpeg", upsert: true });
          if (up.error) console.log("accident photo upload skipped:", up.error.message);
          const { error } = await supabase.from("accident_photos").insert({
            organization_id: orgId,
            accident_id: accidentId,
            file_path: path,
            kind,
            taken_at: takenAt,
            created_by: adminId,
          });
          if (error) throw new Error(`accident photo insert failed: ${error.message}`);
        };
        if (acc1) {
          await addAccidentPhoto(acc1.id, "scene-1", "scene", momentAgo(0, "08:41"), "#5b6b7a");
          await addAccidentPhoto(acc1.id, "own-1", "own_vehicle", momentAgo(0, "08:43"), "#8a6d4b");
          // Без EXIF — бланк честно пишет «hochgeladen».
          await addAccidentPhoto(acc1.id, "plate-1", "other_plate_docs", null, "#3f5a4a");
        }
        if (acc4) {
          await addAccidentPhoto(acc4.id, "own-1", "own_vehicle", momentAgo(2, "19:40"), "#6a4b5b");
        }

        // Шаг 3: акт повреждений для сценария № 1 — заводим НАСТОЯЩИЙ поданный
        // акт машины car1 сами, а не ищем чужой по базе: сид до этого не
        // заводил ни одного submitted-акта вообще, поэтому связь молчала, и
        // секции 10/11/13 Unfallbericht + экран связи на стенде стояли
        // пустыми. Дата акта — тот же день, что у аварии (сегодня, чуть позже
        // occurred_at). Метки: dent и scratch на левой стороне — mark_kind
        // НЕ "zone": zone-метка красит всю панель без геометрии и на схеме не
        // рисуется (src/lib/reports/vehicle/sketch-marks.ts, комментарий
        // «легаси-строка без вида метки»); "point"/"stroke" рисуют реальную
        // точку/линию по координатам viewBox схемы (van-sketch/paths.ts).
        // Третья метка — zone на заднем бампере, для разнообразия в таблице.
        if (acc1) {
          const actAt = momentAgo(0, "09:30");
          const { data: act, error: actErr } = await supabase
            .from("vehicle_damage_inspections")
            .insert({
              organization_id: orgId,
              vehicle_id: acc1.vehicle_id,
              created_by: adminId,
              status: "submitted",
              created_at: actAt,
              submitted_at: momentAgo(0, "09:45"),
              // Оценка ремонта — чтобы на карточке ДТП была видна строка оценки
              // в акте и «Оценка ремонта по актам» в блоке страховой.
              repair_cost_estimate: 1250,
              estimate_note: "Tür vorne links richten und lackieren, Stoßstange hinten tauschen",
            })
            .select("id")
            .single();
          if (actErr || !act) throw new Error(`damage inspection insert failed: ${actErr?.message}`);

          const { error: marksErr } = await supabase.from("vehicle_damage_marks").insert([
            {
              organization_id: orgId,
              inspection_id: act.id,
              view: "left",
              zone_id: "door-front",
              label: "Delle Fahrertür",
              damage_type: "dent",
              mark_kind: "point",
              points: [{ x: 200, y: 150 }],
              severity: "medium",
              source: "manual",
            },
            {
              organization_id: orgId,
              inspection_id: act.id,
              view: "left",
              zone_id: "panel-rear",
              label: "Kratzer Seitenwand hinten links",
              damage_type: "scratch",
              mark_kind: "stroke",
              points: [
                { x: 450, y: 150 },
                { x: 500, y: 158 },
                { x: 555, y: 168 },
              ],
              severity: "light",
              source: "manual",
            },
            {
              organization_id: orgId,
              inspection_id: act.id,
              view: "rear",
              zone_id: "bumper-rear",
              label: "Kratzer hinterer Stoßfänger",
              damage_type: "scratch",
              mark_kind: "zone",
              points: null,
              severity: "light",
              source: "manual",
            },
          ]);
          if (marksErr) throw new Error(`damage marks insert failed: ${marksErr.message}`);

          const { error: linkErr } = await supabase.from("accident_damage_inspections").insert({
            organization_id: orgId,
            accident_id: acc1.id,
            inspection_id: act.id,
            linked_by: adminId,
          });
          if (linkErr) throw new Error(`accident damage link failed: ${linkErr.message}`);
          console.log(
            "Accidents: акт повреждений заведён и связан с ДТП № 1 (2 метки на схеме + 1 zone)",
          );
        }

        // Шаг 4: акт повреждений для сценария № 4 («вторая сторона уехала»).
        // Нужен не для разнообразия, а потому, что без него сид показывал
        // невозможное состояние: подпись водителя стоит, а обязательный шаг
        // «Повреждения» открыт. Продукт такого порядка не допускает (подпись
        // идёт только после закрытого шага, reportReadiness), и стенд врал бы
        // про собственное правило. Набор колонок — тот же, что у акта № 1;
        // метки только "point": zone-метка на схеме не рисуется.
        // Времена: ДТП 19:45 → акт 19:55 → подача 19:58 → подпись 20:00.
        if (acc4) {
          const { data: act4, error: act4Err } = await supabase
            .from("vehicle_damage_inspections")
            .insert({
              organization_id: orgId,
              vehicle_id: acc4.vehicle_id,
              created_by: adminId,
              status: "submitted",
              created_at: momentAgo(2, "19:55"),
              submitted_at: momentAgo(2, "19:58"),
              repair_cost_estimate: 480,
              estimate_note: "Heckstoßstange instand setzen",
            })
            .select("id")
            .single();
          if (act4Err || !act4) throw new Error(`damage inspection insert failed: ${act4Err?.message}`);

          const { error: marks4Err } = await supabase.from("vehicle_damage_marks").insert([
            {
              organization_id: orgId,
              inspection_id: act4.id,
              view: "rear",
              zone_id: "bumper-rear",
              label: "Delle hinterer Stoßfänger",
              damage_type: "dent",
              mark_kind: "point",
              points: [{ x: 300, y: 320 }],
              severity: "medium",
              source: "manual",
            },
            {
              organization_id: orgId,
              inspection_id: act4.id,
              view: "rear",
              zone_id: "bumper-rear",
              label: "Kratzer rechts am Stoßfänger",
              damage_type: "scratch",
              mark_kind: "point",
              points: [{ x: 360, y: 335 }],
              severity: "light",
              source: "manual",
            },
          ]);
          if (marks4Err) throw new Error(`damage marks insert failed: ${marks4Err.message}`);

          const { error: link4Err } = await supabase.from("accident_damage_inspections").insert({
            organization_id: orgId,
            accident_id: acc4.id,
            inspection_id: act4.id,
            linked_by: adminId,
          });
          if (link4Err) throw new Error(`accident damage link failed: ${link4Err.message}`);
          console.log("Accidents: акт повреждений заведён и связан с ДТП № 4 (2 метки на схеме)");
        }

        console.log(
          `Inserted ${made?.length ?? 0} accidents: 1 сегодняшнее (жёлтая лента, обе подписи, Haftpflicht, ` +
            "связанный акт повреждений), " +
            "1 десятидневное неотправленное (красная лента, водитель в архиве), " +
            "1 без повреждений своей машины (Vollkasko, шаг закрыт отметкой «своих повреждений нет»), " +
            "1 «вторая сторона уехала» (только подпись водителя, шаг закрыт своим актом), 1 закрытое (машина в архиве), 1 ошибочно помеченное",
        );
      }
    }
  }

  // ——— Personalfragebogen и перенос отпуска (214/215) ———
  //
  // Каждое состояние экрана — на своём человеке, иначе его никто не увидит:
  //   • B01 Petra Lange — «Urlaub übrig heute» вписан сегодня (якорь года);
  //   • B02 Jens Wolter — перенос с прошлого года ПОСЧИТАН: заведён в прошлом
  //     году, договор с 1 января, два отпуска летом прошлого года;
  //   • B04 Agnieszka Nowak — перенос вписан руками (carryover_override);
  //   • B03 Halil Demir — заведён в прошлом году, договор давний, ничего не
  //     вписано: «Resturlaub aus … unbekannt» в карточке (и строка в
  //     напоминаниях с декабря по март).
  //   • B05 Sabine Kern — практика за две недели до договора (с понедельника
  //     прошлой недели): в PDF строка «Praktikum» диапазоном.
  // Petra, Jens и Agnieszka — с полной анкетой: блок «Personalfragebogen» в
  // карточке показывает «alles vorhanden ✓», PDF — все графы. Остальные — как
  // были, с пробелами: «N fehlen» тоже надо видеть. IMP01 ниже — голый.
  // Год и «сегодня» — по Берлину, не UTC: ночью UTC ещё вчера, а 31.12 — прошлый год.
  {
    const berlinToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
    const Y = Number(berlinToday.slice(0, 4));
    const { data: office } = await supabase
      .from("employees")
      .select("id, employee_code")
      .eq("organization_id", orgId)
      .in("employee_code", ["B01", "B02", "B03", "B04"]);
    const idOf = new Map((office ?? []).map((e) => [e.employee_code as string, e.id as string]));
    const petra = idOf.get("B01");
    const jens = idOf.get("B02");
    const halil = idOf.get("B03");
    const agnieszka = idOf.get("B04");
    if (!petra || !jens || !halil || !agnieszka) throw new Error("personalfragebogen seed: B01–B04 not found");

    // Полная анкета — данные выдуманные. Номера формально валидны (IBAN по mod-97).
    const full: Array<[string, Record<string, unknown>]> = [
      [petra, {
        first_name: "Petra", last_name: "Lange",
        address_street: "Lindenallee 14", address_postal_code: "44137", address_city: "Dortmund",
        birth_date: "1984-05-19", birth_name: "Krüger", birth_place: "Bochum", gender: "w", nationality: "DE",
        tax_id: "47036892816", social_security_number: "12190584K503", health_insurance: "Techniker Krankenkasse",
        iban: "DE89370400445320130007", children_count: 2, weekly_hours: 40, personengruppe: "101",
        employment_type: "full_time", probation: false, probation_months: null,
        other_employment: false, other_employment_marginal: null,
      }],
      [jens, {
        first_name: "Jens", last_name: "Wolter",
        address_street: "Hafenstraße 3a", address_postal_code: "44147", address_city: "Dortmund",
        birth_date: "1990-11-02", birth_name: "", birth_place: "Hagen", gender: "m", nationality: "DE",
        tax_id: "58214706391", social_security_number: "15021190W017", health_insurance: "AOK Bayern",
        iban: "DE94370400445320130014", children_count: 0, weekly_hours: 40, personengruppe: "101",
        employment_type: "full_time", employed_since: `${Y - 1}-01-01`,
        probation: true, probation_months: 6, other_employment: false, other_employment_marginal: null,
      }],
      [agnieszka, {
        first_name: "Agnieszka", last_name: "Nowak",
        address_street: "Schillerstraße 27", address_postal_code: "44135", address_city: "Dortmund",
        birth_date: "1987-02-23", birth_name: "Kowalska", birth_place: "Wrocław, Polen", gender: "w", nationality: "PL",
        tax_id: "69305218470", social_security_number: "18230287K024", health_insurance: "Barmer",
        iban: "DE02370400445320130021", children_count: 1, weekly_hours: 30, personengruppe: "101",
        probation: true, probation_months: 3, other_employment: true, other_employment_marginal: true,
      }],
    ];
    for (const [id, patch] of full) {
      const { error } = await supabase.from("employees").update(patch).eq("id", id);
      if (error) throw new Error(`personalfragebogen fields failed: ${error.message}`);
    }

    // Schwerbehinderung (ст. 9 DSGVO, только «Кадры»): «нет» — тоже ответ.
    const { error: healthErr } = await supabase.from("employee_hr_health").upsert(
      [petra, jens, agnieszka].map((employee_id) => ({ organization_id: orgId, employee_id, severe_disability: false })),
      { onConflict: "employee_id" },
    );
    if (healthErr) throw new Error(`employee_hr_health failed: ${healthErr.message}`);

    // Начало гроссбуха — год заведения (created_at): сдвигаем в прошлый год тем,
    // у кого перенос должен быть виден в этом.
    const lastYear = `${Y - 1}-01-15T09:00:00Z`;
    const { error: createdErr } = await supabase
      .from("employees")
      .update({ created_at: lastYear })
      .in("id", [jens, halil, agnieszka]);
    if (createdErr) throw new Error(`created_at shift failed: ${createdErr.message}`);
    // Halil: договор давний — прошлый год программе неизвестен (с договором из
    // прошлого года перенос посчитался бы сам).
    const { error: halilErr } = await supabase.from("employees").update({ employed_since: "2018-04-01" }).eq("id", halil);
    if (halilErr) throw new Error(`halil employed_since failed: ${halilErr.message}`);

    // Jens: два отпуска пн–пт в прошлом году → перенос = право прошлого года − 10.
    // Праздники берутся по земле фирмы (federal_state «KEP Pilot» = BE, хотя
    // адрес фирмы и сотрудников — Dortmund, NRW): в августе–сентябре праздников
    // нет ни в Берлине, ни в NRW, так что 10 дней при любой из двух земель.
    const mondayOnOrAfter = (iso: string) => {
      const d = new Date(`${iso}T12:00:00Z`);
      while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
      return d;
    };
    const week = (iso: string) => {
      const mon = mondayOnOrAfter(iso);
      const fri = new Date(mon.getTime() + 4 * 86_400_000);
      const fmt = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      return { starts_on: fmt(mon), ends_on: fmt(fri) };
    };
    const lastYearNote = "Seed: Urlaub Vorjahr";
    const { count: lastYearLeaves } = await supabase
      .from("leaves")
      .select("*", { count: "exact", head: true })
      .eq("employee_id", jens)
      .eq("note", lastYearNote);
    if (!lastYearLeaves) {
      const { error } = await supabase.from("leaves").insert(
        [week(`${Y - 1}-08-04`), week(`${Y - 1}-09-08`)].map((r) => ({
          organization_id: orgId,
          employee_id: jens,
          leave_type: "vacation",
          ...r,
          status: "approved",
          note: lastYearNote,
        })),
      );
      if (error) throw new Error(`last-year leaves failed: ${error.message}`);
    }

    // Строки года — одним набором ключей (грабля PostgREST с NULL в пакете).
    // Petra: «осталось сегодня» 17, отпуск на следующей неделе (сид кладёт его
    // от сегодняшней даты; 01.10.2026 это чт 08.10–пн 12.10 = 3 рабочих дня при
    // mon_fri) → в карточке 14 («вписано вручную … − 3 взято с тех пор»).
    // Agnieszka: перенос 6 дней вписан руками.
    const { error: yearsErr } = await supabase.from("employee_vacation_years").upsert(
      [
        { organization_id: orgId, employee_id: petra, year: Y, balance_days: 17, balance_as_of: berlinToday, carryover_override: null },
        { organization_id: orgId, employee_id: agnieszka, year: Y, balance_days: null, balance_as_of: null, carryover_override: 6 },
      ],
      { onConflict: "employee_id,year" },
    );
    if (yearsErr) throw new Error(`employee_vacation_years failed: ${yearsErr.message}`);
    // Sabine (B05): практика перед договором — PDF показывает диапазон
    // «Praktikum» (решение 16: конец — последний рабочий день перед договором).
    // Договор — с понедельника прошлой недели, практика — с понедельника за две
    // недели до него: 10 рабочих дней, если на них не выпал праздник.
    {
      const sabine = (await supabase
        .from("employees")
        .select("id")
        .eq("organization_id", orgId)
        .eq("employee_code", "B05")
        .single()).data?.id as string | undefined;
      if (!sabine) throw new Error("personalfragebogen seed: B05 not found");
      const today = new Date(`${berlinToday}T12:00:00Z`);
      const thisMonday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
      const contract = new Date(thisMonday.getTime() - 7 * 86_400_000);
      const internFrom = new Date(contract.getTime() - 14 * 86_400_000);
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const { error } = await supabase
        .from("employees")
        .update({ internship_started_on: iso(internFrom), employed_since: iso(contract) })
        .eq("id", sabine);
      if (error) throw new Error(`sabine internship failed: ${error.message}`);
    }
    console.log(
      "Personalfragebogen: B01/B02/B04 full sheet; vacation — B01 anchor, B02 computed carry, B04 manual carry, B03 carry unknown; B05 internship before contract",
    );
  }

  // ——— «Голый» сотрудник: как он приезжает импортом из файла.
  //
  // Заводится ПОСЛЕДНИМ и намеренно: ни один блок выше не успеет прицепить к
  // нему документ, тур, отпуск или период занятости. У всех остальных в сиде
  // всё заполнено — и из-за этого пустые состояния ни разу не отрисовывались
  // при ручной проверке. Пустой список «Договор…» в истории занятости вылез
  // только у клиента на проде, потому что у него люди пришли импортом.
  //
  // Правило простое: в сиде всегда должен быть один человек, у которого нет
  // ничего. См. docs/testing-policy.md.
  {
    const { count: bareCount } = await supabase
      .from("employees")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("employee_code", "IMP01");

    if (!bareCount) {
      // Отдельной вставкой, а не в общем пакете: PostgREST строит один INSERT по
      // объединению ключей и подставляет NULL вместо умолчаний схемы.
      const { error: bareErr } = await supabase.from("employees").insert({
        organization_id: orgId,
        full_name: "Marius Albu",
        employee_code: "IMP01",
        job_role: "driver",
      });
      if (bareErr) throw new Error(`bare employee insert failed: ${bareErr.message}`);
      console.log("Inserted bare employee (IMP01) — без документов и истории");
    }
  }

  // Голая машина: как пришла из импорта — без года, VIN, пробега, документов,
  // водителя и истории. Досье машины (спек § 10) должно показать «не внесён» и три
  // вида пустоты, а не упасть или написать «0 км».
  {
    const { count: bareVehicle } = await supabase
      .from("vehicles")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("plate_number", "B-IMP 0001");

    if (!bareVehicle) {
      // fleet_number не передаём: номер в парке выдаёт триггер из счётчика локации
      // (vehicle_seq) — как у машины, заведённой человеком в приложении.
      const { error: bareVehErr } = await supabase.from("vehicles").insert({
        organization_id: orgId,
        plate_number: "B-IMP 0001",
      });
      if (bareVehErr) throw new Error(`bare vehicle insert failed: ${bareVehErr.message}`);
      console.log("Inserted bare vehicle (B-IMP 0001) — без года, VIN и истории");
    }
  }

  // Карта KEPgeo (179): подключение и точки по Берлину для демо-фирмы — чтобы
  // экран можно было смотреть без поднятого стека Telematic. Три момента сразу:
  // едут, стоят с выключенным зажиганием (замер = момент остановки), замолчали в
  // поездке; две машины без точки (трекера нет), одна чужая точка (нет в парке)
  // и один дубль номера у провайдера. Demo Nord без KEPgeo — пустое состояние.
  {
    const { data: conn } = await supabase
      .from("telematics_connections")
      .select("organization_id")
      .eq("organization_id", orgId)
      .maybeSingle();
    // Флаг платформы (180): без него подключение — выключенная фирма.
    await supabase.from("organizations").update({ kepgeo_enabled: true }).eq("id", orgId);
    // Локальный KEPgeo (11.11): без ключа действия экрана карты кидают `kgErrProvider`, и
    // обход `qa:routes` краснеет на всех `/kepgeo/*`. Адрес и ключ `/v1` комнаты фирмы в
    // локальном стеке Telematic лежат в `.env.local` (как завести — скилл `local-stack`).
    // Нет переменных — прежнее подключение без ключа; Demo Nord остаётся без ключа всегда.
    const localKepgeo =
      process.env.KEPGEO_LOCAL_BASE_URL && process.env.KEPGEO_LOCAL_API_KEY
        ? { baseUrl: process.env.KEPGEO_LOCAL_BASE_URL, apiKey: process.env.KEPGEO_LOCAL_API_KEY }
        : null;
    if (!conn) {
      const { error } = await supabase.from("telematics_connections").insert({
        organization_id: orgId,
        provider: "kepgeo",
        enabled: true,
        config: { baseUrl: localKepgeo?.baseUrl ?? "https://localhost" },
        positions_synced_at: new Date(Date.now() - 40_000).toISOString(),
        positions_status: "ok",
      });
      if (error) throw new Error(`telematics connection insert failed: ${error.message}`);
    }
    if (localKepgeo) {
      const { error: connError } = await supabase.from("telematics_connections")
        .update({ config: { baseUrl: localKepgeo.baseUrl } }).eq("organization_id", orgId).eq("provider", "kepgeo");
      if (connError) throw new Error(`telematics connection update failed: ${connError.message}`);
      const { error: keyError } = await supabase.from("organization_secrets").upsert(
        { organization_id: orgId, name: "TELEMATICS_CREDENTIALS", value: JSON.stringify({ apiKey: localKepgeo.apiKey }), updated_at: new Date().toISOString() },
        { onConflict: "organization_id,name" },
      );
      if (keyError) throw new Error(`local KEPgeo key failed: ${keyError.message}`);
    }
    const { count: posCount } = await supabase
      .from("vehicle_positions")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!posCount) {
      const { data: fleet } = await supabase
        .from("vehicles")
        .select("id, plate_number")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        // Голая машина остаётся голой: без трекера, точки и данных CAN.
        .neq("plate_number", "B-IMP 0001")
        .order("plate_number")
        .limit(14);
      const byPlate = new Map((fleet ?? []).map((v) => [v.plate_number as string, v.id as string]));
      const now = Date.now();
      const min = (n: number) => new Date(now - n * 60_000).toISOString();
      // Берлин: точки по кольцу вокруг центра, чтобы карта сразу была «живой».
      const spot = (i: number) => ({ lat: 52.52 + Math.sin(i * 1.7) * 0.06, lon: 13.405 + Math.cos(i * 1.3) * 0.11 });
      const plates = [...byPlate.keys()];
      // Шина CAN (184): три машины с FMC150 + ECAN02, остальные — без шины
      // (у того, кто может чинить, лист скажет «CAN-Daten kommen nicht»).
      // № 1 — щиток читается, № 2 — электро без оборотов и литров, № 6 — щиток
      // молчит, пробег насчитан трекером с установки (подпись «gezählt ab Einbau»).
      // № 3 и № 4 — машины, чья шина отдаёт только проценты (Sprinter, Transit):
      // у № 3 KEPgeo знает объём бака и прислал расчётные литры («≈ 43 l»), у
      // № 4 не знает — лист говорит «Литры не считаем: не указан объём бака».
      const CAN_SAMPLES: Record<number, Record<string, unknown>> = {
        0: {
          fuelLiters: 43.1, fuelPercent: 57, odometerKm: 184235, odometerSource: "can", rpm: 1450,
          fuelUsedLiters: 14232.4, fuelRateLph: 6.8, engineHours: 5321.5, coolantC: 88, engineLoadPct: 34,
          adbluePercent: 71, canSpeedKmh: 42, acceleratorPct: 18, vin: "WDB9066331S123456", doors: 0,
          securityFlags: "0x0000000000000005",
        },
        1: { odometerKm: 23871, odometerSource: "can", canSpeedKmh: 37, vin: "WV1ZZZSYZN9012345", doors: 0 },
        2: { fuelPercent: 60, fuelLitersEstimated: 43, odometerKm: 96412, odometerSource: "can", rpm: 1320, fuelUsedLiters: 2104.6 },
        3: { fuelPercent: 38, odometerKm: 61207, odometerSource: "can", rpm: 1180, fuelUsedLiters: 987.3 },
        5: { fuelLiters: 61, fuelPercent: 81, odometerKm: 2841, odometerSource: "counted", fuelUsedLiters: 318.2, vin: "WF0XXXTTGXNA12345" },
      };
      const rows = plates.slice(0, 12).map((plate, i) => {
        const kind = i < 5 ? "moving" : i < 9 ? "parked" : "stale";
        const p = spot(i);
        return {
          organization_id: orgId,
          external_id: `veh_${i + 1}`,
          plate,
          vehicle_id: byPlate.get(plate) ?? null,
          ...p,
          course_deg: (i * 47) % 360,
          speed_kmh: kind === "moving" ? 20 + (i * 13) % 50 : 0,
          ignition: kind !== "parked",
          moving: kind === "moving",
          fixed_at: kind === "moving" ? min(1 + i) : kind === "parked" ? min(20 + i * 35) : min(i === 11 ? 60 * 30 : 45),
          can: (CAN_SAMPLES[i] ?? null) as Record<string, unknown> | null,
        };
      });
      // Чужая точка: у провайдера машина, которой нет в парке.
      rows.push({ organization_id: orgId, external_id: "veh_90", plate: "B-XX 9000", vehicle_id: null, ...spot(20), course_deg: 0, speed_kmh: 0, ignition: false, moving: false, fixed_at: min(90), can: null });
      // Дубль у провайдера: второй трекер на номер первой машины, несвежий.
      rows.push({ organization_id: orgId, external_id: "veh_91", plate: plates[0], vehicle_id: null, ...spot(21), course_deg: 0, speed_kmh: 0, ignition: false, moving: false, fixed_at: min(60 * 24 * 3), can: null });
      const { error } = await supabase.from("vehicle_positions").insert(rows);
      if (error) throw new Error(`vehicle_positions insert failed: ${error.message}`);
      console.log(`Inserted ${rows.length} KEPgeo positions (Berlin)`);
    }
  }

  // «Инвентарь» (223/224): реестр обеих локаций, закрытый пересчёт с подписями
  // и печатью, открытый короткий пересчёт по одному месту. IMP01 не трогает.
  await seedInventory(orgId, userIdByEmail);

  // «Рабочее время» (232): прошлый месяц водителей с разными случаями. IMP01 не трогает.
  await seedWorktime(orgId, userIdByEmail);

  // Жалоба на сообщение и «скрыть человека» (274): пять сообщений, одна жалоба, один мьют.
  await seedChatModeration(orgId, userIdByEmail);

  // «Связанные фирмы» (236–238): вторая фирма с активной связкой, пара «предложено»,
  // человек в обеих, переданные машина и вещь. Demo Nord и Depot Süd не трогает.
  await seedLinkedCompanies(orgId);

  // Мастерская, ремонты (248): после месячного обхода — завершённый ремонт пишет точку в журнал
  // пробега, а блок месячного обхода засевает журнал только пока он пуст.
  await seedWorkshopRepairs(orgId);

  // Аудит топлива по месяцам (250): все состояния месяца, находки пересчётом, журнал месяца.
  // После всех блоков выше — пересчёт читает машины, закрепления и туры целиком. «KEP Pilot
  // Ost» (настройка «счета не сверяем», своя выписка) создаёт seedLinkedCompanies, поэтому вызов
  // стоит после него. Там же — два человека для прогона топлива (`FUEL_PEOPLE`).
  await seedFuelMonths(supabase, orgId, userIdByEmail, ensureUser);

  console.log("\nPilot seed complete.");
  console.log("Login: admin@kepwise.local / kepwise-demo");
  console.log("Login (только Reklamationen, claims: edit): claims@kepwise.local / kepwise-demo");
  // Материалы инструктажей — не данные фирмы, а общий справочник образцов
  // (миграция 166), поэтому они наливаются отдельной командой. Подсказка
  // здесь, чтобы после db:reset о ней не забывали: без неё библиотека пуста.
  console.log("Материалы инструктажей: npm run seed:briefing-templates");
}

// ——— «Инвентарь» (223/224, спек 2026-10-06 § 13).
//
// Состояние вещи (место, статус, количество, итог пересчёта) меняют ТОЛЬКО функции
// 224, и каждая требует настоящего пользователя: служебный ключ без JWT получает
// not_found / no_right (verified_uid() пуст). Поэтому сид входит паролем, как человек
// в приложении (локально Turnstile — тестовый секрет, токен-пустышка проходит), и
// ведёт вещи и пересчёты обычными вызовами. С 240 инвентарь один на фирму: всё на
// голове, комнаты лежат в местах-локациях, «Garage» — общее место фирмы.
//   • Ines Office (inv-office) — член только головной: комнаты головной и «Garage»,
//     вещи, считает свою часть пересчёта фирмы, ведёт короткий открытый пересчёт;
//   • Eval Bot — член головной и Depot Süd: комнаты и вещи депо, руководитель
//     пересчёта фирмы (видит все его места), подписи. Место Depot Süd Ines не видит.
// Админа не берём: локально у него бывает включён второй фактор, и тогда вход по
// паролю — это aal1, для базы «никто».
//
// Что видно после сида:
//   • вещи обоих видов в комнатах обеих локаций и в общем месте; свой номер с текстом
//     старой наклейки («S-17» / «17») и номера от программы (INV-…); одна наклейка
//     уже отмечена;
//   • бумага ниже минимума (жёлтая строка «меньше минимума»), пропавшая гарнитура,
//     списанный шуруповёрт (Ausmusterung с причиной), вентилятор, заведённый обходом;
//   • закрытый пересчёт фирмы по местам двух локаций и «Garage»: Ines отмечала только
//     строки головной, Eval Bot — депо и общее место, он же руководитель (причины,
//     подписи — подпись Ines поставлена на его телефоне, печать SHA-256 в журнале);
//   • открытый короткий пересчёт одного места, не слепой, одна отметка из трёх —
//     вещи этого места под Inventursperre.
// Пересчёт, открытый дольше 7 дней, сидом не показать: начало ставит сама функция.
async function signInSeedUser(email: string): Promise<{ client: SupabaseClient; userId: string }> {
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!anonKey) throw new Error("seed: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set");
  const client = createClient(url!, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: "kepwise-demo",
    // Локальный Supabase — тестовый секрет Turnstile (всегда проходит).
    options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
  });
  if (error || !data.user) throw new Error(`seed: sign-in ${email} failed: ${error?.message}`);
  return { client, userId: data.user.id };
}

async function rpcOrThrow<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`inventory seed: ${fn} failed: ${error.message}${error.details ? ` (${error.details})` : ""}`);
  return data as T;
}

/**
 * Ines Office — ответственная за «Инвентарь» в головной локации. Без этого
 * жёлтая строка «меньше минимума», которую обещает сид, уходила владельцу
 * (маршрут «нет ответственного → владелец»), и человек, который ведёт инвентарь,
 * её не видел (живой QA 06.10, I2). Повтор сида строку не дублирует.
 */
async function seedInventoryResponsible(orgId: string, userIdByEmail: Map<string, string>) {
  const userId = userIdByEmail.get("inv-office@kepwise.local");
  if (!userId) return;
  const { data: member } = await supabase
    .from("organization_members")
    .select("id")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!member) return;
  const { data: existing, error: readErr } = await supabase
    .from("org_responsibilities")
    .select("id")
    .eq("organization_id", orgId)
    .eq("category", "inventory")
    .limit(1);
  if (readErr) throw new Error(`inventory seed: responsibilities read failed: ${readErr.message}`);
  if (existing?.length) return;
  const { error } = await supabase
    .from("org_responsibilities")
    .insert({ organization_id: orgId, category: "inventory", member_id: member.id });
  if (error) throw new Error(`inventory seed: responsible failed: ${error.message}`);
}

/** Место-локация организации (240: заводит триггер на organizations). */
async function locationPlaceId(orgId: string): Promise<string> {
  const { data, error } = await supabase
    .from("inventory_places")
    .select("id")
    .eq("kind", "location")
    .eq("location_org_id", orgId)
    .single();
  if (error || !data) throw new Error(`inventory seed: location place of ${orgId} missing: ${error?.message}`);
  return data.id as string;
}

async function seedInventory(orgId: string, userIdByEmail: Map<string, string>) {
  await seedInventoryResponsible(orgId, userIdByEmail);
  const { count: existing, error: existingErr } = await supabase
    .from("inventory_items")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if (existingErr) throw new Error(`inventory seed: items read failed: ${existingErr.message}`);
  if (existing) {
    console.log("Inventory: already seeded, skipped");
    return;
  }

  const { data: depot } = await supabase
    .from("organizations")
    .select("id")
    .eq("parent_id", orgId)
    .eq("name", "Depot Süd")
    .maybeSingle();
  const depotId = depot?.id as string | undefined;
  if (!depotId) throw new Error("inventory seed: Depot Süd missing");

  // Eval Bot в Depot Süd: при создании депо права копируются из головной, но на
  // базе, засеянной раньше, у него там ещё нет «Инвентаря».
  const evalId = userIdByEmail.get("eval@kepwise.local");
  if (evalId) {
    const { data: m } = await supabase
      .from("organization_members")
      .select("module_access")
      .eq("organization_id", depotId)
      .eq("user_id", evalId)
      .maybeSingle();
    if (m) {
      const access = { ...((m.module_access as Record<string, string>) ?? {}), inventory: "edit" };
      const { error } = await supabase
        .from("organization_members")
        .update({ module_access: access })
        .eq("organization_id", depotId)
        .eq("user_id", evalId);
      if (error) throw new Error(`inventory seed: eval depot access failed: ${error.message}`);
    }
  }

  const office = await signInSeedUser("inv-office@kepwise.local");
  const evalBot = await signInSeedUser("eval@kepwise.local");

  /**
   * Комнаты места-локации от имени пользователя (240: инвентарь один на фирму — места
   * на голове, место-локацию заводит триггер на organizations); возвращает id по имени.
   */
  const makeRooms = async (client: SupabaseClient, location: string, names: string[]) => {
    const parent = await locationPlaceId(location);
    const { data, error } = await client
      .from("inventory_places")
      .insert(names.map((name) => ({ organization_id: orgId, kind: "room", parent_place_id: parent, name })))
      .select("id, name");
    if (error || !data) throw new Error(`inventory seed: places failed: ${error?.message}`);
    return new Map(data.map((p) => [p.name as string, p.id as string]));
  };

  type ItemSeed = {
    kind: "piece" | "stock";
    name: string;
    number?: string;
    legacy?: string;
    category: string;
    place: string;
    detail?: string;
    manufacturer?: string;
    model?: string;
    serial?: string;
    unit?: string;
    qty?: number;
    min?: number;
    purchased?: string;
    cost?: number;
    supplier?: string;
    invoice?: string;
    warranty?: string;
    note?: string;
  };
  /**
   * Вещи по одной: PostgREST в пакете подставил бы NULL вместо умолчаний там, где
   * ключа нет (AGENTS.md), а номер выдаёт триггер вставки — по порядку строк.
   */
  const makeItems = async (client: SupabaseClient, org: string, places: Map<string, string>, items: ItemSeed[]) => {
    const out = new Map<string, { id: string; number: string }>();
    for (const it of items) {
      const placeId = places.get(it.place);
      if (!placeId) throw new Error(`inventory seed: place ${it.place} missing`);
      const row: Record<string, unknown> = {
        organization_id: org,
        kind: it.kind,
        // Пусто — номер выдаст программа (INV-…), как в форме.
        inventory_number: it.number ?? "",
        name: it.name,
        category: it.category,
        place_id: placeId,
      };
      if (it.legacy) row.legacy_label = it.legacy;
      if (it.detail) row.place_detail = it.detail;
      if (it.manufacturer) row.manufacturer = it.manufacturer;
      if (it.model) row.model = it.model;
      if (it.serial) row.serial_number = it.serial;
      if (it.kind === "stock") {
        row.unit = it.unit ?? "pcs";
        row.quantity = it.qty ?? 0;
        if (it.min != null) row.min_quantity = it.min;
      }
      if (it.purchased) row.purchased_on = it.purchased;
      if (it.cost != null) row.unit_cost_net = it.cost;
      if (it.supplier) row.supplier = it.supplier;
      if (it.invoice) row.invoice_number = it.invoice;
      if (it.warranty) row.warranty_until = it.warranty;
      if (it.note) row.note = it.note;
      const { data, error } = await client.from("inventory_items").insert(row).select("id, inventory_number").single();
      if (error || !data) throw new Error(`inventory seed: item ${it.name} failed: ${error?.message}`);
      out.set(it.name, { id: data.id as string, number: data.inventory_number as string });
    }
    return out;
  };

  // ── Головная локация ──
  const headPlaces = await makeRooms(office.client, orgId, ["Büro 1", "Besprechungsraum", "Küche", "Abstellraum", "Alter Empfang"]);
  // Пустое место в архиве — чтобы список «Места в архиве» не был пустым.
  {
    const { error } = await office.client
      .from("inventory_places")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", headPlaces.get("Alter Empfang")!)
      .select("id")
      .single();
    if (error) throw new Error(`inventory seed: place archive failed: ${error.message}`);
  }
  // Общее место фирмы (240): без локации, его видят все с правом «Инвентарь».
  const sharedPlaces = await (async () => {
    const { data, error } = await office.client
      .from("inventory_places")
      .insert({ organization_id: orgId, kind: "shared", name: "Garage" })
      .select("id, name");
    if (error || !data) throw new Error(`inventory seed: shared place failed: ${error?.message}`);
    return new Map(data.map((p) => [p.name as string, p.id as string]));
  })();
  await makeItems(office.client, orgId, sharedPlaces, [
    { kind: "piece", name: "Kompressor Einhell TE-AC 270/50", category: "tools", place: "Garage", manufacturer: "Einhell", model: "TE-AC 270/50", purchased: "2023-04-17", cost: 229 },
    { kind: "stock", name: "AdBlue Kanister 10 l", category: "consumables", place: "Garage", unit: "pcs", qty: 8, min: 4, cost: 12.9 },
  ]);
  const head = await makeItems(office.client, orgId, headPlaces, [
    {
      kind: "piece", name: "Monitor Dell P2422H", number: "B-017", legacy: "Büro-17", category: "it",
      place: "Büro 1", detail: "Tisch am Fenster", manufacturer: "Dell", model: "P2422H", serial: "CN-0F2M7K-74261",
      purchased: "2024-03-12", cost: 189, supplier: "Cyberport", invoice: "CP-2024-11873",
    },
    {
      kind: "piece", name: "Laptop Lenovo ThinkPad E14", category: "it", place: "Büro 1", manufacturer: "Lenovo",
      model: "ThinkPad E14 Gen 5", serial: "PF4KX2L9", purchased: "2025-01-20", cost: 749, supplier: "Cyberport",
      invoice: "CP-2025-00412", warranty: "2027-01-20",
    },
    { kind: "piece", name: "Schreibtisch höhenverstellbar", number: "M-004", category: "furniture", place: "Büro 1", purchased: "2023-06-01", cost: 420, supplier: "Büromöbel Krause" },
    { kind: "piece", name: "Headset Jabra Evolve2 40", category: "it", place: "Büro 1", manufacturer: "Jabra", model: "Evolve2 40", serial: "JB-40-118204", purchased: "2024-09-02", cost: 79 },
    { kind: "piece", name: "Kaffeemaschine Jura E8", category: "kitchen", place: "Küche", manufacturer: "Jura", model: "E8", serial: "JU-E8-552107", purchased: "2024-11-15", cost: 899, supplier: "MediaMarkt" },
    { kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", category: "safety", place: "Küche", detail: "Wand neben der Tür", purchased: "2025-02-03", cost: 39.9 },
    { kind: "piece", name: "Akkuschrauber Bosch GSR 18V", category: "tools", place: "Abstellraum", manufacturer: "Bosch", model: "GSR 18V-55", serial: "BO-GSR-77310", purchased: "2022-05-18", cost: 159 },
    { kind: "piece", name: "Beamer Epson EB-W51", category: "it", place: "Besprechungsraum", manufacturer: "Epson", model: "EB-W51", serial: "X5KJ0412337", purchased: "2023-10-09", cost: 519 },
    { kind: "piece", name: "Konferenztisch", number: "M-011", category: "furniture", place: "Besprechungsraum", purchased: "2021-04-12", cost: 1240 },
    { kind: "stock", name: "Kopierpapier A4", category: "consumables", place: "Abstellraum", detail: "Regal links", unit: "ream", qty: 12, min: 10, cost: 4.9, supplier: "Viking" },
    { kind: "stock", name: "Toner HP 305A schwarz", category: "consumables", place: "Abstellraum", unit: "pcs", qty: 4, min: 2, cost: 62.5 },
    { kind: "stock", name: "Warnwesten", category: "safety", place: "Abstellraum", unit: "pcs", qty: 25, min: 10, cost: 2.4 },
    { kind: "stock", name: "Whiteboard-Marker", category: "office", place: "Besprechungsraum", unit: "set", qty: 6, min: 2, cost: 7.9 },
  ]);
  // Наклейку ноутбука уже наклеили: «Выбрать новые» на странице наклеек её не берёт.
  {
    const { error } = await office.client
      .from("inventory_items")
      .update({ label_applied_at: new Date().toISOString() })
      .eq("id", head.get("Laptop Lenovo ThinkPad E14")!.id)
      .select("id")
      .single();
    if (error) throw new Error(`inventory seed: label mark failed: ${error.message}`);
  }

  // Принтер фирмы для наклеек на ленту (235): один профиль головной фирмы KEP Pilot.
  // Профили общие для всей фирмы, поэтому Depot Süd видит этот же принтер. Пустое
  // состояние «принтеров нет» — в Demo Nord (inv-nord@kepwise.local, только просмотр).
  // Только колонки, на которые у клиента есть право вставки.
  {
    const { error } = await office.client
      .from("inventory_label_profiles")
      .insert({ organization_id: orgId, name: "Büro · PT-P750W", model: "PT-P750W", tape_mm: 24 });
    if (error) throw new Error(`inventory seed: label profile failed: ${error.message}`);
  }

  // ── Depot Süd (Eval Bot): свой номер с текстом старой наклейки ──
  // Комнаты места-локации Depot Süd; вещи, как и все, на голове (240).
  const depotPlaces = await makeRooms(evalBot.client, depotId, ["Halle", "Büro Depot"]);
  await makeItems(evalBot.client, orgId, depotPlaces, [
    { kind: "piece", name: "Hubwagen Jungheinrich AM 22", number: "S-17", legacy: "17", category: "tools", place: "Halle", manufacturer: "Jungheinrich", model: "AM 22", purchased: "2022-08-30", cost: 389 },
    { kind: "piece", name: "Etikettendrucker Brother QL-820", category: "it", place: "Büro Depot", manufacturer: "Brother", model: "QL-820NWB", serial: "BR-QL-0093321", purchased: "2024-06-11", cost: 179 },
    { kind: "stock", name: "Klebeband braun 50 mm", category: "consumables", place: "Halle", unit: "roll", qty: 36, min: 12, cost: 1.6 },
    { kind: "stock", name: "Arbeitshandschuhe Gr. 10", category: "workwear", place: "Halle", unit: "pair", qty: 18, min: 10, cost: 3.2 },
  ]);

  // Тонер: один расход в журнале — у вещи по количеству видна не только «Добавлена».
  await rpcOrThrow(office.client, "inventory_book_quantity", {
    p_item: head.get("Toner HP 305A schwarz")!.id,
    p_kind: "out",
    p_qty: 1,
    p_occurred_on: null,
    p_note: "Drucker Büro 1",
  });

  // ── Закрытый пересчёт фирмы: места двух локаций и общее место ──
  const signaturePng = () =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="M 22 104 C 62 42, 102 146, 146 86 S 226 46, 262 99 S 342 127, 386 73" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`,
      ),
    )
      .png()
      .toBuffer();

  // Рамка — места-локации головной и Depot Süd (функция разворачивает их в комнаты, кроме
  // архивной) и общее место «Garage». Начинает и ведёт Eval Bot: он видит и правит все
  // места рамки, значит руководитель. Ines депо не видит — она только считающий.
  const headLocation = await locationPlaceId(orgId);
  const depotLocation = await locationPlaceId(depotId);
  const closedId = await rpcOrThrow<string>(evalBot.client, "inventory_start_count", {
    p_org: orgId,
    p_title: "Inventur 2026",
    p_method: "stichtag",
    p_reference_date: null,
    p_place_ids: [headLocation, depotLocation, sharedPlaces.get("Garage")],
    p_blind: true,
    p_instruction: "Jeden Gegenstand dort zählen, wo er steht. Was nicht in der Liste ist, unten hinzufügen.",
  });
  const { data: closedLines, error: linesErr } = await evalBot.client
    .from("inventory_count_lines")
    .select("id, item_kind, item_name, place_id, place_name, expected_qty")
    .eq("count_id", closedId)
    .order("line_no");
  if (linesErr || !closedLines?.length) throw new Error(`inventory seed: count lines failed: ${linesErr?.message}`);

  // Считают двое, каждый — строки своих мест: Ines — Büro 1, Küche, Besprechungsraum;
  // Eval Bot — Abstellraum, депо и «Garage». Расхождения: гарнитуры нет (пропала),
  // бумаги меньше (расход), жилетов больше.
  const inesPlaces = new Set(["Büro 1", "Küche", "Besprechungsraum"].map((n) => headPlaces.get(n)));
  const COUNTED: Record<string, number> = { "Headset Jabra Evolve2 40": 0, "Kopierpapier A4": 3, Warnwesten: 27 };
  for (const line of closedLines) {
    const counter = inesPlaces.has(line.place_id as string) ? office : evalBot;
    const qty = COUNTED[line.item_name as string] ?? Number(line.expected_qty ?? 1);
    await rpcOrThrow(counter.client, "inventory_record_entry", {
      p_count: closedId,
      p_entry_id: randomUUID(),
      p_line: line.id,
      p_qty: qty,
      p_found_place: qty > 0 ? line.place_id : null,
      p_condition: null,
      p_note: null,
      p_is_recount: false,
      p_device_at: new Date().toISOString(),
    });
  }
  // Обход: вентилятора в реестре не было — заведён прямо при счёте (итог «заведено»).
  await rpcOrThrow(evalBot.client, "inventory_add_item_during_count", {
    p_count: closedId,
    p_item_id: randomUUID(),
    p_kind: "piece",
    p_name: "Standventilator",
    p_number: null,
    p_qty: 1,
    p_unit: "pcs",
    p_place: headPlaces.get("Abstellraum"),
  });
  // Штучная без причины не закрывается: гарнитура — «потеряна».
  const headsetLine = closedLines.find((l) => l.item_name === "Headset Jabra Evolve2 40")!;
  await rpcOrThrow(evalBot.client, "inventory_set_line_resolution", {
    p_line: headsetLine.id,
    p_reason: "lost",
    p_note: "Seit dem Umzug im Sommer nicht mehr gesehen",
    p_apply_move: false,
  });

  // Подписи — после всех отметок (иначе устаревшие). Подпись Ines поставлена на
  // телефоне руководителя (captured_by = Eval Bot), как обычно бывает в конце обхода.
  // Файлы — в папке головы `<голова>/inventur/<пересчёт>/` (240).
  for (const [role, signer] of [
    ["counter", office],
    ["leader", evalBot],
  ] as const) {
    const path = `${orgId}/inventur/${closedId}/${role}-${Date.now()}-${randomUUID().slice(0, 8)}.png`;
    const up = await evalBot.client.storage
      .from("signatures")
      .upload(path, await signaturePng(), { contentType: "image/png", upsert: false });
    if (up.error) throw new Error(`inventory seed: signature upload failed: ${up.error.message}`);
    await rpcOrThrow(evalBot.client, "inventory_add_signature", {
      p_count: closedId,
      p_role: role,
      p_signer_user: signer.userId,
      p_signer_name: null,
      p_path: path,
    });
  }
  await rpcOrThrow(evalBot.client, "inventory_close_count", { p_count: closedId });
  await sealInventoryCount(orgId, closedId, evalBot.userId);

  // Шуруповёрт после пересчёта списан (Ausmusterung): в реестре под «Списанные».
  await rpcOrThrow(office.client, "inventory_dispose_item", {
    p_item: head.get("Akkuschrauber Bosch GSR 18V")!.id,
    p_reason: "defect",
    p_on: null,
    p_note: "Akku defekt, Reparatur unwirtschaftlich",
    p_proceeds: null,
  });

  // ── Открытый короткий пересчёт одного места (не слепой): одна отметка из трёх ──
  // Ines видит всю его рамку — она руководитель; один открытый пересчёт на фирму.
  const openId = await rpcOrThrow<string>(office.client, "inventory_start_count", {
    p_org: orgId,
    p_title: "Besprechungsraum",
    p_method: "permanent",
    p_reference_date: null,
    p_place_ids: [headPlaces.get("Besprechungsraum")],
    p_blind: false,
    p_instruction: "Nur den Besprechungsraum zählen.",
  });
  const { data: beamerLine, error: bErr } = await office.client
    .from("inventory_count_lines")
    .select("id, place_id")
    .eq("count_id", openId)
    .eq("item_name", "Beamer Epson EB-W51")
    .single();
  if (bErr || !beamerLine) throw new Error(`inventory seed: open count line failed: ${bErr?.message}`);
  await rpcOrThrow(office.client, "inventory_record_entry", {
    p_count: openId,
    p_entry_id: randomUUID(),
    p_line: beamerLine.id,
    p_qty: 1,
    p_found_place: beamerLine.place_id,
    p_condition: "good",
    p_note: null,
    p_is_recount: false,
    p_device_at: new Date().toISOString(),
  });

  await office.client.auth.signOut();
  await evalBot.client.auth.signOut();
  console.log(
    "Inventory (KEP Pilot, eine Firma): Räume KEP Pilot 14 Gegenstände (Papier unter Minimum, Headset vermisst, Akkuschrauber ausgemustert), Depot Süd 4, Garage 2; Firmen-Inventur «Inventur 2026» über zwei Standorte geschlossen + versiegelt (Leiter Eval Bot), «Besprechungsraum» offen",
  );
}

/**
 * Печать закрытого пересчёта — то же, что `recordInventorySeal`
 * (src/lib/inventory/seal-server.ts) после `closeCount`: SHA-256 `sealPayload` по
 * данным базы и файлам подписей, строка `sealed` в хэш-журнале. Модуль сервера не
 * импортируется (server-only), поэтому чтение повторено здесь; полезная нагрузка —
 * та же чистая `sealPayload`, и протокол PDF сверит печать «совпадает».
 */
async function sealInventoryCount(orgId: string, countId: string, actorId: string) {
  const read = async <T>(table: string) => {
    const { data, error } = await supabase.from(table).select("*").eq("count_id", countId).eq("organization_id", orgId).order("id");
    if (error) throw new Error(`inventory seed: seal read ${table} failed: ${error.message}`);
    return (data ?? []) as T[];
  };
  const { data: count, error } = await supabase
    .from("inventory_counts")
    .select("*")
    .eq("id", countId)
    .eq("organization_id", orgId)
    .single();
  if (error || !count) throw new Error(`inventory seed: seal count read failed: ${error?.message}`);
  const [lines, entries, signatures] = await Promise.all([
    read<SealLine>("inventory_count_lines"),
    read<SealEntry>("inventory_count_entries"),
    read<SealSignature>("inventory_count_signatures"),
  ]);
  const hashes: Record<string, string> = {};
  for (const path of sealFilePaths(signatures)) {
    const file = await supabase.storage.from("signatures").download(path);
    if (file.error || !file.data) throw new Error(`inventory seed: signature ${path} unreadable: ${file.error?.message}`);
    hashes[path] = createHash("sha256").update(Buffer.from(await file.data.arrayBuffer())).digest("hex");
  }
  const sha256 = createHash("sha256")
    .update(sealPayload(count as SealCount, lines, entries, signatures, hashes))
    .digest("hex");
  const { error: insErr } = await supabase.from("inventory_count_report_hashes").insert({
    organization_id: orgId,
    count_id: countId,
    kind: "sealed",
    sha256,
    created_by: actorId,
  });
  if (insErr) throw new Error(`inventory seed: seal insert failed: ${insErr.message}`);
}

// Жалоба на сообщение и «скрыть человека» (274). Сообщения — напрямую служебным ключом;
// снимок и имена в жалобе строит триггер БД. IMP01 не трогает.
async function seedChatModeration(orgId: string, userIdByEmail: Map<string, string>) {
  const petru = userIdByEmail.get("petru@kepwise.local");
  const ciprian = userIdByEmail.get("ciprian@kepwise.local");
  const sergiu = userIdByEmail.get("sergiu@kepwise.local");
  if (!petru || !ciprian || !sergiu) {
    console.warn("Chat moderation: нужные пользователи не созданы — жалоба и мьют НЕ засеяны");
    return;
  }
  const { count: existing, error: existingErr } = await supabase
    .from("company_chat_reports")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if (existingErr) throw new Error(`chat moderation seed: counter failed: ${existingErr.message}`);
  if (existing) {
    console.log("Chat moderation already seeded");
    return;
  }

  const base = Date.now() - 3 * 60 * 60 * 1000;
  const script: Array<[string, string]> = [
    [petru, "Wer fährt morgen die Tour T3?"],
    [sergiu, "Ich nehme T3, kein Problem."],
    [ciprian, "Rampe 2 ist wieder blockiert, wer war das?"],
    [sergiu, "Frag nicht so blöd, mach deine Arbeit."],
    [petru, "Bitte bleibt sachlich, danke."],
  ];
  const rows = script.map(([author, body], i) => ({
    id: randomUUID(),
    organization_id: orgId,
    author_id: author,
    client_id: randomUUID(),
    body,
    created_at: new Date(base + i * 4 * 60 * 1000).toISOString(),
  }));
  const { error: msgErr } = await supabase.from("company_chat_messages").insert(rows);
  if (msgErr) throw new Error(`chat moderation seed: messages failed: ${msgErr.message}`);

  // Жалуется Ciprian на грубое сообщение Sergiu; он же скрыл Sergiu у себя в ленте.
  const { error: repErr } = await supabase.from("company_chat_reports").insert({
    organization_id: orgId,
    message_id: rows[3].id,
    reporter_id: ciprian,
    reason: "abuse",
    comment: "Это уже не первый раз",
  });
  if (repErr) throw new Error(`chat moderation seed: report failed: ${repErr.message}`);

  const { error: muteErr } = await supabase.from("company_chat_mutes").insert({
    organization_id: orgId,
    user_id: ciprian,
    muted_user_id: sergiu,
    muted_name: "Sergiu Roadside",
  });
  if (muteErr) throw new Error(`chat moderation seed: mute failed: ${muteErr.message}`);
  console.log("Inserted chat moderation: 5 messages, 1 report, 1 mute");
}

// ——— «Рабочее время» (232, спек 2026-10-07 § 10).
//
// Дни, ставки и месяц пишут ТОЛЬКО функции worktime_* и им нужен настоящий
// пользователь (verified_uid()), поэтому сид входит как Wanda Office (wt-office —
// у неё одно право worktime) и ведёт учёт обычными вызовами, как бухгалтер в
// приложении. Месяц — прошлый по Берлину: сегодняшний ещё не закончился.
// Рабочие дни — пн–пт без праздников земли фирмы: иначе в месяце с праздником
// (октябрь, май) ровный D09 получил бы работу в праздник и вердикты «плыли».
//
// Что видно после сида (D-/M-коды — спек § 6.3):
//   • D09 — ровный месяц: пн–пт по 8:00 часов (233: в таблице только часы и код дня;
//     K/U/UU/F виртуальные — их выводят отпуска, больничные и праздники, сид их не пишет);
//   • D05 — то же, оклад 2 224 € → вердикт «ниже минималки» (M-MILO);
//   • D04 — работа в воскресенье и пустой следующий понедельник (D-SUNDAY, D-EMPTY),
//     почасовая ставка 15 € и брутто месяца;
//   • D06 — день 10:15 (D-10H), ставка внесена с ошибкой и отменена;
//   • D03 — минджобер (employment_type mini_job ставится здесь явно): 15 × 3 ч = 2700 мин,
//     выше границы минджоба (M-MINIJOB);
//   • D07 — дни шаблона «Заполнить будни» без подтверждения (бледные);
//   • D12 — уволен 15-го: часы до 15-го, дальше его в месяце нет;
//   • B08 — «учёт не ведётся» (оклад выше порога MiLoDokV);
//   • IMP01 — голый: в таблице «нет записей».
async function seedWorktime(orgId: string, userIdByEmail: Map<string, string>) {
  if (!userIdByEmail.get("wt-office@kepwise.local")) {
    console.warn("Worktime: пользователь wt-office@kepwise.local не создан — учёт рабочего времени НЕ засеян");
    return;
  }
  const { count: existing, error: existingErr } = await supabase
    .from("worktime_days")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if (existingErr) throw new Error(`worktime seed: counter failed: ${existingErr.message}`);
  if (existing) {
    console.log("Worktime already seeded");
    return;
  }

  const berlinToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  let year = Number(berlinToday.slice(0, 4));
  let mon = Number(berlinToday.slice(5, 7)) - 1; // прошлый месяц
  if (mon === 0) {
    mon = 12;
    year -= 1;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthStart = `${year}-${pad(mon)}-01`;
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const dateOf = (d: number) => `${year}-${pad(mon)}-${pad(d)}`;
  const dow = (d: number) => new Date(Date.UTC(year, mon - 1, d)).getUTCDay(); // 0 = вс
  const { data: orgRow, error: orgErr } = await supabase
    .from("organizations")
    .select("federal_state")
    .eq("id", orgId)
    .single();
  if (orgErr) throw new Error(`worktime seed: organization read failed: ${orgErr.message}`);
  const state = (orgRow?.federal_state ?? null) as FederalState | null;
  const holidays = new Set(state ? [...publicHolidays(year, state).keys()] : []);
  const isHoliday = (d: number) => holidays.has(dateOf(d));
  const weekdays = (upTo = lastDay) =>
    Array.from({ length: upTo }, (_, i) => i + 1).filter((d) => dow(d) >= 1 && dow(d) <= 5 && !isHoliday(d));

  const { data: emps, error: empErr } = await supabase
    .from("employees")
    .select("id, employee_code")
    .eq("organization_id", orgId)
    .in("employee_code", ["D03", "D04", "D05", "D06", "D07", "D09", "D12", "B08"]);
  if (empErr) throw new Error(`worktime seed: employees read failed: ${empErr.message}`);
  const idOf = new Map((emps ?? []).map((e) => [e.employee_code as string, e.id as string]));
  for (const code of ["D03", "D04", "D05", "D06", "D07", "D09", "D12", "B08"]) {
    if (!idOf.has(code)) throw new Error(`worktime seed: employee ${code} not found`);
  }
  const emp = (code: string) => idOf.get(code)!;

  // D03 — минджобер явно, а не «четвёртый по имени» из блока категорий выше:
  // переименование сотрудника молча сломало бы случай M-MINIJOB.
  const { error: miniErr } = await supabase.from("employees").update({ employment_type: "mini_job" }).eq("id", emp("D03"));
  if (miniErr) throw new Error(`worktime seed: D03 mini_job failed: ${miniErr.message}`);

  // Строка дня — часы (минуты) и, редко, код SA/SU/WE/FREI; K/U/UU/F не пишем.
  const day = (d: number, minutes: number) => ({ date: dateOf(d), minutes });
  const even = (d: number) => day(d, 480);

  const office = await signInSeedUser("wt-office@kepwise.local");
  const wtRpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await office.client.rpc(fn, args);
    if (error) throw new Error(`worktime seed: ${fn} failed: ${error.message}${error.details ? ` (${error.details})` : ""}`);
    return data as T;
  };
  const save = (code: string, days: unknown[], source: "manual" | "template" = "manual") =>
    wtRpc("worktime_save_days", {
      p_org: orgId,
      p_employee: emp(code),
      p_days: days,
      p_source: source,
      p_reason: null,
    });

  // D09 и D05 — ровный месяц.
  await save("D09", weekdays().map(even));
  await save("D05", weekdays().map(even));

  // D04 — работа в воскресенье, следующий понедельник пуст (случай «записали не туда»).
  const sunday = Array.from({ length: lastDay }, (_, i) => i + 1).find(
    (d) => dow(d) === 0 && d >= 8 && d + 1 <= lastDay && !isHoliday(d) && !isHoliday(d + 1),
  );
  const skipMonday = sunday ? sunday + 1 : -1;
  await save("D04", [
    ...weekdays().filter((d) => d !== skipMonday).map(even),
    ...(sunday ? [even(sunday)] : []),
  ]);

  // D06 — день > 10 ч (615 мин), остальное ровно.
  const d6 = weekdays();
  const longDay = d6[3];
  await save("D06", d6.map((d) => (d === longDay ? day(d, 615) : even(d))));

  // D03 — минджобер: 15 рабочих дней по 3 ч = 2700 мин.
  await save("D03", weekdays().slice(0, 15).map((d) => day(d, 180)));

  // D07 — дни шаблона: не подтверждены, пока их не подтвердили или не поправили.
  await save(
    "D07",
    weekdays().map(even),
    "template",
  );

  // D12 — уволен 15-го: сначала дата (сервисным ключом, как у остальных полей
  // сотрудника в сиде), потом часы до неё.
  const { error: leaveErr } = await supabase
    .from("employees")
    .update({ termination_type: "employer", employed_until: dateOf(15) })
    .eq("id", emp("D12"));
  if (leaveErr) throw new Error(`worktime seed: dismissal failed: ${leaveErr.message}`);
  await save("D12", weekdays(15).map(even));

  // Ставки. Условия действуют с начала года месяца.
  const yearStart = `${year}-01-01`;
  await wtRpc("worktime_add_pay_terms", {
    p_org: orgId, p_employee: emp("D05"), p_valid_from: yearStart, p_kind: "monthly", p_amount_cents: 222400,
  });
  await wtRpc("worktime_add_pay_terms", {
    p_org: orgId, p_employee: emp("D04"), p_valid_from: yearStart, p_kind: "hourly", p_amount_cents: 1500,
  });
  // D06: ставку внесли с опечаткой, отменили с причиной и внесли верную (в истории обе).
  const wrongTerms = await wtRpc<string>("worktime_add_pay_terms", {
    p_org: orgId, p_employee: emp("D06"), p_valid_from: yearStart, p_kind: "hourly", p_amount_cents: 1100,
  });
  await wtRpc("worktime_void_pay_terms", {
    p_org: orgId, p_terms: wrongTerms, p_reason: "Tippfehler im Betrag (11,00 statt 14,50 €)",
  });
  await wtRpc("worktime_add_pay_terms", {
    p_org: orgId, p_employee: emp("D06"), p_valid_from: yearStart, p_kind: "hourly", p_amount_cents: 1450,
  });

  // Месяц сотрудника: брутто у D04 (точный вердикт).
  await wtRpc("worktime_save_employee_month", {
    p_org: orgId, p_employee: emp("D04"), p_month: monthStart, p_fields: { gross_cents: 264000 }, p_reason: null,
  });

  // Дата выплаты фирмы — 15-е текущего месяца.
  await wtRpc("worktime_save_month", {
    p_org: orgId, p_month: monthStart, p_paid_on: berlinToday.slice(0, 8) + "15", p_reason: null,
  });

  // Офис: оклад выше порога MiLoDokV — учёт не ведётся.
  await wtRpc("worktime_set_tracking", {
    p_org: orgId, p_employee: emp("B08"), p_tracking: false,
    p_reason: "Monatsgehalt über der Schwelle der MiLoDokV",
  });

  console.log(`Worktime: ${monthStart.slice(0, 7)} — D03/D04/D05/D06/D07/D09/D12 days, pay terms (D04/D05/D06), tracking off for B08`);
}

// ——— «Связанные фирмы» (236–238, спек 2026-10-07 § «Сид»).
//
// Что видно после сида:
//   • «KEP Pilot Ost» — вторая головная фирма того же владельца (свой аккаунт
//     собственника ost@: две фирмы на одну почту createOrganization не заводит),
//     связка с KEP Pilot АКТИВНА: оба собственника подтвердили;
//   • «Kurier West» — пара с KEP Pilot в статусе «предложено»: West подтвердила,
//     KEP Pilot ещё нет — у admin@ жёлтая строка в напоминаниях и кнопки
//     «Подтвердить / Отклонить» в «Связанных фирмах»;
//   • Lena Linked (lena@) — ОБЫЧНЫЙ сотрудник (не админ, не платформа) с правом
//     «Автопарк» и «Инвентарь» на правку в обеих фирмах: под ней основной прогон;
//   • B-KW 2101 уже передана из KEP Pilot в Ost (у Ost — карточка с «Прошлой
//     историей», у KEP Pilot — архивная карточка с хвостом «с … — фирма Ost»);
//   • ноутбук «Laptop HP ProBook 450 G9» передан туда же (новый номер и QR у Ost,
//     у KEP Pilot — списан с причиной «передана»);
//   • B-KW 2102 — чистая машина KEP Pilot для «ошибочной передачи и возврата»;
//     отказ «машина выдана водителю» — любая машина с водителем (B-KEP 1001…).
// Demo Nord остаётся без связок: на ней пустое состояние «Связанных фирм».
//
// Связки пишем служебным ключом прямо в таблицы вместе со строками журнала
// шагов: «предложить» требует платформенного админа, а у admin@ локально бывает
// включён второй фактор (вход паролем — aal1, для базы «никто»). Передачи —
// ТОЛЬКО функциями базы от имени Lena: страж 238 не даёт ни одной роли, кроме
// самих функций, писать origin='transfer', а функции спрашивают verified_uid().
// Документы у машины — без файлов, копировать нечего.
async function seedLinkedCompanies(orgId: string) {
  const { data: existingOst } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", "KEP Pilot Ost")
    .is("parent_id", null)
    .maybeSingle();
  if (existingOst) {
    console.log("Linked companies: already seeded, skipped");
    return;
  }

  const adminId = await ensureUser("admin@kepwise.local", "kepwise-demo", "Admin User");
  const headCompany = async (name: string, ownerEmail: string, ownerName: string, status: "active" | "trialing") => {
    const { data: org, error } = await supabase
      .from("organizations")
      .insert({ name, vehicle_limit: 30, carrier: "GLS", federal_state: "BE" })
      .select("id")
      .single();
    if (error || !org) throw new Error(`linked seed: ${name} failed: ${error?.message}`);
    const ownerId = await ensureUser(ownerEmail, "kepwise-demo", ownerName);
    await supabase.from("profiles").upsert({ id: ownerId, full_name: ownerName, locale: "de" });
    const { error: mErr } = await supabase
      .from("organization_members")
      .upsert({ organization_id: org.id, user_id: ownerId, is_owner: true, module_access: {}, is_active: true }, { onConflict: "organization_id,user_id" });
    if (mErr) throw new Error(`linked seed: ${name} owner failed: ${mErr.message}`);
    const now = Date.now();
    const plus = (days: number) => new Date(now + days * 86_400_000).toISOString();
    const sub: Record<string, unknown> =
      status === "active"
        ? { organization_id: org.id, status, billing_cycle: "monthly", current_period_start: new Date(now).toISOString(), current_period_end: plus(30) }
        : { organization_id: org.id, status, trial_ends_at: plus(30) };
    const { error: sErr } = await supabase.from("subscriptions").upsert(sub, { onConflict: "organization_id" });
    if (sErr) throw new Error(`linked seed: ${name} subscription failed: ${sErr.message}`);
    return { id: org.id as string, ownerId };
  };
  const ost = await headCompany("KEP Pilot Ost", "ost@kepwise.local", "Oskar Ost", "active");
  const west = await headCompany("Kurier West", "west@kepwise.local", "Wiebke West", "trialing");

  const { data: pilotOwner } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .limit(1)
    .single();
  const pilotOwnerId = (pilotOwner?.user_id as string | undefined) ?? adminId;

  /** Связка пары с журналом шагов; `confirmedBy` — стороны, которые уже подтвердили. */
  const link = async (x: string, y: string, confirmedBy: Map<string, string>, minutesAgo: number) => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const aBy = confirmedBy.get(a) ?? null;
    const bBy = confirmedBy.get(b) ?? null;
    const { data: row, error } = await supabase
      .from("company_links")
      .insert({
        company_a: a,
        company_b: b,
        status: aBy && bBy ? "active" : "proposed",
        proposed_by: adminId,
        proposed_at: at(minutesAgo),
        a_confirmed_by: aBy,
        a_confirmed_at: aBy ? at(minutesAgo - 10) : null,
        b_confirmed_by: bBy,
        b_confirmed_at: bBy ? at(minutesAgo - 20) : null,
      })
      .select("id")
      .single();
    if (error || !row) throw new Error(`linked seed: link failed: ${error?.message}`);
    const events: { link_id: string; kind: string; actor_id: string; organization_id: string | null; created_at: string }[] = [
      { link_id: row.id, kind: "proposed", actor_id: adminId, organization_id: null, created_at: at(minutesAgo) },
    ];
    if (aBy) events.push({ link_id: row.id, kind: "confirmed", actor_id: aBy, organization_id: a, created_at: at(minutesAgo - 10) });
    if (bBy) events.push({ link_id: row.id, kind: "confirmed", actor_id: bBy, organization_id: b, created_at: at(minutesAgo - 20) });
    const { error: evErr } = await supabase.from("company_link_events").insert(events);
    if (evErr) throw new Error(`linked seed: link events failed: ${evErr.message}`);
  };
  await link(orgId, ost.id, new Map([[orgId, pilotOwnerId], [ost.id, ost.ownerId]]), 3 * 24 * 60);
  await link(orgId, west.id, new Map([[west.id, west.ownerId]]), 6 * 60);

  // Lena — обычный сотрудник в обеих фирмах (только головные, Depot Süd не трогаем).
  const lenaId = await ensureUser("lena@kepwise.local", "kepwise-demo", "Lena Linked");
  await supabase.from("profiles").upsert({ id: lenaId, full_name: "Lena Linked", locale: "de" });
  for (const org of [orgId, ost.id]) {
    const { error } = await supabase
      .from("organization_members")
      .upsert(
        { organization_id: org, user_id: lenaId, is_owner: false, module_access: { fleet: "edit", inventory: "edit" }, is_active: true },
        { onConflict: "organization_id,user_id" },
      );
    if (error) throw new Error(`linked seed: lena membership failed: ${error.message}`);
  }

  // Машины KEP Pilot: одна с историей (её передадим), вторая чистая — для прогона.
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const { data: vans, error: vErr } = await supabase
    .from("vehicles")
    .insert([
      {
        organization_id: orgId, plate_number: "B-KW 2101", vin: "WDB9076351P210101", make: "Mercedes-Benz", model: "Sprinter",
        year: 2022, vehicle_type: "van", fuel_type: "diesel", tank_liters: 71, current_odometer: 64_210, last_service_odometer: 60_000,
        service_interval_km: 15000, status: "at_base", in_fleet_since: day(-400), has_scanner: true, has_fire_extinguisher: true,
        has_warning_triangle: true, has_first_aid_kit: true, has_safety_vest: true,
      },
      {
        organization_id: orgId, plate_number: "B-KW 2102", vin: "WF0XXXTTGXKW21020", make: "Ford", model: "Transit",
        year: 2021, vehicle_type: "van", fuel_type: "diesel", tank_liters: 80, current_odometer: 88_540, last_service_odometer: 80_000,
        service_interval_km: 15000, status: "at_base", in_fleet_since: day(-700), has_scanner: true, has_fire_extinguisher: true,
        has_warning_triangle: true, has_first_aid_kit: true, has_safety_vest: true,
      },
    ])
    .select("id, plate_number");
  if (vErr || !vans) throw new Error(`linked seed: vehicles failed: ${vErr?.message}`);
  const vanId = (plate: string) => vans.find((v) => v.plate_number === plate)!.id as string;
  for (const plate of ["B-KW 2101", "B-KW 2102"]) {
    const id = vanId(plate);
    const odo = plate === "B-KW 2101" ? 64_210 : 88_540;
    const { error: oErr } = await supabase.from("vehicle_odometer_entries").insert([
      { organization_id: orgId, vehicle_id: id, odometer: odo - 2900, recorded_at: new Date(Date.now() - 60 * 86_400_000).toISOString(), recorded_by: pilotOwnerId, comment: "", source: "monthly_round" },
      { organization_id: orgId, vehicle_id: id, odometer: odo, recorded_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), recorded_by: pilotOwnerId, comment: "", source: "monthly_round" },
    ]);
    if (oErr) throw new Error(`linked seed: odometer failed: ${oErr.message}`);
    // HU уезжает с машиной (закрытый список), Zulassung остаётся у KEP Pilot.
    for (const doc of [
      { doc_type: "tuv_hu", expires_on: day(plate === "B-KW 2101" ? 220 : 95) },
      { doc_type: "registration", expires_on: null as string | null },
    ]) {
      const { error: dErr } = await supabase.from("vehicle_documents").insert({ organization_id: orgId, vehicle_id: id, ...doc });
      if (dErr) throw new Error(`linked seed: document failed: ${dErr.message}`);
    }
  }

  const lena = await signInSeedUser("lena@kepwise.local");

  // Места Ost (от имени Lena — у неё «Инвентарь» на правку и там): комнаты места-локации
  // KEP Pilot Ost (240).
  const ostLocation = await locationPlaceId(ost.id);
  const { data: ostPlaces, error: pErr } = await lena.client
    .from("inventory_places")
    .insert([
      { organization_id: ost.id, kind: "room", parent_place_id: ostLocation, name: "Büro Ost" },
      { organization_id: ost.id, kind: "room", parent_place_id: ostLocation, name: "Lager Ost" },
    ])
    .select("id, name");
  if (pErr || !ostPlaces) throw new Error(`linked seed: Ost places failed: ${pErr?.message}`);
  const buroOst = ostPlaces.find((p) => p.name === "Büro Ost")!.id as string;

  // Ноутбук в «Büro 1» KEP Pilot (не «Besprechungsraum»: там открыт пересчёт).
  const { data: buro1 } = await supabase
    .from("inventory_places")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", "Büro 1")
    .maybeSingle();
  if (!buro1) throw new Error("linked seed: KEP Pilot place «Büro 1» missing (inventory seed?)");
  const { data: laptop, error: iErr } = await lena.client
    .from("inventory_items")
    .insert({
      organization_id: orgId, kind: "piece", inventory_number: "", name: "Laptop HP ProBook 450 G9", category: "it",
      place_id: buro1.id, manufacturer: "HP", model: "ProBook 450 G9", serial_number: "5CD2481XQZ", purchased_on: "2024-02-14",
      unit_cost_net: 699,
    })
    .select("id")
    .single();
  if (iErr || !laptop) throw new Error(`linked seed: laptop failed: ${iErr?.message}`);

  const car = await rpcOrThrow<{ fleet_number?: string }>(lena.client, "transfer_vehicle_to_company", {
    p_vehicle: vanId("B-KW 2101"),
    p_target: ost.id,
    p_copied_docs: [],
    p_new_vehicle: randomUUID(),
  });
  const item = await rpcOrThrow<{ inventory_number?: string }>(lena.client, "transfer_inventory_item_to_company", {
    p_item: laptop.id,
    p_target: ost.id,
    p_place: buroOst,
    p_qty: null,
    p_target_item: null,
    p_copied: [],
    p_new_item: randomUUID(),
  });

  console.log(
    `Linked companies: KEP Pilot ↔ KEP Pilot Ost (active), KEP Pilot ↔ Kurier West (proposed); ` +
      `B-KW 2101 → Ost #${car.fleet_number ?? "?"}, laptop → Ost ${item.inventory_number ?? "?"}; ` +
      `login lena@kepwise.local (fleet+inventory edit in both), owners ost@/west@ — kepwise-demo`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
