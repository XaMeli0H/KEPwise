/**
 * Seed pilot data for local development.
 * Usage: npx tsx scripts/seed-pilot.ts
 *
 * Requires SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL in .env.local
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "fs";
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
  { email: "admin@kepwise.local", password: "kepwise-demo", role: "admin", name: "Admin User", modules: {} },
  { email: "petru@kepwise.local", password: "kepwise-demo", role: "operations", name: "Petru Coordinator", modules: { fleet: true, scheduling: true, fuel: true } },
  { email: "ciprian@kepwise.local", password: "kepwise-demo", role: "fleet", name: "Ciprian Fleet", modules: { fleet: true, inspection: true } },
] as const;

const DRIVER_NAMES = [
  "Mihai Ionescu", "Ion Popescu", "Andrei Stan", "Vasile Marin",
  "George Radu", "Dan Enache", "Florin Matei", "Cristian Dobre",
  "Alexandru Neagu", "Bogdan Ilie", "Marian Toma", "Sorin Lupu",
  "Adrian Costea", "Razvan Pavel", "Victor Dumitru",
];

const MAKES = ["Mercedes", "Ford", "VW", "Fiat", "Renault"];
const MODELS = ["Sprinter", "Transit", "Crafter", "Ducato", "Master"];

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
      .insert({ name: "GLS Pilot", vehicle_limit: 60 })
      .select("id")
      .single();
    if (error) throw error;
    orgId = data.id;
    console.log("Created organization:", orgId);
  }

  for (const user of USERS) {
    const userId = await ensureUser(user.email, user.password, user.name);
    await supabase.from("profiles").upsert({
      id: userId,
      full_name: user.name,
      locale: "de",
    });

    const moduleAccess =
      user.role === "admin"
        ? {
            fleet: true, fuel: true, inspection: true, maintenance: true,
            claims: true, hr: true, scheduling: true, chat: true,
            reports: true, compliance: true,
          }
        : user.modules;

    await supabase.from("organization_members").upsert(
      {
        organization_id: orgId,
        user_id: userId,
        role: user.role,
        module_access: moduleAccess,
        is_active: true,
      },
      { onConflict: "organization_id,user_id" },
    );
    console.log("User ready:", user.email);
  }

  const { count: employeeCount } = await supabase
    .from("employees")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!employeeCount) {
    const employees = DRIVER_NAMES.map((name, i) => ({
      organization_id: orgId,
      full_name: name,
      employee_code: `D${String(i + 1).padStart(2, "0")}`,
      is_driver: true,
    }));
    await supabase.from("employees").insert(employees);
    console.log("Inserted", employees.length, "employees");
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
      const employee = employeeRows?.[i % (employeeRows?.length ?? 1)];
      return {
        organization_id: orgId,
        fleet_number: `B-${String(num).padStart(2, "0")}`,
        plate_number: `B-KEP ${1000 + num}`,
        vehicle_type: num % 7 === 0 ? "truck_small" : "van",
        make: MAKES[i % MAKES.length],
        model: MODELS[i % MODELS.length],
        year: 2019 + (i % 5),
        current_odometer: odometer,
        last_service_odometer: lastService,
        service_interval_km: 15000,
        status: i % 4 === 0 ? "active" : "at_base",
        avg_fuel_consumption: 9.5 + (i % 3) * 0.4,
        assigned_employee_id: employee?.id ?? null,
        gls_tour_number: `T${(i % 10) + 1}`,
        postal_code: `${10115 + (i % 20) * 111}`,
        geo_zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
        has_scanner: true,
        has_fire_extinguisher: i % 3 !== 0,
        has_cargo_net: true,
        has_blaue_mappe: i % 5 !== 0,
        warranty_expires_at:
          i % 6 === 0
            ? new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10)
            : null,
        warranty_dealer_name: i % 6 === 0 ? "Mercedes Berlin" : null,
      };
    });

    const { error } = await supabase.from("vehicles").insert(vehicles);
    if (error) throw error;
    console.log("Inserted 35 vehicles");
  }

  console.log("\nPilot seed complete.");
  console.log("Login: admin@kepwise.local / kepwise-demo");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
