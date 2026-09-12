---
name: new-module
description: Новый модуль или заметная функция KEPwise как вертикальный срез — семь слоёв в фиксированном порядке от миграции до i18n, с прогулкой по спеку до кода и проверкой стыков после. Вызывать, когда добавляется раздел, таблица или экран.
---

# Новый модуль = вертикальный срез

Порядок фиксирован: каждый слой опирается на предыдущий, а забытый слой всплывает
у клиента (`docs/QA.md`, раздел 8).

## До первой строки кода

Дизайн согласован в чате → агент **`product-walkthrough`**: проходит спек тремя
моментами (пусто · ошибся · через время) за кадровика, бухгалтера, водителя,
человека без права и компанию с импортом на 60 человек. Находки уровня
«миграция на проде» решаются здесь, в спеке.

## Семь слоёв

1. **Миграция** — скилл `new-migration` (шаблон, RLS, append-only, облако).
2. **Типы** — `src/types/database.ts`.
3. **Server actions** `src/lib/actions/<module>.ts`: `"use server"`, гард
   `require<Module>Access()` по образцу `requireFleetAccess` в `fleet.ts`
   (`getSessionContext()` + `hasModuleAccess`, bypass для `admin`), запись через
   `canEditModule`, `createClient()` из `@/lib/supabase/server`, insert с
   `organization_id`, `revalidatePath`. Ошибки — `new ActionError("код")`,
   не `Error`. Выборки растущих таблиц — `readAll` из `supabase/paged.ts`.
4. **Чистая логика** `src/lib/<module>/*.ts` — без I/O, колокейт-тесты
   `*.test.ts` (Vitest). Даты — `todayIn`/`localToday`, не UTC.
5. **UI** `src/app/(app)/<module>/` + `src/components/<module>/`. Mobile-first;
   независимые запросы страницы — волной `Promise.all`, не ступенями.
   Пустое состояние словами, не пустой рамкой; обязательный список без строк
   отключён и объясняет, чего не хватает.
6. **Seed** — `scripts/seed-pilot.ts`: запись каждого модуля есть в сиде, иначе
   его страницы не проверяет никто; голый `IMP01` остаётся голым.
7. **i18n, паритет 6 языков** — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`,
   термины по `docs/i18n-glossary.md` (немецкий — якорь: `Abfahrtkontrolle`,
   не «Rundgang»), локаль через `resolveLocale`. Сторожа: `messages.test`,
   `keys-exist.test`, `glossary.test`.

Поле сотрудника, машины или карты — ещё и через шаблон импорта, выгрузку и
обе ветки записи (`insert-values.ts`), иначе возврат файла теряет его молча.

## После

- Агент **`slice-check`** — все семь слоёв на месте.
- План был из нескольких задач — агент **`integration-seams`** до `/qa`.
- Изменение видно пользователю — скилл `whats-new` до `/ship`.
