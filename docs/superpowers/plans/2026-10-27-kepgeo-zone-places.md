# KEPgeo: место машины (зоны как места) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Круги зон с подписью «значок · имя · число машин» всегда на живой карте KEPgeo, тип места у зоны (хранится в KEPwise), и «Depot Nord · с 17:30» вместо «стоит с 17:30» в списке у машины внутри зоны. Метки машин не меняются.

**Architecture:** Тип зоны — новая таблица `kepgeo_zone_kinds` (ключ: организация подключения + id зоны у провайдера), читается и пишется только сервисным ключом внутри уже существующих server actions зон. «Машина внутри зоны» и счётчики — чистые функции на клиенте от точек живого опроса и списка зон; список зон поднимается из `ZonesPanel` в `KepgeoScreen` и читается один раз на монтирование. Слой карты рисует круги цветом типа всегда и добавляет подписи-аннотации поверх меток.

**Tech Stack:** Next.js App Router (см. `node_modules/next/dist/docs/`), React 19, Supabase (Postgres + RLS), MapKit JS 5.x (`src/lib/maps/mapkit-client.ts`), vitest + @testing-library/react, Tailwind + `globals.css`.

**Spec:** `docs/superpowers/specs/2026-10-27-kepgeo-zone-places-design.md` — план ссылается на его параграфы (§), исполнитель читает оба.

## Global Constraints

- Ветка `feat/kepgeo-zone-places`; одна сессия — одна ветка. Перед началом `git fetch origin && npm run prepare`.
- **Коммиты — только по решению владельца** (AGENTS.md «Коммит/пуш только когда пользователь попросил»): шаги «Commit» ниже исполняются, только если владелец разрешил коммитить по задачам; иначе накапливаем в рабочем дереве и коммитим списком файлов (не `git add -A`) в конце.
- Новая миграция — `supabase/migrations/20261027120000_277_kepgeo_zone_kinds.sql`; номер 277 проверен по всем `origin/*` 27.10. После неё `npm run db:reset` — **одной сессией и с предупреждением владельцу** (стек общий).
- Каждый i18n-ключ — во все 6 локалей через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; локаль — через `useI18n()` / `resolveLocale`.
- Ошибки из server actions — `new ActionError("код")`, на клиенте `errorCode(e)`.
- Любой `.delete()` — с `.select(...)`; любой `.update()` по строке — с полным ключом.
- Даты/время в строках списка — через `time()` экрана (`whenLabel`), без `toISOString().slice`.
- Метки машин (`markerElement`, `.kg-marker*`, `markerSignature`) **не трогать** (решение владельца 1).
- Коды типов: `depot | workshop | home | parking | customer | other`; цвета — таблица § 3.1 спека, копировать оттуда.
- `src/lib/assistant/app-guide.ts` правится в том же коммите, что экран (AGENTS.md).
- Временные артефакты (скриншоты, `.playwright-mcp/`) убрать за собой.

## Review Focus

Случаи, которые спек подразумевает, но ни один тест ниже сам не поймал бы; у каждого — тест в задаче-владельце:

1. Две зоны «дом» в одной точке с одним радиусом: фургон должен попасть к своему водителю, не к «первому по имени» (§ 4) — тест в задаче 1.
2. Точка ровно на границе круга (`d === radiusM`) — внутри; на 1 м дальше — вне — тест в задаче 1.
3. Трекер молчит > 72 ч в депо: место у строки есть, в счётчике подписи машины нет — тест в задаче 1.
4. Изменили только тип зоны: к провайдеру не ходим — тест `zoneGeometryChanged` в задаче 1 и тест панели в задаче 6.
5. `kindSaved: false` при создании: форма закрывается, список перечитан, жёлтая строка, повторного «Сохранить» нет — тест панели в задаче 6.

---

### Task 1: Чистая логика — типы мест, «внутри зоны», счётчики

**Files:**
- Create: `src/lib/telematics/geo.ts`
- Modify: `src/lib/telematics/positions-sync.ts:88-95` (перенос `metersBetween`)
- Modify: `src/lib/telematics/kepgeo-zones.ts`
- Test: `src/lib/telematics/kepgeo-zones.test.ts`, `src/lib/telematics/geo.test.ts`

