# QR-наклейки на ленту Brother P-touch — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Итог исполнения (07.10):** план выполнен с поправками по ходу — задачи 7b (QR на всю полосу, коррекция выше), 7c (печать с телефона картинкой через приложение Brother; AirPrint с iPhone не годится) и 7d (`show_name` убран целиком). Упоминания `show_name`/`showName`/`nameFontPt` в задачах 1, 3, 6, 7 — история, актуальное состояние в спеке и коде. Журнал решений — `.superpowers/sdd/2026-10-07-ptouch-labels/progress.md` (локально).

**Goal:** печатать QR-наклейки «Инвентаря» на ленту Brother P-touch — одну из карточки вещи (меню «⋯») или пачкой — по профилю принтера фирмы; A4 остаётся вариантом.

**Architecture:**
- **Каталог моделей и раскладка ленты** — чистые модули в `src/lib/inventory/`.
- **PDF ленты** — `@react-pdf/renderer`, как у листа A4: одна наклейка — одна страница, длина одна на пачку.
- **QR** ведёт на короткую ссылку `HTTPS://KEPWISE.DE/I/<qr_code>`: это алфавитно-цифровой режим, версия 2.
- **Код вещи и профили принтеров фирмы** — миграция 235.
- **API наклеек** принимает цель `sheet | tape`; старое тело без цели — это `sheet`.

**Tech Stack:** Next.js 16 (App Router, server actions), Supabase Postgres + RLS, `@react-pdf/renderer`, `uqr` 0.1.3, vitest.

**Spec:** `docs/superpowers/specs/2026-10-07-ptouch-labels-design.md`. Исполнитель читает его целиком; ссылки «§ N» ниже ведут туда.

## Global Constraints

- **Миграция и облако.** Номер миграции — **235** (232–234 заняты «Рабочим временем»), файл `supabase/migrations/20261007100000_235_inventory_ptouch_labels.sql`. После неё — `npm run db:reset`. В облако её применяет владелец, поэтому НЕ пушить.
- **Ошибки server action** — `new ActionError("<код>")` из `src/lib/actions/action-error.ts`, на клиенте — `errorCode(e)`. Простой `throw new Error` запрещён: на проде Next стирает текст.
- **Новые i18n-ключи** — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, сразу во все 6 локалей. Немецкие термины Brother: «Schriftband», «Etikett»; сверить с `docs/i18n-glossary.md`. Тон — «ты».
- **Гарды.** Правка — `requireInventoryEdit()` из `src/lib/inventory/require-server.ts`. Чтение — `hasModuleAccess(session,'inventory')` и не `isObserverWithoutSupport(session)`.
- **Права в базе — через `public.verified_uid()`, не `auth.uid()`** (197). Сторож — `src/lib/qa/db-second-factor.test.ts`.
- **`.delete()` / `.update()`, от которых зависит логика, — с `.select("id")`** и проверкой числа строк.
- **Подтверждения — окном приложения,** не `window.confirm()`.
- **Дата «сегодня»** — `todayIn(session.organization.timezone)`, не `toISOString().slice(0,10)`.
- **Цифры каталога** — только из таблиц § 3 спека, без «по памяти».
- **Коммиты.** Автор `XaMeli0H <dizertot@gmail.com>`. Сообщение заканчивается строкой `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`. Коммитить только свои файлы, без `git add -A`.
- **Проверка каждой задачи:** `npm run lint`, `npm run test:run`. Если задача трогает экраны — ещё `npm run qa:map`.

## Review Focus

1. **Длинный свой номер** (40 знаков, «Ü») на ленте 9 мм. Номер не урезается: шрифт уменьшается до 6 pt, лента удлиняется. Тест — задача 3.
2. **Пачка из `INV-00001` и длинного своего номера.** Все страницы одной длины, по самой длинной наклейке. Тест — задача 3.
3. **Профиль с моделью, которой нет в каталоге, или с лентой, которую модель не держит / под QR не годится.** Печать — отказ `invLblProfileUnsupported`, а не кривой PDF. Тест — задачи 2 и 5.
4. **Человек в двух фирмах.** Выбор принтера на устройстве хранится по ключу компании, профиль другой фирмы не подставляется. Тест — задача 7.
5. **Адрес сайта со слэшем на конце или строчными буквами.** Ссылка в QR всё равно заглавная, без двойного слэша, QR версии 2. Тест — задача 2.

---

### Task 1: Миграция 235 — код вещи, профили принтеров, разрешение кода, сброс отметки

**Files:**
- Create: `supabase/migrations/20261007100000_235_inventory_ptouch_labels.sql`
- Modify: `scripts/inventory-smoke.sql` (новый блок проверок в конце)
- Modify: `src/types/inventory.ts` (`qr_code` в `InventoryItem`; тип `InventoryLabelProfile`)

**Interfaces:**
- Produces (SQL):
  - колонка `inventory_items.qr_code text not null unique`;
  - таблица `inventory_label_profiles(id, organization_id, name, model, tape_mm, show_name, created_by, created_at, updated_at)`;
  - `inventory_resolve_code(p_code text) returns jsonb` — тот же jsonb, что `inventory_resolve_item`, плюс `item_id` только при `can_open`;
  - `inventory_read_company_ids()` / `inventory_edit_company_ids()`.
- Produces (TS):
  - `InventoryItem.qr_code: string`;
  - `interface InventoryLabelProfile { id: string; organization_id: string; name: string; model: string; tape_mm: number; show_name: boolean; created_by: string | null; created_at: string; updated_at: string }`.

- [ ] **Step 1: Шапка миграции.** Зачем, решения и запрос-проверка в формате шапки 223. Проверка возвращает:
  - `qr_col` (true);
  - `qr_nulls` (0);
  - `qr_dupes` (0);
  - `profiles_table` (true);
  - `prof_del` = `has_table_privilege('authenticated','public.inventory_label_profiles','DELETE')` (true);
  - `qr_upd` = `has_column_privilege('authenticated','public.inventory_items','qr_code','UPDATE')` (false);
  - `resolve_code_anon` (false).
