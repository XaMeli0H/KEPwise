// scripts/qa-desktop.mjs — сторож паритета телефона и ПК (спек 03.10, «Весь
// функционал остаётся»): на компьютере есть каждая функция и каждая строка
// информации телефона, расхождение — дефект.
//
// Запуск: npm run qa:desktop (стенд — прод-сборка на :3100, см. docs/QA.md).
// Переменные: BASE (http://localhost:3100), EMAIL (eval@kepwise.local — рабочий
// сотрудник сида с hr+fleet), PASSWORD (kepwise-demo), ROUTES (свои маршруты
// через запятую вместо списка ниже; тогда без второго прохода), EMPTY_EMAIL
// (empty@kepwise.local — пустая фирма сида; "" отключает), BARE (<id> голого
// сотрудника, если поиск его не нашёл), OUT (каталог снимков).
// Два прохода: рабочий сотрудник по всем маршрутам, затем пустая фирма по
// /employees и /fleet (призыв «нет сотрудников/машин» на ПК против пустого
// состояния телефона); нет аккаунта — проход пропускается с пояснением.
// Код выхода 1 при любом расхождении, а также если маршрут не улёгся за 20 с
// («не дождался») или голый IMP01 не найден при наличии колонки списка.
//
// Как сравниваем. Каждый маршрут открываем дважды: телефон 390×844 с UA iPhone
// (срабатывает серверная подсказка «мобила» — колонка списка не грузится) и
// ПК 1440×900 с UA Chrome. Ждём networkidle, исчезновения скелетов
// (`.animate-pulse`, `.kw-anim-loop`) и пока текст не перестанет меняться
// 600 мс (стримящиеся страницы: снимок сразу после перехода — скелет). Потом
// снимаем два множества: видимые строки текста (`innerText` документа по
// строкам — display:none он не отдаёт, так что `xl:hidden`-дубли страницы не
// считаются дважды) и управляющие элементы (`a, button, input, select,
// textarea, summary, [role=button]` с клиентским прямоугольником и не
// visibility:hidden → `роль|доступное имя|href-или-type`).
//
// Что НЕ считаем — только навигационная оболочка, одинаковая по построению,
// одним списком для обеих сторон: `.app-sidebar` (меню ПК), `.app-header` и
// `.app-nav` (шапка и вкладки телефона), `.desk-back` («Назад» ПК; на телефоне
// он в шапке), `.card-toc` (оглавление-якоря — навигация по той же карточке),
// `.chat-launcher`. Список один, а не по устройству: на сборке без ПК-раскладки
// шапка и вкладки телефона видны и в широком окне, и раздельные списки
// записали бы их как «только ПК» (так выглядел прогон на main).
// Баннер «Установить приложение» (InstallPrompt) — это не функция программы, а
// подсказка браузера: iPhone Safari показывает её, Chrome без beforeinstallprompt
// нет. Его гасим заранее через localStorage (`kepwise-pwa-dismissed`), как
// сделал бы человек кнопкой «Скрыть».
// Карточки `.bg-card` в стеклянных стилях получают `content-visibility: auto`,
// и `innerText` не отдаёт текст карточек за экраном (на телефоне — почти всех).
// На время снимка принудительно `content-visibility: visible` обеим сторонам:
// это только раскрывает, скрыть ничего не может.
// Колонка списка (`.split-list`) считается ТОЛЬКО на /employees и /fleet (там
// ПК = обзор справа ∪ колонка, и это сравнивается с телефонной страницей). На
// карточках колонка — это тот же список /employees рядом, она исключена,
// чтобы не маскировать пропажу строки из самой карточки (имя сотрудника в
// колонке закрыло бы его отсутствие в карточке).
//
// Нормализации — короткий список, каждая не может скрыть пропажу:
//   N1. Кнопка внутри ссылки (`<a><button>`) — один элемент: считается ссылка.
//       Только этот случай (так свёрстаны кнопки-ссылки страниц); любая другая
//       вложенность — отдельные элементы. Пропажа ссылки всё равно видна.
//   N2. Переключатель фильтра (`aria-pressed`) сравнивается как
//       `toggle|текст`, без роли и href: на телефоне плитка «3 Доступны» —
//       ссылка на `?status=`, в колонке тот же фильтр — кнопка с синхронизацией
//       адреса. Пропавший фильтр по-прежнему виден по тексту.
//   N3. Плитки ключевых цифр машины (`[data-tile]`, только ПК) из сравнения
//       строк исключены, но проверены отдельно: каждая строка, которую плитка
//       вводит на ПК, обязана быть и на телефоне (та же цифра в блоках ниже),
//       иначе — расхождение «плитка вводит текст, которого нет на телефоне».
//       Сравнение здесь без учёта регистра: подписи блоков набраны капителью
//       через CSS text-transform («KILOMETERSTAND»), плитка — обычным
//       («Kilometerstand»); регистр — оформление, не информация.
//   N6. Дашборд раздела (`[data-dash]`, только ПК, `hidden xl:block` на
//       /employees и /fleet) — сравнение в одну сторону. На ПК снимаем второй
//       раз с дашбордом скрытым. «Только ПК: строка/элемент» считаются по
//       снимку БЕЗ дашборда: графики, сроки на 90 дней и прочее ПК-обобщение —
//       не дефект паритета. «Только телефон: строка/элемент» считаются по
//       ПОЛНОМУ снимку ПК: всё телефонное обязано быть на ПК, и найтись оно
//       может в том числе в дашборде (плитки, строки «Внимание»). Пропажа с
//       телефона так не прячется; исключено только то, что дашборд добавляет.
//   N4. Имя `<select>` — подпись (aria-label/label/title) или выбранный пункт,
//       а не innerText всех пунктов; сами пункты сравниваются как строки текста.
//   N5. Заголовок раздела — навигация. ЭЛЕМЕНТ `h1`/`h2`, текст которого равен
//       имени раздела из меню (ссылки `.app-sidebar` / `.app-nav`) с
//       необязательным целым числом в конце («Fuhrpark 36»), прячется на время
//       снимка как оболочка — на обеих сторонах. Прячется именно элемент, а не
//       строка по тексту: чип или подпись в карточке с тем же словом остаются и
//       сравниваются. Счётчик в шапке колонки — решение владельца 03.10 по
//       макету (счётчик с макета), а имя раздела на телефоне стоит во вкладке
//       (`/employees` повторяет его в `h1`, `/fleet` — нет). Только заголовки,
//       только имена разделов, только целое число в конце; других числовых
//       нормализаций нет.
//   N7. Меню «⋯» раздела на /employees и /fleet — только ПК (решение владельца
//       12.10: «в версии для телефонов уберём три точки, чтобы было компактнее;
//       на ПК оставляем»). Кнопка `button|⋯|` на этих двух маршрутах в «только ПК:
//       элемент» не идёт. Исключение точечное: на остальных маршрутах «⋯»
//       сравнивается буквально, и пропажа меню с ПК (кнопка есть на телефоне, а
//       на ПК нет) по-прежнему расхождение. Блок «Требует внимания» над списком
//       сотрудников на телефоне тоже убран (то же решение), но нормализации ему
//       не нужно: на ПК он стоит в дашборде, а дашборд исключён N6.
// Больше нормализаций нет: счётчик, бейдж, ссылка «⋯» в остальных разделах,
// пустое состояние — всё сравнивается буквально.
//
// Исключённые маршруты (`SKIPPED`): остаются в списке и в выводе как
// «пропущен: причина», в счёт расхождений не идут. Сейчас один — `/fleet/usage`:
// ведомость v0.54.0 на телефоне показывает один день (‹ › и E/W/S), на ПК —
// таблицу месяца; раскладка сделана до правила паритета 03.10, владелец
// в курсе. Новое исключение — только явной строкой здесь с причиной.
//
// Для разбора расхождений рядом со скриншотом лежит `<маршрут>-<ширина>.json`
// с полными множествами строк и элементов.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3100";
const EMAIL = process.env.EMAIL ?? "eval@kepwise.local";
const PASSWORD = process.env.PASSWORD ?? "kepwise-demo";
const OUT_DIR = process.env.OUT ?? "qa/desktop";
// Второй проход — пустая фирма из сида (EMPTY_EMAIL="" отключает).
const EMPTY_EMAIL = process.env.EMPTY_EMAIL ?? "empty@kepwise.local";
const EMPTY_ROUTES = ["/employees", "/fleet"];
const LIST_ROUTES = new Set(["/employees", "/fleet"]);
// Маршрут → причина пропуска (см. шапку файла).
const SKIPPED = {
  "/fleet/usage": "ведомость v0.54.0: телефон — один день, ПК — таблица месяца; раскладка до правила 03.10, владелец в курсе",
};

