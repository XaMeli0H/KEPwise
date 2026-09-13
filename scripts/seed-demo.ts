/**
 * Seed demo tenant "Demo Transport GmbH" for landing screenshots.
 * Usage: npx tsx scripts/seed-demo.ts
 *
 * Идемпотентен: организация/юзер — ensure/upsert, наполнение таблиц —
 * только если для этой организации ещё пусто (как в seed-pilot.ts).
 *
 * Requires SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL in .env.local.
 * Демо-логин: DEMO_EMAIL / DEMO_PASSWORD (дефолт demo@kepwise.local / kepwise-demo).
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve } from "path";
import { createHmac } from "node:crypto";
import sharp from "sharp";
import { WHATS_NEW_VERSION } from "../src/lib/whats-new";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && process.env[m[1].trim()] === undefined) {
      process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
    }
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

const DEMO_ORG_NAME = "Demo Transport GmbH";
const DEMO_EMAIL = process.env.DEMO_EMAIL ?? "demo@kepwise.local";
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? "kepwise-demo";

// 12 водителей: румынские / турецкие / польские / русские имена — как в реальном
// составе KEP-субподрядчика.
const DRIVERS = [
  "Mihai Ionescu",      // ro
  "Andrei Popa",        // ro
  "Vasile Munteanu",    // ro
  "Emre Yılmaz",        // tr
  "Mehmet Kaya",        // tr
  "Burak Demir",        // tr
  "Piotr Kowalski",     // pl
  "Marek Nowak",        // pl
  "Tomasz Wiśniewski",  // pl
  "Dmitri Sokolov",     // ru
  "Sergej Volkov",      // ru
  "Alexej Orlov",       // ru
];

// 8 фургонов. Здоровье считается от км до сервиса (calcHealthStatus):
// red ≤ 500, yellow ≤ 2000. kmLeft задаёт статус на дашборде.
// Для продающих скриншотов данные «солнечные»: без красных статусов и
// просроченных документов — только пара мягких жёлтых «скоро сервис»
// (демонстрация проактивных напоминаний, не тревоги).
// fleet_number выдаёт БД сама (миграция 063, триггер) — в insert не задаём,
// стабильный идентификатор для скриптов — plate_number.
const VANS: Array<{
  fleet: string;
  make: string;
  model: string;
  year: number;
  fuel: "diesel" | "electric";
  kmLeft: number;
  tuvInDays: number;
}> = [
  { fleet: "D-01", make: "Mercedes-Benz", model: "Sprinter",      year: 2022, fuel: "diesel",   kmLeft: 9800,  tuvInDays: 420 },
  { fleet: "D-02", make: "Ford",          model: "Transit",       year: 2021, fuel: "diesel",   kmLeft: 1800,  tuvInDays: 300 },
  { fleet: "D-03", make: "Volkswagen",    model: "Crafter",       year: 2019, fuel: "diesel",   kmLeft: 6200,  tuvInDays: 240 },
  { fleet: "D-04", make: "Fiat",          model: "Ducato",        year: 2023, fuel: "diesel",   kmLeft: 12400, tuvInDays: 540 },
  { fleet: "D-05", make: "Renault",       model: "Master",        year: 2020, fuel: "diesel",   kmLeft: 1200,  tuvInDays: 40 },
  { fleet: "D-06", make: "Mercedes-Benz", model: "eSprinter",     year: 2024, fuel: "electric", kmLeft: 7600,  tuvInDays: 610 },
  { fleet: "D-07", make: "Ford",          model: "Transit",       year: 2022, fuel: "diesel",   kmLeft: 5400,  tuvInDays: 380 },
  { fleet: "D-08", make: "Volkswagen",    model: "Crafter",       year: 2021, fuel: "diesel",   kmLeft: 4100,  tuvInDays: 260 },
];

const today = new Date();
const plusDays = (n: number) =>
  new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);
// Понедельник текущей недели (для заполнения календаря отпусков «на этой неделе»).
const mondayOffset = -(((today.getDay() + 6) % 7));
const weekDay = (n: number) => plusDays(mondayOffset + n);
// Первое число месяца со сдвигом (0 — текущий, -1 — прошлый …) без TZ-сюрпризов.
const monthStart = (offset: number) => {
  const d = new Date(today.getFullYear(), today.getMonth() + offset, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

// TOTP-код (RFC 6238, SHA-1, 6 цифр, 30 c) — как scripts/totp.mjs.
function totpCode(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const num = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(num % 1_000_000).padStart(6, "0");
}

async function ensureUser(email: string, password: string, fullName: string) {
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

async function main() {
  // --- Организация ---
  let orgId: string;
  const { data: existingOrg } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", DEMO_ORG_NAME)
    .maybeSingle();

  if (existingOrg) {
    orgId = existingOrg.id;
    console.log("Organization exists:", orgId);
  } else {
    const { data, error } = await supabase
      .from("organizations")
      .insert({ name: DEMO_ORG_NAME, vehicle_limit: 15, carrier: "GLS" })
      .select("id")
      .single();
    if (error) throw error;
    orgId = data.id;
    console.log("Created organization:", orgId);
  }

  // --- Демо-юзер (владелец) ---
  const userId = await ensureUser(DEMO_EMAIL, DEMO_PASSWORD, "Demo Admin");
  // whats_new_seen — сразу текущая версия: плашка «Что нового» модальная и
  // перекрывает КАЖДЫЙ экран съёмки (проверено — 8 одинаковых кадров).
  await supabase.from("profiles").upsert({
    id: userId,
    full_name: "Demo Admin",
    locale: "de",
    whats_new_seen: WHATS_NEW_VERSION,
  });

  // AVV принят «при создании» — иначе после пересева организация упирается в
  // гейт согласия и приложение не показывает контент под старой сессией.
  const { error: avvError } = await supabase
    .from("organizations")
    .update({ avv_accepted_at: new Date().toISOString(), avv_accepted_by: userId })
    .eq("id", orgId)
    .is("avv_accepted_at", null);
  if (avvError) throw avvError;
  await supabase.from("organization_members").upsert(
    {
      organization_id: orgId,
      user_id: userId,
      is_owner: true,
      module_access: {},
      is_active: true,
    },
    { onConflict: "organization_id,user_id" },
  );
  console.log("User ready:", DEMO_EMAIL);

  // --- 2FA (TOTP): «Команда и права» за aal2-гейтом — включаем демо-юзеру
  // настоящий аутентификатор. Секрет — в .screenshots/ (gitignored): им
  // пользуется пайплайн скриншотов и scripts/totp.mjs для ручного входа.
  const { data: factorList } = await supabase.auth.admin.mfa.listFactors({ userId });
  const hasTotp = (factorList?.factors ?? []).some(
    (f) => f.factor_type === "totp" && f.status === "verified",
  );
  if (!hasTotp) {
    // url проверен на старте модуля; narrowing не доживает до замыкания — потому "!".
    const userClient = createClient(url!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false },
    });
    const { error: signErr } = await userClient.auth.signInWithPassword({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      // Локальный Supabase — тестовый секрет Turnstile (always pass).
      options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
    });
    if (signErr) throw signErr;
    const { data: enr, error: enrErr } = await userClient.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Demo Authenticator",
    });
    if (enrErr) throw enrErr;
    const { data: ch, error: chErr } = await userClient.auth.mfa.challenge({ factorId: enr.id });
    if (chErr) throw chErr;
    const { error: vErr } = await userClient.auth.mfa.verify({
      factorId: enr.id,
      challengeId: ch.id,
      code: totpCode(enr.totp.secret),
    });
    if (vErr) throw vErr;
    mkdirSync(resolve(process.cwd(), ".screenshots"), { recursive: true });
    writeFileSync(resolve(process.cwd(), ".screenshots/demo-totp-secret.txt"), `${enr.totp.secret}\n`);
    console.log("Enrolled TOTP for demo user (secret → .screenshots/demo-totp-secret.txt)");
  }

  // --- Аккаунты команды с разными правами: наглядный экран «Команда и права»
  // (Ciprian — только автопарк, Petru — только персонал, Ana — только
  // рекламации) — тот же пример показывает секция безопасности лендинга.
  const TEAM_ACCOUNTS = [
    { email: "ciprian.demo@kepwise.local", name: "Ciprian K.", modules: { fleet: "edit", maintenance: "edit", inspection: "edit" } },
    { email: "petru.demo@kepwise.local", name: "Petru M.", modules: { scheduling: "edit", hr: "edit" } },
    { email: "ana.demo@kepwise.local", name: "Ana S.", modules: { claims: "edit" } },
  ];
  for (const acc of TEAM_ACCOUNTS) {
    const accId = await ensureUser(acc.email, DEMO_PASSWORD, acc.name);
    await supabase.from("profiles").upsert({ id: accId, full_name: acc.name, locale: "de" });
    await supabase.from("organization_members").upsert(
      {
        organization_id: orgId,
        user_id: accId,
        is_owner: false,
        module_access: acc.modules,
        is_active: true,
      },
      { onConflict: "organization_id,user_id" },
    );
  }
  console.log("Team accounts ready:", TEAM_ACCOUNTS.map((a) => a.name).join(", "));

  // --- Сотрудники ---
  const { count: employeeCount } = await supabase
    .from("employees")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!employeeCount) {
    // Дни рождения: у F-08 (Marek Nowak) — через 3 дня, попадает в окно
    // напоминания «скоро ДР» (7 дней) — живой пример уведомления.
    const soonBirthday = `1991-${plusDays(3).slice(5)}`;
    const birthYears = [1985, 1990, 1978, 1993, 1988, 1996, 1982, 1991, 1987, 1979, 1994, 1999];
    const birthDays = ["01-14", "02-21", "04-03", "05-27", "08-09", "09-16", "10-30", "", "11-22", "12-05", "01-28", "03-08"];
    const { error } = await supabase.from("employees").insert(
      DRIVERS.map((name, i) => ({
        organization_id: orgId,
        full_name: name,
        employee_code: `F-${String(i + 1).padStart(2, "0")}`,
        job_role: "driver",
        employment_type: "full_time",
        employed_since: plusDays(-(400 - i * 30)),
        birth_date: i === 7 ? soonBirthday : `${birthYears[i]}-${birthDays[i]}`,
      })),
    );
    if (error) throw error;
    console.log("Inserted", DRIVERS.length, "employees");
  }

  const { data: employees } = await supabase
    .from("employees")
    .select("id, employee_code, full_name")
    .eq("organization_id", orgId)
    .order("employee_code");
  const emp = (code: string) => employees?.find((e) => e.employee_code === code);

  // Онбординг: у «старых» водителей (F-01..F-11) пройден полностью — иначе
  // страница сотрудников кричит «онбординг не завершён (12)». Новичок F-12
  // (Alexej Orlov) — наполовину (4 из 8).
  // Ключи чеклиста — src/lib/personnel/onboarding.ts (ONBOARDING_ITEMS).
  for (const e of employees ?? []) {
    const isNewcomer = e.employee_code === "F-12";
    const base = {
      contract: plusDays(-9),
      id: plusDays(-9),
      clothing: plusDays(-6),
      scanner: plusDays(-3),
    };
    const { error } = await supabase
      .from("employees")
      .update({
        onboarding: isNewcomer
          ? base
          : {
              ...base,
              training: plusDays(-5),
              vehicle: plusDays(-4),
              card: plusDays(-3),
              tour: plusDays(-2),
            },
      })
      .eq("id", e.id);
    if (error) throw error;
  }

  // --- Автомобили ---
  const { count: vehicleCount } = await supabase
    .from("vehicles")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!vehicleCount) {
    const { error } = await supabase.from("vehicles").insert(
      VANS.map((v, i) => {
        const interval = 15000;
        const odometer = 40000 + i * 8500;
        return {
          organization_id: orgId,
          plate_number: `B-DT ${2001 + i}`,
          vehicle_type: "van",
          make: v.make,
          model: v.model,
          year: v.year,
          fuel_type: v.fuel,
          current_odometer: odometer,
          last_service_odometer: odometer - (interval - v.kmLeft),
          service_interval_km: interval,
          status: i % 3 === 0 ? "at_base" : "active",
          avg_fuel_consumption: v.fuel === "electric" ? null : 9.3 + (i % 4) * 0.5,
          assigned_employee_id: emp(`F-${String(i + 1).padStart(2, "0")}`)?.id ?? null,
          gls_tour_number: `T${i + 1}`,
          postal_code: `${10115 + i * 111}`,
          geo_zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
          has_scanner: true,
          has_fire_extinguisher: true,
          has_cargo_net: i !== 2,
          has_blaue_mappe: i !== 2,
        };
      }),
    );
    if (error) throw error;
    console.log("Inserted", VANS.length, "vehicles");
  }

  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, plate_number, gls_tour_number")
    .eq("organization_id", orgId)
    .order("plate_number");

  // --- Документы TÜV (HU): у D-03 просрочен, у D-05 скоро истекает ---
  const { count: docCount } = await supabase
    .from("vehicle_documents")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!docCount && vehicles?.length) {
    // TÜV всем (у D-05 истекает через ~40 дней — мягкое жёлтое напоминание)
    // + Zulassung всем: без неё лента напоминаний показывает красную строку
    // «отсутствует прописка».
    const { error } = await supabase.from("vehicle_documents").insert(
      vehicles.flatMap((v) => {
        const idx = parseInt(v.plate_number.replace("B-DT ", ""), 10) - 2001;
        return [
          {
            organization_id: orgId,
            vehicle_id: v.id,
            doc_type: "tuv_hu",
            provider: "TÜV Rheinland",
            expires_on: plusDays(VANS[idx]?.tuvInDays ?? 365),
          },
          {
            organization_id: orgId,
            vehicle_id: v.id,
            doc_type: "registration",
            expires_on: null,
          },
        ];
      }),
    );
    if (error) throw error;
    console.log("Inserted TÜV + registration documents");
  }

  // --- Договор каждому водителю; у F-04 срочный, истекает через ~45 дней:
  // мягкая жёлтая строка «скоро продлить».
  const { count: empDocCount } = await supabase
    .from("employee_documents")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!empDocCount && employees?.length) {
    const { error } = await supabase.from("employee_documents").insert(
      employees.map((e) => ({
        organization_id: orgId,
        employee_id: e.id,
        doc_type: "contract",
        expires_on: e.employee_code === "F-04" ? plusDays(45) : null,
      })),
    );
    if (error) throw error;
    console.log("Inserted contract documents for all drivers");
  }

  // --- Туры: T1..T8, водитель — якорь (assigned_employee_id) ---
  const { count: tourCount } = await supabase
    .from("tours")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!tourCount && vehicles?.length) {
    const { data: insertedTours, error } = await supabase
      .from("tours")
      .insert(
        vehicles.map((v, i) => ({
          organization_id: orgId,
          tour_number: v.gls_tour_number ?? `T${i + 1}`,
          zone: i % 2 === 0 ? "Berlin Mitte" : "Brandenburg Süd",
          assigned_employee_id:
            emp(`F-${String(i + 1).padStart(2, "0")}`)?.id ?? null,
        })),
      )
      .select("id, tour_number");
    if (error) throw error;

    const tourByNumber = new Map((insertedTours ?? []).map((t) => [t.tour_number, t.id]));
    for (const v of vehicles) {
      const tourId = v.gls_tour_number ? tourByNumber.get(v.gls_tour_number) : null;
      if (tourId) {
        const { error: linkError } = await supabase
          .from("vehicles")
          .update({ tour_id: tourId })
          .eq("id", v.id);
        if (linkError) throw linkError;
      }
    }
    console.log("Inserted", insertedTours?.length ?? 0, "tours and linked vehicles");
  }

  // --- Календарь текущей недели: отпуска + один больничный ---
  const { count: leaveCount } = await supabase
    .from("leaves")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!leaveCount) {
    const leaves = [
      // Piotr: вся текущая неделя.
      { code: "F-07", from: weekDay(0), to: weekDay(4) },
      // Dmitri: со среды до вторника следующей недели.
      { code: "F-10", from: weekDay(2), to: weekDay(8) },
      // Mihai: следующая неделя (видно в месячном календаре).
      { code: "F-01", from: weekDay(7), to: weekDay(11) },
    ]
      .map((l) => {
        const e = emp(l.code);
        return e
          ? {
              organization_id: orgId,
              employee_id: e.id,
              leave_type: "vacation" as const,
              starts_on: l.from,
              ends_on: l.to,
              status: "approved" as const,
            }
          : null;
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    if (leaves.length) {
      const { error } = await supabase.from("leaves").insert(leaves);
      if (error) throw error;
    }

    const sickEmp = emp("F-05");
    if (sickEmp) {
      const { error } = await supabase.from("sick_leaves").insert({
        organization_id: orgId,
        employee_id: sickEmp.id,
        starts_on: plusDays(-1),
        ends_on: plusDays(2),
        note: "",
      });
      if (error) throw error;
    }
    console.log("Inserted current-week leaves and one sick leave");
  }

  // --- Топливо: 3 месяца по 4 дизельным фургонам, тренд к экономии (зелёный) ---
  const { count: fuelCount } = await supabase
    .from("fuel_entries")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!fuelCount && vehicles?.length) {
    const dieselPlates = ["B-DT 2001", "B-DT 2002", "B-DT 2004", "B-DT 2007"];
    const { data: fuelVans } = await supabase
      .from("vehicles")
      .select("id, plate_number, current_odometer")
      .eq("organization_id", orgId)
      .in("plate_number", dieselPlates);

    const entries = (fuelVans ?? []).flatMap((v, vi) => {
      const monthlyKm = 2400 + vi * 150;
      // Расход месяц-к-месяцу чуть снижается — на дашборде зелёная динамика.
      const rates = [9.8 - vi * 0.2, 9.6 - vi * 0.2, 9.4 - vi * 0.2];
      return [-2, -1, 0].map((offset, mi) => ({
        organization_id: orgId,
        vehicle_id: v.id,
        period_month: monthStart(offset),
        odometer: v.current_odometer - (2 - mi) * monthlyKm,
        liters: Math.round(monthlyKm * rates[mi]) / 100,
        recorded_by: userId,
        comment: "",
      }));
    });
    if (entries.length) {
      const { error } = await supabase.from("fuel_entries").insert(entries);
      if (error) throw error;
      console.log("Inserted", entries.length, "fuel entries (improving trend)");
    }
  }

  // --- Ремонты: два закрытых (обслуженный парк, ничего тревожного) ---
  const { count: repairCount } = await supabase
    .from("repairs")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!repairCount && vehicles?.length) {
    const vanByPlate = (plate: string) => vehicles.find((v) => v.plate_number === plate);
    const rows = [
      // B-DT 2002 — три записи: журнал одного авто должен показывать историю.
      {
        plate: "B-DT 2002", occurred_on: plusDays(-12), status: "done",
        description: "Bremsbeläge vorn erneuert", service_name: "Werkstatt Berlin-Nord",
        labor_cost: 240, is_service: false,
      },
      {
        plate: "B-DT 2002", occurred_on: plusDays(-50), status: "done",
        description: "Inspektion nach Plan", service_name: "Ford Service Berlin",
        labor_cost: 350, is_service: true,
      },
      {
        plate: "B-DT 2002", occurred_on: plusDays(-95), status: "done",
        description: "Reifen gewechselt (Sommer)", service_name: "Werkstatt Berlin-Nord",
        labor_cost: 310, is_service: false,
      },
      {
        plate: "B-DT 2006", occurred_on: plusDays(-30), status: "done",
        description: "Inspektion nach Plan", service_name: "Mercedes Service Berlin",
        labor_cost: 380, is_service: true,
      },
      {
        plate: "B-DT 2001", occurred_on: plusDays(-45), status: "done",
        description: "Ölwechsel + Filter", service_name: "Mercedes Service Berlin",
        labor_cost: 165, is_service: true,
      },
      {
        plate: "B-DT 2003", occurred_on: plusDays(-8), status: "done",
        description: "Seitenspiegel rechts ersetzt", service_name: "Werkstatt Berlin-Nord",
        labor_cost: 95, is_service: false,
      },
      {
        plate: "B-DT 2004", occurred_on: plusDays(-3), status: "in_progress",
        description: "Klimaservice + Desinfektion", service_name: "Bosch Service Spandau",
        labor_cost: 120, is_service: true,
      },
    ]
      .map((r) => {
        const v = vanByPlate(r.plate);
        return v
          ? {
              organization_id: orgId,
              vehicle_id: v.id,
              occurred_on: r.occurred_on,
              severity: "minor" as const,
              description: r.description,
              is_external: true,
              service_name: r.service_name,
              under_warranty: false,
              is_service: r.is_service,
              status: r.status,
              labor_cost: r.labor_cost,
              recorded_by: userId,
            }
          : null;
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
    if (rows.length) {
      const { error } = await supabase.from("repairs").insert(rows);
      if (error) throw error;
      console.log("Inserted", rows.length, "repairs");
    }
  }

  // --- Схема повреждений: поданный осмотр Crafter (B-DT 2003) с метками на
  // панелях кузова — лёгкие/средние, ничего «страшного».
  const { count: dmgCount } = await supabase
    .from("vehicle_damage_inspections")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!dmgCount && vehicles?.length) {
    const dmgVan = vehicles.find((v) => v.plate_number === "B-DT 2003");
    if (dmgVan) {
      // Полный «показательный» отчёт: виновник + оценка ремонта + 3 подписи —
      // на лендинге и в демо видны все опции. Переводы заметок (culprit_note_i18n)
      // не сеем: страница отчёта досоздаёт их сама (DeepL-backfill при просмотре).
      const culprit = emp("F-03"); // Vasile Munteanu — водитель этого фургона
      const { data: insp, error: inspError } = await supabase
        .from("vehicle_damage_inspections")
        .insert({
          organization_id: orgId,
          vehicle_id: dmgVan.id,
          created_by: userId,
          status: "submitted",
          submitted_at: new Date(Date.now() - 5 * 86400000).toISOString(),
          culprit_employee_id: culprit?.id ?? null,
          culprit_note:
            "Kratzer beim Rangieren an der Laderampe — Fahrer hat den Schaden selbst gemeldet.",
          repair_cost_estimate: 180,
          estimate_note: "Kostenvoranschlag Werkstatt Berlin-Nord: polieren und ausbeulen.",
        })
        .select("id")
        .single();
      if (inspError) throw inspError;

      // Подписи трёх сторон (driver/inspector/witness): росчерки-SVG → PNG
      // в бакет signatures по боевому пути ${orgId}/${inspectionId}/${role}.png.
      const SIGNATURES = [
        { role: "driver", name: culprit?.full_name ?? "Vasile Munteanu", wave: "M 20 110 C 60 30, 95 150, 140 80 S 220 40, 260 95 S 340 130, 385 70" },
        { role: "inspector", name: "Demo Admin", wave: "M 20 90 C 70 140, 110 30, 160 100 S 240 140, 290 60 S 360 100, 388 88" },
        { role: "witness", name: "Mihai Ionescu", wave: "M 18 100 C 50 60, 120 60, 150 105 S 230 150, 280 75 S 350 45, 386 105" },
      ] as const;
      for (const sig of SIGNATURES) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${sig.wave}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`;
        const png = await sharp(Buffer.from(svg)).png().toBuffer();
        const path = `${orgId}/${insp.id}/${sig.role}.png`;
        const up = await supabase.storage
          .from("signatures")
          .upload(path, png, { contentType: "image/png", upsert: true });
        if (up.error) throw up.error;
        const { error: sigError } = await supabase.from("vehicle_damage_signatures").insert({
          organization_id: orgId,
          inspection_id: insp.id,
          role: sig.role,
          signer_employee_id: sig.role === "driver" ? (culprit?.id ?? null) : null,
          signer_user_id: sig.role === "inspector" ? userId : null,
          signer_name: sig.name,
          signature_path: path,
        });
        if (sigError) throw sigError;
      }
      console.log("Inserted 3 damage signatures (driver/inspector/witness)");

      // zone_id — панели из van-sketch/paths.ts; points — координаты пина в
      // viewBox отображаемого вида (боевой UI создаёт именно точки; вид right
      // зеркален, поэтому x пересчитан как 640 − x_left). Фото к меткам в демо
      // не прикладываем: синтетика выглядела ненатурально, реальные фото
      // добавим, когда будут (photo_url + бакет damage-photos).
      const MARKS: Array<{
        view: string; zone_id: string; label: string; damage_type: string;
        severity: string; comment: string; points: { x: number; y: number }[];
      }> = [
        { view: "right", zone_id: "door-sliding", label: "Schiebetür", damage_type: "scratch", severity: "light", comment: "Kratzer beim Beladen", points: [{ x: 311, y: 157 }] },
        { view: "front", zone_id: "bumper-front", label: "Stoßfänger vorne", damage_type: "dent", severity: "medium", comment: "Delle — Parkrempler", points: [{ x: 320, y: 261 }] },
        { view: "front", zone_id: "windshield", label: "Windschutzscheibe", damage_type: "chip", severity: "light", comment: "Steinschlag, klein", points: [{ x: 320, y: 134 }] },
        { view: "left", zone_id: "door-front", label: "Fahrertür", damage_type: "scratch", severity: "light", comment: "", points: [{ x: 220, y: 170 }] },
      ];

      const { error: marksError } = await supabase.from("vehicle_damage_marks").insert(
        MARKS.map((m) => ({
          organization_id: orgId,
          inspection_id: insp.id,
          view: m.view,
          zone_id: m.zone_id,
          label: m.label,
          severity: m.severity,
          comment: m.comment,
          damage_type: m.damage_type,
          mark_kind: "point",
          points: m.points,
          source: "manual",
        })),
      );
      if (marksError) throw marksError;
      console.log("Inserted damage inspection with", MARKS.length, "marks (B-DT 2003)");
    }
  }

  // --- Жалобы: разнообразие типов и статусов (повреждение / потеря /
  // опоздание / прочее), большинство уже решены — рабочий процесс, не хаос.
  const { count: complaintCount } = await supabase
    .from("complaints")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!complaintCount) {
    const { data: tourRows } = await supabase
      .from("tours")
      .select("id, tour_number")
      .eq("organization_id", orgId);
    const tour = (n: string) => tourRows?.find((t) => t.tour_number === n)?.id ?? null;

    const COMPLAINTS = [
      {
        parcel: "GLS-83921047", code: "F-02", tourN: "T2", daysAgo: 14,
        type: "damage", gls: "accepted", internal: "resolved", value: 25,
        description: "Paket beschädigt angekommen — Karton eingedrückt",
      },
      {
        parcel: "GLS-83988431", code: "F-01", tourN: "T1", daysAgo: 20,
        type: "damage", gls: "accepted", internal: "resolved", value: 45,
        description: "Verpackung aufgerissen, Inhalt unbeschädigt",
      },
      {
        parcel: "GLS-84105523", code: "F-05", tourN: "T5", daysAgo: 6,
        type: "loss", gls: "submitted", internal: "in_progress", value: 89,
        description: "Paket nicht auffindbar — letzter Scan im Depot",
      },
      {
        parcel: "GLS-84200918", code: "F-07", tourN: "T7", daysAgo: 2,
        type: "delay", gls: "open", internal: "open", value: 0,
        description: "Zustellung einen Tag verspätet — Kunde reklamiert",
      },
      {
        parcel: "GLS-84066712", code: "F-03", tourN: "T3", daysAgo: 9,
        type: "other", gls: "submitted", internal: "resolved", value: 0,
        description: "Falsche Zustelladresse im Auftrag — geklärt",
      },
    ] as const;

    const { error } = await supabase.from("complaints").insert(
      COMPLAINTS.map((c) => ({
        organization_id: orgId,
        parcel_number: c.parcel,
        driver_id: emp(c.code)?.id ?? null,
        occurred_on: plusDays(-c.daysAgo),
        type: c.type,
        description: c.description,
        gls_status: c.gls,
        internal_status: c.internal,
        tour_id: tour(c.tourN),
        value: c.value,
        comment: "",
        recorded_by: userId,
      })),
    );
    if (error) throw error;
    console.log("Inserted", COMPLAINTS.length, "complaints (mixed types/statuses)");
  }

  // --- Задача по авто: «записать на TÜV» для D-05 (у него TÜV через ~40 дней)
  // — пример уведомления-задачи в ленте напоминаний.
  const { count: taskCount } = await supabase
    .from("vehicle_tasks")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!taskCount && vehicles?.length) {
    const tuvVan = vehicles.find((v) => v.plate_number === "B-DT 2005");
    if (tuvVan) {
      const { error } = await supabase.from("vehicle_tasks").insert({
        organization_id: orgId,
        vehicle_id: tuvVan.id,
        title: "TÜV-Termin vereinbaren",
        description: "",
        task_type: "inspection_prep",
        status: "open",
        due_date: plusDays(10),
        created_by: userId,
      });
      if (error) throw error;
      console.log("Inserted 1 open vehicle task (TÜV appointment)");
    }
  }

  // --- Фото сотрудников (как в облачной версии): randomuser.me → WebP 400×400
  // → приватный бакет documents (боевой путь загрузки), photo_path в employees.
  const { data: noPhoto } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .is("photo_path", null)
    .order("employee_code");

  if (noPhoto?.length) {
    let done = 0;
    for (const [i, e] of noPhoto.entries()) {
      const portrait = `https://randomuser.me/api/portraits/men/${(i * 7 + 11) % 100}.jpg`;
      try {
        const res = await fetch(portrait);
        if (!res.ok) {
          console.log("photo skip", e.full_name, res.status);
          continue;
        }
        const webp = await sharp(Buffer.from(await res.arrayBuffer()))
          .resize(400, 400, { fit: "cover" })
          .webp({ quality: 80 })
          .toBuffer();
        const path = `${orgId}/employees/${e.id}/photo-seed.webp`;
        const up = await supabase.storage
          .from("documents")
          .upload(path, webp, { contentType: "image/webp", upsert: true });
        if (up.error) {
          console.log("photo upload fail", e.full_name, up.error.message);
          continue;
        }
        await supabase.from("employees").update({ photo_path: path }).eq("id", e.id);
        done++;
      } catch (err) {
        console.log("photo error", e.full_name, (err as Error).message);
      }
    }
    console.log(`Uploaded ${done}/${noPhoto.length} employee photos`);
  }

  // --- Обходы (Rundgang, раз в 2 месяца): свежий осмотр каждому фургону —
  // без них лента напоминаний краснеет строкой на каждое авто.
  const { count: inspCount } = await supabase
    .from("vehicle_inspections")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!inspCount && vehicles?.length) {
    const fullEquipment = {
      driver_folder: true,
      cargo_net: true,
      warning_triangle: true,
      first_aid_kit: true,
      hand_truck: true,
      fire_extinguisher: true,
      safety_shoes: true,
      safety_vest: true,
    };
    const { data: vansWithOdo } = await supabase
      .from("vehicles")
      .select("id, current_odometer")
      .eq("organization_id", orgId);
    const { error } = await supabase.from("vehicle_inspections").insert(
      (vansWithOdo ?? []).map((v, i) => ({
        organization_id: orgId,
        vehicle_id: v.id,
        inspected_on: plusDays(-18 - (i % 4)),
        odometer: v.current_odometer - 900,
        condition: 8 + (i % 3),
        equipment: fullEquipment,
        notes: "",
        inspected_by: userId,
      })),
    );
    if (error) throw error;
    console.log("Inserted fresh inspections for all vans");
  }

  // ══════════════════════════════════════════════════════════════════════
  // Модули, появившиеся после июльской съёмки лендинга: Marktzugang, склад
  // и оборудование мастерской, топливные карты, страховки, передача авто.
  // Без них новые секции лендинга снимать не с чего.
  // ══════════════════════════════════════════════════════════════════════
  const dayISO = (n: number) => plusDays(n);
  const yearsBack = (n: number) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - n);
    return d.toISOString().slice(0, 10);
  };

  // --- Праздники: именинник и юбиляр ровно сегодня ---------------------
  // Только по флагу DEMO_BIRTHDAY_TODAY=1. Праздничная плашка модальна не по
  // форме, но по эффекту: она висит СВЕРХУ КАЖДОГО экрана и съедает четверть
  // кадра, поэтому в общем прогоне скриншотов лендинга её быть не должно.
  // Порядок съёмки: обычный сид → все экраны → этот флаг → SCREENSHOTS_ONLY=birthday.png.
  if (process.env.DEMO_BIRTHDAY_TODAY === "1") {
    const todayMD = new Date().toISOString().slice(5, 10);
    const f03 = emp("F-03");
    const f05 = emp("F-05");
    if (f03) {
      await supabase.from("employees").update({ birth_date: `1978-${todayMD}` }).eq("id", f03.id);
    }
    if (f05) {
      await supabase.from("employees").update({ employed_since: yearsBack(3) }).eq("id", f05.id);
    }
    console.log("Birthday today (F-03) and work anniversary today (F-05)");
  }

  // --- Marktzugang по § 6 PostG ----------------------------------------
  {
    await supabase.from("ma_company_profiles").upsert(
      {
        organization_id: orgId,
        legal_form: "GmbH",
        hr_registered: true,
        hr_number: "HRB 24188",
        hr_court: "Amtsgericht Charlottenburg",
        street: "Gewerbestraße 8",
        postal_code: "12347",
        city: "Berlin",
        homepage: "www.demo-transport.de",
        branches: [],
        clients: ["GLS Germany", "DPD Deutschland"],
        contact_name: "Mustermann, Max",
        contact_function: "Geschäftsführer",
        contact_phone: "+49 30 000 00 00",
        contact_email: "info@demo-transport.de",
        bnetza_status: "provisional",
        bnetza_applied_on: dayISO(-150),
        bnetza_stammnummer: "812345",
        bnetza_provisional_until: "2027-03-31",
      },
      { onConflict: "organization_id" },
    );

    const { data: hasSub } = await supabase
      .from("ma_subcontractors")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!hasSub?.length) {
      await supabase
        .from("ma_subcontractors")
        .insert({ organization_id: orgId, name: "Flink Kurier UG", address: "Hansastr. 8, 12349 Berlin" });
    }

    const { data: hasMaDocs } = await supabase
      .from("ma_documents")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!hasMaDocs?.length) {
      // label и valid_until заданы у КАЖДОЙ строки: PostgREST строит колонки
      // пачки по объединению ключей и подставил бы NULL вместо DB-default.
      // Лист заказчика (137): для кадра лендинга — почти всё закрыто, пара
      // сроков на подходе, одна «не применимо». Ключи — из nachweise.ts (NACHWEIS_RULES).
      const maRow = (doc_type: string, days: number, over: Record<string, unknown> = {}) => ({
        organization_id: orgId, doc_type, state: "provided", label: "", issued_on: dayISO(days), valid_until: null, note: "", ...over,
      });
      const { error: maErr } = await supabase.from("ma_documents").insert([
        maRow("briefbogen", -400), maRow("sanktionsliste", -20), maRow("internetcheck", -340),
        maRow("mitarbeiter_fahrzeuge", -10, { note: "12 Fahrer, 14 Fahrzeuge" }),
        maRow("beteiligungen", -10, { state: "not_applicable", note: "gibts nicht" }),
        maRow("gewerbeanmeldung", -900), maRow("bonitaet", -100),
        maRow("bnetza", -150, { label: "Eingangsbestätigung BNetzA" }), maRow("bnetza_kontrolle", -30),
        maRow("guekg_erlaubnis", -700, { valid_until: dayISO(500) }), maRow("eu_lizenz", -700, { valid_until: dayISO(500) }),
        maRow("balm_kontrolle", -40), maRow("handelsregister", -100), maRow("gesellschafterliste", -900),
        maRow("bg_mitgliedschaft", -60), maRow("gzr", -90), maRow("fuehrungszeugnis", -80), maRow("vorsteuerabzug", -300),
        maRow("ubb_bg", -70), maRow("ihk", -120), maRow("betriebshaftpflicht", -200, { valid_until: dayISO(25) }),
        maRow("verkehrshaftpflicht", -200, { valid_until: dayISO(300) }), maRow("kfz_haftpflicht", -200, { valid_until: dayISO(300) }),
        maRow("pq", -30, { label: "TÜV Rheinland", valid_until: dayISO(335) }),
        maRow("gefahrgut_beauftragter", -10, { state: "not_applicable", note: "kein Gefahrgut" }),
        maRow("finanzamt_unbedenklichkeit", -40), maRow("krankenkasse_unbedenklichkeit", -40), maRow("steuerberater", -60),
        maRow("arbeitsschutz_koordinator", -10, { note: "M. Ionescu / A. Stan" }),
      ]);
      if (maErr) throw maErr;
      console.log("Seeded Marktzugang profile and documents");
    }
  }

  // --- Мастерская: склад, движения, оборудование, UVV ------------------
  {
    const { count: itemCount } = await supabase
      .from("workshop_items")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!itemCount) {
      const sprinter = { make: "MERCEDES-BENZ", model: "Sprinter" };
      const crafter = { make: "VOLKSWAGEN", model: "Crafter" };
      const transit = { make: "FORD", model: "Transit" };
      // stock/used/price — только для генерации движений, в таблицу не идут.
      // Четыре позиции осознанно ниже минимума: иначе плашку «Докупить» не снять.
      const CATALOG = [
        { name: "Sommerreifen 235/65 R16C", category: "tires", unit: "pcs", min_quantity: 8, compatible_models: [sprinter, crafter], part_number: "SR-23565", stock: 14, used: 6, price: 118.5 },
        { name: "Winterreifen 235/65 R16C", category: "tires", unit: "pcs", min_quantity: 8, compatible_models: [sprinter, crafter], part_number: "WR-23565", stock: 4, used: 4, price: 132 },
        { name: "Sommerreifen 215/75 R16C", category: "tires", unit: "pcs", min_quantity: 4, compatible_models: [transit], part_number: "SR-21575", stock: 8, used: 0, price: 104 },
        { name: "Bremsbeläge vorn (Sprinter)", category: "brakes", unit: "set", min_quantity: 3, compatible_models: [sprinter], part_number: "BB-SPR-V", stock: 4, used: 2, price: 58.9 },
        { name: "Bremsbeläge hinten (Sprinter)", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [sprinter], part_number: "BB-SPR-H", stock: 1, used: 3, price: 52.4 },
        { name: "Bremsscheiben vorn", category: "brakes", unit: "set", min_quantity: 2, compatible_models: [sprinter, crafter], part_number: "BS-SPR-V", stock: 3, used: 1, price: 96 },
        { name: "Motoröl 5W-30", category: "fluids", unit: "liter", min_quantity: 20, compatible_models: [], part_number: "OIL-5W30", stock: 32, used: 18, price: 6.8 },
        { name: "AdBlue", category: "fluids", unit: "liter", min_quantity: 30, compatible_models: [], part_number: "ADBLUE", stock: 22, used: 15, price: 0.9 },
        { name: "Kühlflüssigkeit G12", category: "fluids", unit: "liter", min_quantity: 10, compatible_models: [], part_number: "COOL-G12", stock: 14, used: 6, price: 4.2 },
        { name: "Ölfilter (Sprinter/Crafter)", category: "filters", unit: "pcs", min_quantity: 5, compatible_models: [sprinter, crafter], part_number: "OF-100", stock: 9, used: 4, price: 9.5 },
        { name: "Luftfilter (Sprinter)", category: "filters", unit: "pcs", min_quantity: 3, compatible_models: [sprinter], part_number: "LF-310", stock: 2, used: 2, price: 14.3 },
        { name: "Innenraumfilter", category: "filters", unit: "pcs", min_quantity: 4, compatible_models: [sprinter, crafter], part_number: "IF-450", stock: 7, used: 3, price: 11.2 },
        { name: "Scheibenwischer 60 cm", category: "consumables", unit: "pcs", min_quantity: 6, compatible_models: [], part_number: "SW-60", stock: 3, used: 7, price: 7.2 },
        { name: "Glühlampen H7", category: "consumables", unit: "pcs", min_quantity: 10, compatible_models: [], part_number: "H7-12V", stock: 12, used: 8, price: 3.1 },
        { name: "Bremsenreiniger 500 ml", category: "consumables", unit: "pcs", min_quantity: 6, compatible_models: [], part_number: "BR-500", stock: 9, used: 5, price: 3.6 },
        { name: "Keilrippenriemen", category: "other", unit: "pcs", min_quantity: 2, compatible_models: [sprinter, crafter], part_number: "KRR-6PK", stock: 3, used: 1, price: 28.5 },
      ];
      const { data: items, error: itemsErr } = await supabase
        .from("workshop_items")
        .insert(
          CATALOG.map((c) => ({
            organization_id: orgId,
            name: c.name,
            category: c.category,
            unit: c.unit,
            min_quantity: c.min_quantity,
            compatible_models: c.compatible_models,
            part_number: c.part_number,
          })),
        )
        .select("id, name");
      if (itemsErr) throw itemsErr;
      const itemId = new Map((items ?? []).map((r) => [r.name, r.id]));

      const { data: vans } = await supabase
        .from("vehicles")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_archived", false);
      const vanId = (i: number) => vans?.[i % (vans?.length || 1)]?.id ?? null;

      const moves = CATALOG.flatMap((c, i) => {
        const rows = [
          {
            organization_id: orgId,
            item_id: itemId.get(c.name),
            kind: "in",
            quantity: c.stock + c.used,
            unit_price: c.price,
            vehicle_id: null as string | null,
            occurred_on: dayISO(-(55 + (i % 6) * 9)),
            note: "",
            recorded_by: userId,
          },
        ];
        if (c.used > 0) {
          rows.push({
            organization_id: orgId,
            item_id: itemId.get(c.name),
            kind: "out",
            quantity: c.used,
            unit_price: null as unknown as number,
            vehicle_id: vanId(i),
            occurred_on: dayISO(-(2 + (i % 19))),
            note: "",
            recorded_by: userId,
          });
        }
        return rows;
      });
      const { error: movesErr } = await supabase.from("workshop_movements").insert(moves);
      if (movesErr) throw movesErr;

      const { data: eq, error: eqErr } = await supabase
        .from("workshop_equipment")
        .insert([
          { organization_id: orgId, name: "Hebebühne Consul H300", description: "2-Säulen-Hebebühne, 3 t", purchased_on: dayISO(-700), purchase_cost: 6400, supplier: "Consul", serial_number: "CH300-4471", uvv_interval_months: 12, warranty_until: null },
          { organization_id: orgId, name: "Kompressor Atlas 90 L", description: "Druckluft für Werkstatt und Reifen", purchased_on: dayISO(-1100), purchase_cost: 890, supplier: "Atlas", serial_number: "AT90-0192", uvv_interval_months: 24, warranty_until: null },
          { organization_id: orgId, name: "Reifenmontiermaschine RM-500", description: "Montage/Demontage bis 24 Zoll", purchased_on: dayISO(-430), purchase_cost: 3250, supplier: "ATH-Heinl", serial_number: "RM500-2210", uvv_interval_months: 12, warranty_until: null },
          { organization_id: orgId, name: "Diagnosegerät OBD Pro", description: "Fehlerspeicher, Serviceintervall zurücksetzen", purchased_on: dayISO(-150), purchase_cost: 890, supplier: "Autel", serial_number: "AUT-OBD-4417", uvv_interval_months: null, warranty_until: dayISO(210) },
          { organization_id: orgId, name: "Werkstattwagen mit Werkzeug", description: "7 Schubladen, Grundausstattung", purchased_on: dayISO(-260), purchase_cost: 1180, supplier: "Hazet", serial_number: "HZ-7SD-118", uvv_interval_months: null, warranty_until: null },
        ])
        .select("id, name");
      if (eqErr) throw eqErr;
      const eqId = new Map((eq ?? []).map((r) => [r.name, r.id]));
      const { error: checksErr } = await supabase.from("workshop_equipment_checks").insert([
        // Подъёмник: следующая UVV примерно через 25 дней → «скоро».
        { organization_id: orgId, equipment_id: eqId.get("Hebebühne Consul H300"), checked_on: dayISO(-340), result: "passed", recorded_by: userId },
        // Компрессор: интервал 24 мес, проверка 800 дней назад → просрочена.
        { organization_id: orgId, equipment_id: eqId.get("Kompressor Atlas 90 L"), checked_on: dayISO(-800), result: "passed", recorded_by: userId },
      ]);
      if (checksErr) throw checksErr;
      console.log("Seeded workshop stock, movements, equipment and UVV checks");
    }
  }

  // --- Топливные карты --------------------------------------------------
  {
    const { count: cardCount } = await supabase
      .from("fuel_cards")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!cardCount) {
      const holder = (code: string) => emp(code)?.id ?? null;
      // Состояния подобраны так, чтобы на одном экране были видны все случаи:
      // карты на руках, одна истекает на днях, одна просрочена, одна
      // заблокирована, одна свободная на базе.
      const CARDS = [
        { card_number: "7008 4412 0001", valid_until: dayISO(500), holder: holder("F-01"), status: "active", pin: "4417", norm: 9.5, limit: 200 },
        { card_number: "7008 4412 0002", valid_until: dayISO(430), holder: holder("F-02"), status: "active", pin: "8123", norm: 9.8, limit: 160 },
        { card_number: "7008 4412 0003", valid_until: dayISO(365), holder: holder("F-03"), status: "active", pin: null, norm: 10.2, limit: 220 },
        { card_number: "7008 4412 0004", valid_until: dayISO(18), holder: holder("F-04"), status: "active", pin: "2290", norm: 9.0, limit: 180 },
        { card_number: "7008 4412 0005", valid_until: dayISO(-9), holder: holder("F-05"), status: "active", pin: null, norm: 9.4, limit: 200 },
        { card_number: "7008 4412 0006", valid_until: dayISO(280), holder: null, status: "blocked", pin: null, norm: null, limit: null },
        { card_number: "7008 4412 0007", valid_until: dayISO(600), holder: null, status: "active", pin: "5561", norm: null, limit: null },
      ];
      const { data: cards, error: cardsErr } = await supabase
        .from("fuel_cards")
        .insert(
          CARDS.map((c) => ({
            organization_id: orgId,
            provider: "Hoyer",
            card_number: c.card_number,
            valid_until: c.valid_until,
            status: c.status,
            consumption_norm: c.norm,
            monthly_limit_liters: c.limit,
            current_holder_id: c.holder,
          })),
        )
        .select("id, card_number");
      if (cardsErr) throw cardsErr;
      const cardId = new Map((cards ?? []).map((c) => [c.card_number, c.id]));

      const issued = CARDS.filter((c) => c.holder).map((c, i) => ({
        organization_id: orgId,
        card_id: cardId.get(c.card_number),
        action: "issued",
        employee_id: c.holder,
        occurred_on: dayISO(-(35 + i * 8)),
        note: "",
        recorded_by: userId,
      }));
      if (issued.length) {
        const { error: hErr } = await supabase.from("fuel_card_handovers").insert(issued);
        if (hErr) throw hErr;
      }
      const pins = CARDS.filter((c) => c.pin).map((c) => ({
        card_id: cardId.get(c.card_number),
        organization_id: orgId,
        pin: c.pin as string,
        updated_by: userId,
      }));
      if (pins.length) {
        const { error: pErr } = await supabase.from("fuel_card_pins").insert(pins);
        if (pErr) throw pErr;
      }
      console.log("Seeded", CARDS.length, "fuel cards with handovers and PINs");
    }
  }

  // --- Страховки: фирма, парк, отдельные машины -------------------------
  {
    const { count: polCount } = await supabase
      .from("insurance_policies")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!polCount) {
      const { data: company, error: cErr } = await supabase
        .from("insurance_policies")
        .insert([
          {
            organization_id: orgId, scope: "company", vehicle_id: null, kind: "verkehrshaftung",
            insurer: "KRAVAG-LOGISTIC", policy_number: "VH-4711", broker: "Oeconomia Versicherungsmakler",
            broker_contact: "+49 30 1234567",
            // Законный минимум 600 000 €, заказчик требует миллион — в списке
            // это подсвечивается предупреждением о нехватке покрытия.
            coverage_amount: 600000, required_coverage: 1000000, deductible: 2500,
            starts_on: yearsBack(2), expires_on: dayISO(280), main_due_on: dayISO(281),
            notice_months: 3, note: "Auftraggeber verlangt 1 Mio",
          },
          {
            organization_id: orgId, scope: "company", vehicle_id: null, kind: "betriebshaftpflicht",
            insurer: "Allianz", policy_number: "BH-2200", broker: "Oeconomia Versicherungsmakler",
            broker_contact: "+49 30 1234567",
            coverage_amount: 3000000, required_coverage: null, deductible: 500,
            starts_on: yearsBack(3), expires_on: null, main_due_on: dayISO(120),
            notice_months: 3, note: "",
          },
          {
            organization_id: orgId, scope: "fleet", vehicle_id: null, kind: "kfz_haftpflicht",
            insurer: "HUK-COBURG", policy_number: "FL-9900", broker: "", broker_contact: "",
            coverage_amount: 50000000, required_coverage: null, deductible: 1000,
            starts_on: yearsBack(1), expires_on: null, main_due_on: dayISO(200),
            notice_months: 1, note: "",
          },
        ])
        .select("id, kind");
      if (cErr) throw cErr;
      // История взносов тремя ступенями — виден рост цены год к году.
      const steps = (id: string, base: number) =>
        [0, 1, 2].map((back) => ({
          organization_id: orgId,
          policy_id: id,
          valid_from: yearsBack(back),
          amount: Math.round(base * (1 - back * 0.14) * 100) / 100,
          period: "year",
        }));
      const premRows = (company ?? []).flatMap((p) =>
        steps(p.id, p.kind === "verkehrshaftung" ? 6800 : 2100),
      );
      const { error: prErr } = await supabase.from("insurance_premiums").insert(premRows);
      if (prErr) throw prErr;

      const { data: fleet } = await supabase
        .from("vehicles")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number");
      const KINDS = ["kfz_haftpflicht", "kfz_teilkasko", "kfz_vollkasko"];
      const INSURERS = ["HUK-COBURG", "Allianz", "AXA", "R+V"];
      const vehiclePolicies = (fleet ?? []).map((v, i) => ({
        organization_id: orgId, scope: "vehicle", vehicle_id: v.id,
        kind: KINDS[i % KINDS.length], insurer: INSURERS[i % INSURERS.length],
        policy_number: `VS-${4700 + i}-${new Date().getFullYear()}`,
        broker: "", broker_contact: "",
        coverage_amount: null, required_coverage: null,
        deductible: i % 3 === 0 ? null : [150, 300, 500, 1000][i % 4],
        starts_on: yearsBack(1),
        // Один истекает через две недели, остальные — в течение года.
        expires_on: dayISO(i === 0 ? 14 : 60 + ((i * 41) % 300)),
        main_due_on: i % 4 === 0 ? dayISO(80 + i) : null,
        notice_months: i % 4 === 0 ? 3 : null,
        note: "",
      }));
      const { data: vp, error: vpErr } = await supabase
        .from("insurance_policies")
        .insert(vehiclePolicies)
        .select("id");
      if (vpErr) throw vpErr;
      const vPrem = (vp ?? []).map((p, i) => ({
        organization_id: orgId,
        policy_id: p.id,
        valid_from: dayISO(-365),
        amount: 59 + (i % 7) * 12.5,
        period: i % 4 === 0 ? "year" : "month",
      }));
      const { error: vprErr } = await supabase.from("insurance_premiums").insert(vPrem);
      if (vprErr) throw vprErr;
      console.log("Seeded", (company?.length ?? 0) + (vp?.length ?? 0), "insurance policies with premium history");
    }
  }

  // --- Передача авто: выдача и возврат с подписями ----------------------
  {
    const { count: hCount } = await supabase
      .from("vehicle_handovers")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!hCount) {
      const { data: vans } = await supabase
        .from("vehicles")
        .select("id, plate_number, current_odometer, assigned_employee_id")
        .eq("organization_id", orgId)
        .order("plate_number");
      const hero = vans?.find((v) => v.plate_number === "B-DT 2001");
      const second = vans?.find((v) => v.plate_number === "B-DT 2002");
      if (hero && second) {
        const acts = [
          {
            organization_id: orgId, vehicle_id: hero.id,
            from_employee_id: null, to_employee_id: hero.assigned_employee_id,
            odometer_km: (hero.current_odometer as number) - 3400,
            reason: "reassignment", reason_note: null, note: "",
            status: "submitted", created_by: userId,
            submitted_at: new Date(Date.now() - 62 * 86400000).toISOString(),
            fuel_percent: 82, fuel_liters: null, reading_source: "manual",
          },
          {
            organization_id: orgId, vehicle_id: second.id,
            from_employee_id: null, to_employee_id: second.assigned_employee_id,
            odometer_km: (second.current_odometer as number) - 1800,
            reason: "scheduled", reason_note: null, note: "",
            status: "submitted", created_by: userId,
            submitted_at: new Date(Date.now() - 21 * 86400000).toISOString(),
            fuel_percent: 64, fuel_liters: null, reading_source: "manual",
          },
        ];
        const { data: made, error: hErr } = await supabase
          .from("vehicle_handovers")
          .insert(acts)
          .select("id, vehicle_id, to_employee_id");
        if (hErr) throw hErr;

        // Подписи: водитель принял, представитель фирмы выдал. Росчерк-SVG →
        // PNG в бакет signatures по боевому пути ${orgId}/${handoverId}/${role}.png.
        const WAVES: Record<string, string> = {
          driver_to: "M 20 105 C 60 40, 100 145, 145 85 S 225 45, 262 98 S 340 128, 385 72",
          company: "M 18 95 C 66 138, 112 34, 158 102 S 238 138, 288 62 S 358 98, 386 90",
        };
        for (const act of made ?? []) {
          const driver = employees?.find((e) => e.id === act.to_employee_id);
          for (const role of ["driver_to", "company"] as const) {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="${WAVES[role]}" stroke="#1e2a4a" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`;
            const png = await sharp(Buffer.from(svg)).png().toBuffer();
            const path = `${orgId}/${act.id}/${role}.png`;
            const up = await supabase.storage
              .from("signatures")
              .upload(path, png, { contentType: "image/png", upsert: true });
            if (up.error) throw up.error;
            const { error: sErr } = await supabase.from("vehicle_handover_signatures").insert({
              organization_id: orgId,
              handover_id: act.id,
              role,
              signer_employee_id: role === "driver_to" ? (driver?.id ?? null) : null,
              signer_name: role === "driver_to" ? (driver?.full_name ?? "—") : "Demo Admin",
              signature_path: path,
            });
            if (sErr) throw sErr;
          }
        }
        console.log("Seeded", made?.length ?? 0, "signed vehicle handovers");
      }
    }
  }

  // --- Телематика: подключённый провайдер ------------------------------
  // Без подключения экран настроек говорит «телематика не подключена» и
  // «ничего не происходит автоматически» — снимать такое для лендинга нельзя.
  {
    const { count: connCount } = await supabase
      .from("telematics_connections")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!connCount) {
      const { error: connErr } = await supabase.from("telematics_connections").insert({
        organization_id: orgId,
        provider: "reveal",
        enabled: true,
        config: { host: "fleet.verizonconnect.eu", odometerFromDevice: false },
        last_sync_at: new Date(Date.now() - 9 * 3600_000).toISOString(),
        last_sync_status: "ok",
        last_sync_message: "8 / 8",
      });
      if (connErr) throw connErr;
      // Ключ лежит открытым текстом (см. readOrgDbSecret) — демо-значение,
      // боевых ключей в сиде нет и быть не должно.
      await supabase.from("organization_secrets").insert({
        organization_id: orgId,
        name: "TELEMATICS_CREDENTIALS",
        value: JSON.stringify({ username: "demo@kepwise.local", password: "demo-only" }),
        updated_by: userId,
      });
      const { data: mapped } = await supabase
        .from("vehicles")
        .select("id, plate_number")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number");
      if (mapped?.length) {
        const { error: mapErr } = await supabase.from("vehicle_telematics_map").insert(
          mapped.map((v, i) => ({
            organization_id: orgId,
            vehicle_id: v.id,
            external_id: `35${820000000000 + i}`,
            external_name: v.plate_number as string,
          })),
        );
        if (mapErr) throw mapErr;
      }
      console.log("Seeded telematics connection and vehicle mapping");
    }
  }

  // --- Уведомления прочитаны: спокойный колокольчик без красного бейджа ---
  // (сервисные напоминания генерируются триггерами при вставке авто).
  const { error: notifError } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("organization_id", orgId)
    .eq("is_read", false);
  if (notifError) throw notifError;

  console.log("\nDemo seed complete.");
  console.log(`Login: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