- [ ] **Step 2: Код вещи — строго в этом порядке** (§ 11 п. 1 спека):
  1. `inventory_new_qr_code()` — volatile, plpgsql, 8 знаков из `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` через `gen_random_bytes`; `revoke all … from public, anon, authenticated`.
  2. `alter table inventory_items add column qr_code text default public.inventory_new_qr_code()`. Существующие строки заполнятся при перезаписи таблицы, без UPDATE-триггеров. **UPDATE для заполнения не писать:** страж 223 откажет на списанных вещах.
  3. `set not null`; `create unique index inventory_items_qr_code_key on inventory_items (qr_code)`; `alter column qr_code drop default`.
  4. BEFORE INSERT триггер `inventory_items_qr_code`. Он **всегда** ставит новый код, входящее значение игнорирует, и повторяет попытку (до 5), если код уже есть. Проверка — `exists(select 1 … where qr_code = v)`.
  5. BEFORE UPDATE страж: `new.qr_code is distinct from old.qr_code` → `raise exception 'item_qr_code_immutable' using errcode='P0001'`.
  6. В `grant update (…)` колонку не добавлять.
- [ ] **Step 3: Сброс отметки при смене текста.** BEFORE UPDATE триггер `inventory_items_label_stale` (решение 1 владельца). Условие: `old.label_applied_at is not null`, `new.label_applied_at is not distinct from old.label_applied_at` и `(new.inventory_number, new.name) is distinct from (old.inventory_number, old.name)`. Тогда `new.label_applied_at := null`. Журнал 223 сам запишет это в `edited`.
- [ ] **Step 4: Хелперы компании** `inventory_read_company_ids()` и `inventory_edit_company_ids()`.
  - Копия `fuel_read_company_ids()` из 230 (строки 75–89): `'fuel'` → `'inventory'`; для edit — только `= 'edit'` (плюс владелец/админ, как в 230).
  - `security definer`, `stable`, `set search_path = public, pg_temp`.
  - `revoke from public, anon`; `grant execute to authenticated`.
- [ ] **Step 5: Таблица `inventory_label_profiles`** — колонки по § 5 спека:
  - `name` с проверкой `char_length(btrim(name)) between 1 and 60`; `create unique index … (organization_id, lower(name))`;
  - `model` — `char_length(model) between 1 and 40`;
  - `tape_mm numeric(4,1) check (tape_mm in (3.5,6,9,12,18,24,36))`;
  - `show_name boolean not null default false`;
  - `created_by uuid references auth.users(id) on delete set null default auth.uid()`;
  - триггеры `set_updated_at()` и `zzz_org_change_guard` (как у 223, строки 1329–1364);
  - RLS: select `organization_id in (select inventory_read_company_ids())`; insert, update, delete — `inventory_edit_company_ids()`. Плюс проверка, что `organization_id` — головная: `(select parent_id from organizations where id = organization_id) is null`;
  - права: `grant select, insert, delete` и `grant update (name, model, tape_mm, show_name)` для `authenticated`.
- [ ] **Step 6: `inventory_resolve_code(p_code text)`.**
  - `upper(btrim(p_code))`, проверка `~ '^[2-9A-HJ-NP-Z]{8}$'`, иначе null.
  - Найти `id` по `qr_code` и вернуть `inventory_resolve_item(id) || jsonb_build_object('item_id', id)` **только** если в ответе `can_open`. Иначе — ответ `inventory_resolve_item` как есть, без id.
  - `security definer`, `stable`; `revoke from public, anon`; `grant execute to authenticated`.
- [ ] **Step 7: Проверки в `scripts/inventory-smoke.sql`** — в стиле существующих:
  - у всех вещей `qr_code` не null и уникален;
  - вставка с `qr_code = 'AAAAAAAA'` получает другой код;
  - UPDATE `qr_code` → `item_qr_code_immutable`;
  - смена `name` у вещи с `label_applied_at` обнуляет отметку;
  - `inventory_resolve_code` с кодом вещи чужой фирмы возвращает null;
  - DELETE профиля под правом edit удаляет 1 строку, под view — 0.
- [ ] **Step 8: Применить и прогнать.**
  - Run: `npm run db:reset && docker exec -i supabase_db_kepwise psql -U postgres -d postgres < scripts/inventory-smoke.sql`
  - Expected: все проверки `ok`, ни одного `FAIL`.
- [ ] **Step 9: Типы и общие тесты.**
  - Добавить `qr_code` и `InventoryLabelProfile` в `src/types/inventory.ts`.
  - Run: `npm run test:run`. Expected: PASS, включая `db-second-factor.test.ts`.
- [ ] **Step 10: Проверка агентом `migration-guard`.** Исправить его находки.
- [ ] **Step 11: Commit** — `feat(inventory): 235 — код QR вещи, профили принтеров, разрешение кода`.

### Task 2: Каталог P-touch и короткая ссылка QR (чистые модули)

**Files:**
- Create: `src/lib/inventory/ptouch-models.ts`, `src/lib/inventory/ptouch-models.test.ts`
- Modify: `src/lib/inventory/qr.ts`, `src/lib/inventory/qr.test.ts` (создать, если нет)

**Interfaces:**
- Produces:
  ```ts
  export type PtouchModelKey = "PT-E550W" | "PT-P750W" | "PT-P710BT" | "PT-P900" | "PT-P900W" | "PT-P950NW" | "PT-P910BT";
  export type TapeMm = 3.5 | 6 | 9 | 12 | 18 | 24 | 36;
  export const TAPE_WIDTHS: readonly TapeMm[];
  export interface PtouchModel { key: PtouchModelKey; dpi: 180 | 360; airprint: boolean; minFeedMm: number;
    tapes: Partial<Record<TapeMm, { printDots: number; offsetDots: number }>> }
  export const PTOUCH_MODELS: Record<PtouchModelKey, PtouchModel>;
  export const PTOUCH_MODEL_KEYS: readonly PtouchModelKey[];
  export function isPtouchModel(v: unknown): v is PtouchModelKey;
  export function isTapeMm(v: unknown): v is TapeMm;
  /** Точек на модуль QR из 25 модулей или null, если QR не помещается (модуль < 0,25 мм). Потолок QR — 25 мм. */
  export function qrModuleDots(model: PtouchModelKey, tape: TapeMm): number | null;
  /** null — годится; иначе ключ i18n: invLblErrModel | invLblErrTape | invLblErrTapeNoQr. */
  export function tapeProblem(model: string, tape: number): string | null;
  // qr.ts
  export const QR_CODE_RE: RegExp; // /^[2-9A-HJ-NP-Z]{8}$/
  export function normalizeQrCode(v: string): string | null;
  export function itemShortUrl(code: string): string;
  ```

