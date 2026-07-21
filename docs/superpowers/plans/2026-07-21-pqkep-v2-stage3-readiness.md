# PQ-KEP v2 · Этап 3 «Экран S1 — Центр готовности» — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Редизайн главной `/pqkep` в «Центр готовности» по утверждённому макету S1: кольцо готовности, блок «что горит», секции со статусами; индекс готовности — чистая функция `computeReadiness` с тестами.

**Architecture:** Новых таблиц/миграций нет. `computeReadiness` — чистая логика над уже готовыми кирпичами (`nachweisStatus`, `PqKepSummary`, `PqYearData`, `PqCompanyProfile`); страница собирает данные существующими query-функциями в `Promise.all`. Кольцо — CSS `conic-gradient` (без JS), как в макете (артефакт «PQ-KEP: финальный макет отчёта», экран S1). § 2a-покрытие в готовность НЕ входит (добавится этапом 5). Спека: `docs/superpowers/specs/2026-07-20-pqkep-v2-design.md` §3.2, §3.6.

**Конвенции:** локальные коммиты БЕЗ push; трейлер `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; i18n через `npm run i18n:add`; проверки `npx tsc --noEmit && npm run lint && npm run test:run`.

---

### Task 1: `computeReadiness` (TDD)

**Files:**
- Create: `src/lib/pqkep/readiness.ts`
- Test: `src/lib/pqkep/readiness.test.ts`

- [ ] **Step 1: Падающие тесты**

```ts
// src/lib/pqkep/readiness.test.ts
import { describe, expect, it } from "vitest";
import { computeReadiness } from "./readiness";
import type { ReadinessInput } from "./readiness";

const baseInput: ReadinessInput = {
  nachweise: {
    handelsregister: "ok",
    gewerbeanmeldung: "ok",
    bnetza: "ok",
    ihk: "ok",
    finanzamt: "ok",
    krankenkasse: "ok",
    bg_verkehr: "ok",
    gzr: "ok",
    eigenerklaerungen: "ok",
    gueterkraft_lizenz: "not_required",
  },
  driversMissingAusweis: 0,
  unknownEmployees: 0,
  revenueYearsFilled: { previous: true, current: true },
  profileComplete: true,
};

describe("computeReadiness", () => {
  it("всё зелёное → 100% и ноль задач", () => {
    const r = computeReadiness(baseInput);
    expect(r.percent).toBe(100);
    expect(r.tasks).toHaveLength(0);
  });

  it("not_required считается пройденным, а не проваленным", () => {
    const r = computeReadiness(baseInput);
    // 10 справок + ausweis + unknown + revenue + profile = 14 чек-пунктов
    expect(r.total).toBe(14);
    expect(r.passed).toBe(14);
  });

  it("missing-справка → red-задача, expiring → yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: { ...baseInput.nachweise, gzr: "missing", krankenkasse: "expiring" },
    });
    expect(r.percent).toBe(Math.round((12 / 14) * 100)); // 86
    const gzr = r.tasks.find((t) => t.key === "doc-gzr");
    const kk = r.tasks.find((t) => t.key === "doc-krankenkasse");
    expect(gzr?.severity).toBe("red");
    expect(kk?.severity).toBe("yellow");
    expect(gzr?.href).toBe("/pqkep/documents");
  });

  it("expired-справка → red", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: { ...baseInput.nachweise, finanzamt: "expired" },
    });
    expect(r.tasks[0]).toMatchObject({ key: "doc-finanzamt", severity: "red" });
  });

  it("водители без Ausweis → red-задача с count", () => {
    const r = computeReadiness({ ...baseInput, driversMissingAusweis: 2 });
    expect(r.tasks[0]).toMatchObject({ key: "ausweis", severity: "red", count: 2, href: "/pqkep" });
  });

  it("unknown-категории и пустые обороты → yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      unknownEmployees: 3,
      revenueYearsFilled: { previous: false, current: true },
    });
    const keys = r.tasks.map((t) => t.key).sort();
    expect(keys).toEqual(["revenue", "unknown-employees"]);
    expect(r.tasks.every((t) => t.severity === "yellow")).toBe(true);
  });

  it("неполный профиль → yellow-задача на /pqkep/profile", () => {
    const r = computeReadiness({ ...baseInput, profileComplete: false });
    expect(r.tasks[0]).toMatchObject({ key: "profile", severity: "yellow", href: "/pqkep/profile" });
  });

  it("red-задачи сортируются перед yellow", () => {
    const r = computeReadiness({
      ...baseInput,
      profileComplete: false,
      driversMissingAusweis: 1,
    });
    expect(r.tasks.map((t) => t.severity)).toEqual(["red", "yellow"]);
  });

  it("percent не бывает NaN на пустом входе", () => {
    const r = computeReadiness({
      ...baseInput,
      nachweise: Object.fromEntries(
        Object.keys(baseInput.nachweise).map((k) => [k, "missing"]),
      ) as ReadinessInput["nachweise"],
      driversMissingAusweis: 5,
      unknownEmployees: 15,
      revenueYearsFilled: { previous: false, current: false },
      profileComplete: false,
    });
    expect(r.percent).toBe(0);
    expect(Number.isFinite(r.percent)).toBe(true);
  });
});
```

- [ ] **Step 2:** red-прогон (модуля нет).

- [ ] **Step 3: Реализация**

```ts
// src/lib/pqkep/readiness.ts — индекс готовности к преквалификации. No I/O.
// § 2a-покрытие добавится этапом 5 (уведомления) отдельным чек-пунктом.
import type { PqDocumentType } from "@/types/database";
import type { NachweisStatus } from "./nachweise";

