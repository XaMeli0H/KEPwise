// scripts/showcase/store.ts — кадр App Store: строка-обещание над телефоном с экраном.
//
// Зачем: «экран как есть» в ленте стора не читается — человек листает миниатюры и не
// видит, о чём приложение (так были загружены кадры 19.10). Строка над телефоном говорит
// это словами клиента — теми же, что на лендинге: стор и сайт обещают одно и то же.
//
// Собирает сам браузер съёмки: страница 1206×2622 с заголовком и снимком экрана внутри
// рамки. Так типографика настоящая (перенос, кернинг, системный шрифт), а не прикидка
// ширины текста в SVG. App Store Connect принимает для iPhone ровно 1206×2622 и только
// JPEG без альфа-канала (PNG часть кадров роняет без текста ошибки — 19.10).
import type { Browser } from "playwright";
import { readFileSync } from "node:fs";
import type { Locale } from "../../src/lib/i18n/messages";

export const STORE_WIDTH = 1206;
export const STORE_HEIGHT = 2622;
/** Экран телефона для стора: 402×874 @3x = 1206×2622. */
export const STORE_VIEWPORT = { width: 402, height: 874 };
export const STORE_SCALE = 3;

/**
 * Заголовки кадров. Обращение на «вы» — как на лендинге (реклама, а не интерфейс).
 * Термины по глоссарию: HU, Übergabeprotokoll, Chat; Auftraggeber и Depot не переводятся.
 */