**Interfaces:**
- Produces (`geo.ts`): `export function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number` — тело переезжает из `positions-sync.ts`, там остаётся `export { metersBetween } from "./geo"` (сайты вызова не меняются).
- Produces (`kepgeo-zones.ts`):
  - `export const KEPGEO_ZONE_KINDS = ["depot","workshop","home","parking","customer","other"] as const; export type KepgeoZoneKind = (typeof KEPGEO_ZONE_KINDS)[number];`
  - `export function isZoneKind(v: unknown): v is KepgeoZoneKind`
  - `KepgeoZone` получает `kind: KepgeoZoneKind | null` (`parseZone` ставит `null` — у провайдера типа нет).
  - `ZoneInput` получает `kind: KepgeoZoneKind`; `validateZoneInput` незнакомый/пустой `kind` приводит к `"other"` (не отказ).
  - `export function zoneKindOf(z: Pick<KepgeoZone, "kind">): KepgeoZoneKind` — `null → "other"`.
  - `export const HOME_RADIUS_DEFAULT_M = 60; export const ZONE_FILL_MAX_RADIUS_M = 1000; export const SAME_RADIUS_TOLERANCE_M = 10;`
  - `export const ZONE_KIND_COLORS: Record<KepgeoZoneKind, { dark: string; light: string }>` — значения из § 3.1.
  - `export const ZONE_KIND_LABEL_KEY: Record<KepgeoZoneKind, string>` → `kgZoneKindDepot … kgZoneKindOther`.
  - `export interface ZonePoint { lat: number; lon: number; unmatched: unknown; driverName: string | null; silentLong?: boolean }`
  - `export function zoneOfPoint(p: ZonePoint, zones: readonly KepgeoZone[]): KepgeoZone | null` — § 4: `unmatched` → null; внутри если `metersBetween ≤ radiusM`; несколько — меньший радиус; радиусы в пределах `SAME_RADIUS_TOLERANCE_M` — зона, в имени которой есть слово из `driverName` (слова ≥ 3 букв, без регистра, диакритика снята через `normalize("NFD")`), иначе первая по имени (`localeCompare`).
  - `export function zoneCounts(points: readonly ZonePoint[], zones: readonly KepgeoZone[]): Map<string, number>` — ключ `zone.id`; точки с `silentLong === true` не считаются; зоны с нулём в карте отсутствуют.
  - `export function zoneGeometryChanged(prev: Pick<KepgeoZone, "name" | "lat" | "lon" | "radiusM">, next: ZoneInput): boolean` — строгое сравнение четырёх полей.

- [ ] **Step 1: Тесты `geo.test.ts`**

```ts
it("metersBetween: Berlin Hbf → Alexanderplatz ≈ 2.1 km", () => {
  expect(metersBetween({ lat: 52.525, lon: 13.369 }, { lat: 52.5219, lon: 13.4132 })).toBeCloseTo(3000, -3); // в пределах ±500 м
});
it("metersBetween: та же точка — 0", () => expect(metersBetween(A, A)).toBe(0));
```

- [ ] **Step 2: Тесты в `kepgeo-zones.test.ts`** (новый `describe("места")`):

```ts
const depot = { id: "1", name: "Depot Nord", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: [], kind: "depot" as const };
const home = { ...depot, id: "2", name: "Zuhause · Müller", radiusM: 60, kind: "home" as const }; // тот же центр
const home2 = { ...home, id: "3", name: "Zuhause · Schmidt" };
const pt = (over: Partial<ZonePoint>): ZonePoint => ({ lat: 52.5, lon: 13.4, unmatched: null, driverName: null, ...over });

it("parseZone: kind null, validateZoneInput: незнакомый kind → other", …);
it("isZoneKind: 'parking' да, 'garage' нет", …);
it("zoneOfPoint: на границе внутри, на метр дальше — вне", () => {
  const edge = pointAtDistance(depot, 300); // helper в тесте: сдвиг по широте на 300 / 111_320 градуса
  expect(zoneOfPoint(pt(edge), [depot])?.id).toBe("1");
  expect(zoneOfPoint(pt(pointAtDistance(depot, 301)), [depot])).toBeNull();
});
it("zoneOfPoint: вложенные — меньший радиус", () => expect(zoneOfPoint(pt({}), [depot, home])?.id).toBe("2"));
it("zoneOfPoint: равные радиусы — по фамилии водителя", () => {
  expect(zoneOfPoint(pt({ driverName: "Anna Schmidt" }), [home, home2])?.id).toBe("3");
  expect(zoneOfPoint(pt({ driverName: "Томас Мюллер" }), [home, home2])?.id).toBe("2"); // Müller ≠ Мюллер — нет совпадения → первая по имени
});
it("zoneOfPoint: unmatched → null; пустые зоны → null", …);
it("zoneCounts: silentLong не считается, нули не возвращаются", () => {
  const m = zoneCounts([pt({}), pt({ silentLong: true }), pt({ lat: 53 })], [depot]);
  expect(m.get("1")).toBe(1); expect(m.size).toBe(1);
});
it("zoneGeometryChanged: только kind — false; радиус — true", …);
```