- [ ] **Step 1: Тесты каталога** (`ptouch-models.test.ts`):
  - `PTOUCH_MODELS["PT-P750W"].tapes[24]` → `{printDots:128, offsetDots:21}`, `[9]` → `{50,7}`, `dpi` 180, `minFeedMm` 24.5, `airprint` true.
  - `PTOUCH_MODELS["PT-P950NW"].tapes[36]` → `{printDots:454, offsetDots:29}`, `dpi` 360, `minFeedMm` 27.
  - `PT-P710BT` и `PT-P910BT`: `airprint` false.
  - У моделей 180 dpi нет ленты 36.
  - `qrModuleDots`: P750W — 24 → 5, 18 → 4, 12 → 2, 9 → 2, 6 → null, 3.5 → null. P950NW — 24 → 12, 12 → 6, 9 → 4, 6 → null, 36 → 14 (потолок 25 мм: 14·25·25,4/360 ≤ 25).
  - `tapeProblem("PT-P750W", 24)` → null; `("PT-P750W", 36)` → `"invLblErrTape"`; `("PT-P750W", 6)` → `"invLblErrTapeNoQr"`; `("PT-X", 24)` → `"invLblErrModel"`.
- [ ] **Step 2: Тесты ссылки** (`qr.test.ts`):
  - `normalizeQrCode(" 7km2qx9a ")` → `"7KM2QX9A"`; `normalizeQrCode("7KM2QX9O")` → null (O нет в алфавите); `normalizeQrCode("7KM2QX9")` → null.
  - Мок `@/lib/site` с `siteUrl = "https://kepwise.de/"` → `itemShortUrl("7KM2QX9A") === "HTTPS://KEPWISE.DE/I/7KM2QX9A"`.
  - `encode(itemShortUrl("7KM2QX9A"),{ecc:"M",border:0}).version === 2` (`uqr`).
- [ ] **Step 3:** Run `npx vitest run src/lib/inventory/ptouch-models.test.ts src/lib/inventory/qr.test.ts` — Expected: FAIL (модулей нет).
- [ ] **Step 4: Реализация.**
  - Цифры — из таблицы § 3 спека (смещения: 180 dpi — 0/5/7/7/8/21; 360 dpi — 0/10/11/10/11/10/29). Над таблицей — ссылки на оба Raster Reference.
  - Порог модуля: `Math.ceil(0.25 / (25.4 / dpi))`.
  - `itemShortUrl`: `` `${siteUrl.replace(/\/+$/, "")}/I/${code}`.toUpperCase() ``.
  - `itemUrl(id)` не удалять, пока задача 4 не уберёт последних потребителей.
- [ ] **Step 5:** Повторить Step 3. Expected: PASS.
- [ ] **Step 6: Commit** — `feat(inventory): каталог P-touch и короткая ссылка QR`.

### Task 3: Раскладка ленты и PDF ленты

**Files:**
- Create: `src/lib/inventory/label-text.ts` (перенести из `label-sheet-pdf.tsx` чистые `shortName`, `numberFontSize`, `numberLines`; `label-sheet-pdf.tsx` импортирует их оттуда)
- Create: `src/lib/inventory/tape-layout.ts`, `src/lib/inventory/tape-layout.test.ts`
- Create: `src/lib/inventory/tape-pdf.tsx`
- Modify: `src/lib/inventory/label-sheet.test.ts` — если он импортирует перенесённые функции, поменять путь импорта

**Interfaces:**
- Consumes: `PTOUCH_MODELS`, `qrModuleDots`, `TapeMm`, `PtouchModelKey` (задача 2).
- Produces:
  ```ts
  export interface TapeLabelText { number: string; name: string | null }
  export interface TapeGeometry {
    lengthMm: number; tapeMm: TapeMm;
    pageWidthPt: number; pageHeightPt: number;          // страница: длина × ширина ленты (альбомная)
    qr: { xPt: number; yPt: number; sizePt: number; moduleDots: number };
    text: { xPt: number; widthPt: number; bandTopPt: number; bandHeightPt: number;
            numberLines: string[][]; numberFontPt: number[]; nameFontPt: number | null };
  }
  /** Одна геометрия на всю пачку: длина — по самой длинной наклейке. null — лента не годится под QR. */
  export function tapeLayout(model: PtouchModelKey, tape: TapeMm, labels: TapeLabelText[], showName: boolean): TapeGeometry | null;
  // tape-pdf.tsx
  export interface TapeItem { id: string; inventory_number: string; name: string; qr_code: string }
  export async function renderTapeLabels(opts: { items: TapeItem[]; model: PtouchModelKey; tape: TapeMm; showName: boolean; company: string }): Promise<Buffer>;
  ```

- [ ] **Step 1: Тесты раскладки** (`tape-layout.test.ts`):
  - P750W/24, `[{number:"INV-00001",name:null}]` → `lengthMm >= 24.5`; `qr.moduleDots === 5`; `qr.sizePt` ≈ `125 * 72/180`; `pageHeightPt` ≈ `24 * 72/25.4`.
  - P750W/9, номер из 40 знаков `"BÜRO-ABTEILUNG-2024-0042-ÄÖÜ-LANGE-NUMM"` → `numberLines[0].join("") === номер` (не урезан), `numberFontPt[0] >= 6`, одна строка (лента < 18 мм).
  - P750W/24, пачка `["INV-00001", тот же длинный номер]` → одна геометрия; `lengthMm` больше, чем у пачки из одного `INV-00001`.
  - `showName: true` на 12 мм → `nameFontPt === null`; на 18 мм → число.
  - P750W/6 → `null`.
  - Координаты QR в точках принтера целые: `(qr.xPt / (72/180)) % 1 === 0` и `(qr.yPt / (72/180)) % 1 === 0`.
- [ ] **Step 2:** Run `npx vitest run src/lib/inventory/tape-layout.test.ts` — Expected: FAIL.
- [ ] **Step 3: Реализация** `tape-layout.ts` по § 6 спека.
  - Вдоль ленты: 4 модуля тихой зоны → QR (25 модулей) → 2 модуля промежутка → текст → 2 мм поля.
  - Если вышло короче `minFeedMm` — содержимое по центру отрезка `minFeedMm`.
  - Поперёк: печатная полоса начинается на `offsetDots`, QR — по центру полосы.
  - Шрифт номера — 55 % полосы, уменьшается по `numberFontSize` (ширина знака 0,62 em). Две строки (`numberLines`) — только при ленте ≥ 18 мм.
  - Название — 25 % полосы, `shortName(name, 40)`.
  - Все размеры в точках принтера, в пункты переводятся в конце.
