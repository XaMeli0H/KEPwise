// Стандартный список приёма и переход на него (204).
//
// Сторож первой части — зеркало: список в приложении (предпросмотр) и функция базы
// `onboarding_standard_items()` (эталон новой фирмы и сам переход) обязаны совпадать.
// Разойдутся — предпросмотр пообещает одно, кнопка сделает другое. Сверяем по тексту
// ПОСЛЕДНЕЙ миграции, которая эту функцию определяет.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ITEM_LABEL_KEY, type OnboardingItemRow } from "./onboarding-items";
import {
  DUPLICATE_THRESHOLD,
  LEGACY_125_KEYS,
  STANDARD_ONBOARDING,
  cleanMerges,
  moveRoleWarnings,
  normalizeTitle,
  planStandardUpgrade,
  titleSimilarity,
} from "./onboarding-standard";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const lastDefining = (fn: string) =>
  [...files].reverse().find((f) => readFileSync(join(DIR, f), "utf8").includes(`function public.${fn}(`))!;

describe("стандарт в базе = стандарт в приложении", () => {
  const file = lastDefining("onboarding_standard_items");
  const sql = readFileSync(join(DIR, file), "utf8");
  const body = sql.slice(sql.indexOf("function public.onboarding_standard_items("));
  const values = body.slice(0, body.indexOf("$$;", body.indexOf("$$") + 2));

  it("те же ключи, порядок и колонки", () => {
    const rows = [...values.matchAll(/\('([a-z_]+)',\s*(\d+),\s*'(field|office)'\)/g)].map((m) => ({
      key: m[1],
      ord: Number(m[2]),
      group: m[3],
    }));
    expect(rows.map((r) => r.key)).toEqual(STANDARD_ONBOARDING.map((s) => s.key));
    expect(rows.map((r) => r.ord)).toEqual(STANDARD_ONBOARDING.map((_, i) => i + 1));
    expect(rows.map((r) => r.group)).toEqual(STANDARD_ONBOARDING.map((s) => s.group));
  });

  it("эталон новой фирмы берёт стандарт из той же функции, а не из своего списка", () => {
    const seedFile = lastDefining("seed_default_onboarding_items");
    const seed = readFileSync(join(DIR, seedFile), "utf8");
    const seedBody = seed.slice(seed.indexOf("function public.seed_default_onboarding_items("));
    expect(seedBody.slice(0, seedBody.indexOf("$$;", seedBody.indexOf("$$") + 2))).toContain(
      "public.onboarding_standard_items()",
    );
  });

  it("раскладка 125 в базе (по ней 204 узнаёт нетронутые фирмы) = LEGACY_125_KEYS", () => {
    const file = lastDefining("onboarding_legacy_125_items");
    const src = readFileSync(join(DIR, file), "utf8");
    const b = src.slice(src.indexOf("function public.onboarding_legacy_125_items("));
    const vals = b.slice(0, b.indexOf("$$;", b.indexOf("$$") + 2));
    const rows = [...vals.matchAll(/\('([a-z_]+)',\s*(\d+),\s*'(field|office)'\)/g)];
    expect(rows.map((m) => m[1])).toEqual([...LEGACY_125_KEYS]);
    expect(rows.map((m) => Number(m[2]))).toEqual(LEGACY_125_KEYS.map((_, i) => i + 1));
  });

  it("204 чинит колонки и переводит фирму сама только при нетронутой раскладке 125 (B1/З1)", () => {
    const m204 = readFileSync(join(DIR, files.find((f) => /_204_/.test(f))!), "utf8");
    const body = m204.slice(m204.indexOf("begin;"));
    // Ни одного безусловного UPDATE колонок по всем фирмам.
    expect(body).not.toMatch(/update public\.onboarding_items i\s+set item_group = s\.grp\s+from public\.onboarding_standard_items\(\) s\s+where i\.is_default/);
    const auto = body.slice(body.indexOf("do $$"), body.indexOf("end $$;"));
    expect(auto).toContain("onboarding_org_untouched_125(org.id)");
    expect(auto).toContain("l.ord = i.sort_order");
    const fix = body.slice(body.indexOf("do $$", body.indexOf("end $$;")));
    expect(fix.slice(0, fix.indexOf("end $$;"))).toContain("onboarding_org_untouched_125(org.id)");
  });

  it("у каждого стандартного пункта есть подпись в словаре", () => {
    for (const s of STANDARD_ONBOARDING) expect(DEFAULT_ITEM_LABEL_KEY[s.key], s.key).toBeTruthy();
  });

  it("колонки стандарта: договоры — «Административные» (field), Ausweis/сканер/тур/машина/карта — «Операционные» (office)", () => {
    const group = Object.fromEntries(STANDARD_ONBOARDING.map((s) => [s.key, s.group]));
    for (const k of ["contract", "internship_contract", "contract_change", "internship_contract_change"]) {
      expect(group[k], k).toBe("field");
    }
    for (const k of ["id", "scanner", "tour", "vehicle", "card", "docs", "training", "sublease"]) {
      expect(group[k], k).toBe("office");
    }
  });
});