- [ ] **Step 3: Запустить — убедиться, что падают** — `npx vitest run src/lib/telematics/kepgeo-zones.test.ts src/lib/telematics/geo.test.ts` → FAIL (нет экспортов).

- [ ] **Step 4: Реализовать** `geo.ts` (перенос), экспорты из Interfaces в `kepgeo-zones.ts`. `ZONE_KIND_COLORS` — буквально из § 3.1.

- [ ] **Step 5: Запустить тесты** — те же два файла PASS; `npx tsc --noEmit` — ошибки только там, где `ZoneInput`/`KepgeoZone` теперь требуют `kind` (их чинят задачи 3, 5, 6; здесь зафиксировать список файлов).

- [ ] **Step 6: Commit** (если разрешено): `git add src/lib/telematics/geo.ts src/lib/telematics/geo.test.ts src/lib/telematics/positions-sync.ts src/lib/telematics/kepgeo-zones.ts src/lib/telematics/kepgeo-zones.test.ts && git commit -m "feat(kepgeo): zone kinds, zoneOfPoint, zoneCounts (pure)"`

---

### Task 2: Миграция 277 — `kepgeo_zone_kinds`

**Files:**
- Create: `supabase/migrations/20261027120000_277_kepgeo_zone_kinds.sql`

**Interfaces:**
- Produces: таблица `public.kepgeo_zone_kinds(organization_id uuid, zone_id text, kind text, created_at, updated_at)`, PK `(organization_id, zone_id)`; select-политика для `authenticated` по паттерну 183; insert/update/delete — только сервисный ключ.

- [ ] **Step 1: Вызвать скилл `new-migration`** и написать файл по его шаблону. Шапка: зачем (место машины, 27.10), решение «тип в KEPwise, а не у Telematic», «справочник в коде, не CHECK» (прогулка п. 1, образец 183), «не история — правится на месте». Тело — ровно SQL из спека § 5.1 (таблица, комментарий, `set_updated_at` триггер, RLS, revoke, комментарий про единственный путь чтения сервисным ключом).

- [ ] **Step 2: Предупредить владельца в чате и выполнить `npm run db:reset`** (скилл `local-stack`: Kong после reset, сид читает `.env.local`). Ожидание: reset без ошибок, сид прошёл.

- [ ] **Step 3: `npm run qa:grants && npm run qa:rls`** → обе зелёные; таблица в отчёте `qa:rls` с одной select-политикой.

- [ ] **Step 4: Агент `migration-guard`** на файл 277 → замечаний нет или они внесены.

- [ ] **Step 5: Commit** (если разрешено): `git add supabase/migrations/20261027120000_277_kepgeo_zone_kinds.sql && git commit -m "feat(db): kepgeo_zone_kinds (277)"`

**Облако:** текст миграции и запрос-проверку (`select count(*) from public.kepgeo_zone_kinds;` и `select policyname from pg_policies where tablename='kepgeo_zone_kinds';`) отдать владельцу полным текстом **до пуша** зависимого кода; `supabase/CLOUD.md` обновляется только `npm run qa:cloud`.

---

### Task 3: Server actions — тип читается, пишется, не уходит провайдеру

**Files:**
- Modify: `src/lib/actions/kepgeo-zones.ts`
- Test: `src/lib/actions/kepgeo-zones.test.ts` (новый; мокаются `firmContext`, `createAdminClient`, `finishCommandLog` — образец моков: `src/components/kepgeo/kepgeo-screen-live.test.tsx` и соседние тесты действий KEPgeo, напр. `src/lib/telematics/kepgeo-locks.test.ts`)

