// Сторож загрузчиков «Все локации» (07.10).
//
// В общем режиме список, сводка или выгрузка складывают ВСЕ депо человека.
// Загрузчик, в котором осталось `.eq("organization_id", …)`, молча читает одну
// активную локацию: страница рисуется, цифры правдоподобны, а второго депо в них
// нет — ни ошибки, ни пустого экрана. Поэтому эти файлы берут депо только из
// `scopeOrgIds(session, module)` (в обычном режиме это `[активная]`) и фильтруют
// `.in("organization_id", orgIds)`. Сервисный ключ без такого списка открыл бы
// чужие депо — отсюда же правило «депо только из scopeOrgIds, не из запроса».
//
// Исключения — точечные, по имени функции и с причиной: функция по ОДНОМУ депо
// законна, если общий режим вызывает её по каждому депо из scopeOrgIds, или если
// она вообще не участвует в общем режиме.

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

/** Загрузчики общего режима (спек «Все локации», раздел «Проверки»). */
const LOADERS = [
  "src/lib/fleet/fleet-view.tsx",
  "src/lib/personnel/roster-view.tsx",
  "src/lib/dashboard/deadlines-server.ts",
  "src/lib/dashboard/free-vehicles-server.ts",
  "src/lib/dashboard/absences-server.ts",
  "src/lib/dashboard/headcount-server.ts",
  "src/lib/fleet/driver-away-server.ts",
  "src/lib/inspection/extinguisher-query.ts",
  "src/lib/dashboard/attention-server.ts",
  "src/lib/personnel/onboarding-query.ts",
  "src/app/api/lists/[kind]/route.ts",
  "src/app/api/scheduling/export/route.ts",
];

/**
 * Функции по одному депо, которым `.eq("organization_id", …)` разрешён.
 * Каждая строка — осознанное решение; функция пропала — строку убрать (тест скажет).
 */
const ALLOW: { file: string; fn: string; reason: string }[] = [
  {
    file: "src/lib/inspection/extinguisher-query.ts",
    fn: "getVehicleRoundState",
    reason: "срок огнетушителя и нехватка вещей ОДНОЙ машины для её карточки (/fleet/<id>) — карточка открывается только в депо машины, общий режим её не рисует",
  },
  {
    file: "src/lib/personnel/onboarding-query.ts",
    fn: "getOnboardingItems",
    reason: "у каждого депо свой шаблон приёма; loadEmployeeRoster вызывает её по каждому депо из scopeOrgIds (проверка ниже)",
  },
  {
    file: "src/lib/personnel/onboarding-query.ts",
    fn: "getOnboardingGroupRoles",
    reason: "то же: настройка колонок чек-листа своя у каждого депо, вызывается по каждому депо из scopeOrgIds",
  },
];

const FORBIDDEN = '.eq("organization_id", ';

/** Тело верхнеуровневой функции: от объявления до первой `}` в начале строки. */
function functionSpan(src: string, fn: string): [number, number] | null {
  const m = new RegExp(`(?:function\\s+${fn}\\s*[(<]|const\\s+${fn}\\s*=)`).exec(src);
  if (!m) return null;
  const end = src.indexOf("\n}", m.index);
  return [m.index, end === -1 ? src.length : end + 2];
}

function withoutAllowed(file: string, src: string): string {
  let out = src;
  for (const a of ALLOW.filter((x) => x.file === file)) {
    const span = functionSpan(out, a.fn);
    if (span) out = out.slice(0, span[0]) + out.slice(span[1]);
  }
  return out;
}

describe("загрузчики «Все локации» читают депо списком", () => {
  it("все файлы из списка на месте", () => {
    const missing = LOADERS.filter((f) => !existsSync(f));
    expect(missing, `Файл переехал или переименован — поправь список LOADERS в этом стороже:\n${missing.join("\n")}`).toEqual([]);
  });

  it(`нет ${FORBIDDEN}…) вне исключений`, () => {
    const hits: string[] = [];
    for (const file of LOADERS) {
      const src = withoutAllowed(file, readFileSync(file, "utf8"));
      src.split("\n").forEach((line) => {
        if (line.includes(FORBIDDEN)) hits.push(`${file}: ${line.trim()}`);
      });
    }
    expect(
      hits,
      `Загрузчик общего режима фильтрует одну организацию. В «Все локации» такой запрос молча\n` +
        `потеряет остальные депо — без ошибки и с правдоподобными цифрами. Бери депо из\n` +
        `scopeOrgIds(session, module) и фильтруй .in("organization_id", orgIds); в обычном\n` +
        `режиме это [активная], поведение то же. Если функция по одному депо законна —\n` +
        `добавь её в ALLOW с причиной.\nМеста:\n${hits.join("\n")}`,
    ).toEqual([]);
  });

  it("исключения не устарели", () => {
    const stale = ALLOW.filter((a) => {
      if (!existsSync(a.file)) return true;
      const src = readFileSync(a.file, "utf8");
      const span = functionSpan(src, a.fn);
      return !span || !src.slice(span[0], span[1]).includes(FORBIDDEN);
    });
    expect(
      stale.map((a) => `${a.file}: ${a.fn}`),
      `Исключение больше не нужно (функции нет или в ней нет .eq по организации) — убери его из ALLOW.`,
    ).toEqual([]);
  });

  it("шаблоны приёма читаются по каждому депо из scopeOrgIds", () => {
    const src = readFileSync("src/lib/personnel/roster-view.tsx", "utf8");
    // Единственные вызовы — внутри `orgIds.map(…)`, где orgIds = scopeOrgIds(...).
    expect(src).toMatch(/const orgIds = scopeOrgIds\(session, /);
    const calls = [...src.matchAll(/getOnboarding(?:Items|GroupRoles)\(/g)].length;
    const inMap = /orgIds\.map\(async \((\w+)\) => \{[^}]*getOnboardingItems\(\1\), getOnboardingGroupRoles\(\1\)/.test(src);
    expect(
      { calls, inMap },
      `loadEmployeeRoster должен звать getOnboardingItems/getOnboardingGroupRoles по каждому депо\n` +
        `из orgIds (scopeOrgIds), а не по активной локации: иначе прогресс приёма людей второго\n` +
        `депо считается по чужому шаблону.`,
    ).toEqual({ calls: 2, inMap: true });
  });
});
