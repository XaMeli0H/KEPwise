import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Обработка перехода по ссылке из письма (приглашение / сброс): обмениваем токен на сессию,
// затем редиректим (обычно на /auth/set-password, чтобы задать пароль).
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const next = searchParams.get("next") ?? "/fleet";

  const supabase = await createClient();
  let ok = false;
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type: type as "invite" | "recovery" | "email" | "signup",
      token_hash: tokenHash,
    });
    ok = !error;
  }

  return NextResponse.redirect(`${origin}${ok ? next : "/login?error=link"}`);
}
