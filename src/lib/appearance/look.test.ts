import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APPEARANCE_SCRIPT,
  NEW_PROFILE_LOOK,
  NO_COOKIE_LOOK,
  THEME_COLORS,
  formatLook,
  lookFromLegacyCookies,
  lookFromProfile,
  parseLook,
  profileValues,
  resolveLook,
  styleAttr,
  syncStep,
  type Look,
} from "./look";

const L = (mode: Look["mode"], variant: Look["variant"]): Look => ({ mode, variant });

describe("кука kw-look", () => {
  it("туда и обратно", () => {
    for (const l of [L("system", "black"), L("light", "black"), L("dark", "black")]) {
      expect(parseLook(formatLook(l))).toEqual(l);
    }
  });
  it("старая кука «тёмно-синий» читается как чёрное (тёмно-синего с 05.11 нет)", () => {
    expect(parseLook("system.navy")).toEqual(L("system", "black"));
    expect(parseLook("dark.navy")).toEqual(L("dark", "black"));
  });
  it("мусор — не вид", () => {
    expect(parseLook(undefined)).toBeNull();
    expect(parseLook("dark")).toBeNull();
    expect(parseLook("auto.navy")).toBeNull();
    expect(parseLook("dark.classic")).toBeNull();
  });
});

describe("перенос старых кук — человек видит то же, что видел (Р2)", () => {
  it("старых кук нет — переносить нечего", () => {
    expect(lookFromLegacyCookies(undefined, undefined)).toBeNull();
  });
  it("чёрное стекло (явно или по умолчанию) было всегда тёмным, даже при светлой теме", () => {
    expect(lookFromLegacyCookies("light", "liquid_black")).toEqual(L("dark", "black"));
    expect(lookFromLegacyCookies("light", undefined)).toEqual(L("dark", "black"));
    expect(lookFromLegacyCookies(undefined, "liquid_black")).toEqual(L("dark", "black"));
  });
  it("синее стекло и классика — своя тема, тёмное — чёрное (с 05.11)", () => {
    expect(lookFromLegacyCookies("light", "liquid")).toEqual(L("light", "black"));
    expect(lookFromLegacyCookies(undefined, "liquid")).toEqual(L("dark", "black"));
    expect(lookFromLegacyCookies("dark", "classic")).toEqual(L("dark", "black"));
  });
});

describe("resolveLook", () => {
  it("новая кука важнее старых", () => {
    expect(resolveLook({ look: "system.black", legacyTheme: "light", legacyStyle: "liquid" })).toEqual({
      look: L("system", "black"),
      source: "cookie",
    });
  });
  it("только старые — перенос", () => {
    expect(resolveLook({ legacyStyle: "liquid", legacyTheme: "light" }).source).toBe("legacy");
  });
  it("кук нет — как сейчас без выбора: тёмная + чёрный", () => {
    expect(resolveLook({})).toEqual({ look: NO_COOKIE_LOOK, source: "default" });
    expect(NO_COOKIE_LOOK).toEqual(L("dark", "black"));
  });
});

