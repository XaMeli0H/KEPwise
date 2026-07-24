# Упрощение биллинга: 3 статуса, автотриал, управление доступом из кабинета

Дата: 2026-07-24
Статус: утверждён к реализации

## Проблема (что чиним)

1. **Рассинхрон кабинета и клиента.** Платформенный кабинет рисует «Активна», а клиент
   видит полноэкранную блокировку «Подписка приостановлена». Причина: бейдж в карточке
   берётся из локального `subForm` (client `useState`), который **никогда** не
   пересинхронизируется с сервером, а `saveOrgSettings` может упасть молча (нет try/catch,
   UI ловит только *возвращённую* ошибку, не *брошенную*). Клиентский гейт при этом читает
   реальную строку БД по RLS — поэтому они расходятся.
2. **Слишком много статусов** (6: trialing/active/past_due/read_only/suspended/canceled) +
   grace-период. Владелец путается, статусы избыточны.
3. **Нет автотриала.** `createOrganization` не создаёт строку подписки — новые орги
   grandfathered (полный доступ навсегда).

## Цели

- Свести к **3 статусам**: `trialing` → `active` → `read_only`.
- **Автотриал 30 дней** от даты создания компании.
- После триала без оплаты — **только чтение** (не полная блокировка): клиент всё видит,
   но не редактирует; сверху баннер «Подписка приостановлена».
- Владелец платформы может **продлевать/выдавать доступ** («+30 дней» и пресеты) и давать
   **скидку** из кабинета.
- Устранить рассинхрон: кабинет всегда показывает серверную правду, ошибки сохранения видны.

## Не-цели (YAGNI)

- Реальный платёжный провайдер (Paddle/Stripe) — остаётся швом на будущее.
- Самоотмена подписки клиентом (`canceled`) — убираем как статус.
- Grace-период, письма-напоминания сверх существующих TODO.

## Модель статусов (3)

| Статус (БД) | Уровень доступа | Метка (ru) | Как попадает |
|---|---|---|---|
| `trialing` | `full` | «Пробный» | Авто при создании орги: `trial_ends_at = created_at + 30д` |
| `active`   | `full` | «Активна»  | Оплата / вручную. `current_period_end` = оплачено до (NULL = бессрочно) |
| `read_only`| `read_only` | «Приостановлена» | Триал или оплаченный период истёк |

Уровни доступа: **только** `full` и `read_only`. Уровень `blocked` и компонент `PayScreen`
удаляются. `read_only` = клиент заходит, всё видит, кнопки редактирования скрыты
(механизм `canEditModule` / `CanEditProvider` уже существует), сверху баннер.

### Машина состояний

```
                 создание орги
                      │
                      ▼
                  trialing ──(trial_ends_at ≤ now)──► read_only
                      │                                   ▲
        оплата/вручную│                                   │ (current_period_end ≤ now)
                      ▼                                   │
                   active ───────────────────────────────┘
                      ▲   «+30 дней» / «Активна»           │
                      └───────────────────────────────────┘
   read_only ──(«+30 дней» / статус active)──► active
```

- `active` **без** `current_period_end` (NULL) = бессрочный доступ, крон не трогает.
- Защитный расчёт в `deriveBillingContext` даёт `read_only`, даже если крон ещё не прошёл.

## Правила деривации доступа (`src/lib/billing/access.ts`)

`deriveBillingContext(sub, now)` упрощается до:

- `sub == null` → `grandfatheredContext()` (полный доступ; для орг без строки — но после
  бэкофилла таких не остаётся, кроме гонок).
- `trialing`: `now < trial_ends_at` → `full` (`inTrial`, `daysLeft`); иначе → `read_only`.
- `active`: `current_period_end == null` **или** `now < current_period_end` → `full`
  (если дата задана — `daysLeft`); иначе → `read_only`.
- `read_only` → `read_only`.
- default (неизвестный) → `full` (fail-open) c пометкой `needsPayment`.

Поля `inGrace`/`graceEndsAt` в `BillingContext` остаются в типе (обратная совместимость),
но всегда `false`/`null`. `accessLevel` сужается до `"full" | "read_only"`.

## Автотриал

`createOrganization` ([platform.ts](../../../src/lib/actions/platform.ts)) после вставки
организации создаёт строку подписки через `setSubscriptionState(orgId, {...}, {source:'system'})`:
`status='trialing'`, `trial_ends_at = now + 30д`, `billable_vehicle_count = vehicleLimit`.
Константа `TRIAL_DAYS` в `access.ts` меняется `14 → 30`.

## Крон (sweep) — один шаг

`sweepSubscriptions` ([sweep-server.ts](../../../src/lib/billing/sweep-server.ts)):

1. `trialing` c `trial_ends_at ≤ now` → `read_only` (`read_only_since = now`).
2. `active` c `current_period_end` не NULL и `≤ now` → `read_only` (`read_only_since = now`).

Убираем ступень `trial→past_due→grace`. Расписание (`0 3 * * *`) не меняется.
Комментарий «active НЕ трогаем» уточняется: не трогаем только `active` без даты окончания.

## Управление из кабинета

`OrgRow` / `SubscriptionRow`:

- **Дропдаун статуса** — 3 значения (`trialing`, `active`, `read_only`).
- **Кнопка «+30 дней»** + пресеты (+90 / +365): новый server action `extendAccess(orgId, days)`:
  ставит `status='active'`, `current_period_end = max(current_period_end ?? now, now) + days`,
  `read_only_since = null`. Событие `subscription_events` (`eventType='reactivated'`).
