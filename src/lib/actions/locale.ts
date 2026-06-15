// src/lib/actions/locale.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { LOCALES, type Locale } from "@/lib/i18n/messages";

export async function setLocale(locale: Locale) {
  const session = await getSessionContext();
  if (!session) throw new Error("Unauthorized");
  if (!(LOCALES as string[]).includes(locale)) {
    throw new Error("Unsupported locale");
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ locale })
    .eq("id", session.userId);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}
