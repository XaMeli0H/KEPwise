/**
 * scripts/seed-heavy.ts — добавляет объём поверх пилотного сида.
 *
 * Зачем: обычный сид — 16 сотрудников и восемь машин. На таких данных не
 * проявляется ничего из того, что ломается на объёме: длинные списки, поиск,
 * выгрузки, пагинация импорта (по 500 строк), время отрисовки карточек.
 * Проверять это на игрушечных данных бессмысленно, а на клиентских — поздно.
 *
 * Запуск: npm run seed:heavy [-- --employees=300 --vehicles=120]
 * Повторный запуск ничего не портит: строки с уже занятыми кодами пропускаются.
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
const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

const arg = (name: string, fallback: number) => {
  const m = process.argv.find((a) => a.startsWith(`--${name}=`));
  return m ? Number(m.split("=")[1]) : fallback;
};
const EMPLOYEES = arg("employees", 300);
const VEHICLES = arg("vehicles", 120);
const CHUNK = 100;

const MAKES = ["Mercedes-Benz", "Volkswagen", "Ford", "Fiat", "Renault", "Iveco"];
const MODELS = ["Sprinter", "Crafter", "Transit", "Ducato", "Master", "Daily"];

async function main() {
  const { data: org } = await supabase.from("organizations").select("id").eq("name", "KEP Pilot").maybeSingle();
  if (!org) throw new Error("Сначала npm run seed — нужна организация KEP Pilot");
  const orgId = org.id as string;

  // Однородные строки одним пакетом: PostgREST строит ОДИН insert по
  // объединению ключей и подставляет NULL вместо умолчаний схемы, поэтому
  // разнородные строки в пакет смешивать нельзя (см. AGENTS.md).
  const employees = Array.from({ length: EMPLOYEES }, (_, i) => ({
    organization_id: orgId,
    full_name: `Volumen Fahrer ${String(i + 1).padStart(3, "0")}`,
    employee_code: `V${String(i + 1).padStart(3, "0")}`,
    job_role: "driver",
  }));
  const vehicles = Array.from({ length: VEHICLES }, (_, i) => ({
    organization_id: orgId,
    fleet_number: 900 + i,
    plate_number: `B-VL ${1000 + i}`,
    make: MAKES[i % MAKES.length],
    model: MODELS[i % MODELS.length],
    year: 2018 + (i % 8),
  }));

  // Две отдельные вставки, а не общий цикл: у таблиц разные наборы колонок, и
  // общий цикл сводит их типы в одно — сборка на этом падает.
  const addBatched = async (
    label: string,
    rows: unknown[],
    push: (batch: unknown[]) => PromiseLike<{ error: { message: string } | null }>,
  ) => {
    let added = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = rows.slice(i, i + CHUNK);
      const { error } = await push(batch);
      // Повторный прогон упирается в уникальные коды — это не ошибка.
      if (error && !/duplicate key|unique/i.test(error.message)) {
        throw new Error(`${label}: ${error.message}`);
      }
      if (!error) added += batch.length;
    }
    console.log(`${label}: добавлено ${added}`);
  };

  // Повторный прогон не должен плодить машины: у госномера нет уникального
  // ограничения, и без этой проверки второй запуск удваивал парк.
  const { count: alreadyHeavy } = await supabase
    .from("vehicles")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .like("plate_number", "B-VL%");
  if (alreadyHeavy && alreadyHeavy >= VEHICLES) {
    console.log(`vehicles: уже добавлены (${alreadyHeavy}), пропускаю`);
    vehicles.length = 0;
  }

  await addBatched("employees", employees, (batch) =>
    supabase.from("employees").insert(batch as typeof employees),
  );
  await addBatched("vehicles", vehicles, (batch) =>
    supabase.from("vehicles").insert(batch as typeof vehicles),
  );

  const { count: empTotal } = await supabase
    .from("employees").select("*", { count: "exact", head: true }).eq("organization_id", orgId);
  const { count: vehTotal } = await supabase
    .from("vehicles").select("*", { count: "exact", head: true }).eq("organization_id", orgId);
  console.log(`Всего в KEP Pilot: сотрудников ${empTotal}, машин ${vehTotal}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
