# «—» у курьера = рабочий день: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** День курьера с «—» в листе курьеров считается рабочим. С нормой FLEX он идёт в план (как сейчас). Без нормы FLEX машина с такими днями не получает «перепробег» и «план неполный», только «Проверь показания пробега». Отпуск и больничный без подмены — как сейчас.

**Architecture:** Условия дня FLEX выносятся в `courierDashDays` (`plan-attribution.ts`) и считаются для всех машин. Дни с «—» машин без нормы уходят в чистую `monthKm` (`month-km.ts`) отдельным списком, и она решает: «проверь показания» или молчание. Сервер только передаёт этот список. Окно пересчёта K не меняется.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-courier-dash-day-worked-design.md`

## Global Constraints

- Для всех фирм, без новой настройки.
- Закрытые месяцы не трогаются. Окно пересчёта K (`kWindowMonths`) не меняется.
- Вид `plan_gaps` остаётся для дней отпуска, больничного и без водителя (№464). Он не выдаётся только машине без нормы FLEX с днями «—» на отрезке.
- «Проверь показания» (`readings`, факт ≥ `KM_READINGS_FACTOR` × щедрый план) выдаётся и без нормы (№465).
- Новые и изменённые i18n-тексты — во всех 6 локалях (de, ru, ro, en, tr, pl).
- `app-guide.ts` правится в том же коммите, что и поведение.

## Review Focus

1. Машина без нормы, у которой в месяце и дни «—», и отпуск водителя: молчит (кроме `readings`). Тест — Task 2.
2. Живая находка «план неполный» или «перепробег» в окне K у машины без нормы с днями «—» после пересчёта гаснет: `no_flex_norm` входит в `unsupported`. Тест — Task 2, уровень `monthKmPass`.
3. Дни «—» вне отрезка показаний (до первого или после последнего) не влияют. Тест — Task 2.
4. Календарь не подан (`workdays` undefined) — поведение прежнее, дни «—» не влияют. Тест — Task 2.
5. У машины с нормой FLEX `dashDays` пуст: её дни «—» уже в плане, двойного учёта нет. Тест — Task 1.

---

### Task 1: `courierDashDays` и дни «—» в `buildDriverDays`

**Files:**
- Modify: `src/lib/fuel-audit/plan-attribution.ts:100-252`
- Modify: `src/lib/fuel-audit/findings-server.ts:1097-1111` (приём нового результата)
- Test: `src/lib/fuel-audit/plan-attribution.test.ts`

**Interfaces:**
- Produces: `courierDashDays(p: Omit<FlexDayInput, "norm">): string[]` — дни, где выполнены условия 2–10 из комментария над `flexDaysForVehicle`, в порядке `workdays`.
- Produces: `flexDaysForVehicle(p)` — `norm === null ? [] : courierDashDays(p).map(...)`, поведение прежнее.
- Produces: `buildPlanDays(p: BuildDriverDaysInput): { driverDays: Record<string, DriverDay[]>; dashDays: Record<string, string[]> }`. `dashDays[v]` заполнен только у машин, чья локация без нормы (у остальных `[]`). `buildDriverDays(p)` остаётся обёрткой: `buildPlanDays(p).driverDays`.

Комментарий F3 в `buildDriverDays` («нормы нет — историю статусов не разбираем») больше не верен: `offRoadDays` теперь нужен всем машинам. Переписать комментарий.

- [ ] **Step 1: Тесты.** В `plan-attribution.test.ts`:
  - `courierDashDays` на входе из существующего теста `flexDaysForVehicle` (строка ~125) даёт те же дни, что `flexDaysForVehicle(...).map(d => d.day)` при норме 200;
  - `flexDaysForVehicle` с `norm: null` → `[]` (как сейчас);
  - `buildPlanDays` на неделе из теста строки ~212: локация без нормы → `dashDays[v]` равен дням курьера без тура, `driverDays[v]` без строк `flex`; та же неделя с нормой 200 → `dashDays[v]` пуст, строки `flex` есть.
- [ ] **Step 2:** `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts 2>&1 | tail -n 30` → FAIL (нет функций).
- [ ] **Step 3: Реализовать.** В `findings-server.ts` вызвать `buildPlanDays`, сохранить `dashDays` (при `planFailed` — `{}`), `driverDays` использовать как раньше.
- [ ] **Step 4:** `npx vitest run src/lib/fuel-audit 2>&1 | tail -n 30` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/plan-attribution.ts src/lib/fuel-audit/plan-attribution.test.ts src/lib/fuel-audit/findings-server.ts
git commit -m "feat(fuel-audit): дни «—» курьера считаются и без нормы FLEX"
```

### Task 2: `monthKm` — машина без нормы с днями «—»

**Files:**
- Modify: `src/lib/fuel-audit/month-km.ts` (`MonthKmSilence`, `monthKm`, `monthKmPass`, комментарии `KmKind` и `monthKmPass`)
- Modify: `src/lib/fuel-audit/findings-server.ts:1182-1196`
- Test: `src/lib/fuel-audit/month-km.test.ts`

**Interfaces:**
- Consumes: `dashDays` из Task 1.
- Produces: `monthKm(p: { …как сейчас; dashDays?: readonly string[] })`; `MonthKmSilence` + `"no_flex_norm"`; `monthKmPass(p: { …; dashDaysOf?: (vehicleId: string) => readonly string[] })`.

