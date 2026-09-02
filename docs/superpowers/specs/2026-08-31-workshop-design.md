# Мастерская: склад, оборудование, гарантия, UVV — дизайн

Дата: 2026-08-31 · Статус: утверждён пользователем в чате («Пушка, делаем»)

## Цель
Оживить 4 заглушки хаба /workshop: склад запчастей с журналом движений и минимумами,
реестр оборудования с UVV-проверками, сводка гарантий (ремонты + оборудование).
Пользователь: ~20–30 позиций расходников, учёт ведёт ответственный за автопарк.

## Решения (зафиксированы с пользователем)
- Совместимость товара — по МОДЕЛЯМ парка (distinct make+model из vehicles своей орги),
  не по отдельным бортам. Новые машины той же модели подходят автоматически.
- Остатки — только через append-only журнал движений (приход/расход); остаток = сумма.
- Минимум на позицию + напоминание ответственному за автопарк при остатке ниже.
- Гарантия: поле «гарантия на работу до» у ремонта + «гарантия до» у оборудования;
  сводка на /workshop/warranty; напоминания об истечении — ответственному за автопарк.
- UVV: интервал (мес.) + журнал проверок на оборудовании; отдельной страницы нет,
  карточка хаба ведёт на /workshop/equipment.
- Права: существующий модуль `maintenance` (нового ключа не заводим).
- Напоминания: три новых типа в getReminders() → категория ответственности `fleet`.

## Данные (миграция 079, все таблицы: organization_id, RLS-хелперы, индексы по org)
1. workshop_items: name, category enum(tires|brakes|fluids|filters|consumables|other),
   part_number?, unit enum(pcs|set|liter), min_quantity int default 0,
   compatible_models jsonb [{make,model}], note?, archived_at?, timestamps+set_updated_at.
2. workshop_movements (append-only, без UPDATE/DELETE политик): item_id, kind(in|out),
   quantity numeric>0, unit_price numeric? (смысл только для kind=in), vehicle_id?,
   recorded_by (member), note?, occurred_on date, created_at.
3. workshop_equipment: name, description?, purchased_on?, purchase_cost?, supplier?,
   serial_number?, warranty_until?, uvv_interval_months int?, status(active|retired),
   timestamps+set_updated_at.
4. workshop_equipment_checks (append-only): equipment_id, checked_on, result(passed|issues),
   note?, recorded_by, created_at.
5. ALTER vehicle-repairs-таблицы: + work_warranty_until date null.

## Слои (вертикальный срез по конвенциям)
- types/database.ts: типы таблиц + enum-константы.
- lib/workshop/*.ts (чистая логика + колокейт-тесты): stockBalance(movements),
  lowStock(items, balances), nextCheckDate(lastCheck, intervalMonths),
  checkDue(next, today, warnDays), warrantyExpiring(until, today, 30).
- lib/actions/workshop.ts: requireMaintenanceAccess (по образцу requireFleetAccess),
  CRUD items/equipment, addMovement, addEquipmentCheck, archiveItem, retireEquipment;
  insert всегда с organization_id; revalidatePath.
- UI: /workshop/stock (список+форма+карточка позиции), /workshop/equipment
  (список+карточка+проверки), /workshop/warranty (сводка), хаб — живые ссылки.
  Формы mobile-first, паттерны из fuel/vehicle-форм.
- Ремонт-форма: опциональное поле «гарантия на работу до».
- reminders/query.ts: stock_low, warranty (repair+equipment), uvv →
  REMINDER_RESPONSIBILITY → 'fleet'.
- seed-pilot.ts: ~10 позиций, движения, 3 единицы оборудования, проверки.
- i18n: все новые ключи ×6 локалей, тон «ты», глоссарий из L10N_AUDIT.md.

## Вне рамок (осознанно)
Автосписание со склада из формы ремонта; фото позиций; Excel-экспорт склада;
отдельный ключ прав workshop.

## Порядок выката
Ночью — локально (db:reset+seed+браузерная проверка+lint/test/build).
Миграцию НЕ пушить до применения пользователем в облачном SQL Editor. Утром:
SQL текстом → пользователь применяет → /ship по его команде.