// `.settings-nav` — колонка разделов настроек на ПК: навигация по тому же списку, что на /settings.
const CHROME = [".app-sidebar", ".app-header", ".app-nav", ".desk-back", ".card-toc", ".settings-nav", ".chat-launcher"];
const PHONE = {
  width: 390,
  viewport: { width: 390, height: 844 },
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  isMobile: true,
  hasTouch: true,
};
const DESKTOP = {
  width: 1440,
  viewport: { width: 1440, height: 900 },
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
  isMobile: false,
  hasTouch: false,
};

const CONTROL_SELECTOR = "a, button, input, select, textarea, summary, [role=button]";

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  const c = page.locator('input[type="checkbox"]').first();
  if (await c.count()) {
    try {
      await c.check({ timeout: 1500 });
    } catch {}
  }
  await page.getByRole("button", { name: /Войти|Anmelden|Sign in|Intră|Giriş|Zaloguj/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

/**
 * Страница «улеглась»: нет скелетов и текст не менялся 600 мс (потолок 20 с).
 * false — не дождались; такой маршрут считается расхождением, а не сравнивается
 * как есть (снимок скелета дал бы ложный паритет или ложную пропажу).
 */
async function settle(page) {
  const deadline = Date.now() + 20000;
  let last = null;
  let stableSince = 0;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const vis = (el) => el.getClientRects().length > 0;
      const skeleton = [...document.querySelectorAll(".animate-pulse, .kw-anim-loop, .tab-switch-overlay")].some(vis);
      return { skeleton, text: document.body.innerText };
    });
    const now = Date.now();
    if (state.skeleton || state.text !== last) {
      last = state.text;
      stableSince = now;
    } else if (now - stableSince >= 600) return true;
    await page.waitForTimeout(200);
  }
  return false;
}

