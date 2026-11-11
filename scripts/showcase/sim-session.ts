// scripts/showcase/sim-session.ts — вход в приложение KEPwise в симуляторе без формы и капчи.
//
// Оболочка (`mobile/`) грузит один адрес из своего capacitor.config.json. Для проверки в
// симуляторе этот адрес в СОБРАННОМ бандле меняют на http://localhost:4600/s/<ключ>: помощник
// ставит куку сессии и ведёт на локальный сайт. Куки не привязаны к порту, поэтому WKWebView
// приходит на сайт уже вошедшим. У каждого симулятора свой ключ — несколько устройств
// проверяются одновременно и не мешают друг другу.
//
//   GET /set/<ключ>?next=/fleet&as=stefan   — куда вести и кем входить (as: owner | ключ из DEMO_TEAM)
//   GET /s/<ключ>                            — сюда смотрит приложение: кука + переход
//
// Только локальный стек (sessionCookies это проверяет) и только своя машина: слушает
// 127.0.0.1, чужой Host отклоняет, ведёт только на путь своего сайта. Запуск:
//   SIM_APP_URL=http://localhost:3100 npx tsx scripts/showcase/sim-session.ts

import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { sessionCookies } from "./session";
import { SHOWCASE_ACCOUNTS, SHOWCASE_COMPANY, SHOWCASE_OWNER } from "./cast";

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
}

const APP = process.env.SIM_APP_URL ?? "http://localhost:3100";
const PORT = Number(process.env.SIM_SESSION_PORT ?? 4600);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY as string;
const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

interface Plan {
  next: string;
  as: string;
  locale: string;
}
const plans = new Map<string, Plan>();
const planOf = (k: string): Plan => plans.get(k) ?? { next: "/fleet", as: "owner", locale: "de" };

function emailOf(as: string): string {
  if (as === "owner") return SHOWCASE_OWNER.email;
  const hit = SHOWCASE_ACCOUNTS.find((a) => a.email.startsWith(`${as}.`));
  if (!hit) throw new Error(`нет аккаунта «${as}»: owner | ${SHOWCASE_ACCOUNTS.map((a) => a.email.split(".")[0]).join(" | ")}`);
  return hit.email;
}

let firm: string | null = null;
async function firmId(): Promise<string> {
  if (firm) return firm;
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const owner = users.users.find((u) => u.email === SHOWCASE_OWNER.email);
  const { data: heads } = await admin.from("organizations").select("id").eq("name", SHOWCASE_COMPANY).is("parent_id", null).eq("is_demo", false);
  const { data: mine } = await admin
    .from("organization_members")
    .select("organization_id")
    .in("organization_id", (heads ?? []).map((h) => h.id as string))
    .eq("user_id", owner?.id ?? "")
    .eq("is_owner", true)
    .limit(1)
    .maybeSingle();
  if (!mine) throw new Error(`фирма «${SHOWCASE_COMPANY}» не найдена — npm run seed:showcase`);
  firm = mine.organization_id as string;
  return firm;
}

/** Адрес перехода — только путь своего сайта: «/fleet», но не «//чужой.сайт» и не «/\\чужой.сайт». */
const ownPath = (next: string) => /^\/(?![/\\])/.test(next);

createServer(async (req, res) => {
  try {
    // Помощник выдаёт сессию без пароля, поэтому отвечает только своей машине: слушает
    // 127.0.0.1 (ниже) и не принимает запрос с чужим Host — так страница в браузере не
    // достучится до него подменой DNS.
    if (!ALLOWED_HOSTS.has(req.headers.host ?? "")) {
      res.writeHead(403);
      res.end("localhost only");
      return;
    }
    const at = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const [, verb, k] = at.pathname.split("/");
    if (verb === "set" && k) {
      const plan = { ...planOf(k), ...Object.fromEntries(at.searchParams) } as Plan;
      emailOf(plan.as);
      if (!ownPath(plan.next)) throw new Error(`next — только путь сайта, не «${plan.next}»`);
      plans.set(k, plan);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ key: k, ...plan }));
      return;
    }
    if (verb === "s" && k) {
      const plan = planOf(k);
      const session = await sessionCookies({ supabaseUrl: url, serviceKey: key, email: emailOf(plan.as), appUrl: APP });
      const cookies = [
        ...session.map((c) => ({ name: c.name, value: c.value })),
        { name: "kepwise-locale", value: plan.locale },
        { name: "kepwise-active-org", value: await firmId() },
      ];
      // Сессия длинная — режется на части `.0`, `.1`…; у другого аккаунта частей может быть
      // меньше, и хвост прежней сессии испортил бы новую. Лишние части гасим.
      const base = session[0].name.replace(/\.\d+$/, "");
      const stale = [base, ...Array.from({ length: 6 }, (_, i) => `${base}.${i}`)].filter((n) => !cookies.some((c) => c.name === n));
      res.writeHead(302, {
        "set-cookie": [
          ...stale.map((n) => `${n}=; Path=/; Max-Age=0`),
          ...cookies.map((c) => `${c.name}=${c.value}; Path=/; Max-Age=86400; SameSite=Lax`),
        ],
        location: `${APP}${plan.next}`,
      });
      res.end();
      console.log(`${k}: ${plan.as} → ${plan.next} · UA: ${req.headers["user-agent"]}`);
      return;
    }
    res.writeHead(404);
    res.end("GET /set/<key>?next=&as= | GET /s/<key>");
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
    console.error(e);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`sim-session on 127.0.0.1:${PORT} → ${APP}`));