Логика в `monthKm` после расчёта `generous` (всё, что выше, — без изменений):

```
dash = dashDays в [fromDay, toDay] без праздников
если workdays !== null и dash > 0:
  km >= KM_READINGS_FACTOR * generous → outcome "over", kind "readings"
  иначе                               → silent("no_flex_norm")
иначе — как сейчас (over / plan_gaps / readings / within)
```

В `monthKmPass` `no_flex_norm` идёт в `unsupported`, как `no_readings` и `short_span`.

- [ ] **Step 1: Тесты** в `month-km.test.ts` (хелпер `kind` получает `extra.dashDays`; дни «—» — рабочие дни 11–30 сентября, `part` — план на 1–10):
  - «нормы нет, есть дни „—“: перепробега и „план неполный“ нет» — `monthKm({...part, 2400, dashDays})` и `3500` → `{ outcome: "silent", reason: "no_flex_norm" }`;
  - «нормы нет, факт вдвое выше щедрого плана — проверь показания»: `6000` → `{ outcome: "over", kind: "readings" }`;
  - «дни „—“ вне отрезка показаний не влияют»: показания 01.09–10.09 нельзя (отрезок < 14 дней), поэтому план `plan("2026-09-01","2026-09-30")`, `dashDays: ["2026-10-05"]`, 3100 км → `kind: "over"`;
  - «календарь не подан»: `kind(1500, part, { workdays: null, dashDays })` → `{ outcome: "over", kind: "over" }`;
  - «отпуск без подмены — как сейчас»: `kind(2400, part)` без `dashDays` → `kind: "plan_gaps"` (существующий тест остаётся);
  - проход: `monthKmPass` с `dashDaysOf: () => dash`, машина `part` 2400 км → `findings` пуст, `unsupported` содержит `"2026-09|part"`.
- [ ] **Step 2:** `npx vitest run src/lib/fuel-audit/month-km.test.ts 2>&1 | tail -n 30` → FAIL.
- [ ] **Step 3: Реализовать** и передать в сервере `dashDaysOf: (id) => dashDays[id] ?? []`.
- [ ] **Step 4:** `npx vitest run src/lib/fuel-audit 2>&1 | tail -n 30 && npx tsc --noEmit -p . 2>&1 | tail -n 20` → зелёное.
- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/month-km.ts src/lib/fuel-audit/month-km.test.ts src/lib/fuel-audit/findings-server.ts
git commit -m "feat(fuel-audit): без нормы FLEX дни «—» не дают перепробега и «план неполный»"
```

### Task 3: Тексты, справочник, проверка старых месяцев

**Files:**
- Modify: `src/lib/i18n/messages.ts` — `fuelMonthKmNote` во всех 6 локалях
- Modify: `src/lib/assistant/app-guide.ts` (раздел «ПРОБЕГ К НОРМЕ», ~3920-3995)
- Create: `supabase/post-deploy/2026-12-06-plan-gaps-old-open-months.sql` (только чтение)

- [ ] **Step 1: `fuelMonthKmNote`:** добавить «Если норма для курьеров без тура (FLEX) не задана, день курьера с „—“ в листе курьеров считается рабочим, и о перепробеге машины не пишется — только о явной ошибке показаний (вдвое выше плана)». 6 локалей, глоссарий `docs/i18n-glossary.md` (FLEX не переводится).
- [ ] **Step 2: `app-guide.ts`:** в описании вида «план неполный» — теперь только дни отпуска, больничного или без водителя в журнале; день с «—» без нормы FLEX не даёт «перепробега» и «плана неполного», остаётся «проверь показания»; с нормой — день по норме, как было; в «МАШИНЫ В НАХОДКАХ НЕТ» добавить эту причину; с 06.12.2026.
- [ ] **Step 3: Запрос-проверка** (один запрос, строка с `ok`): число живых (`resolved_gone = false`) K-находок с `details->>'reason' = 'plan_gaps'`, у которых `period_from` раньше первого числа прошлого месяца, а месяц не закрыт (последнее событие `closed`/`reopened` в `fuel_audit_month_events` без `details.collected = true` — не `closed`). `ok = (count = 0)`. Колонки сверить по миграции 250 и таблице `fuel_audit_findings`.
- [ ] **Step 4:** `npm run test:run 2>&1 | tail -n 30 && npm run lint 2>&1 | tail -n 20` → зелёное.
- [ ] **Step 5: Commit**

```bash
git add src/lib/i18n/messages.ts src/lib/assistant/app-guide.ts supabase/post-deploy/2026-12-06-plan-gaps-old-open-months.sql
git commit -m "docs(fuel-audit): тексты и справочник про дни «—»; проверка старых открытых месяцев"
```

## После плана

`integration-seams`, затем при выпуске — `whats-new` (заметка: «пустая клетка „—“ в листе курьеров = курьер работал; выходной ставьте Frei»). Перед выпуском владелец запускает запрос из Task 3; не ноль — отдельное решение. После выпуска правило в текущем и прошлом месяце применится при ближайшем пересчёте; как запустить его сразу (сохранение настроек аудита вызывает `recomputeFindingsQuietly` с `skipClosed` — проверить, срабатывает ли без изменений) — сказать владельцу. Коммит и пуш — только по команде владельца. Миграций нет.