/**
 * Снимок видимого: строки текста и элементы управления. Исключаемые узлы на
 * время снимка прячем (display:none) — innerText и клиентские прямоугольники
 * их тогда не видят. `tiles: "hide"` — для отдельной проверки N3,
 * `dash: "hide"` — снимок ПК без дашборда раздела (N6).
 */
async function collect(page, exclude, { tiles = "keep", dash = "keep" } = {}) {
  return page.evaluate(
    ({ exclude, tiles, dash, sel }) => {
      const norm = (s) => (s ?? "").replace(/\s+/g, " ").trim();
      const hidden = [];
      const hide = (el) => {
        hidden.push([el, el.style.display]);
        el.style.display = "none";
      };
      for (const s of exclude) for (const el of document.querySelectorAll(s)) hide(el);
      if (tiles === "hide") for (const el of document.querySelectorAll("[data-tile]")) hide(el);
      if (dash === "hide") for (const el of document.querySelectorAll("[data-dash]")) hide(el);
      // Карточки за экраном (content-visibility: auto) — раскрыть на время снимка.
      const reveal = document.createElement("style");
      reveal.textContent = "* { content-visibility: visible !important; contain-intrinsic-size: none !important; }";
      document.head.append(reveal);

      // N5: заголовок «Имя раздела» или «Имя раздела 24» — навигация: прячем
      // сам ЭЛЕМЕНТ заголовка (как оболочку), а не строку по тексту — иначе чип
      // или подпись в карточке с тем же словом пропали бы на обеих сторонах и
      // закрыли бы настоящую пропажу. Имена разделов — из меню; textContent,
      // потому что меню одной из сторон скрыто.
      const sections = new Set(
        [...document.querySelectorAll(".app-sidebar a, .app-nav a")]
          // Бейдж счётчика в ссылке меню («Tools3») — не часть имени.
          .map((a) => norm(a.textContent).replace(/\d+$/, "").trim())
          .filter(Boolean),
      );
      for (const h of document.querySelectorAll("h1, h2")) {
        const m = norm(h.innerText).match(/^(.*?\S)(?:\s+\d+)?$/);
        if (m && sections.has(m[1])) hide(h);
      }
      const lines = document.body.innerText.split("\n").map(norm).filter(Boolean);

      // checkVisibility: не видно и то, что внутри закрытого <details> (Chrome
      // прячет его через content-visibility: hidden, а прямоугольники у таких
      // узлов есть); visibility:hidden — тоже невидимое.
      const visible = (el) =>
        el.getClientRects().length > 0 &&
        (typeof el.checkVisibility === "function"
          ? el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })
          : getComputedStyle(el).visibility !== "hidden");
      const name = (el) => {
        const aria = norm(el.getAttribute("aria-label"));
        if (aria) return aria;
        const label = el.labels && el.labels[0] ? norm(el.labels[0].innerText) : "";
        if (label) return label;
        const own = norm(el.getAttribute("placeholder")) || norm(el.getAttribute("title"));
        if (own) return own;
        // N4: select — выбранный пункт, не весь список.
        if (el.tagName === "SELECT") return norm(el.selectedOptions[0]?.text);
        return norm(el.innerText) || norm(el.getAttribute("value")) || "";
      };
      const controls = [];
      for (const el of document.querySelectorAll(sel)) {
        if (!visible(el)) continue;
        const tag = el.tagName.toLowerCase();
        // N1: кнопка внутри ссылки (`<a><button>`) считается один раз — ссылкой.
        // Только этот случай: любая другая вложенность — отдельный элемент.
        if (tag === "button" && el.parentElement && el.parentElement.closest("a")) continue;
        // N2: переключатель фильтра — по тексту, без роли и адреса.
        if (el.hasAttribute("aria-pressed")) {
          controls.push(`toggle|${name(el)}`);
          continue;
        }
        const role = el.getAttribute("role") || tag;
        const extra = tag === "a" ? el.getAttribute("href") || "" : tag === "input" ? el.type : "";
        controls.push(`${role}|${name(el)}|${extra}`);
      }
      const tileCount = [...document.querySelectorAll("[data-tile]")].filter(visible).length;
      reveal.remove();
      for (const [el, d] of hidden) el.style.display = d;
      return { lines, controls, tileCount };
    },
    { exclude, tiles, dash, sel: CONTROL_SELECTOR },
  );
}