- [ ] **Step 4:** Повторить Step 2. Expected: PASS.
- [ ] **Step 5: `tape-pdf.tsx`.**
  - Страница `size={[pageWidthPt, pageHeightPt]}` на каждую вещь. QR — `qrPath(itemShortUrl(item.qr_code))` в `Svg` размером `qr.sizePt`.
  - Шрифт — `REPORT_FONT_STACK` после `prepareReportFonts()`.
  - Метаданные: `subject` = «Brother <модель>, <лента> mm — Drucken in 100 %, ohne Drehung».
- [ ] **Step 6: Commit** — `feat(inventory): раскладка и PDF ленты P-touch`.

### Task 4: QR по короткому коду — `/I/`, `/i/[id]`, карточка, лист A4

**Files:**
- Modify: `next.config.ts` — `async redirects()`: `{ source: "/I/:code", destination: "/i/:code", permanent: true }`
- Modify: `src/app/(app)/i/[id]/page.tsx`
- Modify: `src/lib/actions/inventory-qr.ts` — без изменений сигнатуры; принимает только uuid (как сейчас)
- Modify: `src/lib/inventory/label-sheet-pdf.tsx` — `LabelSheetItem` получает `qr_code`, QR из `itemShortUrl`
- Modify: `src/lib/inventory/export-rows-server.ts` — `loadLabelItems` выбирает `id, inventory_number, name, qr_code`; тип `LabelItem` с `qr_code`
- Modify: `src/app/(app)/inventory/[id]/page.tsx:104` — QR из `itemShortUrl(item.qr_code)`, под QR мелко `item.qr_code`
- Modify: `src/lib/inventory/query.ts` — `qr_code` в списке колонок карточки
- Test: `src/lib/inventory/resolve.test.ts`

**Interfaces:**
- Consumes: `normalizeQrCode`, `itemShortUrl` (задача 2), RPC `inventory_resolve_code` (задача 1).
- Produces: `LabelItem = { id: string; inventory_number: string; name: string; qr_code: string }` — его же берёт задача 5.

- [ ] **Step 1: Тест `resolve.test.ts`.** Сигнатура `resolveDecision(result, orgId, itemId)` не меняется; страница передаёт третьим аргументом uuid: из пути — для старых наклеек, из `item_id` ответа — для кода. Тест: ответ `{organization_id, can_open:true, item_id:"<uuid>"}`, вызов с этим uuid → `href` = `/inventory/<uuid>`. Для `switch` — `orgId` локации вещи.
- [ ] **Step 2:** Run `npx vitest run src/lib/inventory/resolve.test.ts` — Expected: PASS (тест фиксирует контракт, на который опирается страница).
- [ ] **Step 3: Реализация `/i/[id]`.**
  - Если `UUID.test(id)` — как сейчас.
  - Иначе `normalizeQrCode(id)` → `rpc("inventory_resolve_code", { p_code })`, `itemId = data?.item_id ?? null`.
  - `href` в `resolveDecision` и `openInventoryItemInItsLocation.bind(null, itemId)` получают uuid. Кнопку «Перейти» показывать только при uuid. При `no_right` и «нет» id в ответе нет — экран прежний.
  - Вход без сессии: `next=/i/<код как в пути>`.
- [ ] **Step 4:** Run `npm run test:run` — Expected: PASS.
- [ ] **Step 5: Остальные места.** Редирект в `next.config.ts`; `qr_code` в `loadLabelItems`, листе A4 и карточке. После этого `itemUrl` больше нигде не используется (`grep -rn "itemUrl(" src`) — удалить его из `qr.ts`.
- [ ] **Step 6: Проверка в браузере** (`npm run build && npm run start`, вход `inv-office@kepwise.local` / `kepwise-demo`):
  - `/I/<код вещи из базы>` → карточка вещи;
  - тот же код строчными → карточка;
  - `/i/<uuid>` → карточка (старые наклейки);
  - код вещи другой локации → кнопка «Перейти» переключает локацию.
- [ ] **Step 7: Commit** — `feat(inventory): QR ведёт на короткий код вещи`.

### Task 5: API наклеек — цель `sheet | tape`

**Files:**
- Create: `src/lib/inventory/label-target.ts`, `src/lib/inventory/label-target.test.ts`
- Modify: `src/app/api/inventory/labels/route.ts`

**Interfaces:**
- Consumes: `renderTapeLabels` (задача 3), `tapeProblem` (задача 2), `LabelItem` (задача 4), таблица профилей (задача 1).
- Produces:
  ```ts
  export type LabelTarget =
    | { kind: "sheet"; format: LabelFormat; start: number; frame: boolean }
    | { kind: "tape"; profileId: string; profileUpdatedAt: string };
  /** Старое тело без target → sheet из format/start/frame. null — негодное тело. */
  export function parseLabelTarget(body: unknown): LabelTarget | null;
  ```
  - Тело запроса: `{ ids: string[], target?: LabelTarget }` или прежнее `{ ids, format, start?, frame? }`.
  - Ответ: `{ url, fileName }`.
  - Новые коды ошибок: `invLblProfileGone` (404), `invLblProfileChanged` (409), `invLblProfileUnsupported` (422).

- [ ] **Step 1: Тесты `parseLabelTarget`:**
  - `{ids:[…], format:"70x37"}` → `{kind:"sheet",format:"70x37",start:1,frame:false}`;
  - `{target:{kind:"tape",profileId:<uuid>,profileUpdatedAt:"2026-10-07T10:00:00Z"}}` → tape;
  - `profileId` не uuid → null;
  - `{target:{kind:"tape"}}` → null;
  - `{format:"99x99"}` → null.
- [ ] **Step 2:** Run `npx vitest run src/lib/inventory/label-target.test.ts` — Expected: FAIL. Затем реализовать, повторить — Expected: PASS.
- [ ] **Step 3: Маршрут.** Порядок fail-closed прежний: сессия → право → наблюдатель → параметры → журнал → чтение → сборка → хранилище. Для `tape`:
  1. Профиль читается `createClient()` по RLS: `.eq("id", profileId).maybeSingle()`. Нет → 404 `invLblProfileGone`; `updated_at !== profileUpdatedAt` → 409 `invLblProfileChanged`; `tapeProblem(model, tape_mm)` → 422 `invLblProfileUnsupported`.
  2. `recordReportExport` — `details: { target: "tape", model, tape: tape_mm, count }`.
  3. `fileName`: `what: "QR-Etiketten"`, `subject: `${model} ${tape_mm} mm``.
  4. `MAX_LABELS` прежний.
