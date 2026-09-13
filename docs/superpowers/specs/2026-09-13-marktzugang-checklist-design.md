# Marktzugang — документы по листу заказчика (137)

Дата: 2026-09-13 · Заменяет список документов из `2026-08-30-marktzugang-design.md`, раздел 3.1.

## Решение

Владелец принёс бумажный лист GLS/DPD «Dokument / Unterlagen — Unternehmer»:
32 позиции, колонки Vertrag / Ad-Hoc / gibts nicht. Задача — **только заменить
наполнение документов и требований**. Концепция модуля (центр готовности,
регистрация в Anbieterverzeichnis, субподрядчики, печатная шпаргалка, реестр с
загрузкой и историей) не меняется — первая попытка 13.09 переделала модуль в
чек-лист с панелями, владелец её отменил («верни прежнюю»).

## Что меняется

- `MaDocumentType`: 32 ключа в порядке бумаги (`MA_DOCUMENT_TYPES`); девять
  справок § 6 уходят (три без соответствия на листе удаляются из базы, как в 076).
- `NACHWEIS_RULES` (nachweise.ts): номер, группа (1–14 `both`, 15–32 `contract`),
  цикл, warnDays, немецкое название с листа. Циклы — конвенция KEPwise:
  `until_expiry` у лицензий, страховок и PQ; `half_yearly` у Unbedenklichkeit
  Finanzamt/Krankenkasse; `yearly` у справок и проверок; `on_change` у остального.
- `isDocRequired`: GüKG/EU-Lizenz/BALM — только при авто >3,5 т; BNetzA и его
  контроль — после подачи заявления; остальное требуется всегда.
- «Gibts nicht» — запись `state = not_applicable` (кнопка «Nicht zutreffend» на
  карточке), статус `not_required`; появившийся документ загружается обычной
  формой и становится свежайшей записью.
- Маршруты освобождения § 6 Abs. 4 (`exemptions.ts`) удалены: лист заказчика
  требует всё независимо от лицензии или PQ.
- Страница `/marktzugang/documents` — две группы с заголовками, карточки как
  прежде. Напоминания, отчёт, ассистент и индекс готовности считают по тем же
  правилам.

## Миграция 137

`doc_type` enum → text + check по 32 ключам; `state`; перенос
`gueterkraft_lizenz → guekg_erlaubnis`, `finanzamt → finanzamt_unbedenklichkeit`,
`zuverlaessigkeitsnachweis → pq` (срок = valid_until или issued_on + 12 мес);
удаление записей `schuldnerverzeichnis`, `gemeindesteueramt`,
`erklaerung_strafverfahren` (файлы остаются в бакете); витрина `ai.marktzugang`
пересоздаётся с `state`.
