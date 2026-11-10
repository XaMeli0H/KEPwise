// src/lib/demo/year/team.ts — люди демо-фирмы с входом и лицом.
//
// Зачем отдельно от засева сотрудников: чат, «Команда» и метки на карте показывают не
// карточку, а АККАУНТ, связанный с карточкой (`employees.user_id`), и фото из неё. Пока у
// демо был один безымянный посетитель, в чате писал только владелец-заглушка, а у всех
// вместо лиц стояли инициалы. Здесь шесть человек получают вход, права по своей работе
// и связь с карточкой; у кого есть портрет — фото в карточке.
//
// ЛИЦО, ИМЯ И ПОЛ — ОДНА ЗАПИСЬ (DEMO_FACES): на кадрах стора от 19.10 владелица стояла с
// мужским портретом, а трое разных людей в чате — с одним лицом, потому что фото раздавали
// по порядку списка, отдельно от имён.
//
// Одна и та же функция работает в ночном сбросе публичного демо (аккаунты без известного
// пароля) и в сборке фирмы для съёмки (аккаунты с паролем): как завести пользователя,
// решает вызывающий (`userIdFor`).
import type { SupabaseClient } from "@supabase/supabase-js";
import { WHATS_NEW_VERSION } from "@/lib/whats-new";
import { DEMO_OWNER_NAME } from "../constants";
import { must, type DemoAssetLoader } from "./context";

export interface DemoTeamAccount {
  /** Ключ почты: `katharina` → katharina.demo@… у публичного демо, katharina.showcase@… у съёмки. */
  key: string;
  /** Имя — ровно как у сотрудника в составе: по нему аккаунт связывается с карточкой. */
  name: string;
  /** Права на модули, как в «Команда и права». */
  modules: Record<string, "view" | "edit">;
}

// Те же люди, что в «Сотрудниках»: экран прав читается как расстановка людей по областям
// (это обещает секция безопасности лендинга), а чат — как разговор коллег.
export const DEMO_TEAM: DemoTeamAccount[] = [
  {
    key: "katharina",
    name: "Katharina Beck",
    modules: { scheduling: "edit", hr: "view", claims: "edit", incidents: "edit", kepgeo: "view", fleet: "view", chat: "edit" },
  },
  {
    key: "stefan",
    name: "Stefan Richter",
    modules: { fleet: "edit", maintenance: "edit", inspection: "edit", inventory: "edit", kepgeo: "view", chat: "edit" },
  },
  {
    key: "olena",
    name: "Olena Kravets",
    modules: { hr: "edit", fuel: "edit", insurance: "edit", compliance: "edit", worktime: "edit", marktzugang: "view", chat: "edit" },
  },
  { key: "mihai", name: "Mihai Ionescu", modules: { inspection: "edit", chat: "edit" } },
  { key: "elif", name: "Elif Şahin", modules: { inspection: "edit", chat: "edit" } },
  { key: "minh", name: "Minh Nguyen", modules: { inspection: "edit", chat: "edit" } },
];

/** Портрет человека: имя → ключ файла демо (m — мужской, w — женский). */
export const DEMO_FACES: Record<string, string> = {
  [DEMO_OWNER_NAME]: "faces/m1.webp",
  "Minh Nguyen": "faces/m2.webp",
  "Stefan Richter": "faces/m3.webp",
  "Mihai Ionescu": "faces/m4.webp",
  "Katharina Beck": "faces/w1.webp",
  "Elif Şahin": "faces/w2.webp",
  "Olena Kravets": "faces/w3.webp",
};

/** Женские имена состава — сторож сверяет: женский портрет только у женского имени. */
export const DEMO_WOMEN = new Set(["Katharina Beck", "Olena Kravets", "Elif Şahin"]);

export interface DemoTeamSummary {
  /** Сколько человек получили вход и связь с карточкой (без владельца). */
  accounts: number;
  photos: number;
  /** Сотрудники головной площадки без портрета (у них цветные инициалы). */
  withoutPhoto: string[];
}

export async function seedDemoTeam(
  admin: SupabaseClient,
  opts: {
    companyId: string;
    ownerUserId: string;
    /** id пользователя для аккаунта состава: завести, если нет. */
    userIdFor: (account: DemoTeamAccount) => Promise<string>;
    asset: DemoAssetLoader;
    now: Date;
  },
): Promise<DemoTeamSummary> {
  const { companyId, ownerUserId, userIdFor, asset, now } = opts;
  const nowIso = now.toISOString();
  const staff = (await must(
    admin.from("employees").select("id, organization_id, full_name").eq("organization_id", companyId).limit(500),
    "team staff",
  )) as { id: string; organization_id: string; full_name: string }[];
  const card = (name: string) => {
    const person = staff.find((e) => e.full_name === name);
    if (!person) throw new Error(`demo team: «${name}» нет среди сотрудников — имя в составе и в аккаунтах расходится`);
    return person;
  };

  // ── Владелец: карточка сотрудника связана с его аккаунтом ──
  await must(admin.from("employees").update({ user_id: ownerUserId }).eq("id", card(DEMO_OWNER_NAME).id), "team owner link");

  // ── Аккаунты ↔ карточки, права, профили ──
  const profiles: Record<string, unknown>[] = [];
  for (const acc of DEMO_TEAM) {
    const userId = await userIdFor(acc);
    await must(admin.from("employees").update({ user_id: userId }).eq("id", card(acc.name).id), `team link ${acc.name}`);
    await must(
      admin
        .from("organization_members")
        .upsert(
          { organization_id: companyId, user_id: userId, is_owner: false, module_access: acc.modules, is_active: true },
          { onConflict: "organization_id,user_id" },
        ),
      `team member ${acc.name}`,
    );
    profiles.push({ id: userId, full_name: acc.name, locale: "de", whats_new_seen: WHATS_NEW_VERSION, ai_consent_at: nowIso, ai_consent_revoked_at: null });
  }
  // Согласие на ИИ дано и у владельца: иначе вместо ассистента человек видит окно согласия.
  profiles.push({ id: ownerUserId, full_name: DEMO_OWNER_NAME, locale: "de", whats_new_seen: WHATS_NEW_VERSION, ai_consent_at: nowIso, ai_consent_revoked_at: null });
  await must(admin.from("profiles").upsert(profiles), "team profiles");

  // ── Лица ──
  let photos = 0;
  const withoutPhoto: string[] = [];
  for (const e of staff) {
    const key = DEMO_FACES[e.full_name];
    const image = key ? await asset(key) : null;
    if (!image) {
      withoutPhoto.push(e.full_name);
      continue;
    }
    // Имя файла — как у боевой загрузки (`photo-<метка>.webp`): по нему чат считает версию фото.
    const path = `${e.organization_id}/employees/${e.id}/photo-seed.webp`;
    const up = await admin.storage.from("documents").upload(path, image, { contentType: "image/webp", upsert: true });
    if (up.error) throw new Error(`demo team photo ${e.full_name}: ${up.error.message}`);
    await must(admin.from("employees").update({ photo_path: path }).eq("id", e.id), `team photo ${e.full_name}`);
    photos++;
  }

  return { accounts: DEMO_TEAM.length, photos, withoutPhoto };
}
