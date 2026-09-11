// src/lib/actions/locale.ts
"use server";

import { cookies } from "next/headers";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { LOCALES, type Locale } from "@/lib/i18n/messages";

export async function setLocale(locale: Locale) {
  const session = await getSessionContext();
  if (!session) throw new ActionError("Unauthorized");
  if (!(LOCALES as string[]).includes(locale)) {
    throw new Error("Unsupported locale");
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ locale })
    .eq("id", session.userId);
  if (error) throw new Error(error.message);

  // Mark this as an explicit choice (wins over the browser default on this device).
  const store = await cookies();
  store.set("kepwise-locale", locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });

  revalidatePath("/", "layout");
}
