# Забыл пароль (password recovery) — дизайн

Дата: 2026-07-20. Статус: утверждён пользователем.

## Цель

Самостоятельное восстановление пароля с логина: email → письмо со ссылкой →
(2FA-код, если включён) → новый пароль. До сих пор пароль сбрасывал только
админ через «Команда и права».

## Флоу

1. `/login` — ссылка «Забыли пароль?» у поля пароля → `/login/forgot`.
2. `/login/forgot` — поле email + Turnstile (если включён). Server action
   `requestPasswordReset`: сперва проверка существования аккаунта через
   admin API GoTrue (`GET /admin/users?filter=<email>`; НЕ `generateLink` —
   тот ставит `recovery_sent_at`, и настоящий `/recover` бьётся о кулдаун
   `max_frequency`) — по решению владельца
   отвечаем честно («аккаунт не найден»), а не нейтрально: сотрудники часто
   не знают, на какой email их завёл админ. Перебор адресов сдерживают
   Turnstile и rate limit Supabase. Затем `resetPasswordForEmail(email,
   { redirectTo: origin + "/auth/reset", captchaToken })` implicit-клиентом
   (НЕ PKCE: письмо часто открывают на другом устройстве, где нет
   verifier-куки; implicit даёт универсальные hash-токены).
3. Письмо (шаблон Recovery) → `/auth/reset`. Клиент читает токен из URL
   (hash `access_token` / query `token_hash&type=recovery`) и ставит сессию
   через существующий `establishInviteSession` (уже поддерживает recovery).
4. Если у пользователя verified TOTP-фактор и сессия aal1 — показать
   `TwoFactorChallenge` (новый проп `onSuccess`), aal1 → aal2. Технически
   Supabase сам отклонит `updateUser({password})` на aal1 при включённой MFA —
   UI-шаг обязателен, не декоративен.
5. Форма нового пароля (2 поля, minLength 6, как у приглашённых) →
   `updateUser({password})` → `window.location.assign("/fleet")`.
6. Битая/просроченная ссылка → локализованная ошибка + кнопка «запросить заново».

## Изменения в коде

- `src/lib/actions/auth.ts` — action `requestPasswordReset`.
- `src/app/login/page.tsx` — ссылка «Забыли пароль?».
- `src/app/login/forgot/page.tsx` — форма email (паттерн /login: server
  component, ошибки/статус через query-параметры, Turnstile).
- `src/app/auth/reset/page.tsx` + `src/components/auth/reset-password-flow.tsx`
  — установка сессии → optional 2FA → форма пароля (паттерн /auth/callback).
- `src/components/auth/two-factor.tsx` — `TwoFactorChallenge` получает
  optional `onSuccess` (вместо redirect/refresh).
- `src/middleware.ts` — `/auth/reset` в PUBLIC_PATHS (`/login/forgot`
  уже покрыт префиксом `/login`).
- i18n: новые ключи во все 6 локалей через `npm run i18n:add`.

## Операции (пользователь, Supabase Dashboard)

- Auth → URL Configuration: добавить `https://kepwise.de/auth/reset` в
  Redirect URLs.
- Настроить custom SMTP (встроенная почта Supabase шлёт только команде
  проекта) — например Resend. Без этого письма реальным юзерам не уйдут.
- Локально письма ловит Mailpit (`:54324`) — e2e-проверка там.

## Отвергнутые альтернативы

- Свой токен-механизм + admin API: локализуемые письма, но своя
  security-чувствительная логика и всё равно нужен SMTP — овперкилл.
- Вход по OTP-коду вместо ссылки: другой UX, не запрошен.
