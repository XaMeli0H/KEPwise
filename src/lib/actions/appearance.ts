// src/lib/actions/appearance.ts — выбор оформления (244, спек
// 2026-10-10-liquid-glass-ios-design, Р1–Р2). Правила и смысл значений —
// src/lib/appearance/look.ts.
//
// Профиль — источник правды, кука `kw-look` — кэш первой отрисовки. Куку ставит
// только сервер (Set-Cookie): кука из document.cookie в Safari живёт 7 дней (ITP),
// и выбор молча терялся бы раз в неделю.
"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { isDemoEmail } from "@/lib/demo/constants";
import {
  LEGACY_STYLE_COOKIE,
  LEGACY_THEME_COOKIE,
  LOOK_COOKIE,
  LOOK_COOKIE_MAX_AGE,
  formatLook,
  lookFromLegacyCookies,
  lookFromProfile,
  parseLook,
  profileValues,
  type Look,
} from "@/lib/appearance/look";

async function writeLookCookie(look: Look) {
  const store = await cookies();
  store.set(LOOK_COOKIE, formatLook(look), { path: "/", maxAge: LOOK_COOKIE_MAX_AGE, sameSite: "lax" });
  // Старые куки после переноса не нужны: иначе их пришлось бы держать в
  // таблице кук /datenschutz и читать вечно.
  store.delete(LEGACY_THEME_COOKIE);
  store.delete(LEGACY_STYLE_COOKIE);
}

/**
 * Запись в профиль. Запрос — в самих действиях (`.from("profiles")` виден карте
 * qa:map), здесь только проверка результата: ноль строк без ошибки — RLS отказала
 * молча; без профиля выбор не переживёт другое устройство и истёкшую куку.
 */
function assertSaved(res: { data: { id: string }[] | null; error: unknown }) {
  if (res.error || !res.data?.length) throw new ActionError("error");
}

/** Выбор в Настройках: «Авто / Светлая / Тёмная» и «Тёмно-синий / Чёрный». */
export async function setAppearance(raw: string) {
  const look = parseLook(raw);
  if (!look) throw new ActionError("error");
  const session = await getSessionContext();
  if (!session) throw new ActionError("Unauthorized");
  // Режим «только чтение» по подписке оформлению не мешает: это личная настройка.
  // Демо-посетитель (212) — один аккаунт на всех: в его профиль не пишем, иначе
  // выбор одного посетителя сверка разнесла бы всем. Только кука этого браузера.
  if (!isDemoEmail(session.email)) {
    const supabase = await createClient();
    assertSaved(await supabase.from("profiles").update(profileValues(look)).eq("id", session.userId).select("id"));
  }
  await writeLookCookie(look);
  revalidatePath("/", "layout");
}

/** Кука догоняет профиль: выбрали на другом устройстве, кука истекла, новый человек. */
export async function syncAppearanceCookie() {
  const session = await getSessionContext();
  // Демо-посетитель — общий профиль; его кука — только выбор этого браузера.
  if (!session?.profile || isDemoEmail(session.email)) return;
  await writeLookCookie(lookFromProfile(session.profile.theme, session.profile.ui_style));
}

/**
 * Разовый перенос старых кук этого устройства (до 10.10) в профиль и `kw-look`.
 * Старые куки ставились только явным выбором человека — его и сохраняем.
 */
export async function adoptLegacyAppearance() {
  const session = await getSessionContext();
  if (!session) return;
  const store = await cookies();
  if (parseLook(store.get(LOOK_COOKIE)?.value)) return;
  const look = lookFromLegacyCookies(store.get(LEGACY_THEME_COOKIE)?.value, store.get(LEGACY_STYLE_COOKIE)?.value);
  if (!look) return;
  // Профиль получает вид этого устройства. Если раньше на разных устройствах
  // был выбран разный вид, побеждает последний перенос, и остальные устройства
  // следом перейдут на него (syncStep) — вид у человека теперь один на все
  // устройства; так и было сказано в «Что нового» (whatsNew5, давний релиз). Не записалось — кука
  // всё равно переносится, а на следующей отрисовке кука догонит профиль.
  if (!isDemoEmail(session.email)) {
    try {
      const supabase = await createClient();
      assertSaved(await supabase.from("profiles").update(profileValues(look)).eq("id", session.userId).select("id"));
    } catch {
      /* см. выше */
    }
  }
  await writeLookCookie(look);
}
