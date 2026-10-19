-- supabase/migrations/20261019150000_272_ai_consent.sql
-- 272. Согласие человека на ИИ-функции — два поля в профиле.
--
-- Зачем: Apple App Review 5.1.2(i) (ред. 11.2025) и наш Datenschutz с 19.10 обещают,
-- что до первой передачи данных стороннему ИИ человек узнаёт провайдера и даёт явное
-- разрешение, а отозвать может в Профиле. До сих пор ИИ был включён фирмой целиком
-- (organizations.ai_enabled) и мог быть запрещён человеку админом (module_access.ai),
-- а согласия самого человека не было нигде.
-- Решение: одно согласие на человека, на все ИИ-функции, во всех фирмах — свойство
-- профиля, не членства (провайдер и данные те же в любой фирме; спрашивать заново при
-- смене фирмы — раздражение без смысла). Две даты вместо одной (прогулка, п. 4): отзыв
-- ставит ai_consent_revoked_at и НЕ стирает ai_consent_at — факт согласия с датой
-- остаётся для ст. 7(1) DSGVO; повторное согласие пишет новое ai_consent_at и
-- обнуляет ai_consent_revoked_at. Согласие действует, если
-- ai_consent_at is not null and ai_consent_revoked_at is null.
-- Отвергнуто: таблица-журнал согласий с привязкой к фирме — у платформенного админа
-- и демо-посетителя фирмы нет, а двух дат для доказательства хватает.
-- Демо-аккаунт (demo@kepwise.invalid) общий на всех посетителей: его согласие живёт
-- в куке браузера, в профиль не пишется (src/lib/actions/ai-consent.ts).
-- RLS не меняется: политика "users can update own profile" (001/116) уже даёт
-- человеку запись в свою строку, других прав нет.

begin;

alter table public.profiles
  add column if not exists ai_consent_at timestamptz,
  add column if not exists ai_consent_revoked_at timestamptz;

comment on column public.profiles.ai_consent_at is
  'Когда человек согласился на ИИ-функции (провайдер Anthropic/Claude). null — не спрашивали. Остаётся и после отзыва (ст. 7(1) DSGVO).';
comment on column public.profiles.ai_consent_revoked_at is
  'Когда согласие отозвано в Профиле. Согласие действует, если ai_consent_at не null и это поле null; новое согласие обнуляет его.';

commit;