export type ReadinessInput = {
  /** Статус свежайшей записи каждого типа (worst-of по кассам для krankenkasse). */
  nachweise: Record<PqDocumentType, NachweisStatus>;
  driversMissingAusweis: number;
  unknownEmployees: number;
  /** Заполнены ли обороты прошлого и текущего года (total и kep не null). */
  revenueYearsFilled: { previous: boolean; current: boolean };
  /** Rechtsform + адрес (street, plz, ort) + Ansprechpartner + ≥1 Auftraggeber. */
  profileComplete: boolean;
};

export type ReadinessTask = {
  key: string;
  severity: "red" | "yellow";
  /** i18n-ключ заголовка задачи; для doc-* — ключ pqDoc<Type> кладём в docNameKey. */
  labelKey: string;
  docType?: PqDocumentType;
  count?: number;
  href: string;
};

export type Readiness = {
  percent: number;
  passed: number;
  total: number;
  tasks: ReadinessTask[]; // red первыми
};

export function computeReadiness(input: ReadinessInput): Readiness {
  const tasks: ReadinessTask[] = [];
  let passed = 0;
  let total = 0;

  // 10 чек-пунктов справок: ok/not_required = pass; expiring = yellow; missing/expired = red.
  for (const [docType, status] of Object.entries(input.nachweise) as [PqDocumentType, NachweisStatus][]) {
    total++;
    if (status === "ok" || status === "not_required") {
      passed++;
      continue;
    }
    tasks.push({
      key: `doc-${docType}`,
      severity: status === "expiring" ? "yellow" : "red",
      labelKey: status === "expiring" ? "pqTaskDocExpiring" : status === "expired" ? "pqTaskDocExpired" : "pqTaskDocMissing",
      docType,
      href: "/pqkep/documents",
    });
  }

  // Водители без действующего Ausweis — красное: штраф-риск § 2a SchwarzArbG.
  total++;
  if (input.driversMissingAusweis === 0) passed++;
  else
    tasks.push({
      key: "ausweis",
      severity: "red",
      labelKey: "pqTaskAusweis",
      count: input.driversMissingAusweis,
      href: "/pqkep",
    });

  // Некатегоризированные сотрудники портят матрицу анкеты.
  total++;
  if (input.unknownEmployees === 0) passed++;
  else
    tasks.push({
      key: "unknown-employees",
      severity: "yellow",
      labelKey: "pqTaskUnknown",
      count: input.unknownEmployees,
      href: "/pqkep/data",
    });

  // Обороты прошлого и текущего года (один чек-пункт).
  total++;
  if (input.revenueYearsFilled.previous && input.revenueYearsFilled.current) passed++;
  else tasks.push({ key: "revenue", severity: "yellow", labelKey: "pqTaskRevenue", href: "/pqkep/data" });

  // Полнота профиля фирмы.
  total++;
  if (input.profileComplete) passed++;
  else tasks.push({ key: "profile", severity: "yellow", labelKey: "pqTaskProfile", href: "/pqkep/profile" });

  tasks.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
  return {
    percent: total === 0 ? 100 : Math.round((passed / total) * 100),
    passed,
    total,
    tasks,
  };
}
```

- [ ] **Step 4:** тесты PASS; `npx tsc --noEmit`; `npm run test:run`.
- [ ] **Step 5: Commit** — `feat(pqkep): индекс готовности computeReadiness (чистая логика + тесты)`.

---

### Task 2: i18n этапа 3

- [ ] **Step 1:**

```bash
npm run i18n:add -- pqReadiness "PQ-Bereitschaft" "Готовность к PQ" "Pregătire PQ" "PQ readiness" "PQ hazırlık" "Gotowość PQ"
npm run i18n:add -- pqTasksLeft "{count} Aufgaben bis zur Bereitschaft" "{count} задач до готовности" "{count} sarcini până la pregătire" "{count} tasks to ready" "hazır olmaya {count} görev" "{count} zadań do gotowości"
npm run i18n:add -- pqAllReady "Bereit für die Präqualifikation" "Готово к преквалификации" "Gata de precalificare" "Ready for prequalification" "Ön yeterliğe hazır" "Gotowe do prekwalifikacji"
npm run i18n:add -- pqTaskDocMissing "{name} fehlt" "{name}: отсутствует" "{name} lipsește" "{name} missing" "{name} eksik" "{name}: brak"
npm run i18n:add -- pqTaskDocExpired "{name} abgelaufen" "{name}: просрочена" "{name} expirat" "{name} expired" "{name} süresi doldu" "{name}: wygasł"
npm run i18n:add -- pqTaskDocExpiring "{name} läuft bald ab" "{name}: скоро истекает" "{name} expiră curând" "{name} expiring soon" "{name} yakında doluyor" "{name}: wkrótce wygasa"
npm run i18n:add -- pqTaskAusweis "{count} Fahrer ohne gültigen Ausweis" "{count} водителей без действующего Ausweis" "{count} șoferi fără Ausweis valabil" "{count} drivers without valid Ausweis" "{count} sürücüde geçerli Ausweis yok" "{count} kierowców bez ważnego Ausweis"
npm run i18n:add -- pqTaskUnknown "{count} Beschäftigte ohne Kategorie" "{count} сотрудников без категории" "{count} angajați fără categorie" "{count} employees without category" "{count} çalışanın kategorisi yok" "{count} pracowników bez kategorii"
npm run i18n:add -- pqTaskRevenue "Umsätze unvollständig" "Обороты заполнены не полностью" "Cifre de afaceri incomplete" "Revenue incomplete" "Cirolar eksik" "Obroty niekompletne"
npm run i18n:add -- pqTaskProfile "Unternehmensdaten unvollständig" "Данные фирмы заполнены не полностью" "Datele firmei incomplete" "Company data incomplete" "Firma bilgileri eksik" "Dane firmy niekompletne"
npm run i18n:add -- pqSectionsTitle "Bereiche" "Разделы" "Secțiuni" "Sections" "Bölümler" "Sekcje"
npm run i18n:add -- pqBurning "Sofort handeln" "Требует действий" "Acțiune imediată" "Act now" "Hemen harekete geç" "Wymaga działania"
npm run i18n:add -- pqNachweiseCount "{ok} von {total} aktuell" "{ok} из {total} актуальны" "{ok} din {total} valabile" "{ok} of {total} current" "{ok}/{total} güncel" "{ok} z {total} aktualnych"
npm run i18n:add -- pqVehiclesSummary "{under} bis 3,5 t · {over} ab 3,5 t" "{under} до 3,5 т · {over} от 3,5 т" "{under} până la 3,5 t · {over} peste 3,5 t" "{under} up to 3.5 t · {over} above 3.5 t" "{under} 3,5 t altı · {over} 3,5 t üstü" "{under} do 3,5 t · {over} od 3,5 t"
```
(существующие ключи `pqProfileLink`, `pqDataLink`, `pqDocumentsLink`, `pqDrivers`, `pqAusweisOk`, `pqAusweisMissing`, `employees`, `fleet`, `exportExcel` — переиспользуются.)

- [ ] **Step 2:** паритет-тест PASS; commit `feat(pqkep): i18n экрана готовности`.

---

### Task 3: Редизайн `/pqkep` (S1) + кольцо

**Files:**
- Create: `src/components/pqkep/readiness-ring.tsx`
- Modify: `src/app/(app)/pqkep/page.tsx` (полная пересборка контента)

- [ ] **Step 1: Кольцо** (серверный компонент, CSS conic-gradient, цвет по проценту):

```tsx
// src/components/pqkep/readiness-ring.tsx — кольцо готовности (без JS, чистый CSS).
export function ReadinessRing({ percent, label }: { percent: number; label: string }) {
  const hue = percent >= 90 ? "var(--success)" : percent >= 60 ? "var(--warning)" : "var(--danger)";
  return (
    <div
      className="grid size-24 shrink-0 place-items-center rounded-full"
      style={{ background: `conic-gradient(${hue} ${percent}%, var(--muted) ${percent}% 100%)` }}
      role="img"
      aria-label={`${label}: ${percent}%`}
    >
      <div className="grid size-[4.5rem] place-items-center rounded-full bg-card text-center">
        <span className="text-xl font-bold tabular-nums">{percent}%</span>
      </div>
    </div>
  );
}
```
(проверь имена CSS-переменных в `src/app/globals.css`: `--success`, `--warning`, `--danger`, `--muted` — если warning/danger отсутствуют как переменные, взять из тех, что есть, или tailwind-токены через классы с inline-style только для conic.)

- [ ] **Step 2: Пересборка страницы.** Сохранить: гард, заголовок, кнопку Excel-экспорта. Новый состав (по макету S1):
  1. **Карточка готовности**: `ReadinessRing` + справа `pqReadiness` и `pqTasksLeft {count}` (или `pqAllReady` при 0 задач).
  2. **«Требует действий»** (`pqBurning`, только если задачи есть): список `readiness.tasks` — точка-«ампель» (danger/warning), текст `tFormat(locale, task.labelKey, { name: task.docType ? t(locale, DOC_NAME_KEY[task.docType]) : "", count: task.count ?? 0 })`, ссылка `task.href`. Плюс — пофамильный список водителей без Ausweis из `summary.drivers.missing` (ссылки на `/employees/{id}`), как в старом блоке.
  3. **«Разделы»** (`pqSectionsTitle`) — четыре строки-ссылки со статусом справа:
     - `pqProfileLink` → `/pqkep/profile` (✓ или yellow-бейдж `pqTaskProfile`);
     - `pqDataLink` → `/pqkep/data` (✓ или бейджи unknown/revenue);
     - `pqDocumentsLink` → `/pqkep/documents` (`pqNachweiseCount {ok} {total}`, total = требуемые типы);
     - `fleet` (не ссылка или ссылка на /fleet): `pqVehiclesSummary {under} {over}`.
  4. **Сотрудники/водители**: компактная строка `employees · N` + `pqDrivers`: `pqAusweisOk`/`pqAusweisMissing` цифры (детальный список сотрудников больше не нужен — он в /pqkep/data и /employees; удалить старый `<details>`-блок).
  Данные: `Promise.all([getPqKepSummary, getPqYearData, getPqNachweise, getPqProfile])`; сборка `ReadinessInput`:
  - `nachweise`: свежайшая запись на тип из `getPqNachweise().documents` (worst-of по label для krankenkasse — тот же алгоритм, что в `nachweis-card.tsx`: вынеси общий хелпер `latestByTypeAndLabel`/`worstStatusForType` в `src/lib/pqkep/nachweise.ts`, чтобы страница, карточка и напоминания не расходились — рефактор разрешён, обнови и `nachweis-card.tsx`, и блок 9 в `src/lib/reminders/query.ts`, если хелпер применим без изменения их поведения);
  - `driversMissingAusweis` = `summary.drivers.missing.length`;
  - `unknownEmployees` = `yearData.unknownCount`;
  - `revenueYearsFilled`: у `yearData.revenues[годы[1]]` и `[годы[2]]` `total_cents !== null && kep_cents !== null`;
  - `profileComplete` = profile && legal_form && street && postal_code && city && contact_name && clients.length > 0.
  `DOC_NAME_KEY: Record<PqDocumentType, string>` — если уже есть маппинг в reminders/query.ts (pqDocName) — вынеси его в `nachweise.ts` как экспорт и переиспользуй везде (единый источник).

- [ ] **Step 3: Проверки** tsc/lint/test:run.

- [ ] **Step 4: Живая проверка** (dev :3000, Playwright, `eval@kepwise.local`/`kepwise-demo`, скриншот себе для оценки): на сеяных данных ожидается: кольцо ~50-60% (7 missing... точно: справки ok=3 (handelsregister, bg_verkehr, gueterkraft not_required) + expiring kk (fail) + expired finanzamt (fail) + 5 missing (gewerbeanmeldung, bnetza, ihk, gzr, eigenerklaerungen) → 3+1 not_required=4 pass из 10; ausweis pass (все с Ausweis в сиде); unknown pass (все категоризированы); revenue pass (сид заполняет 3 года); profile pass (сид полный) → 8/14 = 57%); «Требует действий»: 5 красных missing + 1 красная expired + 1 жёлтая expiring; секции со статусами; мобильная ширина по умолчанию НЕ менять (не resize). Сверь глазами с макетом S1 (тёмная тема, карточки bg-card rounded-2xl). Прибраться: вкладки/артефакты/dev.
- [ ] **Step 5: Commit** — `feat(pqkep): экран «Центр готовности» (кольцо, задачи, секции)`.

---

### Task 4: Финал этапа

- [ ] `npm run lint && npm run test:run && npm run build` — зелёные.
- [ ] Экспорт Excel: добавить в начало`rows` строку готовности `[tt("compliance"), tt("pqReadiness"), readiness.percent + "%"]` — маленькое дополнение `src/app/api/pqkep/export/route.ts` (пересчитать readiness там же по тем же query-функциям; если это раздувает роут — допустимо отложить в этап 4 с пометкой в отчёте).
- [ ] Commit при изменениях экспорта: `feat(pqkep): готовность в Excel-экспорте`.

## Вне этапа 3
- PDF-отчёт (обложка+Ampel+Datenblatt) и вкладка «Отчёты» — этап 4.
- § 2a-покрытие в readiness — этап 5 (добавит чек-пункт и i18n).