**Interfaces:**
- Consumes: задача 1 (`KepgeoZoneKind`, `isZoneKind`, `zoneGeometryChanged`, `ZoneInput.kind`).
- Produces:
  - `listZones(): Promise<KepgeoZone[]>` — `kind` сшит из таблицы, у зон без строки `null`.
  - `createZone(input: ZoneInput): Promise<{ zone: KepgeoZone; kindSaved: boolean }>`
  - `updateZone(id: string, input: ZoneInput, prev: Pick<KepgeoZone, "name" | "lat" | "lon" | "radiusM">): Promise<{ kindSaved: boolean }>`
  - `deleteZone(id: string): Promise<void>` — сигнатура прежняя, после провайдера стирает строку типа.
  - внутренние: `readZoneKinds(connOrgId: string, zoneIds: string[]): Promise<Map<string, KepgeoZoneKind>>`, `writeZoneKind(connOrgId: string, zoneId: string, kind: KepgeoZoneKind): Promise<boolean>` (upsert `onConflict: "organization_id,zone_id"`; `false` при ошибке, ошибка в `console.error`), `providerBody(v: ZoneInput): Omit<ZoneInput, "kind">`.

- [ ] **Step 1: Тесты**

```ts
it("listZones сшивает kind по zone_id, без строки — null", …);           // admin .from("kepgeo_zone_kinds").select().eq().in() → [{zone_id:"1",kind:"depot"}]
it("createZone не шлёт kind провайдеру и пишет тип по id из ответа", …); // ctx.call вызван с body без поля kind; upsert с (connOrgId, "9", "home")
it("createZone: upsert упал → kindSaved:false, зона возвращена", …);
it("updateZone: геометрия не менялась → ctx.call не вызван, журнал не писан, upsert есть", …);
it("updateZone: радиус изменился → PUT без kind, затем upsert", …);
it("deleteZone стирает строку типа с .select", …);
```

- [ ] **Step 2: Запустить — FAIL** (`npx vitest run src/lib/actions/kepgeo-zones.test.ts`).

- [ ] **Step 3: Реализовать.** В `createZone` ветку «201 без тела» (`created ?? { id: "" … }`) убрать: контракт `docs/v1-api.md` Telematic (POST → 201 с телом) — тело всегда есть; если `parseZones([r.body])[0]` всё же `undefined` — вернуть зону из ввода с `id: ""` и `kindSaved: false`, тип не писать. Комментарий в шапке файла: тип зоны живёт в `kepgeo_zone_kinds`, читается сервисным ключом после гарда (депо не член компании), смена только типа — не команда провайдеру и не строка журнала (§ 3.6).

- [ ] **Step 4: Тесты PASS; `npx tsc --noEmit`** — вызовы в `zones-panel.tsx` ещё красные (задача 6), остальное зелёное.

- [ ] **Step 5: Commit** (если разрешено): `git add src/lib/actions/kepgeo-zones.ts src/lib/actions/kepgeo-zones.test.ts && git commit -m "feat(kepgeo): zone kind read/write in zone actions"`

---

### Task 4: i18n-ключи и значки типов

**Files:**
- Modify: `src/lib/i18n/messages.ts` (только через `npm run i18n:add`)
- Modify: `src/components/ui/app-icon.tsx` (union `AppIconName` + записи)
- Create: `src/components/kepgeo/zone-kind.tsx`
- Test: `src/components/kepgeo/zone-kind.test.tsx`

**Interfaces:**
- Produces (`zone-kind.tsx`):
  - `export const ZONE_KIND_ICON: Record<KepgeoZoneKind, AppIconName>` = depot→`warehouse`, workshop→`wrench`, home→`house`, parking→`parking`, customer→`store`, other→`pin`.
  - `export function zoneKindColor(kind: KepgeoZoneKind, dark: boolean): string` — из `ZONE_KIND_COLORS`.
  - `export function ZoneKindIcon({ kind, className }: { kind: KepgeoZoneKind; className?: string })` — `<AppIcon name={ZONE_KIND_ICON[kind]} … />`.
  - `export function ZonePlace({ zone, className }: { zone: KepgeoZone; className?: string })` — `<span>` c `ZoneKindIcon` и именем, цвет через `style={{ color: zoneKindColor(…) }}` с учётом темы (`useTheme`/класс `dark` — как делает `live-map.tsx` для `dark`).
- Новые значки в `app-icon.tsx`: `warehouse`, `house`, `parking`, `store`, `pin` — линейные path в стиле соседей (24×24, stroke).

- [ ] **Step 1: Добавить ключи** (одна команда на ключ; немецкие формы — § 7 спека):

