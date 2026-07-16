# QA Progress — KEPwise

Тестируемый URL: https://kepwise.vercel.app/
Аккаунт: admin@kepwise.local (роль admin, компания GLS Pilot)
Начато: 2026-07-15

## Легенда
- ✅ пройдено  ⏳ в процессе  ⬜ не начато

## Фазы
- ✅ **Фаза 0** — white-box анализ кода — test-plan.md
- ✅ Фаза 1 — аутентификация, локаль, изоляция (cross-tenant IDOR частично — SUMMARY §4)
- ✅ Фаза 2 — краулинг всех разделов
- ✅ Фаза 3 — клик-тест (фильтры, модалки)
- ✅ Фаза 4 — основные флоу CRUD (AI-часть квота-блок.)
- ✅ Фаза 5 — стресс форм (отпуск-даты — DB-уровень)
- ✅ Фаза 6 — race (двойной сабмит защищён)
- ✅ Фаза 7 — адаптивность и PWA
- ✅ Фаза 8 — тема и производительность
- ✅ Финал — SUMMARY.md, bugs-report.md (18 находок)

### Фаза 1 — итог
- Логин admin ✅ (после ~6 циклов Cloudflare Turnstile начал троттлить — anti-abuse, не баг).
- Неверный пароль → англ. «Invalid login credentials» (BUG-018).
- **Open redirect `next=/\evil.com/phish` → https://evil.com/phish — CRITICAL BUG-017 (live).**
- Logout → /fleet/{uuid} редиректит на /login?next=… ✅. Чужой/битый UUID → 404, не данные ✅.
- petru/ciprian/eval на облаке ОТСУТСТВУЮТ → RBAC-не-админ вживую не проверен; admin НЕ platform_admin → /platform недоступен.

## Журнал (что реально проверено)

### Фаза 0 — анализ кода
- Прочитано: middleware.ts, actions/auth.ts, login/page.tsx, (app)/layout.tsx
- Запущены сабагенты: server actions & guards / API routes IDOR / DB schema & RLS
- Заметки:
  - middleware исключает `/api/*` из проверки — API-роуты обязаны проверять авторизацию сами.
  - middleware проверяет только наличие `user`, НЕ module_access/роль (это на уровне page/action).
  - open-redirect защита: `next` должен `startsWith('/') && !startsWith('//')` — проверить обход `/\evil.com` вживую.
  - consent (AVV) чекбокс — только client-side `required`; server action не блокирует вход без него (admin ловится AvvGate позже).
- Сабагент API-роутов: ✅ вернул (BUG-002..005). Сабагент DB/RLS: ✅ вернул (BUG-006, 007). Сабагент actions/guards: ⏳.
- Логин на прод УСПЕШЕН (admin, Turnstile авто-решается). Приземление на /fleet.
- Фарпарк: 36 авто (31 OK / 5 скоро / 0 срочно; 19 свободных / 1 ремонт / 16 занято). Список UUID авто GLS Pilot собран.
- Локаль: html lang=ru, но OG/meta немецкие (BUG-001).

### Фаза 2 — краулинг (✅ основное)
Проверены (навигация по URL + консоль):
- /fleet ✅200 · /fuel ✅200 (prefetch всех /fuel/{id}) · /scheduling ✅200 **но hydration #418 (BUG-010)** · /employees ✅ · /inspection ✅ · /complaints ✅ · /pqkep ✅ · /import ✅ · /settings ✅ · /settings/team ✅ (2FA-гейт пропускает — фактор не зарегистрирован) · /settings/responsibilities ✅ · /reminders ✅ · /fleet/new ✅
- /maintenance → **редирект на /fleet** (by design; обслуживание через карточку авто)
- /platform → **редирект на /fleet** — на облаке аккаунт НЕ в platform_admins (расхождение deploy vs seed). Контроль доступа корректен.
- Вывод: битых/500 страниц не найдено; единственная ошибка — hydration на /scheduling.

### Фазы 3–8 (частично)
- Фильтры /fleet: health=red → пустое состояние «Пока нет автомобилей» + «Архив (1)» ✅; невалидные параметры (health=purple&state=zzz) → пусто, без 500 ✅.
- Phase 4 CRUD: создание авто ✅ (счётчики +1), архивация «Вывести из парка» ✅ (native confirm, счётчики −1). Append-only архив.
- XSS: номер `QA"><img onerror>` — экранирован React, НЕ сработал ✅ (позитив).
- Числовая валидация: отриц. пробег → сырая ошибка Postgres в UI (BUG-012); год защищён min/max ✅.
- Import: 429 (AI-квота исчерпана) → дружелюбное «Месячный лимит ИИ исчерпан — ручная разметка работает дальше» ✅ (позитив). AI-фичи в этом окружении квота-блокированы → парсинг ИИ не тестируется.
- Тема: dark/light обе рендерятся корректно (контраст ОК); переключатель заблокирован при стиле «Чёрное стекло» (BUG-014).
- Desktop 1440: узкая центральная колонка (BUG-013).
- PWA: manifest 200 (standalone, theme #0f172a, иконки 192/512/512-maskable), service worker зарегистрирован (scope /) ✅.
- Не протестировано (окружение/доступ): AI-парсинг импорта и ассистент (квота 429); /platform (не platform_admin на облаке); UI-блок отпуска end<start (форма добавления не найдена на /scheduling — BUG-007 подтверждён на уровне БД).
