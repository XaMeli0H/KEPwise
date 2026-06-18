// src/lib/actions/theme.ts
"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";

const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

export async function setTheme(theme: Theme) {
  if (!(THEMES as readonly string[]).includes(theme)) {
    throw new Error("Unsupported theme");
  }
  const session = await getSessionContext();
  if (!session) throw new Error("Unauthorized");

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ theme })
    .eq("id", session.userId);
  if (error) throw new Error(error.message);

  // Cookie lets the root layout render the correct theme on first paint (no flash),
  // without a DB read at the root. Profile remains the durable, cross-device record.
  const store = await cookies();
  store.set("kepwise-theme", theme, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });

  revalidatePath("/", "layout");
}