| key | de | ru | en |
|---|---|---|---|
| kgZoneKind | Was ist das für ein Ort? | Что это за место | What kind of place is this? |
| kgZoneKindDepot | Depot | Депо | Depot |
| kgZoneKindWorkshop | Werkstatt | Мастерская | Workshop |
| kgZoneKindHome | Zuhause | Дом | Home |
| kgZoneKindParking | Stellplatz | Стоянка | Parking |
| kgZoneKindCustomer | Kunde | Клиент | Customer |
| kgZoneKindOther | Sonstiges | Другое | Other |
| kgZoneKindHint | Der Typ bestimmt Symbol und Farbe des Ortes auf der Karte und in der Fahrzeugliste. | Тип определяет значок и цвет места на карте и в списке машин. | … |
| kgZoneKindMissing | Ortstyp angeben | Укажи тип места | Set the place type |
| kgZoneKindFailed | Zone angelegt, Typ nicht gespeichert – öffne die Bearbeitung und wähle ihn erneut. | Зона создана, тип не сохранён — открой правку и выбери снова. | … |
| kgZoneKindSaved | Typ gespeichert. | Тип сохранён. | Type saved. |
| kgRowPlace | Ort | Место | Place |
| kgOutsideZones | außerhalb der Zonen | вне зон | outside zones |
| kgSinceTime | seit {time} | с {time} | since {time} |
| kgNoDataSinceTime | keine neuen Daten seit {time} | нет новых данных с {time} | no new data since {time} |

ro/tr/pl — перевести в тоне существующих `kgState*` (тон «ты», глоссарий `docs/i18n-glossary.md`). `kgZonesHint` — дописать во всех 6 локалях фразу про тип (правка существующего ключа руками в 6 местах).

- [ ] **Step 2: Тест** `zone-kind.test.tsx`: `ZONE_KIND_ICON` покрывает все `KEPGEO_ZONE_KINDS`; `zoneKindColor("depot", true) === "#a78bfa"`; рендер `<ZonePlace zone={…kind:"home"}/>` даёт текст имени и `svg`.

- [ ] **Step 3: Реализовать значки и `zone-kind.tsx`; `npm run test:run`** → паритет (`messages.test.ts`), `keys-exist.test.ts`, глоссарий зелёные.

- [ ] **Step 4: Commit** (если разрешено): `git add src/lib/i18n/messages.ts src/components/ui/app-icon.tsx src/components/kepgeo/zone-kind.tsx src/components/kepgeo/zone-kind.test.tsx && git commit -m "feat(kepgeo): zone kind i18n and icons"`

---

### Task 5: Экран — зоны в состоянии, место в строке и листе

**Files:**
- Create: `src/components/kepgeo/point-state.ts`
- Modify: `src/components/kepgeo/kepgeo-screen.tsx` (`:527-545` слой зон, `:571-580` поиск/список, `:600-612` counts, `:636-660` `<LiveMap>`, `:836-858` `PointRow` вызов, `:1075-1148` `PointRow`, `:900-920` `ZonesPanel`)
- Modify: `src/components/kepgeo/vehicle-sheet.tsx` (`:306-337` `<dl>`)
- Test: `src/components/kepgeo/point-state.test.ts`, `src/components/kepgeo/kepgeo-screen-live.test.tsx` (добавить `vi.mock("@/lib/actions/kepgeo-zones", …)`)

**Interfaces:**
- Consumes: задача 1 (`zoneOfPoint`, `zoneCounts`), задача 3 (`listZones`), задача 4 (`ZonePlace`).
- Produces:
  - `point-state.ts`: `export function pointStateParts(p: Pick<MapPoint, "state" | "silentLong" | "speedKmh" | "at">, zone: KepgeoZone | null, f: { t: (k: string) => string; tf: (k: string, p: Record<string, string | number>) => string; time: (iso: string | null) => string }): { place: KepgeoZone | null; text: string }` — § 3.4: `moving` → `{place: null, text: "едет · 48 км/ч"}` (как сейчас); `parked` в зоне → `{place: zone, text: tf("kgSinceTime")}`; `parked` вне → `{null, tf("kgStateParked")}`; quiet в зоне → `{zone, tf("kgNoDataSinceTime")}`; quiet вне → как сейчас (`kgStateStale`/`kgStateNoFix`).
  - В экране: `zones: KepgeoZone[] | null` + `reloadZones: () => Promise<void>`; `zoneByPoint: Map<string, KepgeoZone | null>`; `zoneCountById: Map<string, number>`; `PointRow` и `VehicleSheet` получают проп `zone: KepgeoZone | null`.
  - `ZonesOverlay` (в `live-map.tsx`, правится здесь в части типа) становится `{ zones: KepgeoZone[]; counts: Map<string, number>; draft: ZoneDraft | null; pick: boolean; onZonesTab: boolean }`; панель отдаёт наверх только `{ draft, pick }` (тип `ZonesDraftOverlay`).