- [ ] **Step 4:** Run `npm run test:run` — Expected: PASS, включая `export-routes.guard.test.ts`.
- [ ] **Step 5: i18n** — три кода ошибок через `npm run i18n:add`:
  - `invLblProfileGone` — «Профиль принтера удалён — выбери другой»;
  - `invLblProfileChanged` — «Профиль принтера только что изменили — проверь превью и напечатай снова»;
  - `invLblProfileUnsupported` — «Эта модель или лента больше не поддерживается — поправь профиль».
- [ ] **Step 6: Commit** — `feat(inventory): API наклеек печатает на ленту по профилю`.

### Task 6: Профили принтеров — действия и чтение

**Files:**
- Create: `src/lib/actions/inventory-label-profiles.ts`
- Create: `src/lib/inventory/label-profiles.ts` (чистая проверка ввода + серверное чтение — в `label-profiles-server.ts`)
- Create: `src/lib/inventory/label-profiles-server.ts`
- Test: `src/lib/inventory/label-profiles.test.ts`

**Interfaces:**
- Consumes: `tapeProblem` (задача 2), `InventoryLabelProfile` (задача 1).
- Produces:
  ```ts
  export interface LabelProfileInput { name: string; model: string; tapeMm: number; showName: boolean }
  /** null — годится; иначе ключ: invLblErrName | invLblErrModel | invLblErrTape | invLblErrTapeNoQr. */
  export function labelProfileInputError(input: LabelProfileInput): string | null;
  // server actions
  export async function createLabelProfile(input: LabelProfileInput): Promise<{ id: string }>;
  export async function updateLabelProfile(id: string, input: LabelProfileInput): Promise<void>;
  export async function deleteLabelProfile(id: string): Promise<void>;
  // чтение
  export async function loadLabelProfiles(session: OrgSessionContext): Promise<InventoryLabelProfile[]>; // по имени
  ```

- [ ] **Step 1: Тесты `labelProfileInputError`:**
  - пустое и пробельное имя → `invLblErrName`; 61 знак → `invLblErrName`;
  - `PT-X` → `invLblErrModel`;
  - `PT-P750W`/36 → `invLblErrTape`; `PT-P750W`/6 → `invLblErrTapeNoQr`;
  - `PT-P750W`/24/`showName` на 12 мм — годится (галочка просто не действует).
- [ ] **Step 2:** Run `npx vitest run src/lib/inventory/label-profiles.test.ts` — FAIL → реализовать → PASS.
- [ ] **Step 3: Действия.**
  - `requireInventoryEdit()`; `organization_id = companyIdOf(session.organization)` из `src/lib/auth/active-org.ts`.
  - Ошибка ввода → `ActionError(<ключ>)`. Нарушение уникальности имени (`23505`) → `ActionError("invLblErrNameTaken")`.
  - `update` и `delete` — с `.select("id")`; ноль строк → `ActionError("errNoRightsHere")`.
  - После записи `revalidatePath("/inventory/labels")` и `revalidatePath("/inventory", "layout")`.
  - `loadLabelProfiles` выбирает колонки списком, не `*`, с `.order("name")` и `.limit(200)`. Профилей у фирмы единицы, поэтому `readAll` не нужен; написать это комментарием рядом, чтобы сторож `unbounded-select` понял.
- [ ] **Step 4: i18n** — `invLblErrName`, `invLblErrNameTaken`, `invLblErrModel`, `invLblErrTape`, `invLblErrTapeNoQr`.
- [ ] **Step 5:** Run `npm run test:run` — Expected: PASS (`action-error.test.ts`, `unbounded-select.test.ts`, `keys-exist.test.ts`).
- [ ] **Step 6: Проверка агентом `security-guard`** на новом файле действий.
- [ ] **Step 7: Commit** — `feat(inventory): профили принтеров фирмы`.

### Task 7: Экран `/inventory/labels` — «Куда печатаем», превью, принтеры фирмы

**Files:**
- Create: `src/lib/inventory/print-target-store.ts` + `.test.ts` (выбор на устройстве)
- Create: `src/components/inventory/print-target-picker.tsx` (выбор цели: профили + A4; общий для экрана и карточки)
- Create: `src/components/inventory/tape-preview.tsx` (SVG одной наклейки по `tapeLayout`)
- Create: `src/components/inventory/printer-profiles.tsx` (блок «Принтеры фирмы»: список, добавить/изменить/удалить, подтверждение окном)
- Modify: `src/app/(app)/inventory/labels/page.tsx`, `labels-client.tsx`

**Interfaces:**
- Consumes: `loadLabelProfiles`, действия профилей (задача 6); `tapeLayout` (задача 3); `parseLabelTarget`, коды ошибок (задача 5); `PTOUCH_MODELS` (задача 2).
- Produces:
  ```ts
  // print-target-store.ts
  export type StoredTarget = { kind: "sheet"; format: LabelFormat } | { kind: "tape"; profileId: string };
  export function storageKey(companyId: string): string;               // "kepwise.inv.printTarget.<companyId>"
  export function readStoredTarget(storage: Pick<Storage,"getItem">, companyId: string): StoredTarget | null;
  export function writeStoredTarget(storage: Pick<Storage,"setItem">, companyId: string, t: StoredTarget): void;
  /** Выбор по умолчанию на экране наклеек: сохранённый (если профиль ещё есть) → первый профиль → sheet 70x37. */
  export function defaultTarget(stored: StoredTarget | null, profiles: { id: string }[]): StoredTarget;
  // print-target-picker.tsx
  export function PrintTargetPicker(props: { profiles: InventoryLabelProfile[]; value: StoredTarget | null; onChange: (t: StoredTarget) => void }): JSX.Element;
  // tape-preview.tsx
  export function TapePreview(props: { profile: InventoryLabelProfile; label: { number: string; name: string; qrCode: string } }): JSX.Element;
  ```
  - Страница передаёт в клиент: `profiles`, `companyId`, `canEdit`, `observer: boolean`, `preselect: string | null` (из `?item=`).
  - `LabelRow` получает `qrCode: string`.