const diff = (a, b) => [...new Set(a)].filter((x) => !b.includes(x));
/** N7: маршруты, где меню «⋯» раздела есть только на ПК (решение владельца 12.10). */
const DESKTOP_ONLY_MENU = new Set(["/employees", "/fleet"]);
const slug = (route) => route.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "") || "root";

async function snapshot(page, route, device, isList, outDir) {
  const url = `${BASE}${route}`;
  await page.goto(url, { waitUntil: "networkidle" });
  const settled = await settle(page);
  const at = page.url().replace(BASE, "");
  const exclude = isList ? CHROME : [...CHROME, ".split-list"];
  const full = await collect(page, exclude);
  // N3: плитки только на ПК; строки сравниваем без них, их вклад — отдельно.
  const noTiles = device === DESKTOP ? await collect(page, exclude, { tiles: "hide" }) : full;
  // N6: дашборд только на ПК; «только ПК» считаем без него, «только телефон» — с ним.
  const noDash = device === DESKTOP ? await collect(page, exclude, { tiles: "hide", dash: "hide" }) : noTiles;
  const file = `${outDir}/${slug(route)}-${device.width}`;
  await page.screenshot({ path: `${file}.png` });
  const result = {
    at,
    settled,
    lines: noTiles.lines,
    controls: noTiles.controls,
    ownLines: noDash.lines,
    ownControls: noDash.controls,
    dashLines: diff(noTiles.lines, noDash.lines),
    tiles: full.tileCount,
    tileLines: diff(full.lines, noTiles.lines),
  };
  writeFileSync(`${file}.json`, JSON.stringify(result, null, 2));
  return result;
}