- [ ] **Step 1: Тест `point-state.test.ts`** — пять веток из Interfaces, с `t = (k) => k`, `tf = (k, p) => \`${k}:${p.time ?? p.v}\``, `time = () => "17:30"`.

- [ ] **Step 2: FAIL**, реализовать `pointStateParts`, PASS.

- [ ] **Step 3: Экран.** Поднять состояние зон: `useEffect` — когда `status.connected && canRefresh` и зон ещё нет (`ref` «уже звали»), `listZones().then(setZones, () => setZones([]))`. `zoneByPoint`/`zoneCountById` — `useMemo` от `map.points` и `zones` (не от отфильтрованных `points`). `matches(plate, driver, zoneName)` — третий аргумент. `zonesOnMap` — всегда объект (см. Interfaces), черновик и `pick` — только при `currentTab === "zones"`. `PointRow`: вместо `stateText` — `pointStateParts`; разметка `{place && <ZonePlace zone={place} className="font-medium" />}{place && " · "}<span className={stateColor}>{text}</span>` — у места свой цвет, у хвоста прежний `stateColor`. `VehicleSheet`: `<Row label={t("kgRowPlace")} value={zone ? zone.name : t("kgOutsideZones")} />` первой строкой `<dl>` (значок — через отдельный `dd`-рендер допустим; `Row` принимает строку — добавить вариант `node?: ReactNode`).

- [ ] **Step 4: Тест экрана.** В `kepgeo-screen-live.test.tsx` добавить мок `listZones: vi.fn().mockResolvedValue([depotZone])` и кейс: точка `parked` внутри `depotZone` → в строке есть «Depot Nord» и нет текста `kgStateParked`; `listZones` вызван ровно один раз за два рендера живого опроса.

- [ ] **Step 5: `npm run test:run` и `npx tsc --noEmit`** — зелёные, кроме `zones-panel.tsx` (задача 6) и `live-map.tsx` (задача 7), если их типы ещё не подогнаны; при необходимости в этой задаче сделать минимальную подгонку сигнатур в этих двух файлах без функциональности.

- [ ] **Step 6: Commit** (если разрешено): `git add src/components/kepgeo/point-state.ts src/components/kepgeo/point-state.test.ts src/components/kepgeo/kepgeo-screen.tsx src/components/kepgeo/kepgeo-screen-live.test.tsx src/components/kepgeo/vehicle-sheet.tsx && git commit -m "feat(kepgeo): place instead of 'parked since' in list and sheet"`

---

### Task 6: Панель зон — выбор типа, 60 м для дома, мягкий исход

**Files:**
- Modify: `src/components/kepgeo/zones-panel.tsx`
- Test: `src/components/kepgeo/zones-panel.test.tsx` (новый; моки `@/lib/actions/kepgeo-zones`, `I18nProvider` как в `kepgeo-screen-live.test.tsx`)

**Interfaces:**
- Consumes: задача 3 (новые сигнатуры `createZone`/`updateZone`), задача 4 (`ZoneKindIcon`, ключи), задача 1 (`HOME_RADIUS_DEFAULT_M`, `ZONE_RADIUS_DEFAULT_M`, `KEPGEO_ZONE_KINDS`).
- Produces: пропсы `ZonesPanel` меняются: `zones: KepgeoZone[] | null`, `loadError: string | null`, `onReload: () => Promise<void>`, `onOverlay: (o: ZonesDraftOverlay) => void`, где `ZonesDraftOverlay = { draft: ZoneDraft | null; pick: boolean }` (тип объявлен в `live-map.tsx` рядом с `ZonesOverlay`, задача 5); `ZoneDraft` получает `kind: KepgeoZoneKind` — черновик рисуется цветом выбранного типа (задача 7). Собственный `listZones` и `started` удаляются.
- Форма (`Form`) получает `kind: KepgeoZoneKind` и `radiusTouched: boolean`.

