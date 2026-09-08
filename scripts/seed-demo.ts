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
  await supabase.from("profiles").upsert({ id: userId, full_name: "Demo Admin", locale: "de" });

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

  // --- Ausweis водителям: без валидного Ausweis каждый водитель даёт красное
  // напоминание. Все — GLS (бессрочный), один (F-04) — DPD с истечением через
  // ~45 дней: мягкая жёлтая строка «скоро продлить».
  const { count: empDocCount } = await supabase
    .from("employee_documents")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!empDocCount && employees?.length) {
    const { error } = await supabase.from("employee_documents").insert(
      employees.map((e) => ({
        organization_id: orgId,
        employee_id: e.id,
        doc_type: "ausweis",
        provider: e.employee_code === "F-04" ? "DPD" : "GLS",
        expires_on: e.employee_code === "F-04" ? plusDays(45) : null,
      })),
    );
    if (error) throw error;
    console.log("Inserted Ausweis documents for all drivers");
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
