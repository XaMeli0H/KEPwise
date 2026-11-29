# Прогон оболочки KEPwise в симуляторе

Симулятор командами не нажимает и не поворачивается. Здесь — маленький XCUITest-прогонщик:
сценарий (нажать, свайпнуть, повернуть, снять экран) лежит в JSON, пересобирать тесты под
каждый экран не нужно. Написан 11.11.2026 под выпуск приложения для iPad.

## Один раз

```bash
DD=<папка сборок>                                    # любая временная
# 1. сама оболочка под симулятор (≈8 минут с нуля)
xcodebuild -project mobile/ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath $DD/app CODE_SIGNING_ALLOWED=NO build
# 2. прогонщик
xcodebuild build-for-testing -project mobile/uitests/KWUITests.xcodeproj -scheme KWUITests \
  -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath $DD/tests
export KW_XCTESTRUN=$(ls $DD/tests/Build/Products/*.xctestrun)
# 3. локальный сайт прод-сборкой и помощник входа (без формы и капчи)
npm run build && PORT=3100 npm run start &
SIM_APP_URL=http://localhost:3100 npx tsx scripts/showcase/sim-session.ts &
# 4. поставить оболочку в симулятор под своим ключом
mobile/uitests/install.sh <UDID> ipad13 $DD/app
```

`install.sh` правит адрес сайта только во временной копии собранного бандла — репозиторий и
настоящая сборка не меняются. Витринная фирма должна быть засеяна (`npm run seed:showcase`).

## Прогон

```bash
curl "http://localhost:4600/set/ipad13?next=/fleet&as=stefan"   # куда и кем: owner | katharina | stefan | olena | mihai | elif | minh
mobile/uitests/run.sh <UDID> сценарий.json папка-итога
```

В папке итога: `result.json` (каждый шаг: ok, время, заметка), снимки `.png` и уменьшенные
`.jpg`, `xcodebuild.log`. Провал шага прогон не останавливает.

## Шаги сценария

| op | поля | что делает |
|---|---|---|
| `launch` | `text`, `seconds`, `args` | закрыть и запустить; ждёт `text`; `args` — аргументы этого запуска (`["-kw.lock", "YES"]` — значение UserDefaults), без них запуск чистый; в заметке — время до окна и до содержимого |
| `activate` / `terminate` / `home` | | вернуть на экран / закрыть / кнопка «Домой» |
| `wait` | `seconds` | пауза |
| `waitFor` / `assert` | `text`, `kind`, `seconds`, `absent` | ждать элемент с подписью, содержащей `text` |
| `tap` / `longPress` | `text`, `kind`, `index` | нажать элемент (kind: button, link, text, field, image, any) |
| `tapXY` / `doubleTapXY` / `longPress` | `x`, `y` | по долям экрана 0…1 |
| `swipe` / `flick` | `x`, `y`, `x2`, `y2`, `seconds` | провести пальцем; `flick` — быстро |
| `drag` | + `velocity`, `hold` | то же с точной скоростью (точек/с) и удержанием в конце |
| `pinch` | `scale` | щипок по странице |
| `type` | `text` | печать в поле с курсором |
| `rotate` | `orientation` | portrait, landscapeLeft, landscapeRight, portraitUpsideDown |
| `screenshot` | `name` | снимок экрана |
| `dump` | `name`, `scope` | дерево доступности в файл — найти подпись для следующего шага |
| `frame` | | размер окна, ориентация, есть ли клавиатура |

`scope: "springboard"` — системные окна (вопрос о геолокации, уведомлениях). Язык симулятора
русский: кнопки там «При использовании приложения», «Запретить».

## Что полезно знать

- Шаг `type` без открытой клавиатуры роняет весь прогон — сначала поставить курсор в поле (`tapXY`).
- `tap` по тексту берёт первый элемент с таким текстом (на планшете первым идёт меню слева) —
  уточнять `kind` и `index` или жать по координатам. Пункты нижнего меню — `link`, не `button`.
- Подписи системных окон зависят от языка симулятора («PDF-документ» / «PDF Document»).
- Снимок в альбомной ориентации может прийти повёрнутым (EXIF) — поправить `sips -r`.
- Диск: каждый загруженный симулятор — 2–4 ГБ плюс подкачка. Больше двух разом не держать;
  11.11.2026 три симулятора заполнили диск и уронили Docker.
- Сценарии пишутся под задачу и в репозитории не хранятся. Что уже гоняли так 11.11: запуск
  без плашки cookie, клавиатура, календарь, возврат к месту списка, PDF отчёта через
  «Поделиться», меню вложений чата, полноэкранная подпись.

## Чего прогон не умеет

- **Системный свайп «назад» от края.** Синтетический жест XCUITest его не запускает ни в
  приложении, ни в Safari симулятора (проверено 11.11 на iOS 27.2, шесть вариантов скорости
  и точки старта). Проверять рукой: мышью в окне Simulator или на живом устройстве.
- Оконный режим iPadOS (сжать окно, Split View), Face ID без настройки, настоящие push.
- Несколько прогонов на ОДНОМ симуляторе одновременно. На разных — можно.
