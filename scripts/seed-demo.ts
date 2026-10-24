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
import { defaultWeek } from "../src/lib/tourenplanung/week";
import { todayIn } from "../src/lib/i18n/datetime";
import { compatModel, recordedPayload } from "../src/lib/workshop/seed-shapes";
import { courierDemoRows, demoWorkDays } from "../src/lib/demo/courier-days";
import { COMPLAINT_WORKING_DAYS, endOfDayIn } from "../src/lib/complaints/deadline";
import { addWorkingDays } from "../src/lib/scheduling/working-days";
import { createHash } from "node:crypto";
import { buildHandoverReportFile } from "../src/lib/report/handover-report-html";
import { orgDateStr } from "../src/lib/report/report-date";
import { REPORT_LOCALE } from "../src/lib/report/report-locale";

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

// 15 водителей: румынские / турецкие / польские / русские имена — как в реальном
// составе KEP-субподрядчика. Первые 12 — Stammfahrer туров T1…T12, последние
// трое (F-13…F-15) — FLEX: своей машины нет, ездят там, где пропуск. Третий
// FLEX намеренно не занят: экран дня должен отвечать на вопрос «кто свободен
// именно в эти дни» — с пустым списком свободных это обещание не проверить.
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
  "Ionuț Stan",         // ro — FLEX
  "Kamil Zieliński",    // pl — FLEX
  "Lucian Marin",       // ro — FLEX
];

// Сколько первых водителей получают свой тур и свою машину (остальные — FLEX).
// Все двенадцать туров с ответственным намеренно: тур без Stammfahrer вешает
// поверх доски серую подсказку «назначьте в карточке» — на снимке лендинга она
// съедает четверть кадра и читается как недоделка, а не как помощь.
const STAMM_COUNT = 12;

// Стажёр: практика идёт, договора ещё нет — он ездит ВТОРЫМ с водителем, и
// доска Tourenplanung показывает «с кем едет». Без него в демо нет ни одного
// человека в процессе приёма, а это половина работы кадровика.
const INTERN_NAME = "Nicolae Radu";

// Штат вне кабины. Без него компания на экране — четырнадцать водителей и
// никого, кто выписывает акт, чинит и считает: «Verfügbar 14» читается как
// склад людей, а не как фирма.
const OFFICE: Array<{ name: string; role: "dispatcher" | "mechanic" | "accountant" }> = [
  { name: "Katharina Beck", role: "dispatcher" },
  { name: "Stefan Richter", role: "mechanic" },
  { name: "Olena Kravets", role: "accountant" },
];

// 12 фургонов — размер, на котором продукт продаётся («ab 5 Fahrzeugen», а
// реальный KEP-субподрядчик держит 10–40). Здоровье считается от км до сервиса
// (calcHealthStatus): red ≤ 500, yellow ≤ 2000. kmLeft задаёт статус на дашборде.
// Данные «рабочие», а не «идеальные»: одна машина свободна, одна в мастерской,
// две ждут сервиса — на экране это фирма в работе, а не выставочный зал. Ничего
// просроченного и красного при этом нет.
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
  status: "active" | "at_base" | "in_maintenance";
}> = [
  { fleet: "D-01", make: "Mercedes-Benz", model: "Sprinter",  year: 2022, fuel: "diesel",   kmLeft: 9800,  tuvInDays: 420, status: "active" },
  { fleet: "D-02", make: "Ford",          model: "Transit",   year: 2021, fuel: "diesel",   kmLeft: 1800,  tuvInDays: 300, status: "active" },
  { fleet: "D-03", make: "Volkswagen",    model: "Crafter",   year: 2019, fuel: "diesel",   kmLeft: 6200,  tuvInDays: 240, status: "active" },
  { fleet: "D-04", make: "Fiat",          model: "Ducato",    year: 2023, fuel: "diesel",   kmLeft: 12400, tuvInDays: 540, status: "in_maintenance" },
  { fleet: "D-05", make: "Renault",       model: "Master",    year: 2020, fuel: "diesel",   kmLeft: 1200,  tuvInDays: 40,  status: "active" },
  { fleet: "D-06", make: "Mercedes-Benz", model: "eSprinter", year: 2024, fuel: "electric", kmLeft: 7600,  tuvInDays: 610, status: "active" },
  { fleet: "D-07", make: "Ford",          model: "Transit",   year: 2022, fuel: "diesel",   kmLeft: 5400,  tuvInDays: 380, status: "active" },
  { fleet: "D-08", make: "Volkswagen",    model: "Crafter",   year: 2021, fuel: "diesel",   kmLeft: 4100,  tuvInDays: 260, status: "active" },
  { fleet: "D-09", make: "Opel",          model: "Movano",    year: 2023, fuel: "diesel",   kmLeft: 8700,  tuvInDays: 470, status: "active" },
  { fleet: "D-10", make: "Peugeot",       model: "Boxer",     year: 2022, fuel: "diesel",   kmLeft: 3300,  tuvInDays: 350, status: "active" },
  { fleet: "D-11", make: "Citroën",       model: "Jumper",    year: 2021, fuel: "diesel",   kmLeft: 1500,  tuvInDays: 190, status: "active" },
  { fleet: "D-12", make: "Mercedes-Benz", model: "eSprinter", year: 2025, fuel: "electric", kmLeft: 13900, tuvInDays: 690, status: "at_base" },
];

