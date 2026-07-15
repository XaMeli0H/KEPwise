# QA Exploratory & Chaos Testing — журнал сессии

Дата: 2026-07-13. Стенд: локальный prod-build (`next start` :3000) + локальный Supabase (:54321), БД пересоздана (`db:reset` + seed).
Аккаунты: admin@kepwise.local (owner), petru@kepwise.local (fleet/scheduling edit, fuel view), ciprian@kepwise.local (fleet/inspection edit) — пароль kepwise-demo.

Файл — чекпоинт-журнал: обновляется каждые ~5–10 минут, чтобы продолжить при обрыве сессии.

## Статус фаз

- [x] 0. Стек поднят (prod build OK, seed OK)
- [x] 1. Краулинг всех маршрутов (admin) — ВСЕ отрендерились без ошибок консоли/сети
- [x] 2. Клик-тест интерактивных элементов (fleet/damage-wizard/scheduling/settings)
- [x] 3. Стресс-тест форм (XSS безопасен; double-submit БАГ; empty-required OK)
- [x] 4. Хаос-сценарии (double-click БАГ; resize 320/375px — overflow нет нигде)
- [x] 5. Роли/доступы (аноним/ciprian/petru — корректно)
- [x] 6. Локали и темы (6 локалей ок; glass-тема-баг)
- [x] 7. Мобильный/PWA/WebKit (PWA ок; WebKit — login-captcha баг)
- [x] 8. AI-функции (ассистент отвечает с ключом — ок)
- [x] 9. Отчёт (в чат + этот файл)

Скриншоты-доказательства: scratchpad/evidence/ (bug-report-iframe-csp.png, theme-light-classic-fleet.jpeg).

## Карта маршрутов (из src/app)

/, /login, /login/2fa, /auth/callback, /offline, /datenschutz, /impressum, /legal/avv, /nutzungsbedingungen
(app): /complaints (+/[id], /[id]/edit, /from-photos, /new), /employees (+/[id], /new), /fleet (+/[id], /[id]/damage, /[id]/history, /[id]/odometer, /new), /fuel (+/[vehicleId]), /import, /inspection (+/[id]), /maintenance (+/[id], /[id]/edit, /new), /platform, /pqkep, /reminders, /scheduling, /settings (+/responsibilities, /team)

## Найденные баги

1. **[HIGH] Отчёт осмотра повреждений не открывается во встроенном просмотре (CSP).** Шаги: /fleet/[id]/damage → провести осмотр (или открыть Историю) → кнопка «Отчёт». Оверлей открывает `<iframe src=/fleet/[id]/damage/report/[sessionId]>`, но `next.config.ts:22` шлёт `Content-Security-Policy: frame-ancestors 'none'` на ВСЕ маршруты → браузер блокирует фрейм («Framing … violates CSP» в консоли), пользователь видит пустую серую панель (скрин: bug-report-iframe-csp.png). Прямой URL отчёта (кнопка «↗») работает. Затронут и прод (заголовки глобальные). Фикс: для маршрута `*/damage/report/*` отдавать `frame-ancestors 'self'`.

2. **[HIGH] Double-submit: форма «Внести пробег» создаёт дубли записей.** Шаги: /fleet/[id]/odometer → ввести пробег → быстро кликнуть «Сохранить» 2–3 раза. Кнопка НЕ блокируется на время запроса (`disabled` не ставится) → создаётся столько append-only записей `vehicle_odometer_entries`, сколько кликов. Проверено в БД: `odometer=82999 → count=3`, recorded_at 21:04:27.823 / .972 / 21:04:28.121. Так как история — append-only (HGB-аудит), дубли не удаляются штатно и искажают график/пробег. Тот же паттерн вероятен во ВСЕХ формах с одиночной кнопкой «Сохранить» (топливо, ремонт, сотрудник, жалоба). Фикс: дизейблить кнопку + гвард на пендинг (`useTransition`/pending state) во всех server-action формах.