- [ ] **Step 1: Тесты**

```ts
it("плитки шести типов; у новой зоны выбран «Другое»", …);
it("выбор «Дом» при нетронутом радиусе ставит 60; после ручного радиуса — не трогает", …);
it("правка только типа зовёт updateZone с prev и без PUT (мок возвращает {kindSaved:true}); примечание kgZoneKindSaved", …);
it("createZone → {kindSaved:false}: форма закрыта, onReload вызван, строка kgZoneKindFailed, кнопка Сохранить отсутствует", …);
it("зона с kind null и canEdit: подсказка kgZoneKindMissing ведёт в правку; с kind 'other' подсказки нет", …);
```

- [ ] **Step 2: FAIL → реализовать.** Плитки — `<button type="button" aria-pressed>` в `grid grid-cols-3 lg:grid-cols-6 gap-1.5`, высота ≥ 44 px, активная — рамка и фон цветом типа (`zoneKindColor`, тема). Список зон: слева круг 28 px цветом типа со значком; под именем `${t(ZONE_KIND_LABEL_KEY[kind])} · ${radiusLabel} · ${t("kgZoneAllVehicles")}`. `submit`: `if (id) { const r = await updateZone(id, v.value, prevOf(id)); … r.kindSaved ? t("kgZoneSaved") : t("kgZoneKindFailed") }`; для создания — `const r = await createZone(v.value); setForm(null); setPick(false); return r.kindSaved ? t("kgZoneCreated") : …` с тоном `err` у строки при `kindSaved:false` (`run` расширить: работа возвращает `{text, tone}`).

- [ ] **Step 3: PASS; `npm run test:run`; `npx tsc --noEmit`.**

- [ ] **Step 4: Commit** (если разрешено): `git add src/components/kepgeo/zones-panel.tsx src/components/kepgeo/zones-panel.test.tsx && git commit -m "feat(kepgeo): zone kind picker in zones panel"`

---

### Task 7: Карта — круги всегда, подписи со счётом, порядок отрисовки

**Files:**
- Modify: `src/components/kepgeo/live-map.tsx` (`:89-101` типы оверлея, `:219-222` `circle`, `:676-716` эффект меток, `:776-792` эффект зон, `:794-816` черновик)
- Modify: `src/app/globals.css` (после `.kg-zone-pin`, `:887-891`)
- Test: `src/components/kepgeo/live-map-held.test.tsx` (дополнить) + визуальная проверка

**Interfaces:**
- Consumes: задача 5 (`ZonesOverlay` с `counts`, `onZonesTab`), задача 4 (`zoneKindColor`), задача 1 (`zoneKindOf`, `ZONE_FILL_MAX_RADIUS_M`).
- Produces (внутренние): `zoneLabelElement(z: KepgeoZone, count: number, dark: boolean): HTMLElement` (`.kg-zone-label`, `pointer-events:none`, `<svg>` значка — разметка из `app-icon.tsx` того же имени, имя, `<b>` со счётом только при `count > 0`); `zoneLabelAnnotation(z, el, count): mapkit.Annotation` — координата `(z.lat + z.radiusM / 111_320, z.lon)`, опции `{ enabled: false, calloutEnabled: false, animates: false, collisionMode: mapkit.Annotation.CollisionMode.Rectangle, displayPriority: 500 + Math.min(count, 400), anchorOffset }` — обёртка **не** `kg-anchor` (реальный размер); `zoneLabelSignature(z, count) = [z.id, z.name, zoneKindOf(z), count].join("|")`; `raiseZoneLabels(m)` — `removeAnnotations` + `addAnnotations` всех подписей (вызывать в конце эффекта меток, когда хоть одна метка пересоздана).

- [ ] **Step 1: Тест** в `live-map-held.test.tsx` (там уже есть мок MapKit): рендер с `zones.zones=[depot]`, `counts={1→2}` → `addAnnotation`/`addAnnotations` получили элемент с классом `kg-zone-label` и текстом «Depot Nord», `b` = «2»; `counts` стали `{1→3}` → аннотация та же (не пересоздана), текст `b` = «3»; `onZonesTab:false` и `radiusM: 2000` → `CircleOverlay` со `fillOpacity: 0`; `onZonesTab:true` → `0.16`.

