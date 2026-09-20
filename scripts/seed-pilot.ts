/**
 * Seed pilot data for local development.
 * Usage: npx tsx scripts/seed-pilot.ts
 *
 * Requires SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL in .env.local
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "fs";
import sharp from "sharp";
import { resolve } from "path";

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
  // Для eval-прогона ассистента (scripts/assistant-eval.ts): все модули, без 2FA.
  { email: "eval@kepwise.local", password: "kepwise-demo", isOwner: false, name: "Eval Bot", modules: { fleet: "edit", inspection: "edit", scheduling: "edit", fuel: "edit", claims: "edit", hr: "edit", maintenance: "edit", compliance: "edit" } },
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

async function main() {
  let orgId: string;
  const { data: existingOrg } = await supabase
    .from("organizations")
    .select("id")
    .eq("name", "GLS Pilot")
    .maybeSingle();

  if (existingOrg) {
    orgId = existingOrg.id;
    console.log("Organization exists:", orgId);
  } else {
    const { data, error } = await supabase
      .from("organizations")
      .insert({ name: "GLS Pilot", vehicle_limit: 60, carrier: "GLS", federal_state: "BE" })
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

  // Подписки (миграция 072): GLS Pilot — активная, Demo Nord — триал (проверить оба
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
        billable_vehicle_count: 60,
        current_period_start: now.toISOString(),
        current_period_end: plus(30),
      },
      { onConflict: "organization_id" },
    );
    const { error: e2 } = await supabase.from("subscriptions").upsert(
      { organization_id: nordId, status: "trialing", trial_ends_at: plus(30) },
      { onConflict: "organization_id" },
    );
    const subErr = e1 ?? e2;
    if (subErr) console.log("subscriptions skipped (migration 072 not applied?):", subErr.message);
    else console.log("Seeded subscriptions: GLS Pilot=active, Demo Nord=trialing");

    // Демо-история списаний для GLS Pilot (миграция 073).
    const { error: chErr } = await supabase.from("subscription_charges").insert([
      { organization_id: orgId, amount_cents: 122900, status: "paid", method: "manual", charged_at: plus(-60), note: "Mai" },
      { organization_id: orgId, amount_cents: 122900, status: "paid", method: "manual", charged_at: plus(-30), note: "Juni" },
    ]);
    if (chErr) console.log("charges skipped (migration 073 not applied?):", chErr.message);
    else console.log("Seeded 2 charges for GLS Pilot");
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
  }

  const userIdByEmail = new Map<string, string>();
  for (const user of USERS) {
    const userId = await ensureUser(user.email, user.password, user.name);
    userIdByEmail.set(user.email, userId);
    await supabase.from("profiles").upsert({
      id: userId,
      full_name: user.name,
      locale: "de",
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

  // ——— Депо (127): «Depot Süd» — вторая площадка GLS Pilot.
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
        hr_registered: true,
        hr_number: "HRB 12345",
        hr_court: "Amtsgericht Dortmund",
        street: "Musterstraße 12",
        postal_code: "44135",
        city: "Dortmund",
        homepage: "www.beispiel-kurier.de",
        branches: [],
        clients: ["GLS Germany", "DPD Deutschland"],
        contact_name: "Mustermann, Max",
        contact_function: "Geschäftsführer",
        contact_phone: "+49 175 000 00 00",
        contact_email: "info@beispiel-kurier.de",
        bnetza_status: "provisional",
        bnetza_applied_on: iso(daysAgo(200)),
        bnetza_stammnummer: "812345",
        bnetza_provisional_until: "2027-03-31",
      },
      { onConflict: "organization_id" },
    );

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
        .insert({ organization_id: orgId, name: "Flink Kurier UG", address: "Hansastr. 8, 44137 Dortmund" });
      if (subError) throw subError;
    }

    // Документы листа заказчика «Dokument / Unterlagen — Unternehmer» (GLS/DPD,
    // 137): 22 записи из 32 позиций, по одной на тип — чтобы на странице были
    // видны все состояния разом: действует, истекает, истекла, отсутствует,
    // «Nicht zutreffend» (Beteiligungen, Gefahrgut), лицензия GüKG со сроком,
    // введённым вручную (парк ≤3,5 т, поэтому позиция «не требуется», но запись
    // видна), bnetza/bnetza_kontrolle обязательны, т.к. заявление в
    // Bundesnetzagentur уже подано (bnetza_status provisional выше).
    // Проверка по наличию любой записи организации — повторный прогон seed
    // не плодит дубликаты (по образцу subId выше).
    const { data: existingDocs } = await supabase
      .from("ma_documents")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!existingDocs?.length) {
      // label указан явно у каждой строки — PostgREST строит колонки инсерта
      // по объединению ключей всей пачки: если бы label отсутствовал у части
      // строк, туда ушёл бы явный NULL (а не DB-default ''), что валит весь
      // batch-insert из-за not null constraint.
      // Лист заказчика (137): около двух третей позиций закрыто, две истекают в
      // ближайшие 30 дней, одна истекла, две «не применимо». label — явно у
      // каждой строки: PostgREST строит колонки пачки по объединению ключей.
      const row = (doc_type: string, days: number, over: Record<string, unknown> = {}) => ({
        organization_id: orgId, doc_type, state: "provided", label: "", issued_on: iso(daysAgo(days)), valid_until: null, note: "", ...over,
      });
      const { error: docsError } = await supabase.from("ma_documents").insert([
        row("briefbogen", 400),
        row("sanktionsliste", 20),
        row("internetcheck", 350), // истекает через ~15 дней
        row("mitarbeiter_fahrzeuge", 10, { note: "22 Fahrer, 35 Fahrzeuge" }),
        row("beteiligungen", 10, { state: "not_applicable", note: "gibts nicht" }),
        row("gewerbeanmeldung", 900),
        row("bonitaet", 400), // истекла
        row("bnetza", 200, { label: "Eingangsbestätigung BNetzA" }),
        row("bnetza_kontrolle", 30),
        row("guekg_erlaubnis", 700, { valid_until: iso(daysAgo(-500)) }),
        row("handelsregister", 100),
        row("gesellschafterliste", 900),
        row("bg_mitgliedschaft", 60),
        row("fuehrungszeugnis", 80),
        row("betriebshaftpflicht", 200, { valid_until: iso(daysAgo(-25)) }), // истекает через 25 дней
        row("verkehrshaftpflicht", 200, { valid_until: iso(daysAgo(-300)) }),
        row("kfz_haftpflicht", 200, { valid_until: iso(daysAgo(-300)) }),
        row("pq", 30, { label: "TÜV Rheinland", valid_until: iso(daysAgo(-335)) }),
        row("gefahrgut_beauftragter", 10, { state: "not_applicable", note: "kein Gefahrgut" }),
        row("finanzamt_unbedenklichkeit", 40),
        row("krankenkasse_unbedenklichkeit", 40),
        row("arbeitsschutz_koordinator", 10, { note: "M. Ionescu / A. Stan" }),
      ]);
      if (docsError) throw docsError;
      console.log("Seeded Marktzugang documents: 22 entries");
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

      // First three drivers: partial onboarding (5 of 13 items done).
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

      // One closed sick leave on the first employee.
      const { error: sickError } = await supabase.from("sick_leaves").insert({
        organization_id: orgId,
        employee_id: allEmployees[0].id,
        starts_on: plusDays(-10),
        ends_on: plusDays(-7),
        note: "",
      });
      if (sickError) throw sickError;

      console.log("Inserted personnel docs, onboarding and a sick leave");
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
        gls_tour_number: `T${(i % 10) + 1}`,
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

  // Телематика намеренно НЕ сидится: по умолчанию «Нет» — пробеги вручную,
  // подключение Reveal/Geotab настраивает админ в «Настройки → Телематика».

  // Scheduling: tours from distinct gls_tour_number, backfill vehicle tour_id, sample leaves.
  const { count: tourCount } = await supabase
    .from("tours")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!tourCount) {
    const { data: vehicleRows } = await supabase
      .from("vehicles")
      .select("id, gls_tour_number")
      .eq("organization_id", orgId);

    const tourNumbers = [
      ...new Set((vehicleRows ?? []).map((v) => v.gls_tour_number).filter(Boolean)),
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
        const tourId = v.gls_tour_number ? tourByNumber.get(v.gls_tour_number) : null;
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
      console.log("Tourenplanung: Stammfahrer für", stammCount, "Touren, 3 FLEX, 1 Krankmeldung, 4 Planzeilen");
    }
  }

  // ── Маршрут водителя и километры вне тура (159) ───────────────────────────
  //
  // Вторая половина чисел правила K: норма тура знает круг депо→район→депо, а чем
  // человек до района добирается — нет. `via_depot` — утром в депо за машиной,
  // `direct_home` — машина ночует у водителя, и километров вне тура у него заметно
  // больше. Без этих полей ожидание не считается ни по одному дню, а вкладка «Тип
  // маршрута» в аналитике показывает один столбик «Не задано».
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
      .not("route_type", "is", null);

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
        // Каждый третий возит машину домой: у него поправка больше (дорога до
        // района из дома), у остальных — скромная (заезд в депо и на заправку).
        const directHome = i % 3 === 2;
        const { error: routeErr } = await supabase
          .from("employees")
          .update({
            route_type: directHome ? "direct_home" : "via_depot",
            extra_km: i === 1 ? 0 : directHome ? 34 + (i % 3) * 8 : 8 + (i % 4) * 4,
          })
          .eq("id", e.id);
        if (routeErr) throw routeErr;
      }
      if (filled.length) {
        console.log(
          "Route types for", filled.length, "drivers;",
          drivers.length - filled.length, "left empty on purpose (+ IMP01)",
        );
      }
    }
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
    const { data: planItems } = await supabase.from("service_plan_items").insert(planRows).select("id, model_key, title_key, year_from, year_to");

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
      mine.forEach((v, i) => {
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
  const { count: wsItemCount } = await supabase
    .from("workshop_items")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!wsItemCount) {
    const { data: adminUser } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .maybeSingle();
    const recordedBy = adminUser?.user_id as string;
    const { data: someVehicles } = await supabase
      .from("vehicles")
      .select("id, make, model")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .limit(40);
    const sprinter = { make: "MERCEDES-BENZ", model: "Sprinter" };
    const transit = { make: "FORD", model: "Transit" };
    const crafter = { make: "VOLKSWAGEN", model: "Crafter" };
    const ducato = { make: "FIAT", model: "Ducato" };
    const master = { make: "RENAULT", model: "Master" };
    const masterE = { make: "RENAULT", model: "Master E-Tech" };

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
    // В таблицу — только колонки БД (stock/used/price нужны лишь для движений).
    const wsItems = CATALOG.map((c) => ({
      name: c.name,
      category: c.category,
      unit: c.unit,
      min_quantity: c.min_quantity,
      compatible_models: c.compatible_models,
      part_number: c.part_number,
    }));
    const { data: insertedItems, error: wsItemsError } = await supabase
      .from("workshop_items")
      .insert(wsItems.map((it) => ({ ...it, organization_id: orgId })))
      .select("id, name");
    if (wsItemsError) throw wsItemsError;

    const idByName = new Map((insertedItems ?? []).map((r) => [r.name, r.id]));
    const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const vid = (i: number) => someVehicles?.[i]?.id ?? null;
    const movements = CATALOG.flatMap((c, idx) => {
      const rows: {
        item: string; kind: "in" | "out"; quantity: number;
        unit_price?: number; vehicle?: string | null; occurred_on: string; note?: string;
      }[] = [
        { item: c.name, kind: "in", quantity: c.stock + c.used, unit_price: c.price, occurred_on: daysAgo(60 + (idx % 6) * 11) },
      ];
      if (c.used > 0) {
        rows.push({ item: c.name, kind: "out", quantity: c.used, vehicle: vid(idx % 12), occurred_on: daysAgo(2 + (idx % 21)) });
      }
      return rows;
    });
    const { error: wsMovesError } = await supabase.from("workshop_movements").insert(
      movements.map((m) => ({
        organization_id: orgId,
        item_id: idByName.get(m.item),
        kind: m.kind,
        quantity: m.quantity,
        unit_price: m.unit_price ?? null,
        vehicle_id: m.vehicle ?? null,
        occurred_on: m.occurred_on,
        note: m.note ?? "",
        recorded_by: recordedBy,
      })),
    );
    if (wsMovesError) throw wsMovesError;

    // Оборудование: подъёмник (UVV скоро), компрессор (UVV просрочена),
    // балансировочный станок (без проверок, на гарантии).
    const { data: insertedEq, error: wsEqError } = await supabase
      .from("workshop_equipment")
      .insert([
        {
          organization_id: orgId,
          name: "Hebebühne Consul H300",
          description: "2-Säulen-Hebebühne, 3t",
          purchased_on: daysAgo(700),
          purchase_cost: 6400,
          supplier: "Consul",
          serial_number: "CH300-4471",
          uvv_interval_months: 12,
        },
        {
          organization_id: orgId,
          name: "Kompressor Atlas 90L",
          description: "Druckluft für Werkstatt und Reifen",
          purchased_on: daysAgo(1100),
          purchase_cost: 890,
          supplier: "Atlas",
          serial_number: "AT90-0192",
          uvv_interval_months: 24,
        },
        {
          organization_id: orgId,
          name: "Reifenmontiermaschine RM-500",
          description: "Montage/Demontage bis 24 Zoll",
          purchased_on: daysAgo(430),
          purchase_cost: 3250,
          supplier: "ATH-Heinl",
          serial_number: "RM500-2210",
          uvv_interval_months: 12,
        },
        {
          organization_id: orgId,
          name: "Werkstattwagen mit Werkzeug",
          description: "7 Schubladen, Grundausstattung",
          purchased_on: daysAgo(260),
          purchase_cost: 1180,
          supplier: "Hazet",
          serial_number: "HZ-7SD-118",
        },
        {
          organization_id: orgId,
          name: "Diagnosegerät OBD Pro",
          description: "Fehlerspeicher, Serviceintervall zurücksetzen",
          purchased_on: daysAgo(150),
          purchase_cost: 890,
          supplier: "Autel",
          serial_number: "AUT-OBD-4417",
          warranty_until: daysAgo(-210),
        },
        {
          organization_id: orgId,
          name: "Reifenwuchtmaschine RW-200",
          description: "Auswuchten bis 24 Zoll",
          purchased_on: daysAgo(90),
          purchase_cost: 2150,
          supplier: "ATH-Heinl",
          serial_number: "RW200-7731",
          warranty_until: daysAgo(-640), // ещё ~21 месяц гарантии
        },
      ])
      .select("id, name");
    if (wsEqError) throw wsEqError;
    const eqByName = new Map((insertedEq ?? []).map((r) => [r.name, r.id]));
    const { error: wsChecksError } = await supabase.from("workshop_equipment_checks").insert([
      {
        organization_id: orgId,
        equipment_id: eqByName.get("Hebebühne Consul H300"),
        checked_on: daysAgo(340), // следующая через ~25 дней → «скоро»
        result: "passed",
        recorded_by: recordedBy,
      },
      {
        organization_id: orgId,
        equipment_id: eqByName.get("Kompressor Atlas 90L"),
        checked_on: daysAgo(800), // 24 мес интервал → просрочена
        result: "passed",
        recorded_by: recordedBy,
      },
    ]);
    if (wsChecksError) throw wsChecksError;
    console.log("Inserted workshop stock, movements, equipment and checks");
  }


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

    // Записи топлива по машинам держателей — чтобы на карте была видна полоса
    // «факт против нормы». Два месяца на машину: базовый и текущий.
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
      // Две машины со СТАРОЙ историей — чтобы окно движка напоминаний (13 мес,
      // src/lib/fuel/window.ts) исполнялось сторожами, а не только у клиента через
      // год. Первая: заправки только за −14 и −13 месяцев (в окно не попадает ни
      // одна — на /fuel история видна, у колокольчика аномалии нет). Вторая:
      // −14 и текущий месяц (разрыв: в окне одна запись — baseline, без метрик;
      // без окна старый код считал л/100 по километрам за 14 месяцев).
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

  // ── Заправки из выписки: станции, договорные цены, строки (151) ──────────
  //
  // Зачем в сиде: без них «Заправки», карточка заправки и блок заправок в карточке
  // карты — пустые состояния, и обход маршрутов (`npm run qa:routes`) карточку
  // /fuel/transactions/[id] не отрисовывал вовсе — подставлять было нечего. Набор
  // маленький, но со всеми состояниями, которые ломают экраны: аннулированная строка,
  // строка без цены (AdBlue — цены на него нет) и строка без машины.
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

      const { data: stations, error: stationsErr } = await supabase
        .from("fuel_stations")
        .insert([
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
        ])
        .select("id, short_name");
      if (stationsErr) throw stationsErr;
      const stationId = (short: string) => (stations ?? []).find((s) => s.short_name === short)!.id as string;

      // Период — последние две недели: попадает и в половинку счёта, и в «месяц».
      const periodFrom = dayStr(-13);
      const periodTo = dayStr(0);
      // База для всех станций плюс исключение по одной — ровно тот случай, который
      // экран цен обещает («база» и строки-исключения).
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
  // Правилу K нужны СРАЗУ четыре вещи, и любой недостающей хватает, чтобы оно молчало —
  // молча, потому что «отклонений нет» и «считать нечем» на экране неразличимы:
  //   • норма тура и `extra_km` водителя — их ставят блоки выше;
  //   • дни, в которые ЭТОТ водитель вёл СВОЙ тур, а машина была закреплена за ним;
  //   • две точки одометра РОВНО на границах половины счёта: пропорцию правило не
  //     принимает (решение 52 — «оценочный» километраж это обвинение из воздуха), а
  //     месячный обход стоит концами месяцев и в границы половины не попадает никогда;
  //   • заправка своего продукта ВНУТРИ этого интервала — иначе километры по нему не
  //     считаются вовсе (`consumptionForPeriod` вернёт null).
  // Берём ПРЕДЫДУЩУЮ половину счёта: у текущей верхняя граница ещё в будущем, точки на
  // ней быть не может, и K на текущей половине не срабатывает никогда.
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
    const [ty, tm, td] = berlinToday.split("-").map(Number);
    // Предыдущая половина счёта: у 16–31 это 1–15 того же месяца, у 1–15 — вторая
    // половина предыдущего. Верхняя граница ИСКЛЮЧАЮЩАЯ, как у периода в аудите.
    const prevMonthFirst = new Date(Date.UTC(ty, tm - 2, 1));
    const prev = td > 15
      ? { from: `${ty}-${pad(tm)}-01`, toExcl: `${ty}-${pad(tm)}-16` }
      : {
          from: `${prevMonthFirst.getUTCFullYear()}-${pad(prevMonthFirst.getUTCMonth() + 1)}-16`,
          toExcl: `${ty}-${pad(tm)}-01`,
        };
    const fromAt = toUtcIso(`${prev.from}T00:00`);
    const toAt = toUtcIso(`${prev.toExcl}T00:00`);

    // Идемпотентность: точка ровно на нижней границе половины — след этого блока.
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

      // Дизель: `actualKm` берёт основной продукт машины, а заправку в интервал мы
      // положим дизельную.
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
        // Рабочие дни половины (пн–пт, как `planDays` при неделе mon_fri). Праздники
        // земли НЕ вычитаем: `expectedKm` вычтет их сам, ожидание станет меньше —
        // ошибка в безопасную сторону, находка от неё только увереннее.
        let workDays = 0;
        for (let d = prev.from; d < prev.toExcl; d = plusDaysIso(d, 1)) {
          const [yy, mm, dd] = d.split("-").map(Number);
          const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
          if (dow >= 1 && dow <= 5) workDays++;
        }
        // Факт на 40 % выше ожидания: допуск по умолчанию 15 %, и находка должна
        // пережить и праздник внутри половины, и правку допуска руками.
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
          // Цепочку ЭТОЙ машины переписываем целиком. Точки месячного обхода стоят
          // концами месяцев; «подвинуть» их к границам половины значило бы выдумать
          // показания между ними, а лишняя точка внутри половины сделала бы
          // километраж оценочным. Машина одна и она — образец находки.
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
              // половины, как это и выглядит в выписке живой фирмы.
              const windowDays = Math.max(2, Math.round((Date.parse(toAt) - Date.parse(fromAt)) / 86400000));
              const fills = Math.max(1, Math.min(5, Math.ceil(needLiters / 70)));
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

    const { count: repairCount } = await supabase
      .from("repairs")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId);

    if (anyVehicle && recordedBy && !repairCount) {
      const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
      const { error: repErr } = await supabase.from("repairs").insert({
        organization_id: orgId,
        vehicle_id: anyVehicle.id,
        occurred_on: day(-12),
        severity: "minor",
        description: "Замена передних колодок",
        is_external: true,
        service_name: "Autohaus Berlin Mitte",
        status: "done",
        labor_cost: 180,
        invoice_number: "RB-2026-0412",
        recorded_by: recordedBy,
      });
      if (repErr) console.log("repair skipped:", repErr.message);
      else console.log("Inserted 1 repair");

      const { error: compErr } = await supabase.from("complaints").insert({
        organization_id: orgId,
        parcel_number: "GLS-4711-0099",
        occurred_on: day(-5),
        type: "damage",
        description: "Повреждение упаковки при доставке",
        value: 45,
        recorded_by: recordedBy,
      });
      if (compErr) console.log("complaint skipped:", compErr.message);
      else console.log("Inserted 1 complaint");

      const { error: inspErr } = await supabase.from("vehicle_inspections").insert({
        organization_id: orgId,
        vehicle_id: anyVehicle.id,
        inspected_on: day(-3),
        notes: "Abfahrtkontrolle: замечаний нет",
      });
      if (inspErr) console.log("inspection skipped:", inspErr.message);
      else console.log("Inserted 1 vehicle inspection");
    }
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

  console.log("\nPilot seed complete.");
  console.log("Login: admin@kepwise.local / kepwise-demo");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