3. **[MEDIUM] Гонка логина с Turnstile-captcha → сырая англ. ошибка, вход срывается.** Turnstile подключён в implicit-режиме (login/page.tsx:86-94), кнопка «Войти» ВСЕГДА активна и НЕ ждёт готовности токена. Если сабмит происходит до того, как виджет добавил скрытое поле `cf-turnstile-response` (медленная сеть/CDN, или браузер, где виджет медленный — воспроизвелось в headless WebKit/Safari: все попытки входа → `error=captcha protection: request disallowed (no captcha_token found)`), Supabase отклоняет вход и кидает на `/login?error=...`. Ошибка выводится СЫРОЙ строкой (login/page.tsx:50-53), по-английски, не локализована. На проде Turnstile настоящий → на медленном мобильном Safari риск реальный. Фикс: дизейблить submit до callback токена Turnstile (`data-callback`), локализовать ошибки captcha, показать «проверка…».

4. **[MEDIUM] «Вывести из парка» — без подтверждения** (непоследовательно с удалением сотрудника). /fleet/[id] → «Вывести из парка» архивирует авто МГНОВЕННО одним кликом, БЕЗ confirm. Для сравнения: удаление сотрудника («Удалить безвозвратно») показывает `confirm("Удалить ВСЕ данные сотрудника безвозвратно?")`. Т.е. деструктив по сотруднику защищён, а архивация авто — нет. Восстановление авто есть (Архив → «Вернуть в парк»), но случайный тап = скрытая машина. Стоит добавить confirm на архивацию авто.

## AI (ассистент)

- [OK] Ассистент M8 работает end-to-end с ключом из /platform: вопрос «Ile pojazdów jest OK?» → ответ «35» (получил контекст флота, без ошибок консоли/сети). Ключ пользователя сохранён в platform_secrets (из кабинета, приоритет над env).
- [наблюдение, НЕ баг] На «сколько OK» ассистент вернул 35 (всего авто) вместо health-OK=28 — но промпт был двусмысленным («OK» = исправно vs health-статус). Отдельного бага не фиксирую.

5. **[LOW/i18n] Английские тексты в истории авто при русской локали.** /fleet/[id] → История: «Vehicle archived · Admin User» (и, вероятно, другие событийные тексты) не локализованы.

6. **[LOW/UI] Дубль «сейчас» в истории.** /fleet/[id] → первая запись истории показывает «сейчас» дважды (метка и подметка).

7. **[LOW/UX] Пустой поиск в модалке «Выберите машину» пишет «Пока нет автомобилей»** вместо «Ничего не найдено» (то же на списке /fleet при поиске без результатов).

8. **[LOW/UX] Нет кастомной 404-страницы.** `/bogus-page-xyz` (и любой несуществующий путь) показывает дефолтную Next.js «404 | This page could not be found» — только на английском, без навигации/кнопки «Домой» (вне (app)-шелла — вообще голая страница). Внутри (app) (например `/fleet/not-a-uuid`) — та же английская надпись, но хотя бы в шелле. Нужен `not-found.tsx` c i18n.

Кандидаты/наблюдения — см. ниже.

## Роли и доступы (defense-in-depth)

- [OK] Аноним: /fleet /platform /settings/team /scheduling /employees /fuel /complaints /inspection /pqkep /import /reminders → все 307 на /login?next=… .
- [OK] ciprian (fleet+inspection edit): нижняя навигация = Автопарк/Сотрудники/Обход. Прямые URL /scheduling /fuel /complaints /pqkep → редирект на /fleet; /platform /settings/team → редирект. /import доступен — BY DESIGN (гард пускает fleet||fuel||admin, import/page.tsx:12).
- [OK] petru (fleet+scheduling edit, fuel view): нижняя навигация = Автопарк/Топливо/Отпуска/Сотрудники. /complaints /platform → редирект на /fleet.
- ⚠️ ЛОЖНЫЙ СИГНАЛ при тесте: `fetch(url,{redirect:'manual'})` из браузера отдаёт 200/opaqueredirect и НЕ отражает серверный redirect() — проверять доступ только реальной навигацией, не fetch.
- ВЫВОД: доступ по ролям на уровне страниц работает корректно (page redirect + RLS + guard в actions). XSS/инъекции не проходят (React-экранирование).

## Локали и темы