export const STORE_CAPTIONS: Record<string, Record<Locale, string>> = {
  fleet: {
    de: "Welcher Wagen ist frei? Ein Blick genügt.",
    ru: "Какая машина свободна? Видно сразу.",
    ro: "Ce mașină este liberă? Se vede dintr-o privire.",
    en: "Which van is free? One look is enough.",
    tr: "Hangi araç boşta? Tek bakışta görün.",
    pl: "Które auto jest wolne? Widać od razu.",
  },
  kepgeo: {
    de: "Wo steht welcher Wagen — jetzt.",
    ru: "Где сейчас каждая машина.",
    ro: "Unde se află fiecare mașină — acum.",
    en: "Where every van is — right now.",
    tr: "Her araç şu anda nerede?",
    pl: "Gdzie jest każde auto — teraz.",
  },
  tourenplanung: {
    de: "Wer fährt morgen welche Tour? Steht im Plan.",
    ru: "Кто завтра на каком туре? Это уже в плане.",
    ro: "Cine conduce mâine pe ce tură? Scrie în plan.",
    en: "Who drives which tour tomorrow? It’s in the plan.",
    tr: "Yarın hangi turda kim var? Planda yazıyor.",
    pl: "Kto jutro jedzie którą trasą? To już jest w planie.",
  },
  vehicle: {
    de: "HU, Service, Fahrer — alles am Fahrzeug.",
    ru: "HU, сервис, водитель — всё в карточке машины.",
    ro: "HU, service, șofer — totul în fișa mașinii.",
    en: "HU, service, driver — all on the vehicle card.",
    tr: "HU, servis, sürücü — hepsi araç kartında.",
    pl: "HU, serwis, kierowca — wszystko w karcie auta.",
  },
  handover: {
    de: "Jede Übergabe mit Protokoll und Unterschrift.",
    ru: "Каждая передача — с актом и подписью.",
    ro: "Fiecare predare — cu proces-verbal și semnătură.",
    en: "Every handover with a signed protocol.",
    tr: "Her teslim tutanaklı ve imzalı.",
    pl: "Każde przekazanie z protokołem i podpisem.",
  },
  chat: {
    de: "Eine Gruppe statt fünf WhatsApp-Chats.",
    ru: "Один чат фирмы вместо пяти групп в WhatsApp.",
    ro: "Un singur chat în loc de cinci grupuri de WhatsApp.",
    en: "One company chat instead of five WhatsApp groups.",
    tr: "Beş WhatsApp grubu yerine tek sohbet.",
    pl: "Jeden czat firmy zamiast pięciu grup na WhatsAppie.",
  },
  employees: {
    de: "Urlaub, Krankmeldung, Unterlagen — pro Mitarbeiter.",
    ru: "Отпуск, больничный, документы — по каждому сотруднику.",
    ro: "Concediu, medical, documente — pentru fiecare angajat.",
    en: "Leave, sick notes, documents — for every employee.",
    tr: "İzin, rapor, belgeler — her çalışan için.",
    pl: "Urlop, zwolnienie, dokumenty — dla każdego pracownika.",
  },
  fuel: {
    de: "Zu viel getankt? Sehen Sie im selben Monat.",
    ru: "Перерасход топлива виден в том же месяце.",
    ro: "Consum prea mare? Se vede în aceeași lună.",
    en: "Too much fuel? You see it the same month.",
    tr: "Fazla yakıt mı? Aynı ay içinde görürsünüz.",
    pl: "Za dużo paliwa? Widać w tym samym miesiącu.",
  },
  workshop: {
    de: "Das Teil ist da, bevor der Wagen steht.",
    ru: "Запчасть на складе раньше, чем встала машина.",
    ro: "Piesa este pe stoc înainte ca mașina să stea.",
    en: "The part is in stock before the van stands still.",
    tr: "Araç yatmadan parça depoda.",
    pl: "Część jest na stanie, zanim auto stanie.",
  },
  assistant: {
    de: "Fragen Sie einfach. Der Assistent kennt Ihren Betrieb.",
    ru: "Просто спросите. Ассистент знает вашу фирму.",
    ro: "Întrebați, pur și simplu. Asistentul vă cunoaște firma.",
    en: "Just ask. The assistant knows your business.",
    tr: "Sadece sorun. Asistan işletmenizi tanır.",
    pl: "Wystarczy zapytać. Asystent zna Państwa firmę.",
  },
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Кегль по длине: короткая строка крупнее, длинная не лезет на третью строку. */
function captionSize(text: string): number {
  if (text.length <= 30) return 98;
  if (text.length <= 44) return 88;
  return 78;
}

/** Собрать кадр стора из снимка экрана (PNG 1206×2622) и заголовка → JPEG 1206×2622. */
export async function composeStoreFrame(browser: Browser, opts: { screenPng: string; caption: string; outJpeg: string }): Promise<void> {
  const context = await browser.newContext({ viewport: { width: STORE_WIDTH, height: STORE_HEIGHT }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const screen = readFileSync(opts.screenPng).toString("base64");
  // Телефон 950 px шириной: снимок 1206×2622 в масштабе 0,7877 → 2065 px высоты.
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;width:${STORE_WIDTH}px;height:${STORE_HEIGHT}px;overflow:hidden}
      body{background:radial-gradient(130% 55% at 50% -6%, #3b7bff 0%, #1f47a8 30%, #10214d 62%, #0a1020 100%);
           font-family:-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
      .cap{position:absolute;left:84px;right:84px;top:0;height:500px;display:flex;align-items:center;justify-content:center;
           text-align:center;color:#fff;font-weight:700;letter-spacing:-0.02em;line-height:1.12;text-wrap:balance;
           font-size:${captionSize(opts.caption)}px}
      .phone{position:absolute;left:${(STORE_WIDTH - 950 - 28) / 2}px;top:500px;width:950px;height:2065px;border:14px solid #05080f;
             border-radius:118px;overflow:hidden;background:#05080f;
             box-shadow:0 0 0 3px #2b3a63, 0 60px 120px rgba(0,0,0,.55)}
      .phone img{display:block;width:950px;height:2065px}
    </style></head><body>
      <div class="cap">${escapeHtml(opts.caption)}</div>
      <div class="phone"><img src="data:image/png;base64,${screen}"></div>
    </body></html>`,
    { waitUntil: "load" },
  );
  await page.waitForTimeout(150);
  await page.screenshot({ path: opts.outJpeg, type: "jpeg", quality: 92 });
  await context.close();
}

// ── iPad 13" (альбом): тот же стиль, что у телефона, но кадр 2752×2064 ──
export const IPAD_WIDTH = 2752;
export const IPAD_HEIGHT = 2064;
/** Экран iPad для стора: 1376×1032 @2x = 2752×2064. Раскладка ПК (список + карточка) — по data-pad. */
export const IPAD_VIEWPORT = { width: 1376, height: 1032 };
export const IPAD_SCALE = 2;
/** UA «Safari на Mac» + мультитач — так iPad представляется в iPadOS; приложение по нему включает data-pad. */
export const IPAD_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

/** Кегль заголовка альбомного кадра: одна строка почти у всех, длинные — две ровные. */
function ipadCaptionSize(text: string): number {
  if (text.length <= 44) return 104;
  return 92;
}

/** Собрать кадр iPad из снимка экрана (PNG 2752×2064) и заголовка → JPEG 2752×2064. */
export async function composeIpadFrame(browser: Browser, opts: { screenPng: string; caption: string; outJpeg: string }): Promise<void> {
  const context = await browser.newContext({ viewport: { width: IPAD_WIDTH, height: IPAD_HEIGHT }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const screen = readFileSync(opts.screenPng).toString("base64");
  // Планшет 2160×1620 внутри рамки 22 px: 2204 px шириной, под заголовком в 310 px.
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;width:${IPAD_WIDTH}px;height:${IPAD_HEIGHT}px;overflow:hidden}
      body{background:radial-gradient(110% 70% at 50% -8%, #3b7bff 0%, #1f47a8 30%, #10214d 62%, #0a1020 100%);
           font-family:-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
      .cap{position:absolute;left:120px;right:120px;top:0;height:330px;display:flex;align-items:center;justify-content:center;
           text-align:center;color:#fff;font-weight:700;letter-spacing:-0.02em;line-height:1.12;text-wrap:balance;
           font-size:${ipadCaptionSize(opts.caption)}px}
      .tablet{position:absolute;left:${(IPAD_WIDTH - 2160 - 44) / 2}px;top:330px;width:2160px;height:1620px;border:22px solid #05080f;
              border-radius:84px;overflow:hidden;background:#05080f;
              box-shadow:0 0 0 3px #2b3a63, 0 60px 120px rgba(0,0,0,.55)}
      .tablet img{display:block;width:2160px;height:1620px}
    </style></head><body>
      <div class="cap">${escapeHtml(opts.caption)}</div>
      <div class="tablet"><img src="data:image/png;base64,${screen}"></div>
    </body></html>`,
    { waitUntil: "load" },
  );
  await page.waitForTimeout(150);
  await page.screenshot({ path: opts.outJpeg, type: "jpeg", quality: 92 });
  await context.close();
}