describe("профиль — то же правило, что миграция 244", () => {
  it("новый профиль — Авто + чёрное; умолчание базы `liquid` тоже читается чёрным", () => {
    expect(NEW_PROFILE_LOOK).toEqual(L("system", "black"));
    expect(lookFromProfile("system", "liquid")).toEqual(NEW_PROFILE_LOOK);
    expect(profileValues(NEW_PROFILE_LOOK)).toEqual({ theme: "system", ui_style: "liquid_black" });
  });
  it("classic (код раньше миграции) — как в миграции", () => {
    expect(lookFromProfile("dark", "classic")).toEqual(L("dark", "black"));
    expect(lookFromProfile("light", "classic")).toEqual(L("light", "black"));
  });
  it("Авто + Чёрный — законный выбор, не зажимается в тёмную", () => {
    expect(lookFromProfile("system", "liquid_black")).toEqual(L("system", "black"));
    expect(lookFromProfile("light", "liquid_black")).toEqual(L("light", "black"));
  });
  it("миграция нормализует так же, как lookFromProfile для classic", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20261010220000_244_profile_appearance.sql"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(sql).toContain("set ui_style = 'liquid_black', theme = 'dark' where ui_style = 'classic' and theme = 'dark'");
    // Нормализация «чёрное = тёмная» — только при первом применении (повтор не
    // перетирает «Авто + Чёрный»).
    expect(sql).toMatch(/where ui_style = 'liquid_black' and theme <> 'dark' and exists \(select 1 from pg_constraint where conname = 'profiles_ui_style_check'/);
    expect(sql).toContain("set ui_style = 'liquid' where ui_style = 'classic'");
    expect(sql).toContain("profiles_appearance_mode_check check (theme in ('system', 'light', 'dark'))");
    expect(sql).toContain("alter column theme set default 'system'");
    expect(sql).toContain("alter column ui_style set default 'liquid'");
  });
  it("data-style", () => {
    expect(styleAttr(L("system", "black"))).toBe("liquid_black");
    // Тёмно-синего с 05.11 нет: и прежний `navy` рисуется чёрным.
    expect(styleAttr(L("light", "navy"))).toBe("liquid_black");
  });
});

describe("syncStep — кука догоняет профиль", () => {
  it("старые куки — перенести", () => {
    expect(syncStep({ look: L("dark", "black"), source: "legacy" }, L("dark", "black"))).toBe("adopt");
  });
  it("выбрали на другом устройстве / кука истекла / новый человек — кука по профилю", () => {
    expect(syncStep({ look: L("dark", "black"), source: "default" }, NEW_PROFILE_LOOK)).toBe("sync");
    expect(syncStep({ look: L("light", "black"), source: "cookie" }, L("dark", "black"))).toBe("sync");
  });
  it("совпадает или профиля нет — ничего (без петли)", () => {
    expect(syncStep({ look: L("dark", "black"), source: "default" }, L("dark", "black"))).toBeNull();
    expect(syncStep({ look: L("dark", "black"), source: "cookie" }, null)).toBeNull();
  });
});

describe("скрипт в <head>", () => {
  function run(mode: string, style: string, osDark: boolean) {
    const listeners: (() => void)[] = [];
    const mq = { matches: osDark, addEventListener: (_: string, f: () => void) => listeners.push(f) };
    vi.stubGlobal("matchMedia", () => mq);
    document.head.innerHTML = '<meta name="theme-color" content="#000">';
    const html = document.documentElement;
    html.className = "";
    html.setAttribute("data-look-mode", mode);
    html.setAttribute("data-style", style);
    new Function(APPEARANCE_SCRIPT)();
    const color = () => document.querySelector('meta[name="theme-color"]')!.getAttribute("content");
    return { html, mq, listeners, color };
  }

  it("Тёмная — класс dark и цвет варианта; Светлая — без", () => {
    expect(run("dark", "liquid_black", false).html.classList.contains("dark")).toBe(true);
    expect(run("dark", "liquid_black", false).color()).toBe(THEME_COLORS.black);
    const light = run("light", "liquid", true);
    expect(light.html.classList.contains("dark")).toBe(false);
    expect(light.color()).toBe(THEME_COLORS.light);
  });

  it("Авто — по теме телефона, и на лету при её смене", () => {
    const r = run("system", "liquid", false);
    expect(r.html.classList.contains("dark")).toBe(false);
    r.mq.matches = true;
    r.listeners.forEach((f) => f());
    expect(r.html.classList.contains("dark")).toBe(true);
    expect(r.color()).toBe(THEME_COLORS.navy);
  });

  it("смена режима в Настройках (атрибут) применяется без перезагрузки", async () => {
    const r = run("system", "liquid", true);
    expect(r.html.classList.contains("dark")).toBe(true);
    r.html.setAttribute("data-look-mode", "light");
    await new Promise((res) => setTimeout(res, 0));
    expect(r.html.classList.contains("dark")).toBe(false);
  });
});
