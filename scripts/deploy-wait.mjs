// scripts/deploy-wait.mjs — дождаться production-деплоя коммита и не гадать, если он не идёт.
//
// Запуск: npm run deploy:wait            (коммит — origin/main)
//         npm run deploy:wait -- <sha>   (конкретный коммит)
// Переменные: WAIT_MIN (сколько ждать, по умолчанию 25), STALL_MIN (после скольких минут
// `pending` смотреть страницы статуса, по умолчанию 10).
//
// Зачем. 12.10.2026 релиз v0.72.0 запушили в 15:05, а деплой не появлялся: два часа ушло на
// поиски причины в проекте, тарифе и очередях Vercel. Причина лежала на страницах статуса с
// 15:35 — сбой у GitHub, из-за которого Vercel не запускал сборки GitHub-проектов. Поэтому
// правило: деплой не стартовал за 10 минут — сначала страницы статуса, потом всё остальное.
//
// Что делает: опрашивает статус коммита на GitHub раз в 30 секунд. `success` — печатает адрес
// деплоя и выходит с 0. `failure` / `error` — адрес и код 1. Висит `pending` дольше STALL_MIN —
// один раз читает ленты инцидентов Vercel и GitHub за последние сутки и печатает незакрытые
// (и закрытые за последние 3 часа), затем ждёт дальше до WAIT_MIN и выходит с кодом 2.
//
// Чего НЕ делает: не пушит, не перезапускает деплой и не трогает Vercel. Доступа к Vercel у
// агента нет; при сбое на стороне GitHub обход — кнопка «Redeploy» в Vercel у последнего
// production-деплоя (собирает без участия GitHub). Пустой коммит-«перезапуск» во время сбоя
// бесполезен, а после него лишний: Vercel собирает только самый свежий коммит ветки, более
// ранние из очереди пропускает (так `9711b1a7` не получил своего деплоя вовсе).
import { execFileSync } from "node:child_process";

const REPO = "XaMeli0H/KEPwise";
const WAIT_MIN = Number(process.env.WAIT_MIN ?? 25);
const STALL_MIN = Number(process.env.STALL_MIN ?? 10);
const POLL_MS = 30_000;
const FEEDS = [
  { name: "Vercel", url: "https://www.vercel-status.com/history.atom", page: "https://www.vercel-status.com" },
  { name: "GitHub", url: "https://www.githubstatus.com/history.atom", page: "https://www.githubstatus.com" },
];

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unescape = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** Записи ленты Atom: заголовок, время последнего обновления, текст и «закрыт ли». */
export function parseIncidents(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const pick = (tag) => unescape(e.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "");
    const text = pick("content").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return {
      title: pick("title"),
      updated: pick("updated") || pick("published"),
      text,
      // Первая запись ленты — самая свежая: «Resolved» в её начале значит «закрыт».
      resolved: /^\S+ \d+ ?, \d\d:\d\d UTC Resolved\b/.test(text),
    };
  });
}

/** Что стоит показать: незакрытое за сутки и закрытое за последние `recentH` часов. */
export function relevantIncidents(incidents, now, recentH = 3) {
  return incidents.filter((i) => {
    const age = (now - Date.parse(i.updated)) / 3_600_000;
    if (!Number.isFinite(age) || age < 0) return false;
    return i.resolved ? age <= recentH : age <= 24;
  });
}

async function reportIncidents() {
  console.log("\nДеплой не стартовал — смотрю страницы статуса:");
  let found = 0;
  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = relevantIncidents(parseIncidents(await res.text()), Date.now());
      if (list.length === 0) {
        console.log(`  ${feed.name}: инцидентов нет (${feed.page})`);
        continue;
      }
      for (const i of list) {
        found += 1;
        console.log(`  ${feed.name}: ${i.resolved ? "закрыт" : "ИДЁТ"} — ${i.title} (обновлён ${i.updated.slice(0, 16)}Z)`);
        console.log(`    ${i.text.slice(0, 260)}`);
      }
    } catch (e) {
      console.log(`  ${feed.name}: ленту прочитать не удалось (${e.message}) — открой ${feed.page}`);
    }
  }
  console.log(
    found > 0
      ? "\nСбой на стороне провайдера: в проекте причину не искать. Обход — «Redeploy» в Vercel у последнего production-деплоя.\nПустой коммит не пушить: пока сбой идёт, он тоже не соберётся."
      : "\nИнцидентов не видно. Проверь в Vercel → Deployments, есть ли строка этого коммита (Queued / Canceled / Blocked).",
  );
}

async function main() {
  const arg = process.argv[2];
  if (!arg) sh("git", ["fetch", "origin", "--quiet"]);
  const sha = sh("git", ["rev-parse", arg ?? "origin/main"]);
  console.log(`Жду деплой ${sha.slice(0, 8)} (до ${WAIT_MIN} мин, страницы статуса — через ${STALL_MIN} мин)`);
  const started = Date.now();
  let reported = false;
  for (;;) {
    let state = "pending";
    let url = "";
    try {
      const out = JSON.parse(
        sh("gh", ["api", `repos/${REPO}/commits/${sha}/status`, "--jq", "{state, url: (.statuses[0].target_url // \"\")}"]),
      );
      state = out.state;
      url = out.url;
    } catch (e) {
      console.log(`  статус не прочитался: ${String(e.message).split("\n")[0]}`);
    }
    const min = (Date.now() - started) / 60_000;
    if (state === "success") {
      console.log(`✓ Деплой прошёл за ${min.toFixed(1)} мин: ${url}`);
      return 0;
    }
    if (state === "failure" || state === "error") {
      console.log(`✗ Деплой упал (${state}): ${url}`);
      return 1;
    }
    if (!reported && min >= STALL_MIN) {
      reported = true;
      await reportIncidents();
    }
    if (min >= WAIT_MIN) {
      console.log(`\n… ${WAIT_MIN} мин прошло, деплоя нет. Коммит в main, код цел — выйдет, когда сборка стартует.`);
      return 2;
    }
    await sleep(POLL_MS);
  }
}

// Импорт из теста не должен запускать ожидание.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code));
}