- [ ] **Step 1: Тесты `print-target-store`:**
  - ключи двух компаний разные, профиль фирмы A не читается под фирмой B;
  - `defaultTarget({kind:"tape",profileId:"gone"}, [{id:"p1"}])` → `{kind:"tape",profileId:"p1"}`;
  - `defaultTarget(null, [])` → `{kind:"sheet",format:"70x37"}`;
  - битый JSON в хранилище → null.
- [ ] **Step 2:** Run `npx vitest run src/lib/inventory/print-target-store.test.ts` — FAIL → реализовать → PASS.
- [ ] **Step 3: Экран — по § 8 спека.**
  - «Куда печатаем» сверху.
  - Для ленты: превью первой выбранной вещи, подпись «<лента> мм × <длина> мм · QR <размер> мм», подсказка про масштаб 100 % / автоотрезку / расход ленты. Для моделей без AirPrint — строка «Печать с компьютера по USB».
  - Полей «стартовая позиция» и «рамки» для ленты нет.
  - Выбор по умолчанию для ленты: все вещи без `applied`. Для A4 — прежний (`!own && !applied`).
  - Кнопка «Отметить выбранные наклеенными» (с правом edit) вызывает `markLabelsApplied(selectedIds, true)` без PDF.
  - Ответ 409 `invLblProfileChanged` → показать ошибку и `router.refresh()`.
  - `?item=<uuid>` выбирает только эту вещь.
  - Наблюдатель без поддержки — вместо блока «Куда печатаем» строка `invLblObserver`.
  - Нет профилей: с правом edit — карточка `invLblNoPrinters` с кнопкой «Добавить»; без права — только текст `invLblNoPrintersView`.
- [ ] **Step 4: Блок «Принтеры фирмы».**
  - Модели — по группам «180 dpi · до 24 мм» / «360 dpi · до 36 мм».
  - Ленты — только из `tapes` модели. 3,5 и 6 мм неактивны с подписью `invLblTapeNoQr`.
  - Галочка «Печатать название» неактивна на лентах < 18 мм.
  - Удаление — окно подтверждения приложения.
  - Блок виден всем с правом view; кнопки — только `canEdit`.
- [ ] **Step 5: i18n** — все новые строки экрана через `npm run i18n:add` (≈ 20 ключей с префиксом `invLbl`). Проверить `npm run test:run` (паритет, `keys-exist`, глоссарий).
- [ ] **Step 6: Визуальная проверка** на прод-сборке под `inv-office` и `inv-view`, телефонная и ПК-ширина. Скриншоты — в `.context/`:
  - нет профилей;
  - добавить P750W 24 мм;
  - превью;
  - создать PDF на 3 вещи — проверить размер страниц в PDF;
  - переключиться на A4 — прежний вид;
  - `inv-view` — без кнопок правки.
- [ ] **Step 7: Commit** — `feat(inventory): печать на ленту на экране наклеек`.

### Task 7b: QR на всю печатную полосу с повышенной коррекцией (решение 07.10 после живой печати)

**Почему:** на 12 мм / 180 dpi QR версии 2 занимает 50 из 70 точек. Модуль крупнее 2 точек там не сделать, а место можно отдать коррекции ошибок: версия 4 и уровень H дают 66 точек (9,3 мм) и восстанавливают до 30 % кода.

**Files:**
- Modify: `src/lib/inventory/qr.ts` — `qrPath(text, opts?: { version?: number })`. С `version` вызывает `encode(text, { ecc: "M", boostEcc: true, minVersion: v, maxVersion: v, border: 0 })`. Без `opts` — прежнее поведение: карточка вещи и A4 не меняются.
- Modify: `src/lib/inventory/tape-layout.ts`, `tape-layout.test.ts`, `src/lib/inventory/tape-pdf.tsx`, `tape-pdf.test.ts`, `src/components/inventory/tape-preview.tsx`

**Interfaces:**
- Produces:
  - `export interface TapeQrSpec { version: number; modules: number; moduleDots: number }`;
  - `export function tapeQrSpec(model: PtouchModelKey, tape: TapeMm): TapeQrSpec | null` — в `tape-layout.ts`;
  - `TapeGeometry.qr` получает `version` и `modules`.
- Правило подбора:
  - `moduleDots = qrModuleDots(model, tape)`: размер модуля прежний, от версии 2;
  - `version` — наибольшая, у которой `(17 + 4·version)·moduleDots ≤ printDots` и `17 + 4·version ≤ потолок 25 мм / dot / moduleDots`;
  - ссылка `itemShortUrl("2".repeat(8))` должна в неё помещаться: длина у всех кодов одна, алфавит один.

- [ ] **Step 1: Тесты.**
  - `tapeQrSpec("PT-P750W", 12)` → `{version: 4, modules: 33, moduleDots: 2}`;
  - `(…,9)` → `{2, 25, 2}`;
  - `(…,18)` → `{2, 25, 4}`;
  - `(…,24)` → `{2, 25, 5}`;
  - для каждой ленты каталога `modules·moduleDots ≤ printDots`;
  - QR в PDF на 12 мм — 33 модуля, координаты в целых точках;
  - превью и PDF берут одну и ту же версию.
- [ ] **Step 2:** RED → реализация → GREEN. В `tape-pdf.tsx` страж «ровно 25 модулей» заменить на «ровно `g.qr.modules`».
- [ ] **Step 3:** `npm run test:run`, `npm run lint`. Commit — `feat(inventory): QR на ленте занимает всю полосу, коррекция выше`.

### Task 7c: Печать с телефона — картинка для приложения Brother (решение владельца 07.10)

**Почему:** живая проверка. AirPrint с iPhone пересчитывает PDF, модули QR съезжают с точек, код не читается (фото владельца). А картинка, напечатанная из официального приложения Brother, сканируется. PDF остаётся для компьютера с драйвером.

