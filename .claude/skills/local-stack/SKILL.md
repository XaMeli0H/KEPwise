---
name: local-stack
description: Локальный стек KEPwise — Supabase в Docker, сброс базы, сид, dev и прод-сборка, проверка на телефоне. Вызывать, когда надо поднять или починить окружение, прогнать миграцию локально, посмотреть экран глазами или с устройства.
---

# Локальный стек

```bash
# Docker Desktop должен быть запущен
npx supabase start          # стек: Studio :54323, API :54321, DB :54322
npm run db:reset            # пересоздать БД + все миграции
docker restart supabase_kong_kepwise   # ВСЕГДА после db:reset, иначе сид падает
npm run seed                # пилот: admin@kepwise.local / kepwise-demo
npm run seed:heavy          # + 300 сотрудников и 120 машин (повтор безопасен)
npm test                    # Vitest watch; npm run test:run — один прогон
```

## Грабли стека

- **Сид падает `AuthRetryableFetchError` / 502** — Kong держит старые адреса
  пересозданных auth/storage/realtime, контейнеры при этом «healthy».
  Лечение: `docker restart supabase_kong_kepwise`. Проверка:
  `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:54321/auth/v1/health` → 200.
- **`seed-pilot.ts` сам читает `.env.local`** и перебивает экспортированные
  переменные. Засеять другую базу — только временной подменой `.env.local`.
- **База локальная:** `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres`.
  Прод-секретов у агента нет и не будет; облако — только через пользователя.
- **2FA админа после `db:reset`** заводится заново (`.env.admin-totp.local`).
- **Загрузка в Storage отвечает 500 `DatabaseError 42P10`** (документы, сканы,
  фото) — storage-api v1.60 делает `on conflict (name, bucket_id)`, а его же
  миграция `drop-bucketid-objname-index` этот уникальный индекс снесла (25.09,
  после `db:reset`). Лечение, только локально:
  `docker exec supabase_db_kepwise psql -U supabase_admin -d postgres -c "create unique index if not exists bucketid_objname on storage.objects (bucket_id, name);"`.
  Под `postgres` не выйдет — «must be owner of table objects». В облаке этого
  нет, там storage согласован.

- **KEPgeo на стенде.** У фирмы сида «KEP Pilot» есть ключ локального KEPgeo: адрес и ключ
  `/v1` лежат в `.env.local` (`KEPGEO_LOCAL_BASE_URL`, `KEPGEO_LOCAL_API_KEY`), сид пишет их в
  подключение и секрет фирмы. Нужен поднятый стек Telematic (`~/Projects/Telematic`, API на
  :8090; комната «KEP Pilot (lokal)»). Переменных нет или ключ отозван — экраны `/kepgeo`
  отвечают 500 на действие («KEPgeo: kein Schlüssel»), и `qa:routes` краснеет на них. Новый
  ключ: комната и `issueKey` через `/h1` с `API_HOST_KEY` из `.env` Telematic. «Demo Nord»
  без ключа намеренно — это нулевое состояние карты.
  На прод-сборке (`npm run start`) адрес KEPgeo проходит белый список, только пока стенд
  объявлен: `KEPGEO_LOCAL_BASE_URL` указывает на петлю. Тогда проходит любой адрес петли —
  и локальный Telematic, и подставной провайдер съёмки витрины (`scripts/showcase/mock-kepgeo.ts`).
  Переменной нет — экраны KEPgeo отвечают «Adresse nicht erlaubt».

## Dev и прод-сборка

- `npm run dev` — только для правок. **Порт 3000 бывает занят висящим
  next-server** с прошлых сессий: сверять порт из вывода `npm run dev` с адресом в
  браузере (полчаса ушло на «фикс не работает» с :3001 против старого :3000).
- Проверка поведения, отказов и текстов ошибок — **только прод-сборкой**:
  Next в production стирает `message` у ошибок server actions, dev показывает всё.
  ```bash
  npm run build && kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN); PORT=3100 npm run start &
  ```
  Старый процесс порт не отдаёт, новый молча пишет «Failed to start», обход идёт
  по старой сборке. Сверять время старта на :3100 с временем `.next/BUILD_ID`.
- `npm run qa:timing` — TTFB по страницам, ориентир 130–180 мс; >250 — искать
  ступень (правило «волнами, не ступенями»).

## На телефоне

- **Только прод-сборкой** (`npm run build && npm run start`). За публичным
  туннелем `next dev` ломает HMR и блокирует кросс-origin ресурсы — **server
  actions не вызываются вообще**, выглядит как «кнопка не работает».
- LAN-адрес протухает; для живой проверки давать прод-URL.
- **iOS-зум закрыт правилом в `globals.css`**: `font-size: max(16px, 1em)` для
  `input`, `select`, `textarea` под `@supports (-webkit-touch-callout: none)`.
  Новые инпуты можно оставлять `text-sm`. **`maximum-scale` возвращать нельзя**
  (WCAG 1.4.4, pinch-зум должен работать).

## Браузер агента

Playwright MCP — реальный Chrome пользователя: не менять размер окна (ломает
масштаб вкладки), закрывать свои вкладки, `innerText` не отдаёт текст за
экраном — считать по `textContent`. Скриншоты и `.playwright-mcp/` убирать.
