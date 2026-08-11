# QA run 2026-07-26 — рабочие заметки (черновик, финальный отчёт отдельно)

## Окружение (Phase 0)
- Node v24.13.1, npm 11.8.0
- Ветка `auto-generated-passwords-email`, commit `76845fc`
- Next.js 16.2.7, режим: **production** (`npm run build` exit 0, `npm run start`), порт **3000**
- Supabase local (Docker) up; `.env.local` → 127.0.0.1:54321; миграции применены до 074
- Seed: users admin/ciprian/eval/petru@kepwise.local; orgs «Demo Nord», «GLS Pilot»
- Build чистый, без варнингов.

## Phase 1 — HTTP/краулинг
- Security-заголовки на `/`: HSTS, CSP `frame-ancestors 'self'` (без script-src!), X-Frame-Options SAMEORIGIN, X-Content-Type-Options nosniff, Referrer-Policy strict-origin-when-cross-origin, Permissions-Policy camera/mic/geo=().
- `<html lang="de">` дефолт; SSR учитывает Accept-Language (lang=ru/en + переведённый title). ✓
- canonical/og/sitemap → `kepwise.vercel.app` (локально NEXT_PUBLIC_SITE_URL не задан; на проде kepwise.de). Локальный артефакт.
- **hreflang отсутствует полностью** (ни в head, ни в sitemap). Локаль — cookie/клиент, отдельных URL нет. i18n/SEO-заметка.
- og-image локально 200 image/png 76KB; иконки apple/192/512/maskable/favicon все 200. ✓
- robots.txt: Allow /, Disallow /api /auth и app-роуты; Sitemap ref. ✓
- sitemap.xml: /, /login, /datenschutz, /nutzungsbedingungen, /impressum, /legal/avv. Без hreflang-alternates.
- manifest.webmanifest валиден: name/short_name/description/start_url=/, display=standalone, orientation=portrait, theme_color #0f172a, bg #f8fafc, lang=de, icons 192/512/maskable. (lang статичен=de)
- **Неизвестный URL у гостя → 307 `/login?next=...`** (`/ru`,`/nonexistent`,`/FLEET`). Локаль-пути `/ru` тоже уходят на login (не смена локали). Настоящая 404 только для подпутей публичных роутов (`/login/xyz` → 404 «nicht gefunden», 14KB, локализована de).
- Защищённые роуты гостю → 307 `/login?next=%2F...` (next URL-энкодится). ✓
- `/impressum/`,`//`,`/api/` → 308 (норм. слэшей). `/?a=<script>` → 200 (проверить отражение в браузере).
- Открытый редирект `next=/\evil.com`: login отдаёт 200; санитайз на сабмите — проверить в браузере (бывший BUG-017).
- /offline → 200.

## TODO браузер
- [ ] Home de: секции, консоль, сеть, скриншот (desktop 1440)
- [ ] Переключатель локалей ×6, полнота перевода
- [ ] Аккордеоны, #demo scroll, WhatsApp/mailto, счётчики, keyboard/focus
- [ ] Тёмная тема
- [ ] Legal ×4 (impressum/datenschutz/nutzungsbedingungen/legal/avv) ×локали
- [ ] Login: форма, стресс, неверные креды, open-redirect next
- [ ] Mobile 375/390: overflow, safe-area
- [ ] Приложение за логином (admin): fleet/employees/scheduling/complaints/maintenance/pqkep/settings/platform; hydration /scheduling; i18n; mobile