- [OK] Все 6 локалей переключаются мгновенно (cookie kepwise-locale). DE/PL проверены на /fleet, /scheduling, карточке авто — утечек кириллицы/чужого языка в UI нет.
- [ПОДТВ. #4/#5] Событийные строки истории («Vehicle archived») английские во ВСЕХ локалях; дубль «сейчас/teraz» тоже во всех.
- [OK] Светлая тема работает со стилем «Классический» (bg #f8fafc, контраст норм, рендер fleet чистый — theme-light-classic.jpeg).
- **[LOW/UX] Переключатель «Светлая/Тёмная» не даёт видимого эффекта при стеклянных стилях** (data-style=liquid/liquid_black): стекло всегда тёмное. Пользователь жмёт «Светлая» (кнопка подсвечивается, cookie=light), но экран остаётся тёмным → «кнопка не работает». Либо блокировать/прятать выбор темы для glass-стилей, либо дать светлый вариант стекла.

## PWA / offline

- [OK] manifest.webmanifest (200), icon-192/512/maskable (200), /apple-icon (180×180, 200), theme-color, apple-mobile-web-app-* meta. `/apple-touch-icon.png` прямой путь 404, но это ОК — в head правильный `<link rel=apple-touch-icon href=/apple-icon>`.
- [OK] Service worker sw.js регистрируется (getRegistrations=1), /offline рендерится.
- **[LOW/i18n] Страница /offline берёт локаль из `Accept-Language`, а не из cookie `kepwise-locale`** (offline/page.tsx:9). Пользователь выбрал PL в приложении (cookie=pl, html lang=pl), но /offline показывает русский (по Accept-Language браузера). Т.е. офлайн-фолбэк может быть на «неправильном» языке относительно выбранного в приложении.

## WebKit / Safari (Playwright webkit 26.5, iPhone-эмуляция 390×844)

- Публичные страницы (login и т.д.) в WebKit рендерятся БЕЗ ошибок консоли и БЕЗ горизонтального overflow (0 console errors на всём прогоне).
- ⚠️ Авторизованные страницы в headless WebKit проверить не удалось: логин срывается на Turnstile-captcha (см. баг #3). Нужна проверка на ЖИВОМ iPhone Safari (совпадает с хвостом из памяти про iOS-зум).
- Скрипт прогона: scratchpad/webkit-run.mjs (можно переиспользовать).

## Заметки / наблюдения

- .env.local указывает на ЛОКАЛЬНЫЙ Supabase — облако не затрагивается.
- TOTP admin@kepwise.local зарегистрирован (локально), секрет: MEZUK3ZDWV7NIAVFVVK4WXK6P6QRYLI3; генератор кодов: scratchpad/totp.js.
- [OK] Логин без чекбокса AVV блокируется нативной HTML5-валидацией (без своего сообщения — приемлемо).
- [ОЖИДАЕМО] admin (платформенный) после логина попадает на /platform, все app-маршруты редиректят туда, пока не «вошёл в компанию» (activeOrgId=null у платформенного админа — by design).
- [OK] Флоу настройки 2FA на /platform: QR+секрет+код — работает, после подтверждения кабинет открылся.
- [MINOR] Консоль на /login: warning Cloudflare Turnstile «Cannot find Widget…» после сабмита.
- [MINOR] Консоль на /platform: 5× VERBOSE «Password field is not contained in a form» (поля ключей API вне <form> — мешает менеджерам паролей, шумит в консоли).
- /platform: статистика (2 компании, 3 аккаунта, 105 500 ИИ-токенов), лимиты, ключи, «Войти как», «Удалить компанию», сброс пароля собственника, «Обращения и идеи» (пусто).

## Изменения состояния за сессию (для отката)

- Настройки восстановлены к исходным: локаль RU, тема тёмная, стиль «Чёрное стекло» (liquid_black).
- Тестовый сотрудник с XSS-данными УДАЛЁН безвозвратно.
- Осталось в локальной БД (безвредно, чистится `npm run db:reset && npm run seed`):
  - B-KEP 1002: 3 дубля записи пробега 82999 (баг double-submit) + пробег авто стал 82999.
  - B-KEP 1001: одна завершённая сессия осмотра повреждений (1 царапина) — из клик-теста мастера.
- TOTP для admin@kepwise.local настроен локально (на облаке НЕ трогалось).