describe("похожесть названий", () => {
  it("нормализация: регистр, умлауты, ß, знаки", () => {
    expect(normalizeTitle("Änderung zum  Arbeitsvertrag!")).toBe("anderung zum arbeitsvertrag");
    expect(normalizeTitle("Straße")).toBe("strasse");
  });

  it.each([
    ["Änderung Arbeitsvertrag", "Änderung zum Arbeitsvertrag"],
    ["Unterkunft Unterlagen", "Unterkunftunterlagen"],
    ["Nachweis Elterneigenschaft", "Nachweis der Elterneigenschaft"],
    ["Unterweisung", "Unterweisungen"],
    ["Personal Fragebogen", "Personalfragebogen"],
  ])("дубль: «%s» ≈ «%s»", (a, b) => {
    expect(titleSimilarity(a, b)).toBeGreaterThanOrEqual(DUPLICATE_THRESHOLD);
  });

  it.each([
    // Самая опасная пара: свой «Arbeitsvertrag» — это стандартный contract, а не его изменение.
    ["Arbeitsvertrag", "Änderung zum Arbeitsvertrag"],
    ["Änderung Praktikumsvertrag", "Änderung zum Arbeitsvertrag"],
    ["Arbeitsvertrag", "Praktikumsvertrag"],
    ["Kindergeld Nachweis", "Nachweis der Elterneigenschaft"],
  ])("не дубль: «%s» ≠ «%s»", (a, b) => {
    expect(titleSimilarity(a, b)).toBeLessThan(DUPLICATE_THRESHOLD);
  });
});

/** Фирма на наборе 125 со своими пунктами, заведёнными до 172. */
function legacyFirm(): OnboardingItemRow[] {
  const legacyGroups: Record<string, "field" | "office"> = { id: "field", scanner: "field", tour: "field" };
  const rows: OnboardingItemRow[] = LEGACY_125_KEYS.map((key, i) => ({
    id: key,
    key,
    title: key === "contract" ? "Arbeitsvertrag / Unterweisungen" : "",
    sortOrder: i + 1,
    active: true,
    isDefault: true,
    group: legacyGroups[key] ?? "office",
  }));
  rows.push(
    { id: "o1", key: "x_aend_av", title: "Änderung Arbeitsvertrag", sortOrder: 101, active: true, isDefault: false, group: "office" },
    { id: "o2", key: "x_fragebogen", title: "Personal-Fragebogen", sortOrder: 102, active: true, isDefault: false, group: "office" },
    { id: "o3", key: "x_parken", title: "Parkausweis Hof", sortOrder: 103, active: true, isDefault: false, group: "field" },
  );
  return rows;
}

const LABELS: Record<string, string[]> = {
  contract_change: ["Änderung zum Arbeitsvertrag", "Изменение к трудовому договору (Änderung zum Arbeitsvertrag)"],
  internship_contract_change: ["Änderung zum Praktikumsvertrag"],
  personnel_questionnaire: ["Personalfragebogen"],
  briefings: ["Unterweisungen"],
  accommodation_docs: ["Unterkunftunterlagen"],
  parenthood_proof: ["Nachweis der Elterneigenschaft"],
};