const today = new Date();
const plusDays = (n: number) =>
  new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);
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
      .insert({ name: DEMO_ORG_NAME, vehicle_limit: 20, carrier: "GLS" })
      .select("id")
      .single();
    if (error) throw error;
    orgId = data.id;
    console.log("Created organization:", orgId);
  }

  // Имя основной локации (133): в шапке читается «компания → локация», и
  // переключатель локаций в «Инструментах» показывает не «Основная», а адрес
  // площадки. Ставим всегда — организация из прошлого сева тоже должна его иметь.
  {
    const { error } = await supabase
      .from("organizations")
      .update({ location_name: "Berlin-Spandau", vehicle_limit: 20 })
      .eq("id", orgId);
    if (error) throw error;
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
  // Аккаунты — это те же люди, что в «Сотрудниках» (диспетчер, мастер,
  // бухгалтер), а не абстрактные «Mitarbeiter 1..3»: экран прав должен читаться
  // как расстановка людей по областям, и ровно это обещает лендинг.
  const TEAM_ACCOUNTS = [
    { email: "katharina.demo@kepwise.local", name: "Katharina Beck", modules: { scheduling: "edit", hr: "edit" } },
    { email: "stefan.demo@kepwise.local", name: "Stefan Richter", modules: { fleet: "edit", maintenance: "edit", inspection: "edit" } },
    { email: "olena.demo@kepwise.local", name: "Olena Kravets", modules: { fuel: "edit", insurance: "edit", compliance: "edit", marktzugang: "edit" } },
    { email: "ana.demo@kepwise.local", name: "Ana Stan", modules: { claims: "view" } },
  ];
  // id аккаунтов нужны ниже — раздать области ответственности (напоминания
  // уходят ответственному, а не всем подряд).
  const teamUserIds = new Map<string, string>();
  for (const acc of TEAM_ACCOUNTS) {
    const accId = await ensureUser(acc.email, DEMO_PASSWORD, acc.name);
    teamUserIds.set(acc.email, accId);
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

  // Связка «сотрудник ↔ аккаунт»: у диспетчера, мастера и бухгалтера в карточке
  // виден вход в приложение — иначе штат и команда выглядят как два разных мира.
  const linkAccounts = async () => {
    const { data: staff } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId);
    for (const acc of TEAM_ACCOUNTS) {
      const person = staff?.find((e) => e.full_name === acc.name);
      const uid = teamUserIds.get(acc.email);
      if (person && uid) {
        await supabase.from("employees").update({ user_id: uid }).eq("id", person.id);
      }
    }
  };

  // --- Сотрудники ---
  const { count: employeeCount } = await supabase
    .from("employees")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!employeeCount) {
    // Дни рождения: у F-08 (Marek Nowak) — через 3 дня, попадает в окно
    // напоминания «скоро ДР» (7 дней) — живой пример уведомления.
    const soonBirthday = `1991-${plusDays(3).slice(5)}`;
    const birthYears = [1985, 1990, 1978, 1993, 1988, 1996, 1982, 1991, 1987, 1979, 1994, 1999, 1986, 1992, 1984, 1997, 1981, 1995, 1989];
    const birthDays = ["01-14", "02-21", "04-03", "05-27", "08-09", "09-16", "10-30", "", "11-22", "12-05", "01-28", "03-08", "06-11", "07-19", "02-02", "09-29", "04-17", "11-08", "06-24"];
    const LICENCE = ["RO", "RO", "RO", "TR", "TR", "TR", "PL", "PL", "PL", "DE", "DE", "DE", "RO", "PL", "RO", "RO", "DE", "DE", "UA"];
    const KASSEN = ["AOK Nordost", "TK", "Barmer", "DAK-Gesundheit", "IKK classic", "AOK Nordost"];

    // Кадровые номера: формат настоящий (Steuer-ID 11 цифр, SV-номер по маске,
    // IBAN с контрольной суммой mod-97) — иначе карточка сотрудника на
    // скриншоте показывает поля, которые сама же считает ошибочными.
    const taxId = (i: number) => String(23_456_789_012 + i * 1_111).padStart(11, "0").slice(0, 11);
    const svNumber = (i: number, birth: string, name: string) =>
      `${String(12 + (i % 8)).padStart(2, "0")}${birth.slice(8, 10)}${birth.slice(5, 7)}${birth.slice(2, 4)}${name.slice(-1).toUpperCase().replace(/[^A-Z]/, "M")}${String(100 + i).slice(0, 3)}`;
    // DE-IBAN: 8 цифр BLZ + 10 цифр счёта, контрольные цифры считаются mod-97.
    const ibanDe = (blz: string, konto: string) => {
      const body = `${blz}${konto}131400`; // DE00 → «DE» = 1314, «00» = 00
      let rem = 0;
      for (const ch of body) rem = (rem * 10 + Number(ch)) % 97;
      return `DE${String(98 - rem).padStart(2, "0")}${blz}${konto}`;
    };

    const person = (
      name: string,
      i: number,
      over: Record<string, unknown>,
    ) => {
      const birth = `${birthYears[i] ?? 1990}-${birthDays[i] || "05-05"}`;
      return {
        organization_id: orgId,
        full_name: name,
        employee_code: null as string | null,
        job_role: "driver",
        employment_type: "full_time",
        employed_since: null as string | null,
        internship_started_on: null as string | null,
        birth_date: birth,
        is_flex: false,
        phone: `+49 170 ${String(2_400_100 + i * 137).slice(0, 7)}`,
        // Адрес — три поля (215); старую `address` код больше не пишет.
        address_street: `${["Hansastr.", "Lindenweg", "Am Speicher", "Gartenstr.", "Ruhlebener Str."][i % 5]} ${4 + i}`,
        address_postal_code: `1${String(2345 + i * 7).slice(0, 4)}`,
        address_city: "Berlin",
        tax_id: taxId(i),
        social_security_number: svNumber(i, birth, name),
        health_insurance: KASSEN[i % KASSEN.length],
        iban: ibanDe(String(10_010_010 + i * 11), String(2_400_000_000 + i * 137_711)),
        children_count: i % 3,
        licence_categories: i % 4 === 0 ? ["B", "C1"] : ["B"],
        licence_country: LICENCE[i] ?? "DE",
        vacation_days_per_year: 28,
        vacation_prorated: true,
        ...over,
      };
    };

    // Водители и стажёр — один набор колонок: PostgREST строит пакетный INSERT
    // по объединению ключей и подставил бы NULL вместо умолчания там, где ключа
    // в строке нет (AGENTS.md, «тихие отказы»). Офис вставляем отдельно.
    const drivers = DRIVERS.map((name, i) =>
      person(name, i, {
        employee_code: `F-${String(i + 1).padStart(2, "0")}`,
        employed_since: plusDays(-(1000 - i * 60)),
        // FLEX — двое последних: своей машины нет, ездят там, где дыра.
        is_flex: i >= STAMM_COUNT,
        ...(i === 7 ? { birth_date: soonBirthday } : {}),
      }),
    );

    const intern = person(INTERN_NAME, DRIVERS.length, {
      employee_code: `F-${String(DRIVERS.length + 1).padStart(2, "0")}`,
      // Практика идёт, договора нет: в стаж и отпуск не считается (119).
      internship_started_on: plusDays(-12),
    });

    const { error } = await supabase.from("employees").insert([...drivers, intern]);
    if (error) throw error;

    const { error: officeErr } = await supabase.from("employees").insert(
      OFFICE.map((o, i) =>
        person(o.name, DRIVERS.length + 1 + i, {
          employee_code: `B-${String(i + 1).padStart(2, "0")}`,
          job_role: o.role,
          employed_since: plusDays(-(1400 - i * 200)),
          licence_categories: [],
          licence_country: "DE",
        }),
      ),
    );
    if (officeErr) throw officeErr;
    console.log("Inserted", DRIVERS.length + 1 + OFFICE.length, `employees (${DRIVERS.length} Fahrer, 1 Praktikant, ${OFFICE.length} Büro)`);
  }

  const { data: employees } = await supabase
    .from("employees")
    .select("id, employee_code, full_name")
    .eq("organization_id", orgId)
    .order("employee_code");
  const emp = (code: string) => employees?.find((e) => e.employee_code === code);

  // Онбординг: пункты чек-листа с 125 живут в `onboarding_items` этой
  // организации (13 штук по листу компании), а не в коде — поэтому берём их из
  // базы. Заполнить восьмёрку старых ключей мало: карточка считает от живого
  // списка, и весь штат висел «Einstellung unvollständig (12)».
  //
  // У всех, кто работает, пройдено полностью; у стажёра (последний F-код) —
  // первые пять пунктов: он в процессе приёма, и именно это должно быть видно.
  {
    const { data: items } = await supabase
      .from("onboarding_items")
      .select("key, sort_order")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .order("sort_order");
    const keys = (items ?? []).map((r) => r.key as string);
    const internCode = `F-${String(DRIVERS.length + 1).padStart(2, "0")}`;
    for (const e of employees ?? []) {
      const isNewcomer = e.employee_code === internCode;
      const mine = isNewcomer ? keys.slice(0, 5) : keys;
      const onboarding = Object.fromEntries(
        mine.map((k, i) => [k, { at: new Date(Date.now() - (14 - i) * 86400000).toISOString(), by: userId }]),
      );
      const { error } = await supabase.from("employees").update({ onboarding }).eq("id", e.id);
      if (error) throw error;
    }
    console.log("Onboarding filled:", keys.length, "items per employee");
  }

  await linkAccounts();

  // --- Автомобили ---
  const { count: vehicleCount } = await supabase
    .from("vehicles")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!vehicleCount) {
    const { data: insertedVans, error } = await supabase
      .from("vehicles")
      .insert(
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
            status: v.status,
            avg_fuel_consumption: v.fuel === "electric" ? null : 9.3 + (i % 4) * 0.5,
            // Последняя машина — подменная: закреплённого водителя нет, и именно
            // это делает её «свободной» на дашборде (stage.ts решает по водителю,
            // а не по статусу). Без неё счётчик «Frei» показывал ноль.
            assigned_employee_id:
              i < VANS.length - 1 ? (emp(`F-${String(i + 1).padStart(2, "0")}`)?.id ?? null) : null,
            client_tour_number: `T${i + 1}`,
            postal_code: `${10115 + i * 111}`,
            geo_zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
            has_scanner: true,
            has_fire_extinguisher: true,
            has_cargo_net: i !== 2,
            has_blaue_mappe: i !== 2,
            has_warning_triangle: true,
            has_first_aid_kit: true,
            has_hand_truck: i !== 2,
            has_safety_shoes: true,
            has_safety_vest: true,
          };
        }),
      )
      .select("id, assigned_employee_id");
    if (error) throw error;
    console.log("Inserted", VANS.length, "vehicles");

    // История закреплений (150): без строки vehicle_assignments досье печатало
    // бы водителя «ездящим по сей день», хотя история вообще не велась.
    const withDriver = (insertedVans ?? []).filter((v) => v.assigned_employee_id);
    if (withDriver.length) {
      const assignedAt = new Date(Date.now() - 90 * 86_400_000).toISOString();
      const { error: histErr } = await supabase.from("vehicle_assignments").insert(
        withDriver.map((v) => ({
          organization_id: orgId,
          vehicle_id: v.id,
          employee_id: v.assigned_employee_id as string,
          assigned_at: assignedAt,
          assigned_by: userId,
          comment: "",
          start_known: true,
        })),
      );
      if (histErr) throw histErr;

      // Первой машине с водителем — вторая, ЗАКРЫТАЯ строка предыдущего
      // водителя: раздел «Водители» в досье должен показать смену. Прежний
      // водитель — обязательно job_role='driver' (не Büro-сотрудник).
      const first = withDriver[0];
      const { data: driverEmployees } = await supabase
        .from("employees")
        .select("id")
        .eq("organization_id", orgId)
        .eq("job_role", "driver");
      const priorDriver = driverEmployees?.find((e) => e.id !== first.assigned_employee_id);
      if (priorDriver) {
        const { error: priorErr } = await supabase.from("vehicle_assignments").insert({
          organization_id: orgId,
          vehicle_id: first.id,
          employee_id: priorDriver.id,
          assigned_at: new Date(Date.now() - 200 * 86_400_000).toISOString(),
          released_at: new Date(Date.now() - 91 * 86_400_000).toISOString(),
          assigned_by: userId,
          comment: "",
          start_known: true,
        });
        if (priorErr) throw priorErr;
      }
      console.log("Seeded vehicle_assignments history for", withDriver.length, "vehicles");
    }
  }

  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, plate_number, client_tour_number")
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
    // Один договор на человека — это ещё не кадровая папка: на карточке водителя
    // должно лежать то, что реально спрашивают при проверке — договор и
    // Führerschein со сроком. У стажёра договора нет: он в приёме, и пусть это
    // будет видно, а не спрятано.
    const internCode = `F-${String(DRIVERS.length + 1).padStart(2, "0")}`;
    const rows = employees.flatMap((e, i) => {
      const isIntern = e.employee_code === internCode;
      const isDriver = (e.employee_code ?? "").startsWith("F-");
      const doc = (over: Record<string, unknown>) => ({
        organization_id: orgId,
        employee_id: e.id,
        doc_type: "contract",
        provider: "",
        number: "",
        issued_on: null as string | null,
        expires_on: null as string | null,
        ...over,
      });
      return [
        ...(isIntern
          ? []
          : [
              doc({
                doc_type: "contract",
                number: `AV-${2400 + i}`,
                issued_on: plusDays(-(900 - i * 50)),
                // У F-04 договор срочный — мягкая жёлтая строка «скоро продлить».
                expires_on: e.employee_code === "F-04" ? plusDays(45) : null,
              }),
            ]),
        ...(isDriver
          ? [
              doc({
                doc_type: "drivers_license",
                provider: "Fahrerlaubnisbehörde Berlin",
                number: `B${String(940_112 + i * 37)}`,
                issued_on: plusDays(-(1500 - i * 40)),
                // У F-06 истекает через три недели: пример срока, который
                // замечают вовремя, а не на проверке BALM.
                expires_on: e.employee_code === "F-06" ? plusDays(21) : plusDays(400 + i * 90),
              }),
            ]
          : []),
      ];
    });
    const { error } = await supabase.from("employee_documents").insert(rows);
    if (error) throw error;
    console.log("Inserted", rows.length, "employee documents (Vertrag + Führerschein)");
  }

  // --- Туры: T1..T12, водитель — якорь (assigned_employee_id) ---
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
          tour_number: v.client_tour_number ?? `T${i + 1}`,
          zone: ["Berlin Mitte", "Brandenburg Süd", "Berlin Spandau", "Potsdam Nord"][i % 4],
          // Последний тур — без ответственного: его закрывают FLEX по очереди.
          assigned_employee_id:
            i < STAMM_COUNT ? (emp(`F-${String(i + 1).padStart(2, "0")}`)?.id ?? null) : null,
        })),
      )
      .select("id, tour_number");
    if (error) throw error;

    const tourByNumber = new Map((insertedTours ?? []).map((t) => [t.tour_number, t.id]));
    for (const v of vehicles) {
      const tourId = v.client_tour_number ? tourByNumber.get(v.client_tour_number) : null;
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

  // --- Отсутствия: отпуска и больничные вокруг планируемой недели ----------
  //
  // Неделя, которую открывает Tourenplanung, — не всегда текущая: в выходные
  // доска сама показывает следующую (defaultWeek). Всё, что должно попасть в
  // кадр, считаем от ЭТОГО понедельника, иначе снимок, сделанный в субботу,
  // выходит пустым.
  // Считаем ТОЙ ЖЕ функцией, что и продукт, и по поясу компании. Своя
  // арифметика здесь смешивала локальный день недели с UTC-датой: при севе
  // между полуночью и двумя ночи по Берлину понедельник выпадал на
  // воскресенье, план съезжал на день, а пятничная колонка оставалась пустой.
  const planMonday = defaultWeek(todayIn("Europe/Berlin"));
  /** День планируемой недели: 0 = понедельник. Отрицательные — прошлые недели. */
  const planDay = (n: number) =>
    new Date(Date.parse(`${planMonday}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  const { count: leaveCount } = await supabase
    .from("leaves")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!leaveCount) {
    // Календарь должен выглядеть как год компании, а не как две строки:
    // прошедшие отпуска, текущий, согласованные и ещё не согласованные.
    const leaves = [
      // Piotr (T7): вся планируемая неделя — дыра, которую закрывает FLEX.
      { code: "F-07", from: planDay(0), to: planDay(4), status: "approved" },
      // Dmitri (T10): со среды следующей недели — соседняя неделя тоже живая.
      { code: "F-10", from: planDay(9), to: planDay(13), status: "approved" },
      // Mihai (T1): через две недели.
      { code: "F-01", from: planDay(14), to: planDay(18), status: "approved" },
      // Mehmet (T5): заявка ещё не согласована — состояние «planned».
      { code: "F-05", from: planDay(21), to: planDay(25), status: "planned" },
      // Офис тоже ходит в отпуск. Один из них — прямо сейчас: иначе счётчик
      // «Urlaub» на экране сотрудников показывает ноль (отпуска начинаются с
      // понедельника), а на туры это не влияет — у офиса их нет.
      { code: "B-01", from: planDay(7), to: planDay(9), status: "approved" },
      { code: "B-03", from: planDay(-4), to: planDay(1), status: "approved" },
      // Прошедшие — чтобы годовой план и остаток отпуска не были нулевыми.
      { code: "F-09", from: planDay(-19), to: planDay(-15), status: "approved" },
      { code: "F-02", from: planDay(-47), to: planDay(-38), status: "approved" },
      { code: "F-11", from: planDay(-89), to: planDay(-80), status: "approved" },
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
              status: l.status as "approved" | "planned",
            }
          : null;
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    if (leaves.length) {
      const { error } = await supabase.from("leaves").insert(leaves);
      if (error) throw error;
    }

    // Больничный Vasile (T3) с кануна понедельника по среду: понедельник и
    // среду закрывает FLEX, вторник остаётся пропуском — ровно то, ради чего
    // доску и открывают. Один красный день на неделе читается как находка;
    // открытый больничный без конца давал четыре подряд и читался как развал.
    const sick = [
      { code: "F-03", from: planDay(-1), to: planDay(2) },
      // Закрытый больничный в прошлом: в истории отсутствий есть что показать.
      { code: "F-06", from: planDay(-12), to: planDay(-9) },
    ]
      .map((s) => {
        const e = emp(s.code);
        return e
          ? {
              organization_id: orgId,
              employee_id: e.id,
              starts_on: s.from,
              ends_on: s.to,
              note: "",
            }
          : null;
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
    if (sick.length) {
      const { error } = await supabase.from("sick_leaves").insert(sick);
      if (error) throw error;
    }
    console.log("Inserted", leaves.length, "leaves and", sick.length, "sick leaves around", planMonday);
  }

  // --- Tourenplanung (135): замены, flex-тур и стажёр на планируемой неделе --
  //
  // Доска считается из карточек; руками ставятся только эти записи. Кадр должен
  // показать ВСЕ четыре состояния клетки сразу: Stammfahrer на месте, замена
  // (синим), дыра (красным) и flex-тур (пунктиром), плюс стажёра «едет с».
  {
    const { count: planCount } = await supabase
      .from("tour_plan_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!planCount) {
      const { data: planTours } = await supabase
        .from("tours")
        .select("id, tour_number")
        .eq("organization_id", orgId);
      const tour = (n: string) => planTours?.find((t) => t.tour_number === n)?.id ?? null;
      const internCode = `F-${String(DRIVERS.length + 1).padStart(2, "0")}`;

      const rows = [
        // Отпуск Piotr (T7) на всю неделю закрывает FLEX Ionuț (F-13).
        ...[0, 1, 2, 3, 4].map((d) => ({
          plan_date: planDay(d),
          tour_id: tour("T7"),
          employee_id: emp("F-13")?.id ?? null,
          kind: "replacement",
          with_employee_id: null as string | null,
        })),
        // Больничный Vasile (T3) до среды: понедельник и среду закрывает FLEX
        // Kamil (F-14), вторник осознанно оставлен пустым — красная клетка и
        // счётчик «1 offen» рядом с четырьмя зелёными.
        ...[0, 2].map((d) => ({
          plan_date: planDay(d),
          tour_id: tour("T3"),
          employee_id: emp("F-14")?.id ?? null,
          kind: "replacement",
          with_employee_id: null as string | null,
        })),
        // Стажёр ездит вторым с Mihai (T1) всю неделю: три дня из пяти
        // оставляли на доске жёлтое «стажёр без водителя» за четверг и пятницу.
        ...[0, 1, 2, 3, 4].map((d) => ({
          plan_date: planDay(d),
          tour_id: null as string | null,
          employee_id: emp(internCode)?.id ?? null,
          kind: "intern",
          with_employee_id: emp("F-01")?.id ?? null,
        })),
      ].filter((r) => r.employee_id && (r.kind === "intern" || r.tour_id));

      if (rows.length) {
        const { error } = await supabase
          .from("tour_plan_entries")
          .insert(rows.map((r) => ({ organization_id: orgId, ...r, created_by: userId })));
        if (error) throw error;
      }
      console.log("Tourenplanung:", rows.length, "Planzeilen für die Woche ab", planMonday);
    }
  }

  // --- Топливо: старый ручной месячный учёт (`fuel_entries`) — ТОЛЬКО ИСТОРИЯ ---
  // Экранов этого учёта («Расход по машинам», «Mehrverbrauch», график расхода на главной) больше
  // нет (аудит топлива по месяцам, спек 2026-10-11, § 5): расход считается по заправкам из
  // выписок и журналу пробега, а эти строки читают только досье машины и ассистент — за
  // месяцы без заправок. Выписок этот сид (лендинг-тенант) не заводит, поэтому экран «Карты»
  // здесь показывает «нет данных о расходе», а «Аудит» — заглушку «заправок ещё нет».
  // Данные оставлены как есть; комментарии ниже описывают, что они значили для старых экранов.
  const { count: fuelCount } = await supabase
    .from("fuel_entries")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!fuelCount && vehicles?.length) {
    // Все дизельные машины и полгода истории (ряд для прежнего графика расхода; сейчас его
    // печатает раздел «Топливо» досье машины).
    const { data: fuelVans } = await supabase
      .from("vehicles")
      .select("id, plate_number, current_odometer")
      .eq("organization_id", orgId)
      .eq("fuel_type", "diesel")
      .order("plate_number");

    const MONTHS = [-5, -4, -3, -2, -1, 0];
    const entries = (fuelVans ?? []).flatMap((v, vi) => {
      const monthlyKm = 2200 + ((vi * 137) % 700);
      // Расход месяц к месяцу медленно снижается; у одной машины (vi === 3) наоборот растёт —
      // раньше её показывал экран «Mehrverbrauch», теперь рост виден в досье и у ассистента
      // (`fuel_trends`).
      const drift = vi === 3 ? 0.12 : -0.08;
      return MONTHS.map((offset, mi) => {
        const rate = 9.2 + (vi % 4) * 0.35 + drift * (mi - MONTHS.length + 1);
        return {
          organization_id: orgId,
          vehicle_id: v.id,
          period_month: monthStart(offset),
          odometer: v.current_odometer - (MONTHS.length - 1 - mi) * monthlyKm,
          liters: Math.round(monthlyKm * rate) / 100,
          recorded_by: userId,
          comment: "",
        };
      });
    });
    if (entries.length) {
      const { error } = await supabase.from("fuel_entries").insert(entries);
      if (error) throw error;
      console.log("Inserted", entries.length, "fuel entries (6 Monate, ein Ausreißer)");
    }
  }

  // --- Ремонты: заводятся в блоке «Мастерская» ниже (после склада). С 248 ремонт
  // рождают только функции базы под мастером, а запчасти ему нужны со склада.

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
        parcel: "KEP-83921047", code: "F-02", tourN: "T2", daysAgo: 14,
        type: "damage", client: "accepted", internal: "resolved", value: 25,
        description: "Paket beschädigt angekommen — Karton eingedrückt",
      },
      {
        parcel: "KEP-83988431", code: "F-01", tourN: "T1", daysAgo: 20,
        type: "damage", client: "accepted", internal: "resolved", value: 45,
        description: "Verpackung aufgerissen, Inhalt unbeschädigt",
      },
      {
        parcel: "KEP-84105523", code: "F-05", tourN: "T5", daysAgo: 6,
        type: "loss", client: "submitted", internal: "in_progress", value: 89,
        description: "Paket nicht auffindbar — letzter Scan im Depot",
      },
      {
        parcel: "KEP-84200918", code: "F-07", tourN: "T7", daysAgo: 2,
        type: "delay", client: "open", internal: "open", value: 0,
        description: "Zustellung einen Tag verspätet — Kunde reklamiert",
      },
      {
        parcel: "KEP-84066712", code: "F-03", tourN: "T3", daysAgo: 9,
        type: "other", client: "submitted", internal: "resolved", value: 0,
        description: "Falsche Zustelladresse im Auftrag — geklärt",
      },
    ] as const;

    const { error } = await supabase.from("complaints").insert(
      COMPLAINTS.map((c) => ({
        organization_id: orgId,
        parcel_number: c.parcel,
        driver_id: emp(c.code)?.id ?? null,
        occurred_on: plusDays(-c.daysAgo),
        // 257: новые поля пишем явно (как src/lib/demo/seed.ts) — иначе на скриншотах
        // «срок не посчитан» и пустой тур. Старые колонки выводит триггер, но пишем и их.
        kind: c.type === "loss" ? "not_received" : c.type === "delay" ? "not_delivered" : c.type,
        status: c.internal === "resolved" ? "resolved" : c.client === "open" ? "open" : "waiting_client",
        due_at:
          c.internal !== "resolved" && c.client === "open"
            ? endOfDayIn(addWorkingDays(plusDays(-c.daysAgo), COMPLAINT_WORKING_DAYS, new Map()), "Europe/Berlin").toISOString()
            : null,
        client_tour_no: tourRows?.find((t) => t.tour_number === c.tourN)?.tour_number ?? "",
        type: c.type,
        description: c.description,
        client_status: c.client,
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
    // Одна задача на весь парк — это не «список дел», а случайность: карточка
    // машины показывала «Keine Aufgaben» у одиннадцати из двенадцати. Здесь —
    // обычная неделя мастерской: что-то назначено, что-то уже сделано.
    const byPlate = (p: string) => vehicles.find((v) => v.plate_number === p)?.id ?? null;
    const TASKS = [
      { plate: "B-DT 2005", title: "TÜV-Termin vereinbaren", type: "inspection_prep", due: 10, status: "open" },
      { plate: "B-DT 2001", title: "Winterreifen einlagern", type: "tires", due: 21, status: "open" },
      { plate: "B-DT 2001", title: "Innenreinigung nach Fahrerwechsel", type: "cleaning", due: 4, status: "open" },
      { plate: "B-DT 2003", title: "Kopie Zulassung ins Fahrzeug legen", type: "document", due: 6, status: "open" },
      { plate: "B-DT 2009", title: "Reifenwechsel Sommer → Winter", type: "tires", due: 30, status: "open" },
      { plate: "B-DT 2002", title: "Scheibenwischer erneuern", type: "other", due: -6, status: "done" },
      { plate: "B-DT 2007", title: "Dachträger demontieren", type: "other", due: -14, status: "done" },
    ];
    const rows = TASKS.map((t) => {
      const vehicleId = byPlate(t.plate);
      return vehicleId
        ? {
            organization_id: orgId,
            vehicle_id: vehicleId,
            title: t.title,
            description: "",
            task_type: t.type,
            status: t.status,
            due_date: plusDays(t.due),
            created_by: userId,
            done_at: t.status === "done" ? new Date(Date.now() + t.due * 86400000).toISOString() : null,
            done_by: t.status === "done" ? userId : null,
          }
        : null;
    }).filter((r): r is NonNullable<typeof r> => r !== null);
    const { error } = await supabase.from("vehicle_tasks").insert(rows);
    if (error) throw error;
    console.log("Inserted", rows.length, "vehicle tasks (5 offen, 2 erledigt)");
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
        clients: ["GLS"],
        legal_form_code: "gmbh",
        betriebsnummer: "12345678",
        ust_id: "DE123456789",
        has_employees: "yes",
        bnetza_route: "documents",
        elster_ready: true,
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

    // Община площадки (210): справка Gemeindesteueramt ниже заведена на Berlin.
    await supabase.from("organizations").update({ gemeinde: "Berlin" }).eq("id", orgId);

    // Geschäftsführer — для экземпляров справок и Führungszeugnis (209).
    {
      const { data: gf } = await supabase.from("ma_directors").select("id").eq("organization_id", orgId).limit(1);
      if (!gf?.length) {
        await supabase
          .from("ma_directors")
          .insert({ organization_id: orgId, full_name: "Max Mustermann", since: "2019-03-01", fz_ordered_on: dayISO(-140) });
      }
    }

    const { data: hasMaDocs } = await supabase
      .from("ma_documents")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!hasMaDocs?.length) {
      // Все ключи у КАЖДОЙ строки: PostgREST строит колонки пачки по объединению
      // ключей и подставил бы NULL вместо умолчания (грабли из AGENTS.md).
      // Реестр v2 (209): коды справочника 208. Для кадра лендинга — почти всё
      // закрыто, пара сроков на подходе, одна справка ждёт подтверждения.
      const maRow = (doc_type: string, days: number, over: Record<string, unknown> = {}) => ({
        organization_id: orgId, doc_type, instance_key: null, label: "", issued_on: dayISO(days), valid_until: null,
        note: "", issuer_name: "", status: "ok", confirmed_at: new Date().toISOString(), ...over,
      });
      const { error: maErr } = await supabase.from("ma_documents").insert([
        maRow("BNETZA_AV", -150, { note: "Eingangsbestätigung BNetzA" }),
        maRow("GEWERBE", -900), maRow("SCHULDNER", -20), maRow("STEUER_FA", -40),
        maRow("STEUER_GEMEINDE", -40, { instance_key: "Berlin" }),
        maRow("HRA", -100), maRow("IHK", -120), maRow("GZR", -90), maRow("EIGENERKL_PQ", -60),
        maRow("UBB_BG_QUAL", -70, { valid_until: dayISO(110) }),
        maRow("UB_KK", -80, { instance_key: "TK" }), maRow("UB_KK", -30, { instance_key: "AOK_NORDOST" }),
        maRow("UB_KK", -20, { instance_key: "BARMER", status: "needs_confirmation", confirmed_at: null }),
        maRow("PQ_CERT", -30, { valid_until: dayISO(335) }),
        maRow("BRIEFBOGEN", -400), maRow("BONITAET", -100), maRow("VORSTEUER", -300),
        maRow("BETRIEBSHAFTPFLICHT", -200, { valid_until: dayISO(25) }),
        maRow("VERKEHRSHAFTPFLICHT", -200, { valid_until: dayISO(300) }),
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
      .eq("company_id", orgId); // 246: склад мастерской лежит на фирме (головная организация)
    if (!itemCount) {
      const sprinter = compatModel("Mercedes-Benz", "Sprinter");
      const crafter = compatModel("Volkswagen", "Crafter");
      const transit = compatModel("Ford", "Transit");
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
        // Под ремонт Ducato (repair_add_stock_part ниже): деталь должна подходить машине.
        { name: "Kupplungssatz (Ducato)", category: "other", unit: "set", min_quantity: 1, compatible_models: [compatModel("Fiat", "Ducato")], part_number: "KS-DUC", stock: 2, used: 0, price: 312 },
      ];
      const { data: items, error: itemsErr } = await supabase
        .from("workshop_items")
        .insert(
          CATALOG.map((c) => ({
            company_id: orgId,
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

      // Расход на машину теперь идёт только через запчасть ремонта (ниже); остальной
      // расход обязан назвать причину (246, reason).
      const moves = CATALOG.flatMap((c, i) => {
        const rows = [
          {
            company_id: orgId,
            item_id: itemId.get(c.name),
            kind: "in",
            quantity: c.stock + c.used,
            unit_price: c.price as number | null,
            occurred_on: dayISO(-(55 + (i % 6) * 9)),
            note: "",
            reason: "",
            recorded_by: userId,
            supplier: ["Würth", "ATU", "Stahlgruber"][i % 3],
          },
        ];
        if (c.used > 0) {
          rows.push({
            company_id: orgId,
            item_id: itemId.get(c.name),
            kind: "out",
            quantity: c.used,
            unit_price: null,
            occurred_on: dayISO(-(2 + (i % 19))),
            note: "",
            reason: "Werkstattverbrauch ohne Reparaturakte",
            recorded_by: userId,
            supplier: "",
          });
        }
        return rows;
      });
      const { error: movesErr } = await supabase.from("workshop_movements").insert(moves);
      if (movesErr) throw movesErr;

      const { data: eq, error: eqErr } = await supabase
        .from("workshop_equipment")
        .insert([
          { company_id: orgId, name: "Hebebühne Consul H300", description: "2-Säulen-Hebebühne, 3 t", purchased_on: dayISO(-700), purchase_cost: 6400, supplier: "Consul", serial_number: "CH300-4471", uvv_interval_months: 12, warranty_until: null },
          { company_id: orgId, name: "Kompressor Atlas 90 L", description: "Druckluft für Werkstatt und Reifen", purchased_on: dayISO(-1100), purchase_cost: 890, supplier: "Atlas", serial_number: "AT90-0192", uvv_interval_months: 24, warranty_until: null },
          { company_id: orgId, name: "Reifenmontiermaschine RM-500", description: "Montage/Demontage bis 24 Zoll", purchased_on: dayISO(-430), purchase_cost: 3250, supplier: "ATH-Heinl", serial_number: "RM500-2210", uvv_interval_months: 12, warranty_until: null },
          { company_id: orgId, name: "Diagnosegerät OBD Pro", description: "Fehlerspeicher, Serviceintervall zurücksetzen", purchased_on: dayISO(-150), purchase_cost: 890, supplier: "Autel", serial_number: "AUT-OBD-4417", uvv_interval_months: null, warranty_until: dayISO(210) },
          { company_id: orgId, name: "Werkstattwagen mit Werkzeug", description: "7 Schubladen, Grundausstattung", purchased_on: dayISO(-260), purchase_cost: 1180, supplier: "Hazet", serial_number: "HZ-7SD-118", uvv_interval_months: null, warranty_until: null },
        ])
        .select("id, name");
      if (eqErr) throw eqErr;
      const eqId = new Map((eq ?? []).map((r) => [r.name, r.id]));
      const { error: checksErr } = await supabase.from("workshop_equipment_checks").insert([
        // Подъёмник: следующая UVV примерно через 25 дней → «скоро».
        { company_id: orgId, equipment_id: eqId.get("Hebebühne Consul H300"), checked_on: dayISO(-340), result: "passed", recorded_by: userId },
        // Компрессор: интервал 24 мес, проверка 800 дней назад → просрочена.
        { company_id: orgId, equipment_id: eqId.get("Kompressor Atlas 90 L"), checked_on: dayISO(-800), result: "passed", recorded_by: userId },
      ]);
      if (checksErr) throw checksErr;
      console.log("Seeded workshop stock, movements, equipment and UVV checks");
    }
  }

  // --- Ремонты: шесть записанных работ (обслуженный парк, ничего тревожного) и один
  // ремонт «В работе» (Ducato, со складской запчастью). С 248 ремонт рождают только
  // функции базы под живым пользователем: входим мастером Stefan (maintenance: edit,
  // без второго фактора; у демо-владельца включён TOTP — его вход паролем это aal1).
  //
  // Блок возобновляемый ПО СЦЕНАРИЯМ, как в seed-pilot: каждая запись ищется по машине и
  // описанию и создаётся, только если её нет. Раньше весь блок стоял за «ремонтов ещё нет»:
  // сид, оборвавшийся на третьей записи, при повторе не досевал остальные четыре.
  {
    const { data: repairVans } = await supabase
      .from("vehicles")
      .select("id, plate_number, current_odometer")
      .eq("organization_id", orgId)
      .eq("is_archived", false);
    const { data: stockRows } = await supabase
      .from("workshop_items")
      .select("id, part_number")
      .eq("company_id", orgId);
    const { data: existingRepairs, error: existingErr } = await supabase
      .from("repairs")
      .select("id, vehicle_id, description, status")
      .eq("organization_id", orgId)
      .order("id")
      .range(0, 999);
    if (existingErr) throw new Error(`repairs: read failed: ${existingErr.message}`);

    if (repairVans?.length && stockRows?.length) {
      const van = (plate: string) => {
        const v = repairVans.find((x) => x.plate_number === plate);
        if (!v) throw new Error(`repairs: vehicle ${plate} missing`);
        return v as { id: string; plate_number: string; current_odometer: number };
      };
      const stockItem = (part: string) => {
        const row = stockRows.find((x) => x.part_number === part);
        if (!row) throw new Error(`repairs: stock item ${part} missing`);
        return row.id as string;
      };
      /** Уже заведённый ремонт этого сценария: та же машина и то же описание. */
      const existing = (vehicleId: string, description: string) =>
        (existingRepairs ?? []).find((r) => r.vehicle_id === vehicleId && r.description === description) as
          | { id: string; vehicle_id: string; description: string; status: string }
          | undefined;

      // Записанные работы: пробег приблизительно «на тот день» (≈70 км в сутки назад).
      const RECORDED = [
        // B-DT 2002 — три записи: журнал одного авто должен показывать историю.
        { plate: "B-DT 2002", back: 12, description: "Bremsbeläge vorn erneuert", service: "Werkstatt Berlin-Nord", labor: 240 },
        { plate: "B-DT 2002", back: 50, description: "Inspektion nach Plan", service: "Ford Service Berlin", labor: 350 },
        { plate: "B-DT 2002", back: 95, description: "Reifen gewechselt (Sommer)", service: "Werkstatt Berlin-Nord", labor: 310 },
        { plate: "B-DT 2006", back: 30, description: "Inspektion nach Plan", service: "Mercedes Service Berlin", labor: 380 },
        { plate: "B-DT 2001", back: 45, description: "Ölwechsel + Filter", service: "Mercedes Service Berlin", labor: 165 },
        { plate: "B-DT 2003", back: 8, description: "Seitenspiegel rechts ersetzt", service: "Werkstatt Berlin-Nord", labor: 95 },
      ];
      const recordedTodo = RECORDED.filter((r) => !existing(van(r.plate).id, r.description));

      // Ducato в мастерской прямо сейчас: «В работе», со складской запчастью — комплект
      // сцепления именно к Ducato (как в публичном демо, `demo-repair-rows.ts`): деталь должна
      // подходить и машине, и сути ремонта.
      const OPEN_DESCRIPTION = "Kupplung prüfen, Geräusch beim Anfahren";
      const ducato = van("B-DT 2004");
      const open = existing(ducato.id, OPEN_DESCRIPTION);
      let openParts = 0;
      if (open) {
        const { count, error: partsErr } = await supabase
          .from("repair_parts")
          .select("*", { count: "exact", head: true })
          .eq("repair_id", open.id);
        if (partsErr) throw new Error(`repairs: parts read failed: ${partsErr.message}`);
        openParts = count ?? 0;
      }
      // Что осталось довести: завести, взять в работу, списать запчасть. Ремонт, который уже
      // двигали руками (завершён, отменён), не трогаем.
      const openTodo = {
        create: !open,
        start: !open || open.status === "new",
        part: !open || ((open.status === "new" || open.status === "in_progress") && openParts === 0),
      };
      if (open && open.status !== "new" && open.status !== "in_progress") {
        console.log(`Repairs: «${OPEN_DESCRIPTION}» already exists in stage ${open.status} — left as is`);
      }

      if (recordedTodo.length === 0 && !openTodo.start && !openTodo.part) {
        console.log("Repairs: nothing to add (all scenarios already seeded)");
      } else {
        const mechanic = createClient(url!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { error: mechErr } = await mechanic.auth.signInWithPassword({
          email: "stefan.demo@kepwise.local",
          password: DEMO_PASSWORD,
          // Локальный Supabase — тестовый секрет Turnstile (always pass).
          options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
        });
        if (mechErr) throw mechErr;
        const call = async (fn: string, args: Record<string, unknown>) => {
          const { error } = await mechanic.rpc(fn, args);
          if (error) throw new Error(`repairs: ${fn} failed: ${error.message}`);
        };

        let recordedDone = 0;
        let openDone = 0;
        try {
          for (const r of recordedTodo) {
            const v = van(r.plate);
            await call("repair_record_done", {
              p_vehicle: v.id,
              p_payload: recordedPayload({
                occurred_on: plusDays(-r.back),
                odometer: Math.max(0, v.current_odometer - r.back * 70),
                description: r.description,
                labor_cost: r.labor,
                is_external: true,
                service_name: r.service,
                under_warranty: false,
              }),
            });
            recordedDone += 1;
          }

          let repairId = open?.id as string | undefined;
          if (openTodo.create) {
            const { data: createdId, error: createErr } = await mechanic.rpc("repair_create", {
              p_vehicle: ducato.id,
              p_odometer: ducato.current_odometer,
              p_description: OPEN_DESCRIPTION,
              p_cause: "breakdown",
            });
            if (createErr) throw new Error(`repairs: repair_create failed: ${createErr.message}`);
            repairId = createdId as string;
          }
          if (repairId && openTodo.start) {
            await call("repair_set_stage", { p_repair: repairId, p_stage: "in_progress", p_payload: {} });
          }
          if (repairId && openTodo.part) {
            await call("repair_add_stock_part", { p_repair: repairId, p_item: stockItem("KS-DUC"), p_quantity: 1 });
          }
          if (openTodo.create || openTodo.start || openTodo.part) openDone = 1;
        } finally {
          await mechanic.auth.signOut();
          // Сводка печатается и при сбое: что успело лечь до исключения.
          console.log("Seeded", recordedDone, "recorded works and", openDone, "repair in progress (via repair_* functions)");
        }
      }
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
      // Карта у каждого водителя со своей машиной плюс две про запас. Лимит
      // подобран по реальному месячному расходу: в норму укладываются все,
      // кроме F-04 — той самой машины, у которой расход растёт (fuel_entries). Реестр карт
      // расход берёт уже из заправок выписок — без них перерасход F-04 на экране не виден.
      // Один перерасход на тринадцать карт читается как находка, а список из
      // сплошного красного — как сломанная настройка.
      const CARDS = [
        { card_number: "7008 4412 0001", valid_until: dayISO(500), holder: holder("F-01"), status: "active", pin: "4417", norm: 9.5, limit: 320 },
        { card_number: "7008 4412 0002", valid_until: dayISO(430), holder: holder("F-02"), status: "active", pin: "8123", norm: 9.8, limit: 320 },
        { card_number: "7008 4412 0003", valid_until: dayISO(365), holder: holder("F-03"), status: "active", pin: null, norm: 10.2, limit: 320 },
        { card_number: "7008 4412 0004", valid_until: dayISO(18), holder: holder("F-04"), status: "active", pin: "2290", norm: 9.0, limit: 230 },
        { card_number: "7008 4412 0005", valid_until: dayISO(-9), holder: holder("F-05"), status: "active", pin: null, norm: 9.4, limit: 320 },
        { card_number: "7008 4412 0006", valid_until: dayISO(520), holder: holder("F-06"), status: "active", pin: "1908", norm: 9.6, limit: 320 },
        { card_number: "7008 4412 0007", valid_until: dayISO(610), holder: holder("F-07"), status: "active", pin: null, norm: 9.3, limit: 320 },
        { card_number: "7008 4412 0008", valid_until: dayISO(455), holder: holder("F-08"), status: "active", pin: "7734", norm: 9.9, limit: 320 },
        { card_number: "7008 4412 0009", valid_until: dayISO(390), holder: holder("F-09"), status: "active", pin: null, norm: 9.7, limit: 320 },
        { card_number: "7008 4412 0010", valid_until: dayISO(540), holder: holder("F-10"), status: "active", pin: "3312", norm: 9.4, limit: 320 },
        { card_number: "7008 4412 0011", valid_until: dayISO(480), holder: holder("F-11"), status: "active", pin: null, norm: 9.5, limit: 320 },
        { card_number: "7008 4412 0012", valid_until: dayISO(280), holder: null, status: "blocked", pin: null, norm: null, limit: null },
        { card_number: "7008 4412 0013", valid_until: dayISO(600), holder: null, status: "active", pin: "5561", norm: null, limit: null },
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

  // --- Передача авто: выдача с подписями ----------------------------------
  // Идемпотентно по машине (24.10): у каждой из трёх витринных машин — свой подписанный
  // акт выдачи нынешнему водителю. B-DT 2003 с открытыми повреждениями даёт лендингу
  // акт со схемой и метками (handover-report.png).
  {
    const { data: vans } = await supabase
      .from("vehicles")
      .select("id, plate_number, current_odometer, assigned_employee_id")
      .eq("organization_id", orgId)
      .in("plate_number", ["B-DT 2001", "B-DT 2002", "B-DT 2003"]);
    const { data: existing } = await supabase
      .from("vehicle_handovers")
      .select("vehicle_id")
      .eq("organization_id", orgId)
      .eq("status", "submitted");
    const has = new Set((existing ?? []).map((h) => h.vehicle_id as string));
    const plan: Record<string, { daysAgo: number; kmBack: number; reason: string; fuel: number }> = {
      "B-DT 2001": { daysAgo: 62, kmBack: 3400, reason: "reassignment", fuel: 82 },
      "B-DT 2002": { daysAgo: 21, kmBack: 1800, reason: "scheduled", fuel: 64 },
      "B-DT 2003": { daysAgo: 9, kmBack: 600, reason: "reassignment", fuel: 71 },
    };
    const acts = (vans ?? [])
      .filter((v) => v.assigned_employee_id && !has.has(v.id) && plan[v.plate_number as string])
      .map((v) => {
        const p = plan[v.plate_number as string];
        return {
          organization_id: orgId, vehicle_id: v.id,
          from_employee_id: null, to_employee_id: v.assigned_employee_id,
          odometer_km: Math.max(0, ((v.current_odometer as number) ?? 0) - p.kmBack),
          reason: p.reason, reason_note: null, note: "",
          status: "submitted", created_by: userId,
          submitted_at: new Date(Date.now() - p.daysAgo * 86400000).toISOString(),
          fuel_percent: p.fuel, fuel_liters: null, reading_source: "manual",
        };
      });
    if (acts.length) {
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

  // --- Снимки актов передачи (24.10) ----------------------------------------
  // Лендинг показывает настоящий Übergabeprotokoll (handover-report.png), а роут акта
  // отдаёт только сохранённый снимок. Собираем его тем же сборщиком, что и боевой код,
  // для каждого подписанного акта демо-фирмы без строки в журнале хэшей — идемпотентно.
  {
    const { data: acts } = await supabase
      .from("vehicle_handovers")
      .select("id, vehicle_id, from_employee_id, to_employee_id, odometer_km, note, reason, reason_note, submitted_at")
      .eq("organization_id", orgId)
      .eq("status", "submitted");
    const { data: hashed } = await supabase.from("vehicle_handover_report_hashes").select("handover_id").eq("organization_id", orgId);
    const done = new Set((hashed ?? []).map((h) => h.handover_id as string));
    const pending = (acts ?? []).filter((a) => !done.has(a.id as string));
    if (pending.length) {
      const { data: orgRow } = await supabase.from("organizations").select("name, timezone").eq("id", orgId).single();
      const { data: vans } = await supabase.from("vehicles").select("id, plate_number, make, model").eq("organization_id", orgId);
      const { data: sigs } = await supabase
        .from("vehicle_handover_signatures")
        .select("handover_id, role, signer_name, signature_path, signed_at")
        .in("handover_id", pending.map((a) => a.id as string));
      const tz = (orgRow?.timezone as string | null) ?? null;
      // Открытые повреждения машины — как в боевом акте: метки подписанных осмотров
      // минус закрытые ремонтом.
      const { data: inspRows } = await supabase
        .from("vehicle_damage_inspections")
        .select("vehicle_id, status, marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points)")
        .eq("organization_id", orgId)
        .eq("status", "submitted");
      const { data: repairRows } = await supabase
        .from("vehicle_damage_repairs")
        .select("items:vehicle_damage_repair_items(mark_id)")
        .eq("organization_id", orgId);
      const closedMarks = new Set(
        ((repairRows ?? []) as unknown as { items: { mark_id: string }[] }[]).flatMap((r) => (r.items ?? []).map((i) => i.mark_id)),
      );
      type InspRow = { vehicle_id: string; marks: { id: string; view: string; zone_id: string; label: string; damage_type: string | null; mark_kind: string; points: unknown }[] };
      const openMarksOf = (vehicleId: string) =>
        ((inspRows ?? []) as unknown as InspRow[])
          .filter((i) => i.vehicle_id === vehicleId)
          .flatMap((i) => i.marks ?? [])
          .filter((m) => !closedMarks.has(m.id))
          .map((m) => ({
            view: m.view as "front",
            zoneId: m.zone_id,
            label: m.label,
            damageType: (m.damage_type as "scratch" | null) ?? null,
            markKind: m.mark_kind as "point",
            points: (m.points as { x: number; y: number }[] | null) ?? null,
          }));
      for (const act of pending) {
        const van = vans?.find((v) => v.id === act.vehicle_id);
        if (!van) continue;
        const signedAt = new Date(act.submitted_at as string);
        const dateStr = orgDateStr(REPORT_LOCALE, tz, signedAt);
        const signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[] = [];
        const own = (sigs ?? []).filter((x) => x.handover_id === act.id);
        for (const sg of [...own.filter((x) => x.role !== "company"), ...own.filter((x) => x.role === "company")]) {
          const { data: blob } = await supabase.storage.from("signatures").download(sg.signature_path as string);
          if (!blob) continue;
          signatures.push({
            name: sg.signer_name as string,
            dataUrl: `data:image/png;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`,
            signedAtStr: dateStr,
            roleKey: sg.role === "company" ? "handoverRoleCompany" : "handoverRoleDriver",
          });
        }
        const driverId = (act.to_employee_id ?? act.from_employee_id) as string | null;
        const driver = employees?.find((e) => e.id === driverId);
        const file = buildHandoverReportFile(REPORT_LOCALE, {
          orgName: (orgRow?.name as string) ?? DEMO_ORG_NAME,
          dateStr,
          kind: act.to_employee_id ? "issue" : "return",
          plate: van.plate_number as string,
          vehicleName: [van.make, van.model].filter(Boolean).join(" ").trim() || null,
          driverName: driver?.full_name ?? "—",
          performedByName: "Demo Admin",
          reason: act.reason as "reassignment",
          reasonNote: (act.reason_note as string | null) ?? null,
          odometerKm: act.odometer_km as number,
          note: (act.note as string | null) || null,
          openMarks: openMarksOf(act.vehicle_id as string),
          photos: [],
          replacement: null,
          signatures,
          sessionId: act.id as string,
        });
        const body = Buffer.from(file.html, "utf8");
        const up = await supabase.storage
          .from("reports")
          .upload(`${orgId}/${act.id}.html`, body, { contentType: "text/html; charset=utf-8", upsert: true });
        if (up.error) throw up.error;
        const { error: hErr } = await supabase.from("vehicle_handover_report_hashes").insert({
          organization_id: orgId,
          handover_id: act.id,
          report_html_sha256: createHash("sha256").update(body).digest("hex"),
        });
        if (hErr) throw hErr;
      }
      console.log("Seeded", pending.length, "handover report snapshots");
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
      // Телематика — только KEPgeo (01.10). Флаг ставит платформа; сид идёт
      // сервисным ключом, как «Подключить» в кабинете.
      const { error: flagErr } = await supabase.from("organizations").update({ kepgeo_enabled: true }).eq("id", orgId);
      if (flagErr) throw flagErr;
      const { error: connErr } = await supabase.from("telematics_connections").insert({
        organization_id: orgId,
        provider: "kepgeo",
        enabled: true,
        config: {},
        last_sync_at: new Date(Date.now() - 9 * 3600_000).toISOString(),
        last_sync_status: "ok",
        last_sync_message: "8",
      });
      if (connErr) throw connErr;
      // Ключ лежит открытым текстом (см. readOrgDbSecret) — демо-значение,
      // боевых ключей в сиде нет и быть не должно.
      await supabase.from("organization_secrets").insert({
        organization_id: orgId,
        name: "TELEMATICS_CREDENTIALS",
        value: JSON.stringify({ apiKey: "demo-only" }),
        updated_by: userId,
      });
      // Точки трекеров: сшивка по госномеру, как у минутного крона. Последняя
      // машина — без трекера, чтобы сводка в настройках не была «всё идеально».
      const { data: fleet } = await supabase
        .from("vehicles")
        .select("id, plate_number")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number");
      const tracked = (fleet ?? []).slice(0, Math.max(0, (fleet?.length ?? 0) - 1));
      if (tracked.length) {
        const now = Date.now();
        const { error: posErr } = await supabase.from("vehicle_positions").insert(
          tracked.map((v, i) => ({
            organization_id: orgId,
            external_id: `veh_${i + 1}`,
            plate: v.plate_number as string,
            vehicle_id: v.id,
            lat: 52.45 + (i % 5) * 0.03,
            lon: 13.3 + Math.floor(i / 5) * 0.05,
            ignition: i % 3 === 0,
            moving: i % 3 === 0,
            speed_kmh: i % 3 === 0 ? 38 : 0,
            fixed_at: new Date(now - (i % 3 === 0 ? 1 : 40 + i * 7) * 60_000).toISOString(),
          })),
        );
        if (posErr) throw posErr;
      }
      console.log("Seeded KEPgeo connection and tracker positions");
    }
  }

  // --- Ответственные за области ----------------------------------------
  //
  // Лендинг обещает «каждая область — свой ответственный, напоминания уходят
  // ему, а не всем». Пока `org_responsibilities` пуста, экран напоминаний сам
  // это опровергает: «ответственные не назначены — напоминания получает
  // владелец». Раздаём восемь областей четырём аккаунтам команды.
  {
    const { count: respCount } = await supabase
      .from("org_responsibilities")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!respCount) {
      const { data: members } = await supabase
        .from("organization_members")
        .select("id, user_id")
        .eq("organization_id", orgId);
      const memberOf = (email: string) => {
        const uid = teamUserIds.get(email);
        return members?.find((m) => m.user_id === uid)?.id ?? null;
      };
      // Автопарк и Marktzugang владелец держит на себе — так в маленькой фирме
      // и бывает. Раздать ВСЕ девять областей значило бы забрать у него ленту
      // напоминаний целиком: маршрутизация отдаёт их ответственным, и колокольчик
      // на всех кадрах лендинга оставался бы пустым рядом с «3 Wartung fällig».
      const MAP: Array<[string, string | null]> = [
        ["inspection", memberOf("stefan.demo@kepwise.local")],
        ["maintenance", memberOf("stefan.demo@kepwise.local")],
        ["claims", memberOf("ana.demo@kepwise.local")],
        ["hr", memberOf("katharina.demo@kepwise.local")],
        ["scheduling", memberOf("katharina.demo@kepwise.local")],
        ["fuel", memberOf("olena.demo@kepwise.local")],
        // Страховки — своя область с 139: полисы открывает отдельное право, и
        // ответственный за них должен его иметь, иначе сроки уйдут владельцу.
        ["insurance", memberOf("olena.demo@kepwise.local")],
      ];
      const rows = MAP.filter(([, m]) => m).map(([category, member_id]) => ({
        organization_id: orgId,
        category,
        member_id: member_id as string,
      }));
      if (rows.length) {
        const { error } = await supabase.from("org_responsibilities").insert(rows);
        if (error) throw error;
        console.log("Assigned", rows.length, "responsibility areas");
      }
    }
  }

  // --- История пробега: откуда берутся цифры -----------------------------
  //
  // Обещание телематики («километры приходят от машины, их никто не вбивает»)
  // проверяется на карточке машины: там должна лежать лента показаний с
  // источником. Пустая история делает из обещания слова.
  {
    const { count: odoCount } = await supabase
      .from("vehicle_odometer_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!odoCount) {
      const { data: odoVans } = await supabase
        .from("vehicles")
        .select("id, current_odometer")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number");
      const rows = (odoVans ?? []).flatMap((v, vi) => {
        const step = 2200 + ((vi * 137) % 700);
        return [5, 4, 3, 2, 1, 0].map((back) => ({
          organization_id: orgId,
          vehicle_id: v.id,
          odometer: (v.current_odometer as number) - back * step,
          recorded_at: new Date(Date.now() - back * 30 * 86400000).toISOString(),
          // Раз в квартал показание снимает человек при передаче, остальное
          // приезжает ночным синком — ровно так это выглядит у живой фирмы.
          source: back % 3 === 0 ? "manual" : "telematics",
          recorded_by: back % 3 === 0 ? userId : null,
          comment: "",
        }));
      });
      if (rows.length) {
        const { error } = await supabase.from("vehicle_odometer_entries").insert(rows);
        if (error) throw error;
        console.log("Inserted", rows.length, "odometer readings (telematics + manual)");
      }
    }
  }

  // --- Вторая локация: «Potsdam» -----------------------------------------
  //
  // Локации (127–133) — заметная часть релиза, но увидеть их можно только там,
  // где площадок больше одной: переключатель в «Инструментах» и подпись
  // локации в шапке появляются со второй. Площадка нарочно маленькая: главная
  // остаётся той, где смотрят все остальные экраны.
  {
    const { data: existing } = await supabase
      .from("organizations")
      .select("id")
      .eq("parent_id", orgId)
      .eq("name", "Potsdam")
      .maybeSingle();
    if (!existing) {
      const { data: dep, error: depErr } = await supabase
        .from("organizations")
        .insert({ name: "Potsdam", parent_id: orgId, timezone: "Europe/Berlin", vehicle_limit: 10, carrier: "GLS" })
        .select("id")
        .single();
      if (depErr) throw depErr;
      const depotId = dep.id as string;

      // Владелец и админы компании попадают на площадку сами (как в create_depot).
      const { data: heads } = await supabase
        .from("organization_members")
        .select("user_id, module_access, is_owner, is_active, ai_model")
        .eq("organization_id", orgId);
      // Владелец, админы компании и диспетчер: у неё туры обеих площадок, и
      // на экране прав должно быть видно, что доступ к локациям — разный.
      const dispatcherId = teamUserIds.get("katharina.demo@kepwise.local");
      const rows = (heads ?? [])
        .filter(
          (m) =>
            m.is_owner ||
            (m.module_access as { admin?: string })?.admin === "edit" ||
            m.user_id === dispatcherId,
        )
        .map((m) => ({ ...m, organization_id: depotId }));
      if (rows.length) {
        const { error } = await supabase
          .from("organization_members")
          .upsert(rows, { onConflict: "organization_id,user_id" });
        if (error) throw error;
      }

      const { data: depotEmployees, error: empErr } = await supabase
        .from("employees")
        .insert(
          ["Adrian Toma", "Lukas Fischer", "Yusuf Aydın"].map((name, i) => ({
            organization_id: depotId,
            full_name: name,
            employee_code: `P-${String(i + 1).padStart(2, "0")}`,
            job_role: "driver",
            employment_type: "full_time",
            employed_since: plusDays(-(600 - i * 90)),
            birth_date: `${1988 + i}-0${3 + i}-1${i}`,
            vacation_days_per_year: 28,
            vacation_prorated: true,
          })),
        )
        .select("id, employee_code");
      if (empErr) throw empErr;

      const { data: depotVans, error: vErr } = await supabase
        .from("vehicles")
        .insert(
          [0, 1, 2].map((i) => ({
            organization_id: depotId,
            plate_number: `P-DT ${3001 + i}`,
            vehicle_type: "van",
            make: ["Ford", "Mercedes-Benz", "Fiat"][i],
            model: ["Transit", "Sprinter", "Ducato"][i],
            year: 2021 + i,
            fuel_type: "diesel",
            current_odometer: 61000 + i * 7400,
            last_service_odometer: 52000 + i * 7400,
            service_interval_km: 15000,
            status: "active",
            assigned_employee_id: depotEmployees?.[i]?.id ?? null,
            client_tour_number: `P${i + 1}`,
            geo_zone: "Potsdam",
            has_scanner: true,
            has_fire_extinguisher: true,
            has_cargo_net: true,
            has_blaue_mappe: true,
            has_warning_triangle: true,
            has_first_aid_kit: true,
            has_hand_truck: true,
            has_safety_shoes: true,
            has_safety_vest: true,
          })),
        )
        .select("id, client_tour_number, assigned_employee_id");
      if (vErr) throw vErr;

      // История закреплений (150): без неё досье площадки «Potsdam» печатало
      // бы всех троих водителей «ездящими по сей день» без единой строки.
      const depotWithDriver = (depotVans ?? []).filter((v) => v.assigned_employee_id);
      if (depotWithDriver.length) {
        const { error: depotHistErr } = await supabase.from("vehicle_assignments").insert(
          depotWithDriver.map((v) => ({
            organization_id: depotId,
            vehicle_id: v.id,
            employee_id: v.assigned_employee_id as string,
            assigned_at: new Date(Date.now() - 60 * 86_400_000).toISOString(),
            assigned_by: userId,
            comment: "",
            start_known: true,
          })),
        );
        if (depotHistErr) throw depotHistErr;
      }

      const { data: depotTours, error: tErr } = await supabase
        .from("tours")
        .insert(
          [0, 1, 2].map((i) => ({
            organization_id: depotId,
            tour_number: `P${i + 1}`,
            zone: "Potsdam",
            assigned_employee_id: depotEmployees?.[i]?.id ?? null,
          })),
        )
        .select("id, tour_number");
      if (tErr) throw tErr;
      for (const v of depotVans ?? []) {
        const tourId = depotTours?.find((t) => t.tour_number === v.client_tour_number)?.id;
        if (tourId) await supabase.from("vehicles").update({ tour_id: tourId }).eq("id", v.id);
      }
      console.log("Created location «Potsdam» with 3 vehicles, 3 drivers and 3 tours");
    }
  }

  // --- Дни курьеров FLEX (245): где был каждый из трёх FLEX в рабочие дни ---
  //
  // Прошлый и текущий месяц до сегодня — то, что показывают «День» и месячный
  // лист. Строки собирает `courierDemoRows` (под тестом на правила миграции):
  // все виды назначения, в день отсутствия записи нет, в день, когда курьер ведёт
  // тур заменой (F-13 — вся планируемая неделя, F-14 — понедельник и среда), —
  // только заметка, у второго курьера три последних прошедших дня пусты. Стоит
  // после площадки «Potsdam»: она — «другое депо» из списка локаций фирмы.
  // Кадр «День» (`screenshots.ts`) берёт последний день до сегодня с тремя записями.
  {
    const { count: courierCount } = await supabase
      .from("courier_day_entries")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (!courierCount) {
      const seedToday = todayIn("Europe/Berlin");
      const days = demoWorkDays(seedToday);
      const from = days[0] ?? seedToday;
      const [flexRes, toursRes, leavesRes, sickRes, planRes, headRes, depotRes] = await Promise.all([
        supabase
          .from("employees")
          .select("id, employee_code")
          .eq("organization_id", orgId)
          .eq("is_flex", true)
          .is("archived_at", null)
          .order("employee_code"),
        supabase.from("tours").select("id, tour_number, assigned_employee_id").eq("organization_id", orgId).eq("is_active", true).order("tour_number"),
        supabase.from("leaves").select("employee_id, starts_on, ends_on").eq("organization_id", orgId).lte("starts_on", seedToday).gte("ends_on", from),
        supabase
          .from("sick_leaves")
          .select("employee_id, starts_on, ends_on")
          .eq("organization_id", orgId)
          .lte("starts_on", seedToday)
          .or(`ends_on.is.null,ends_on.gte.${from}`),
        supabase
          .from("tour_plan_entries")
          .select("employee_id, plan_date, kind")
          .eq("organization_id", orgId)
          .is("removed_at", null)
          .neq("kind", "intern")
          .gte("plan_date", from)
          .lte("plan_date", seedToday),
        supabase.from("organizations").select("name, location_name").eq("id", orgId).single(),
        supabase.from("organizations").select("id, name").eq("parent_id", orgId).eq("name", "Potsdam").maybeSingle(),
      ]);
      for (const res of [flexRes, toursRes, leavesRes, sickRes, planRes, headRes, depotRes]) {
        if (res.error) throw res.error;
      }

      const absences = [...(leavesRes.data ?? []), ...(sickRes.data ?? [])] as { employee_id: string; starts_on: string; ends_on: string | null }[];
      const isAbsent = (employeeId: string, day: string) =>
        absences.some((a) => a.employee_id === employeeId && a.starts_on <= day && (a.ends_on === null || day <= a.ends_on));
      const onTour = new Set((planRes.data ?? []).map((r) => `${r.employee_id}|${r.plan_date}`));
      const head = headRes.data as { name: string; location_name: string | null };

      const byShape = courierDemoRows({
        orgId,
        createdBy: userId,
        couriers: (flexRes.data ?? []).map((e) => e.id as string),
        days,
        today: seedToday,
        isAbsent,
        drivesTour: (employeeId, day) => onTour.has(`${employeeId}|${day}`),
        tours: (toursRes.data ?? []).map((t) => ({
          id: t.id as string,
          number: t.tour_number as string,
          driverId: (t.assigned_employee_id as string | null) ?? null,
        })),
        // Подпись своего депо — как у сервера: название локации головной, иначе имя компании.
        ownLabel: (head.location_name ?? "").trim() || head.name,
        place: depotRes.data ? { id: depotRes.data.id as string, label: depotRes.data.name as string } : null,
      });
      // Разнородные строки — раздельно по видам: в общей пачке PostgREST подставил бы NULL
      // там, где у строки нет ключа (AGENTS.md, «тихие отказы»).
      for (const [shape, rows] of Object.entries(byShape)) {
        if (!rows.length) continue;
        const { error } = await supabase.from("courier_day_entries").insert(rows);
        if (error) throw new Error(`courier days (${shape}) failed: ${error.message}`);
      }
      console.log("Tourenplanung: Kuriertage —", Object.entries(byShape).map(([k, v]) => `${k} ${v.length}`).join(", "));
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
