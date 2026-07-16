# KEPwise — Test Plan / Чеклист (Фаза 0, white-box)

Собран из анализа кода (роуты, actions, API, миграции/RLS) + 3 сабагентов.
Отметки покрытия ведутся в progress.md; баги — в bugs-report.md.

## 1. Модель авторизации (важно для интерпретации багов)
- **Нет enum ролей** (колонка `role` удалена в migr. 032). Доступ = `is_owner` (bool) + `module_access` jsonb (`module → view|edit`) + таблица `platform_admins`.
- Модули: `fleet, fuel, maintenance, claims, inspection, hr, scheduling, ai_usage` + спец-ключи `admin` (=админ-зона И bypass всех модулей), `ai` (ИНВЕРСНАЯ семантика: нет ключа = доступ есть, `none` = выкл).
- **RLS — реальная граница тенанта, включён на всех 41 прикладных таблицах.** `current_user_is_active_member` имеет bypass для platform_admin, но edit/module-хелперы требуют реального членства ИЛИ активной support-сессии (migr. 060). → **обычный юзер тенанта полностью изолирован RLS, даже если action забыл `organization_id`-фильтр.**
- Гарды в actions: `require<Module>Access()` (org + canEditModule). team.ts/platform.ts дополнительно требуют **2FA aal2**.
- Middleware: защищает только не-`/api` пути, проверяет лишь наличие user (не модуль/роль). Все `/api/*` — сами зовут getSessionContext (проверено — зовут).

## 2. Аккаунты (seed)
| email | is_owner | platform_admin | модули |
|---|---|---|---|
| admin@kepwise.local | ✅ | ✅ | все (owner) — **используется в прогоне** |
| petru@kepwise.local | ❌ | ❌ | fleet:edit, scheduling:edit, fuel:view |
| ciprian@kepwise.local | ❌ | ❌ | fleet:edit, inspection:edit |
| eval@kepwise.local | ❌ | ❌ | почти все edit |
Пароль у всех: `kepwise-demo`. Организации: **GLS Pilot** (тест), **Demo Nord** (2-й тенант — цель IDOR read-only через petru).

## 3. Страницы (app) — чеклист краулинга
- [ ] /fleet (дашборд: счётчики health green/yellow/red, state free/repair/busy)
- [ ] /fleet?health=green|yellow|red , /fleet?state=free|repair|busy (фильтры + комбинации + сброс + пусто)
- [ ] /fleet/new (создание авто)
- [ ] /fleet/{id} (карточка: статус/состояние, водитель, удаление)
- [ ] /fleet/{id}/damage , /damage/report , /damage/report/{reportId} (route.ts — BUG-002)
- [ ] /fleet/{id}/history , /fleet/{id}/odometer
- [ ] /fuel , /fuel/{vehicleId}
- [ ] /scheduling (отпуска/туры)
- [ ] /employees , /employees/new , /employees/{id}
- [ ] /complaints , /complaints/new , /complaints/from-photos , /complaints/{id} , /{id}/edit
- [ ] /inspection (Обход) , /inspection/{id}
- [ ] /maintenance , /maintenance/new , /maintenance/{id} , /{id}/edit
- [ ] /pqkep
- [ ] /reminders (Уведомления, бейдж)
- [ ] /import
- [ ] /settings , /settings/team (2FA-гейт!) , /settings/responsibilities
- [ ] /platform (кабинет платформенного админа)
- [ ] Публичные: /login , /login/2fa , /legal/avv , /datenschutz , /impressum , /nutzungsbedingungen , /offline , /auth/callback

## 4. API-эндпоинты — чеклист
- [ ] POST /api/ai/damage-marks (Vision; лимит 3 файла/5МБ; **утечка e.message BUG-003**; нет MIME-allowlist)
- [ ] POST /api/assistant , /api/assistant/suggestions , /api/assistant/complaint-photo
- [ ] POST /api/import/analyze (лимит 10 файлов/20МБ; **утечка e.message BUG-003**)
- [ ] GET /api/{complaints,fuel,maintenance,pqkep,scheduling}/export (.xlsx; нет try/catch — 500 при ошибке)
- [ ] GET /api/platform/weekly-report (CRON_SECRET bearer)
- [ ] GET /fleet/{id}/damage/report/{reportId} (**PostgREST .or() инъекция BUG-002**)

## 5. Формы и валидация (матрица Фазы 5)
**Гарды enum/чисел — только TypeScript (runtime не валидируется в actions); backstop = DB CHECK.** Проверить каждое:
| Поле / форма | DB CHECK | Тест |
|---|---|---|
| Авто: year | 1900–2100 или null | 0, 9999, буквы, 1899, 2101 → дружелюбная ошибка или 500? |
| Авто: current_odometer | >= 0 | отрицательный, буквы, дробь, 1e12 |
| Авто: service_interval_km | > 0 | 0, отрицательный |
| Авто: avg_fuel_consumption | >0 или null | 0, отрицательный |
| Авто: status/type/class/fuel_type | enum | подмена невалидного enum (через запрос) |
| Топливо: odometer | >= 0 | отрицательный |
| Топливо: liters | >= 0 | отрицательный, огромный |
| Ремонт: labor_cost/part cost/actual_cost | >= 0 | отрицательный |
| Ремонт: advanceRepairStage `to` | enum | невалидный статус |
| Жалоба: value | >= 0 | отрицательный |
| Сотрудник: vacation_days_per_year | — (raw Number) | NaN, отрицательный, огромный |
| **Отпуск: ends_on < starts_on** | **НЕТ CHECK (BUG-007)** | конец раньше начала → примет? |
| Отпуск: пересечение отпусков | — | наложение периодов |
| Все текстовые | без cap | 2000+ строк, `<script>`, `' OR '1'='1`, `{{7*7}}`, `../../etc/passwd`, эмодзи, RTL |

## 6. Особые проверки
- [ ] Изоляция: разлогин → редирект на /login; прямой /fleet/{uuid} чужого тенанта (как petru — read-only)
- [ ] Open-redirect: `?next=/\evil.com`, `//evil.com`, `https://evil.com` (защита `startsWith('/') && !startsWith('//')`)
- [ ] consent (AVV): вход без галочки (client `required` — обойти)
- [ ] 2FA-гейт на /settings/team и /platform
- [ ] Race: двойной сабмит (дубли), F5 на POST, две вкладки (один водитель на 2 авто)
- [ ] Адаптив: 390×844 (осн.), 768×1024, 1440×900
- [ ] PWA: manifest, иконки, offline/SW, установка
- [ ] Тёмная тема #0f172a: контраст, невидимый текст; светлая
- [ ] Производительность: список ~36 авто, дубли RSC-запросов (замечено: /fuel тянет prefetch всех /fuel/{id})

## 7. Уже зафиксированные white-box находки
BUG-001 (локаль OG), BUG-002 (.or инъекция), BUG-003 (утечка e.message), BUG-004 (middleware startsWith),
BUG-005 (/api вне middleware), BUG-006 (postal_zones true), BUG-007 (даты отпусков), BUG-008 (defense-in-depth: update/delete без org-фильтра).