**Files:**
- Create: `src/lib/inventory/tape-png.ts` + `.test.ts` — PNG одной наклейки по `TapeGeometry`.
  - Квадратики QR рисуются прямо из матрицы `encode`, прямоугольниками в целых точках. **Растеризовать PDF нельзя:** `pdftoppm` сдвигает модули с сетки, это проверено.
  - Текст — контурами глифов Noto Sans Bold через `fontkit` (`glyph.path.toSVG()`), из того же TTF, что у PDF. Системные шрифты на Vercel не гарантированы.
  - SVG → `sharp`, `shape-rendering="crispEdges"`, масштаб 8 пикселей на точку принтера.
  - **Высота картинки = печатная полоса** (`printDots`), а не полная ширина ленты. Приложение Brother подгоняет картинку под печатную высоту, и масштаб тогда выходит 1:1.
- Create: `src/app/api/inventory/labels/png/route.ts` — `GET ?item=<uuid>&profile=<uuid>&v=<updated_at>` → `image/png`.
  - Гарды и проверки профиля как у `POST /api/inventory/labels`: сессия, право, наблюдатель, профиль своей фирмы (`labelProfileOrgId`), 404/409/422.
  - Журнал: `recordReportExport` с `details: { target: "tape-png", model, tape, count: 1 }`.
  - Вещь — через `loadLabelItems` (своя локация, не списанная).
- Create: `src/components/inventory/brother-share.tsx` — кнопка в два шага (iOS требует жест пользователя на `navigator.share`):
  1. «Подготовить картинки» — `fetch` PNG выбранных вещей (до 20 за раз, иначе подсказка «печатай пачками по 20») → `File[]`;
  2. «Открыть в приложении Brother» — `navigator.share({ files })` синхронно в обработчике клика.

  Если `navigator.canShare?.({files})` ложно — ссылки «Скачать картинку» по одной.
- Modify: `labels-client.tsx`:
  - для цели «лента» — две кнопки: «PDF для компьютера» и блок `brother-share`;
  - подсказку «iPhone и iPad: открой PDF → Поделиться → Напечатать» **убрать**;
  - вместо неё: «С телефона: подготовь картинки → «Открыть в приложении Brother» → iPrint&Label → Печать. Если приложения нет в списке — сохрани картинку и вставь её в приложении: «Вставить объект» → «Изображение»».
- i18n: новые ключи в 6 локалях. Старый ключ подсказки AirPrint удалить из всех локалей (`keys-exist`, сторож мёртвых ключей).

- [ ] **Step 1: Тесты `tape-png`.**
  - P750W/12: размер PNG = `lengthDots·8 × 70·8`;
  - декодирование QR из PNG (`jsqr` — dev-зависимость, если её нет, добавить) даёт `itemShortUrl(code)`;
  - каждый модуль — чистый чёрный или белый квадрат 16×16 пикселей.
- [ ] **Step 2:** RED → реализация → GREEN.
- [ ] **Step 3: Тест маршрута** (по образцу `labels/route.test.ts`): 401 / 403 / наблюдатель / профиль чужой фирмы → 404 / `v` устарел → 409 / успех → `image/png`.
- [ ] **Step 4: Визуальная проверка** на прод-сборке (только порт 3000, останавливать только свой процесс):
  - кнопка и подсказка на ПК и в ширине телефона;
  - скачанный PNG открывается и декодируется.
- [ ] **Step 5:** `npm run test:run`, `npm run lint`, `npm run qa:map`. Commit — `feat(inventory): печать с телефона — картинка для приложения Brother`.

> Задача 8 (лист печати в «⋯» карточки) использует тот же `brother-share` для цели «лента», PDF там — вторая кнопка «для компьютера».

### Task 8: Карточка вещи — меню «⋯» и лист печати

**Files:**
- Create: `src/components/inventory/item-menu.tsx` (`InventoryItemMenu`, по образцу `src/components/fleet/vehicle-actions-menu.tsx`)
- Create: `src/components/inventory/print-label-sheet.tsx` (лист печати одной вещи)
- Modify: `src/app/(app)/inventory/[id]/page.tsx` — строка `split-lead flex items-center justify-end gap-2 xl:empty:hidden` над шапкой, как в `src/app/(app)/employees/[id]/page.tsx:1389`

**Interfaces:**
- Consumes: `PrintTargetPicker`, `TapePreview`, `readStoredTarget`/`writeStoredTarget` (задача 7); API (задача 5); `markLabelsApplied`; `loadLabelProfiles` (задача 6).
- Produces: `InventoryItemMenu(props: { item: { id: string; number: string; name: string; qrCode: string; applied: boolean }; profiles: InventoryLabelProfile[]; companyId: string; canEdit: boolean })`.

- [ ] **Step 1: Меню.**
  - Показывать при `hasModuleAccess(session,'inventory') && !isObserverWithoutSupport(session) && item.status !== "disposed"`. Не внутри `{canEdit && <ItemActions …/>}`.
  - Пункт `invLblPrintOne` («Печать наклейки»), при `applied` — `invLblPrintAgain` («Печать наклейки ещё раз»).
  - Профили загружать в той же волне `Promise.all`, что остальные запросы страницы.
- [ ] **Step 2: Лист печати — по § 8 спека.**
  - Цель берётся из `readStoredTarget`, **без** подстановки первого профиля: нет сохранённого — ничего не выбрано, кнопка неактивна.
  - Превью для ленты.
  - Для A4 — поле стартовой позиции.
  - «Печать» → `POST /api/inventory/labels` с `ids:[item.id]` → `downloadSigned`.
  - После успеха с правом edit — кнопка «Наклеено» → `markLabelsApplied([id], true)` → `router.refresh()`.
  - Нет профилей и нет права edit — строка `invLblNoPrintersView`.
- [ ] **Step 3: i18n** новых ключей; `npm run test:run`; `npm run qa:map` (обновить `qa/map.json`).
- [ ] **Step 4: Визуальная проверка** на прод-сборке:
  - `inv-office`: новая вещь → карточка → «⋯» → печать на ленту → «Наклеено» → в карточке дата наклейки, пункт «ещё раз»;
  - `inv-view`: печать есть, «Наклеено» нет;
  - списанная вещь: пункта нет;
  - на ПК «Назад» стоит в линию с «⋯».
- [ ] **Step 5: Commit** — `feat(inventory): печать наклейки из карточки вещи`.

### Task 7d: Название вещи на ленту не печатаем (решение владельца 07.10)

**Почему:** владелец: «название и не нужно». На ленте всегда только QR и номер. Галочку «Печатать название вещи» и всё, что за ней стоит, убираем. Миграция 235 в облаке ещё не применена, поэтому колонку убираем прямо из неё.