describe("planStandardUpgrade", () => {
  it("старая фирма: шесть новых пунктов, Ausweis/сканер/тур — в «Операционные», дубли предложены", () => {
    const plan = planStandardUpgrade(legacyFirm(), LABELS);
    expect(plan.add.map((a) => a.key)).toEqual([
      "internship_contract_change",
      "contract_change",
      "personnel_questionnaire",
      "briefings",
      "accommodation_docs",
      "parenthood_proof",
    ]);
    expect(plan.move.map((m) => `${m.key}:${m.from}>${m.to}`).sort()).toEqual([
      "contract:office>field",
      "id:field>office",
      "internship_contract:office>field",
      "scanner:field>office",
      "tour:field>office",
    ]);
    expect(plan.suggestions.map((s) => `${s.from}>${s.to}`)).toEqual([
      "x_aend_av>contract_change",
      "x_fragebogen>personnel_questionnaire",
    ]);
    expect(plan.ownCount).toBe(3);
    expect(plan.upToDate).toBe(false);
  });

  it("фирма на полном стандарте — делать нечего", () => {
    const rows: OnboardingItemRow[] = STANDARD_ONBOARDING.map((s, i) => ({
      id: s.key, key: s.key, title: "", sortOrder: i + 1, active: true, isDefault: true, group: s.group,
    }));
    const plan = planStandardUpgrade(rows, LABELS);
    expect(plan).toMatchObject({ add: [], move: [], suggestions: [], upToDate: true });
  });

  it("переставленные стандартные пункты — план предупреждает о порядке", () => {
    const rows: OnboardingItemRow[] = STANDARD_ONBOARDING.map((s, i) => ({
      id: s.key, key: s.key, title: "", sortOrder: i === 0 ? 50 : i + 1, active: true, isDefault: true, group: s.group,
    }));
    expect(planStandardUpgrade(rows, LABELS)).toMatchObject({ reorder: true, upToDate: false });
  });

  it("каждый свой пункт и каждый стандартный — не больше чем в одном объединении", () => {
    const rows = legacyFirm();
    rows.push({ id: "o4", key: "x_aend_av2", title: "Änderung zum Arbeitsvertrag", sortOrder: 104, active: true, isDefault: false, group: "office" });
    const plan = planStandardUpgrade(rows, LABELS);
    const to = plan.suggestions.map((s) => s.to);
    const from = plan.suggestions.map((s) => s.from);
    expect(new Set(to).size).toBe(to.length);
    expect(new Set(from).size).toBe(from.length);
    // Точное совпадение выигрывает у почти точного.
    expect(plan.suggestions.find((s) => s.to === "contract_change")?.from).toBe("x_aend_av2");
  });
});

describe("cleanMerges", () => {
  const plan = planStandardUpgrade(legacyFirm(), LABELS);
  const own = new Set(["x_aend_av", "x_fragebogen", "x_parken"]);

  it("пропускает только «свой → добавляемый», каждый ключ один раз", () => {
    expect(
      cleanMerges(plan, own, [
        { from: "x_aend_av", to: "contract_change" },
        { from: "x_aend_av", to: "briefings" }, // свой ключ второй раз
        { from: "x_parken", to: "contract_change" }, // стандартный второй раз
        { from: "contract", to: "briefings" }, // не свой пункт
        { from: "x_fragebogen", to: "scanner" }, // стандартный уже есть у фирмы
        { from: "x_fragebogen", to: "personnel_questionnaire" },
      ]),
    ).toEqual([
      { from: "x_aend_av", to: "contract_change" },
      { from: "x_fragebogen", to: "personnel_questionnaire" },
    ]);
  });
});

describe("moveRoleWarnings — перенос меняет, кому пункт положен", () => {
  const plan = planStandardUpgrade(legacyFirm(), LABELS);

  it("без должностей колонок — предупреждать не о чем", () => {
    expect(moveRoleWarnings(plan, { field: [], office: [] })).toEqual([]);
  });

  it("«Операционные» только водителям: Ausweis/сканер/тур уходят от офисных, договоры — ко всем", () => {
    const w = moveRoleWarnings(plan, { field: [], office: ["driver"] });
    expect(w).toHaveLength(2);
    expect(w.find((x) => x.to === "office")).toMatchObject({ kind: "restricted", keys: ["id", "scanner", "tour"], roles: ["driver"] });
    expect(w.find((x) => x.to === "field")).toMatchObject({ kind: "opened", keys: ["internship_contract", "contract"], roles: ["driver"] });
  });

  it("обе колонки ограничены одинаково — ничего не меняется", () => {
    expect(moveRoleWarnings(plan, { field: ["driver"], office: ["driver"] })).toEqual([]);
  });
});