- [ ] **Step 2: FAIL → реализовать.** Круги: `circleStyle(fill, onZonesTab || z.radiusM <= ZONE_FILL_MAX_RADIUS_M ? 0.16 : 0, stroke)` с `zoneKindColor(kind, dark)` для обводки и `color-mix`-эквивалентом для заливки (MapKit принимает `fillColor` + `fillOpacity` — цвет тот же, прозрачность числом). Черновик — цветом `draft.kind` (добавить `kind` в `ZoneDraft`), пунктир. `zonesFitted` — только при `onZonesTab`. Подписи — отдельный `useRef<Map<string, {ann; el; sig}>>`, эффект от `[ready, zones?.zones, zones?.counts, dark]`; смена только счётчика — `el.querySelector("b")!.textContent`. CSS `.kg-zone-label` тёмная тема (как `.kg-marker`, высота 22 px, `font: 600 10.5px/19px Geist`, `--kind` цвет рамки и текста, `b` — `var(--foreground)` в обеих темах, моно) и `html:not(.dark) .kg-zone-label` (белое стекло как у меток).

- [ ] **Step 3: Визуальная проверка (обязательна, AGENTS.md «качество»):** скилл `local-stack` → dev-сервер; вход (память: локальный вход без капчи / 2FA локального админа); `/kepgeo`. Снимки: (а) вблизи — круги цветные, подпись над кругом, метки прежние; (б) «Весь автопарк» — подпись поверх стопки; (в) светлая тема — число читаемо; (г) вкладка «Зоны» → заливка у больших кругов есть; (д) нажатие сквозь подпись открывает машину. Зоны у реального провайдера (`api.kepgeo.de`): пользоваться существующими, тестовую зону удалить после проверки. Снимки удалить после отчёта.

- [ ] **Step 4: `npm run test:run`, `npx tsc --noEmit`, `npm run lint`** — зелёные.

- [ ] **Step 5: Commit** (если разрешено): `git add src/components/kepgeo/live-map.tsx src/components/kepgeo/live-map-held.test.tsx src/app/globals.css && git commit -m "feat(kepgeo): zone circles always on, labels with counts"`

---

### Task 8: Справочник ассистента, решения QA, стыки, заметка релиза

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (`:4452-4480` ЗОНЫ; раздел карты около `:4294`)
- Modify: `qa/decisions.md` (новый раздел «27.10 · Зоны как места (277)»)
- Modify: `CHANGELOG.md`, `src/lib/whats-new.ts`, `messages.ts` (`whatsNew1…N`) — скилл `whats-new`, **версия в момент выпуска**

- [ ] **Step 1: `app-guide.ts`** — переписать абзацы по § 7 спека: круги всегда; подпись «имя · число машин» без «давно без данных»; шесть типов и что даёт тип; «Место» в листе; строка списка «Depot Nord · с 17:30»; зона без типа — «Другое» с подсказкой; «Дом» → 60 м; смена только типа к KEPgeo не ходит. `npx vitest run src/lib/assistant/app-guide.test.ts` → PASS.

- [ ] **Step 2: `qa/decisions.md`** — три записи § 7 (дома видны всем депо компании — решение владельца 27.10 вариант (а); один запрос зон на вход, при 429 без кругов и без строки; серые подписи зон без типа в первый день). Формат — как у записи «20.10 · Жалоба на сообщение».

- [ ] **Step 3: Агенты `integration-seams`** (стыки задач 3↔6, 5↔7: сигнатуры `ZonesOverlay`, `kindSaved`, `prev`) **и `slice-check`** (семь слоёв: миграция, типы, actions, логика, UI, сид — сида нет, зоны у провайдера: записать, i18n). Находки — исправить.

- [ ] **Step 4: Три момента вручную по § 9 спека** под обычным сотрудником с правом «KEPgeo» (сид: `eval@kepwise.local` имеет `kepgeo: "view"`), в прод-сборке на телефоне (`npm run build && npm run start`, скилл `local-stack`).

- [ ] **Step 5: Скилл `whats-new`** — заметка простым языком: «На карте KEPgeo зоны видны всегда и подписаны: сколько машин внутри. У зоны появился тип места — депо, мастерская, дом, стоянка, клиент. В списке у машины внутри зоны вместо «стоит с» — где она стоит.» `npm run test:run` → зелёный (сторож `whats-new.test`).

- [ ] **Step 6: Передача владельцу:** текст миграции 277 + запрос-проверка (задача 2) **до** `/ship`; затем `/ship` по команде владельца; после деплоя `/prod-check` и `npm run qa:cloud`.
