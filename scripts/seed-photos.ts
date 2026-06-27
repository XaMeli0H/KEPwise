// scripts/seed-photos.ts — демо-аватары сотрудников для пилота/презентации.
// Берёт бесплатные портреты randomuser.me, ужимает в WebP 400×400 и кладёт в
// приватный bucket `documents` (как боевая загрузка), проставляя employees.photo_path.
// Работает с той БД, на которую указывает .env.local (см. память про cloud-сидинг).
//
//   npx tsx scripts/seed-photos.ts
//
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

function loadEnv() {
  const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
  for (const line of raw.split("\n")) {
    const i = line.indexOf("=");
    if (i < 0 || line.trimStart().startsWith("#")) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const sb = createClient(url, key);

  const { data: org } = await sb.from("organizations").select("id").limit(1).single();
  if (!org) throw new Error("no organization");
  const { data: emps } = await sb
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", org.id)
    .is("archived_at", null)
    .order("full_name");
  if (!emps?.length) throw new Error("no employees");

  let done = 0;
  for (const [i, e] of emps.entries()) {
    const idx = (i + 11) % 100; // разнообразие портретов
    const portrait = `https://randomuser.me/api/portraits/men/${idx}.jpg`;
    try {
      const res = await fetch(portrait);
      if (!res.ok) {
        console.log("skip", e.full_name, res.status);
        continue;
      }
      const webp = await sharp(Buffer.from(await res.arrayBuffer()))
        .resize(400, 400, { fit: "cover" })
        .webp({ quality: 80 })
        .toBuffer();
      const path = `${org.id}/employees/${e.id}/photo-seed.webp`;
      const up = await sb.storage
        .from("documents")
        .upload(path, webp, { contentType: "image/webp", upsert: true });
      if (up.error) {
        console.log("upload fail", e.full_name, up.error.message);
        continue;
      }
      await sb.from("employees").update({ photo_path: path }).eq("id", e.id);
      done++;
      console.log("photo", e.full_name, `#${idx}`);
    } catch (err) {
      console.log("error", e.full_name, (err as Error).message);
    }
  }
  console.log(`\n✓ ${done}/${emps.length} аватаров загружено`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