**Files:**
- Modify: `supabase/migrations/20261007100000_235_inventory_ptouch_labels.sql`:
  - убрать колонку `show_name`, её упоминание в `grant update (…)` и `grant insert (…)`, в шапке и в комментариях;
  - запрос-проверку не трогать, если `show_name` в нём нет.
- Modify: `scripts/inventory-smoke.sql` — проверки без `show_name`.
- Локально, без сброса базы: `alter table public.inventory_label_profiles drop column if exists show_name;` через psql в общей базе, затем `notify pgrst, 'reload schema'`.
- Modify: `src/types/inventory.ts`, `src/lib/inventory/label-profiles.ts` (+ тест), `label-profiles-server.ts`, `src/lib/actions/inventory-label-profiles.ts`, `src/app/api/inventory/labels/route.ts` (+ тесты), `png/route.ts` (+ тесты), `src/lib/inventory/tape-layout.ts` (+ тесты), `tape-pdf.tsx`, `tape-png.ts` (+ тесты), `src/components/inventory/tape-preview.tsx`, `printer-profiles.tsx`, `print-label-sheet.tsx`, `labels-client.tsx`.
- Из `tapeLayout`:
  - убрать параметр `showName`, `nameFontPt`, `tapeNameText`, `nameWidthPt` и ветку «номер + название» в подборе шрифта;
  - убрать метрики Regular, если они больше нигде не используются (проверить `font-metrics.ts` и генератор).
- i18n: ключи галочки названия и подсказки «только на ленте от 18 мм» удалить из всех 6 локалей.
- Спек: убрать `show_name` из § 2, § 5, § 6, § 12.

- [ ] **Step 1:** Grep `show_name|showName|nameFontPt|tapeNameText` по `src`, `scripts`, `supabase/migrations/…235…` — список мест в отчёт.
- [ ] **Step 2:** Правки. Раскладка: номер получает всю полосу так же, как при `showName=false` сейчас; длины для `INV-00001` не меняются (24 мм ≈ 53,9; 12 мм ≈ 41,1).
- [ ] **Step 3:** psql в общей базе; смоук `scripts/inventory-smoke.sql` зелёный.
- [ ] **Step 4:** `npx tsc --noEmit`, `npm run lint`, `npm run test:run`, `npm run qa:map`.
- [ ] **Step 5:** Commit — `refactor(inventory): название вещи на ленту не печатаем`.

### Task 9: Дубль с наклеенной лентой — предупреждение (решение 2а)

**Files:**
- Modify: `src/components/inventory/count-review.tsx` (`WithdrawForm` ~:645, `SameItemForm` ~:690)
- Modify: тип `ReviewLine` и запрос, который его строит (`src/lib/inventory/count-query.ts`): добавить `labelApplied: boolean` из `inventory_items.label_applied_at`
- Modify: `src/components/inventory/item-actions.tsx` (подтверждение удаления) + проп `labelApplied` из карточки
- Modify: `src/lib/actions/inventory-counts.ts` — `linkSameItem`

**Interfaces:**
- Consumes: колонка `label_applied_at` (уже есть).
- Produces: ничего нового наружу.

- [ ] **Step 1: Тест** (в существующем тесте `count-query`/`count-logic`, рядом с построением `ReviewLine`): строка добавленной вещи с `label_applied_at` → `labelApplied: true`; без него → `false`.
- [ ] **Step 2:** Run соответствующий vitest — FAIL → реализовать → PASS.
- [ ] **Step 3: Предупреждение.** В `WithdrawForm`, `SameItemForm` и окне удаления `item-actions` при `labelApplied` — строка `invLblStickerWillBreak`: «На эту вещь уже наклеена наклейка. После удаления её QR перестанет открываться — перепечатай наклейку».
- [ ] **Step 4: `linkSameItem`.**
  - До RPC прочитать `label_applied_at` удаляемой вещи.
  - После успеха, если она была наклеена: `update({ label_applied_at: null })` у вещи строки снимка, с `.select("id")`.
  - Ошибку только залогировать `console.error`, действие не ронять. Оставшаяся вещь уходит «к печати».
- [ ] **Step 5:** `npm run test:run` — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): предупреждение об утерянной наклейке при удалении дубля`.

### Task 10: Сид, ассистент, карта QA

**Files:**
- Modify: `scripts/seed-pilot.ts` — в демо-фирме (там, где сидятся `inventory_places`/`inventory_items`) профиль «Büro · PT-P750W · 24 mm»; у второй фирмы профилей нет
- Modify: `src/lib/assistant/app-guide.ts` — блок «ИНВЕНТАРЬ» (~:1992): короткая ссылка в QR, профили и где они, какие ленты годятся и почему 3,5/6 мм нельзя, печать из «⋯» карточки; с телефона — картинки в приложение Brother (iPrint&Label: «Поделиться» или «Вставить объект → Изображение»), PDF — для компьютера с драйвером; PT-P900 — только с компьютера по USB; почему AirPrint с iPhone не годится (модули QR съезжают — проверено 07.10), «Наклеено», сброс отметки при смене номера (не названия), предупреждение о дубле; справка про узкую ленту (12 мм и уже — квадратик QR мелкий, коррекция выше)
- Modify: `qa/map.json` через `npm run qa:map`

- [ ] **Step 1:** Правки выше.
- [ ] **Step 2:** Run `npm run db:reset && npx tsx scripts/seed-pilot.ts` — Expected: сид без ошибок; в демо-фирме 1 профиль.
- [ ] **Step 3:** Run `npm run lint && npm run test:run && npm run qa:map && npm run build` — Expected: всё зелёное (`app-guide.test.ts` в том числе).
- [ ] **Step 4: Commit** — `chore(inventory): сид, справочник ассистента и карта QA для P-touch`.

---

## После всех задач

1. Агент `integration-seams` по ветке, затем `/qa`.
2. **Живая печать на P750W владельца** (§ 13 спека):
   - ленты 9, 12, 24 мм;
   - с iPhone через приложение Brother (картинки) и с Mac через драйвер (PDF);
   - пачка с номерами разной длины;
   - скан камерой.

   Если драйвер масштабирует страницу — решение до выпуска.
3. Миграцию 235 отдать владельцу полным текстом + запрос-проверку; `supabase/CLOUD.md` — только по ответу базы (`npm run qa:cloud`).
4. «Что нового» и CHANGELOG — скилл `whats-new`, когда владелец скажет выпускать.