- Поле «Действует до» (`current_period_end`) остаётся для точной даты.
- **Скидка** (ручная % / фикс + промокоды) — без изменений.

## Фикс рассинхрона

- Свёрнутый бейдж карточки (`OrgRow`) показывает `subscription.status` (серверная правда),
  **не** `subForm.status`. При несохранённых правках — маркер «• изменено» (`subDirty`).
- `saveOrgSettings` оборачивается в try/catch, всегда возвращает `{ok, error}`; никаких
  брошенных исключений в UI. `extendAccess` — так же.
- После успешного сохранения форма ресинкается со свежим `subscription` (сброс `subDirty`).

## Миграция `074_billing_simplify.sql`

Файл: `supabase/migrations/20260724120000_074_billing_simplify.sql`. Отдаётся владельцу
полным текстом для SQL Editor **до** пуша зависимого кода; файл кладётся в репозиторий для
локального `db:reset`.

1. Перенос старых статусов: `update subscriptions set status='read_only',
   read_only_since=coalesce(read_only_since, now()) where status in ('past_due','suspended','canceled')`.
2. Ужать CHECK: `status in ('trialing','active','read_only')`.
3. Бэкофилл орг без подписки (триал от даты создания):
   ```sql
   insert into subscriptions (organization_id, status, trial_ends_at, read_only_since, billable_vehicle_count)
   select o.id,
          case when o.created_at + interval '30 days' > now() then 'trialing' else 'read_only' end,
          o.created_at + interval '30 days',
          case when o.created_at + interval '30 days' > now() then null else now() end,
          greatest(o.vehicle_limit, 1)
   from organizations o
   left join subscriptions s on s.organization_id = o.id
   where s.id is null;
   ```
4. Изменить `default` статуса на строке (остаётся `'trialing'`), `grace_ends_at` — колонку
   оставляем (не используем), чтобы не делать деструктивных изменений.

⚠️ Компании старше 30 дней (включая пилот) после миграции сразу в `read_only`. Мгновенно
возвращаются кнопкой «+30 дней» / статусом `active`. Платформенный админ не гейтится.

## Изменения типов (`src/types/database.ts`)

- `SubscriptionStatus = 'trialing' | 'active' | 'read_only'`.
- `AccessLevel = 'full' | 'read_only'` (убрать `'blocked'`).

## Файлы (вертикальный срез)

1. `supabase/migrations/20260724120000_074_billing_simplify.sql` — новая.
2. `src/types/database.ts` — статусы, AccessLevel.
3. `src/lib/billing/access.ts` — деривация (3 кейса), `TRIAL_DAYS=30`, убрать grace.
4. `src/lib/billing/access.test.ts` — переписать под 3 статуса.
5. `src/lib/billing/sweep-server.ts` — один шаг.
6. `src/lib/actions/platform.ts` — `createOrganization` (+строка подписки), `saveOrgSettings`
   (try/catch), `extendAccess` (новый), `setOrgSubscriptionStatus` (3 статуса).
7. `src/components/platform/subscription-row.tsx` — 3 статуса, кнопки продления.
8. `src/components/platform/org-row.tsx` — бейдж = серверная правда + «• изменено», ресинк.
9. `src/app/(app)/layout.tsx` — убрать ветку `PayScreen`.
10. `src/components/layout/billing-banner.tsx` — убрать ветку `inGrace`, текст read_only.
11. `src/components/billing/pay-screen.tsx` — **удалить**.
12. `src/lib/i18n/messages.ts` — метка `billingStatusReadOnly` = «Приостановлена» и аналоги
    в 6 локалях; убрать неиспользуемые `billingStatusPastDue/Suspended/Canceled`,
    `billingBlockedTitle/Body`, `billingGraceWarning`; добавить строки для кнопок продления.
    Через `npm run i18n:add` + правки; `messages.test.ts` — паритет.
13. `scripts/seed-pilot.ts` — создавать строки подписки пилотным оргам.

## Тестирование

- `access.test.ts` — таблица кейсов: trial активен/истёк, active с датой/без/истёкший,
  read_only; границы `now == trial_ends_at`.
- Юнит на `extendAccess`-математику (продление от max(конец, now)).
- `messages.test.ts` — паритет 6 локалей.
- Ручная визуальная проверка: (a) кабинет — смена статуса, «+30 дней», бейдж не врёт;
  (b) клиент в read_only — видит данные, кнопки редактирования скрыты, баннер сверху;
  (c) новая орга — стартует в trialing.

## Последовательность деплоя

1. Реализация + локально `npm run db:reset && npm run seed && npm run test:run`.
2. Визуальная проверка локально.
3. Отдать владельцу текст миграции 074 → он применяет в Supabase SQL Editor (cloud).
4. После подтверждения применения — `/ship` (push → автодеплой Vercel).
5. Владелец выставляет `active` пилоту/реальным клиентам через кабинет.

## Риски

- **Бэкофилл блокирует старые орги в read_only.** Принято владельцем; смягчение — мгновенное
  продление из кабинета + платформенный админ не гейтится.
- **Порядок миграции/кода.** Код с 3 статусами не должен уехать на прод раньше миграции —
  иначе строки со старыми статусами (`suspended`) в деривации попадут в default (fail-open =
  полный доступ) до применения миграции. Порядок: миграция → пуш.