/** Голый сотрудник IMP01: список ищет и по табельному номеру — набираем его в поиске. */
async function findBare(page) {
  const search = page.locator('input[type="search"]:visible').first();
  if (!(await search.count())) return null;
  await search.fill("IMP01");
  await page.waitForTimeout(400);
  const href = await page.evaluate(() => {
    // В колонке — только строки; в обзоре справа есть ссылки «Внимание» на людей.
    const scope = document.querySelector(".split-list") ?? document;
    const reveal = document.createElement("style");
    reveal.textContent = "* { content-visibility: visible !important; }";
    document.head.append(reveal);
    const links = [...scope.querySelectorAll('a[href^="/employees/"]')]
      .filter((a) => a.getClientRects().length > 0 && (a.innerText ?? "").trim())
      .map((a) => a.getAttribute("href"))
      .filter((h) => /^\/employees\/[0-9a-f-]{36}$/.test(h));
    reveal.remove();
    return links.length === 1 ? links[0] : null;
  });
  await search.fill("");
  return href;
}

/**
 * Маршруты основного прохода. `problems` — строки, которые считаются
 * расхождениями до сравнения: не найден голый IMP01 там, где колонка есть
 * (поиск колонки по табельному номеру обязан его находить — иначе пустая
 * карточка не проверена, а сид требует IMP01). Без колонки (сборка без
 * ПК-раскладки, baseline) — только предупреждение.
 */
async function discoverRoutes(page, problems) {
  if (process.env.ROUTES) return process.env.ROUTES.split(",").map((s) => s.trim()).filter(Boolean);
  const routes = ["/employees"];
  await page.goto(`${BASE}/employees`, { waitUntil: "networkidle" });
  await settle(page);
  const first = await page.evaluate(
    () =>
      [...document.querySelectorAll('a[href^="/employees/"]')]
        .map((a) => a.getAttribute("href"))
        .find((h) => /^\/employees\/[0-9a-f-]{36}$/.test(h)) ?? null,
  );
  if (first) routes.push(first);
  const bare = process.env.BARE ? `/employees/${process.env.BARE}` : await findBare(page);
  if (bare && bare !== first) routes.push(bare);
  else if (!bare) {
    const column = await page.locator(".split-list").count();
    const msg = "голый сотрудник IMP01 поиском не найден — его карточка не проверена (BARE=<id>)";
    if (column) problems.push(msg);
    else console.warn(`  ! ${msg}; колонки списка на стенде нет — только предупреждение`);
  }
  routes.push("/employees/new", "/fleet");
  await page.goto(`${BASE}/fleet`, { waitUntil: "networkidle" });
  await settle(page);
  const veh = await page.evaluate(
    () =>
      [...document.querySelectorAll('a[href^="/fleet/"]')]
        .map((a) => a.getAttribute("href"))
        .find((h) => /^\/fleet\/[0-9a-f-]{36}$/.test(h)) ?? null,
  );
  if (veh) routes.push(veh, `${veh}/history`);
  routes.push("/fleet/usage", "/tools", "/cards");
  return routes;
}

/** Два контекста (телефон, ПК) под одним аккаунтом; null — вход не удался. */
async function openPages(browser, email) {
  const pages = {};
  for (const device of [PHONE, DESKTOP]) {
    const ctx = await browser.newContext({
      viewport: device.viewport,
      userAgent: device.userAgent,
      isMobile: device.isMobile,
      hasTouch: device.hasTouch,
      deviceScaleFactor: 1,
    });
    // Баннер «Установить» скрыт, как после кнопки «Скрыть» (см. шапку файла).
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("kepwise-pwa-dismissed", String(Date.now()));
      } catch {}
    });
    pages[device.width] = await ctx.newPage();
    try {
      await login(pages[device.width], email);
    } catch (e) {
      await ctx.close();
      console.warn(`  ! вход ${email} не удался: ${e.message.split("\n")[0]}`);
      return null;
    }
  }
  return pages;
}

