// src/lib/appearance/look.ts — оформление Liquid Glass (244, спек
// 2026-10-10-liquid-glass-ios-design, решения Р1–Р4). ЧИСТАЯ логика.
//
// Выбор человека — РЕЖИМ (Авто — как в телефоне/компьютере, Светлая, Тёмная).
// Тёмное оформление с 05.11 только чёрное (решение владельца: тёмно-синим никто не
// пользовался). Значение `navy` / `liquid` из старых кук и профилей читается как чёрное,
// а при следующем сохранении профиль получает `liquid_black`.
//
// Где живёт выбор:
// • профиль (`profiles.theme` / `ui_style`) — источник правды: следует за
//   человеком на все устройства и переживает истёкшую куку;
// • кука `kw-look` — кэш ПЕРВОЙ отрисовки: корень (layout.tsx) профиль не читает
//   (лишний запрос на каждой странице), а без куки экран мигнул бы чужим цветом.
//   Оболочка приложения сверяет куку с профилем (AppearanceSync) и чинит её.
// • старые куки `kepwise-theme` / `kepwise-style2` (до 10.10) читаются, только
//   пока нет `kw-look`, и при первом заходе переносятся в профиль и удаляются.
//
// Класс `dark` на <html> ставит ТОЛЬКО скрипт из <head> (APPEARANCE_SCRIPT):
// сервер не знает тему телефона, а React, владей он классом, стирал бы его при
// каждом router.refresh().

export type LookMode = "system" | "light" | "dark";
export type DarkVariant = "navy" | "black";
export interface Look {
  mode: LookMode;
  variant: DarkVariant;
}

export const LOOK_MODES: readonly LookMode[] = ["system", "light", "dark"];
export const DARK_VARIANTS: readonly DarkVariant[] = ["navy", "black"];

export const LOOK_COOKIE = "kw-look";
export const LEGACY_THEME_COOKIE = "kepwise-theme";
export const LEGACY_STYLE_COOKIE = "kepwise-style2";
export const LOOK_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Без кук вовсе — то, что сейчас видит устройство без выбора: тёмная + чёрное
 * стекло (умолчание с 021). Новый человек получает Авто + тёмно-синий через свой
 * профиль (умолчание 244), а не отсюда — см. AppearanceSync. [решение — утро 11.10]
 */
export const NO_COOKIE_LOOK: Look = { mode: "dark", variant: "black" };

/** Новый профиль: умолчание 244 (`liquid`) читается как чёрное — тёмно-синего с 05.11 нет. */
export const NEW_PROFILE_LOOK: Look = { mode: "system", variant: "black" };

export function sameLook(a: Look, b: Look): boolean {
  return a.mode === b.mode && a.variant === b.variant;
}

export function formatLook(l: Look): string {
  return `${l.mode}.${l.variant}`;
}

export function parseLook(v: string | null | undefined): Look | null {
  if (!v) return null;
  const [mode, variant] = v.split(".");
  if (!(LOOK_MODES as readonly string[]).includes(mode)) return null;
  if (!(DARK_VARIANTS as readonly string[]).includes(variant)) return null;
  // Тёмно-синего с 05.11 нет: старая кука «…navy» рисуется чёрным.
  return { mode: mode as LookMode, variant: "black" };
}

/**
 * Старые куки → вид, который человек видел (Р2). null — старых кук нет.
 * «Чёрное стекло» было принудительно тёмным, и оно же было умолчанием стиля.
 */
export function lookFromLegacyCookies(theme: string | undefined, style: string | undefined): Look | null {
  if (theme === undefined && style === undefined) return null;
  if (style !== "liquid" && style !== "classic") return { mode: "dark", variant: "black" };
  return { mode: theme === "light" ? "light" : "dark", variant: "black" };
}

export type LookSource = "cookie" | "legacy" | "default";

/** Что рисовать первым кадром — по кукам запроса. */
export function resolveLook(cookies: {
  look?: string;
  legacyTheme?: string;
  legacyStyle?: string;
}): { look: Look; source: LookSource } {
  const fromCookie = parseLook(cookies.look);
  if (fromCookie) return { look: fromCookie, source: "cookie" };
  const legacy = lookFromLegacyCookies(cookies.legacyTheme, cookies.legacyStyle);
  if (legacy) return { look: legacy, source: "legacy" };
  return { look: NO_COOKIE_LOOK, source: "default" };
}

/**
 * Профиль → вид. После миграции 244 значения прямые; `classic` (только если код
 * вышел раньше миграции) — по тому же правилу, что и миграция.
 */
export function lookFromProfile(theme: string | null | undefined, uiStyle: string | null | undefined): Look {
  if (uiStyle === "classic") {
    return theme === "light" ? { mode: "light", variant: "black" } : { mode: "dark", variant: "black" };
  }
  const mode: LookMode = theme === "system" || theme === "light" ? theme : "dark";
  // `liquid` (тёмно-синий, умолчание 244) — с 05.11 тоже чёрное.
  return { mode, variant: "black" };
}

export function profileValues(l: Look): { theme: LookMode; ui_style: "liquid" | "liquid_black" } {
  return { theme: l.mode, ui_style: "liquid_black" };
}

/** Значение `data-style` на <html> — его читает globals.css. */
export function styleAttr(l: Look): "liquid" | "liquid_black" {
  void l;
  return "liquid_black";
}

/** Что сделать оболочке после отрисовки (AppearanceSync). */
export type SyncStep = "adopt" | "sync" | null;

/**
 * • старые куки — перенести вид этого устройства в профиль и в `kw-look`
 *   (старые куки ставились только явным выбором, тем же, что записан в профиль);
 * • кука расходится с профилем (выбрали на другом устройстве, кука истекла,
 *   новый человек) — кука догоняет профиль;
 * • совпадает — ничего.
 */
export function syncStep(resolved: { look: Look; source: LookSource }, profile: Look | null): SyncStep {
  if (resolved.source === "legacy") return "adopt";
  if (profile && !sameLook(resolved.look, profile)) return "sync";
  return null;
}

/** Цвет полосы браузера и фона под «резинкой» — фон оформления. */
export const THEME_COLORS = { light: "#f8fafc", navy: "#0f1b35", black: "#05070c" } as const;

/**
 * Скрипт в <head> до первой отрисовки. Ставит класс `dark` по `data-look-mode`
 * и теме ОС, слушает обе, красит `theme-color` и статус-бар приложения iPhone
 * (Capacitor: стиль DARK = светлые значки). Без зависимостей, ES5.
 */
export const APPEARANCE_SCRIPT = `(function(){try{var d=document.documentElement,q=window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)"):null,C=${JSON.stringify(THEME_COLORS)};function a(){var m=d.getAttribute("data-look-mode"),k=m==="dark"||(m==="system"&&!!q&&q.matches);if(d.classList.contains("dark")!==k)d.classList.toggle("dark",k);var c=k?(d.getAttribute("data-style")==="liquid_black"?C.black:C.navy):C.light,e=document.querySelector('meta[name="theme-color"]');if(e&&e.getAttribute("content")!==c)e.setAttribute("content",c);try{var s=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.StatusBar;if(s&&s.setStyle)s.setStyle({style:k?"DARK":"LIGHT"});}catch(x){}}a();if(q){if(q.addEventListener)q.addEventListener("change",a);else if(q.addListener)q.addListener(a);}if(window.MutationObserver)new MutationObserver(a).observe(d,{attributes:true,attributeFilter:["data-look-mode","data-style"]});document.addEventListener("visibilitychange",function(){if(!document.hidden)a();});}catch(e){}})();`;
