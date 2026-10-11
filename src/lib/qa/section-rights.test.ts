import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Право на раздел настроек — это три слоя, и 14.09 выпустили один.
 *
 * Миграция 145 дала каждому разделу своё право и переписала политики. Страницы
 * стали пускать по новому праву, а server actions остались на `isAdmin`: человек
 * получал рабочий экран и отказ сразу после того, как право ему выдали. У
 * «Чек-листа приёма» при этом не было входа ни в одном хабе (qa/lessons.md, 14.09).
 *
 * Сторож сверяет, что для каждого раздела все слои говорят про одно и то же право:
 *   1. страница пускает по праву раздела;
 *   2. страница считает возможность правки по праву НА ИЗМЕНЕНИЕ (иначе уровень
 *      «просмотр» открывает рабочий экран);
 *   3. действия раздела проверяют право на изменение этого раздела;
 *   4. в раздел ведёт ссылка с хаба — право без входа бесполезно.
 * Функции базы (миграция 149) этим тестом не покрыты: их проверяет исполнение.
 */
// `logic` — где страница берёт права, если они вынесены из неё (команда: load-team.ts, 29.09).
const SECTIONS: { key: string; page: string; actions: string | null; href: string; logic?: string }[] = [
  { key: "team", page: "src/app/(app)/settings/team/page.tsx", actions: "src/lib/actions/team.ts", href: "/settings/team", logic: "src/lib/team/load-team.ts" },
  { key: "responsibilities", page: "src/app/(app)/settings/responsibilities/page.tsx", actions: "src/lib/actions/responsibilities.ts", href: "/settings/responsibilities" },
  { key: "depots", page: "src/app/(app)/settings/depots/page.tsx", actions: "src/lib/actions/depots.ts", href: "/settings/depots" },
  { key: "onboarding", page: "src/app/(app)/settings/onboarding/page.tsx", actions: "src/lib/actions/onboarding.ts", href: "/settings/onboarding" },
  { key: "telematics", page: "src/app/(app)/settings/telematics/page.tsx", actions: "src/lib/actions/telematics.ts", href: "/settings/telematics" },
  { key: "billing", page: "src/app/(app)/settings/billing/page.tsx", actions: null, href: "/settings/billing" },
];

// Хаб настроек с 11.10 — список разделов; ссылки на подстраницы стоят на страницах
// разделов и в списке разделов (раздел из одной ссылки ведёт сразу на неё).
const HUBS = [
  "src/app/(app)/settings/company/page.tsx",
  "src/app/(app)/settings/rules/page.tsx",
  "src/app/(app)/settings/connections/page.tsx",
  "src/lib/settings/sections.ts",
  "src/app/(app)/tools/page.tsx",
];

const read = (path: string) => readFileSync(path, "utf8");
const mentions = (src: string, fn: string, key: string) =>
  new RegExp(`${fn}\\(\\s*session\\s*,\\s*"${key}"\\s*\\)`).test(src);

describe("права разделов настроек: все слои про одно право", () => {
  for (const s of SECTIONS) {
    describe(s.key, () => {
      it("страница пускает по праву раздела", () => {
        const src = read(s.page);
        expect(
          mentions(src, "hasModuleAccess", s.key),
          `${s.page}: нет hasModuleAccess(session, "${s.key}") — страница не знает своего права`,
        ).toBe(true);
      });

      if (s.actions) {
        it("страница отличает просмотр от изменения", () => {
          const src = read(s.page) + (s.logic ? read(s.logic) : "");
          expect(
            mentions(src, "canEditModule", s.key),
            `${s.page}: нет canEditModule(session, "${s.key}") — уровень «просмотр» откроет рабочий экран`,
          ).toBe(true);
        });

        it("действия проверяют то же право на изменение", () => {
          const src = read(s.actions!);
          expect(
            mentions(src, "canEditModule", s.key),
            `${s.actions}: нет canEditModule(session, "${s.key}") — страница пустит, а сохранение откажет`,
          ).toBe(true);
        });
      }

      it("в раздел ведёт ссылка с хаба", () => {
        const linked = HUBS.some((h) => read(h).includes(`"${s.href}"`));
        expect(linked, `ни один хаб (${HUBS.join(", ")}) не ведёт на ${s.href}`).toBe(true);
      });
    });
  }

  it("настройки компании: хаб отличает просмотр от изменения, действия проверяют право", () => {
    // Формы права «Настройки компании» стоят на двух страницах — обе отличают просмотр.
    for (const page of ["src/app/(app)/settings/company/page.tsx", "src/app/(app)/settings/rules/page.tsx"]) {
      expect(mentions(read(page), "canEditModule", "org"), page).toBe(true);
      expect(read(page), page).toMatch(/fieldset disabled=\{!canEditOrg\}/);
    }
    expect(mentions(read("src/lib/actions/organization.ts"), "canEditModule", "org")).toBe(true);
  });

  it("отчёты: хаб гейтится showReportsHub, «Инструменты» ведут на /reports", () => {
    expect(read("src/app/(app)/reports/page.tsx")).toMatch(/showReportsHub\(session\)/);
    expect(read("src/app/(app)/tools/page.tsx")).toMatch(/"\/reports"/);
  });
});