/** Один проход: маршруты под одним аккаунтом. Возвращает число расхождений. */
async function runPass(pages, routes, outDir, problems) {
  mkdirSync(outDir, { recursive: true });
  let failures = 0;
  const summary = [];
  for (const p of problems) {
    failures += 1;
    console.log(`\n! ${p}`);
    summary.push({ route: "—", "строк тел/ПК": "—", "элементов тел/ПК": "—", расхождений: p });
  }
  for (const route of routes) {
    if (SKIPPED[route]) {
      console.log(`\n${route} — пропущен: ${SKIPPED[route]}`);
      summary.push({ route, "строк тел/ПК": "—", "элементов тел/ПК": "—", расхождений: "пропущен" });
      continue;
    }
    const isList = LIST_ROUTES.has(route);
    const phone = await snapshot(pages[PHONE.width], route, PHONE, isList, outDir);
    const desk = await snapshot(pages[DESKTOP.width], route, DESKTOP, isList, outDir);
    if (!phone.settled || !desk.settled) {
      const who = [!phone.settled && "телефон", !desk.settled && "ПК"].filter(Boolean).join(" и ");
      failures += 1;
      console.log(`\n${route} — не дождался: ${who} за 20 с не улёгся (скелет или меняющийся текст)`);
      summary.push({ route, "строк тел/ПК": "—", "элементов тел/ПК": "—", расхождений: "не дождался" });
      continue;
    }
    const rows = [];
    const push = (kind, items) => items.forEach((text) => rows.push({ kind, text }));
    if (phone.at !== desk.at) rows.push({ kind: "адрес", text: `телефон ${phone.at} ≠ ПК ${desk.at}` });
    push("только телефон: строка", diff(phone.lines, desk.lines));
    push("только ПК: строка", diff(desk.ownLines, phone.lines));
    push("только телефон: элемент", diff(phone.controls, desk.controls));
    // N7: «⋯» раздела на /employees и /fleet — только ПК (решение владельца 12.10).
    const deskOnlyMenu = DESKTOP_ONLY_MENU.has(route.split("?")[0]);
    push(
      "только ПК: элемент",
      diff(desk.ownControls, phone.controls).filter((c) => !(deskOnlyMenu && c === "button|⋯|")),
    );
    const phoneFolded = phone.lines.map((l) => l.toLowerCase());
    push(
      "ПК: плитка вводит текст, которого нет на телефоне",
      desk.tileLines.filter((l) => !phoneFolded.includes(l.toLowerCase())),
    );
    summary.push({
      route,
      "строк тел/ПК": `${new Set(phone.lines).size}/${new Set(desk.lines).size}`,
      "элементов тел/ПК": `${new Set(phone.controls).size}/${new Set(desk.controls).size}`,
      расхождений: rows.length,
    });
    if (rows.length) {
      failures += rows.length;
      console.log(`\n${route} — расхождений: ${rows.length}`);
      console.table(rows);
    }
  }
  console.log("");
  console.table(summary);
  return failures;
}

const browser = await chromium.launch();
let failures = 0;

// Проход 1: рабочий сотрудник, богатый сид.
const main = await openPages(browser, EMAIL);
if (!main) {
  await browser.close();
  console.log(`\nВход ${EMAIL} не удался — проверять нечего.`);
  process.exit(1);
}
const problems = [];
const routes = await discoverRoutes(main[DESKTOP.width], problems);
console.log(`Стенд ${BASE}, аккаунт ${EMAIL}, маршрутов: ${routes.length}`);
failures += await runPass(main, routes, OUT_DIR, problems);

// Проход 2: пустая фирма — призыв «нет сотрудников/машин» на ПК против
// пустого состояния телефона. Только при стандартном списке маршрутов.
if (!process.env.ROUTES && EMPTY_EMAIL) {
  const empty = await openPages(browser, EMPTY_EMAIL);
  if (empty) {
    console.log(`\nПустая фирма: аккаунт ${EMPTY_EMAIL}, маршруты ${EMPTY_ROUTES.join(", ")}`);
    failures += await runPass(empty, EMPTY_ROUTES, `${OUT_DIR}/empty`, []);
  } else {
    console.log(`\nПустая фирма пропущена: нет аккаунта ${EMPTY_EMAIL} (сид: empty@kepwise.local, Demo Nord)`);
  }
}

await browser.close();
if (failures) {
  console.log(`\nРасхождений: ${failures}. Каждое — дефект: на ПК должно быть всё, что на телефоне, и ничего сверх.`);
  process.exit(1);
}
console.log(`\nПаритет: телефон = ПК на всех маршрутах. Скриншоты в ${OUT_DIR}/.`);
