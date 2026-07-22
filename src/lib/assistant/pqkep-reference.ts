// Статический справочник PQ-KEP для ассистента (тул pqkep_reference, execute.ts).
// Источники: pq-kep.de, Eigenerklärungen 3.1.2_111_v15.1 (20.12.2025),
// Grundlagen v7.2 (28.05.2025), Gebührenordnung v6.2 (01.01.2024 — суммы
// перед оплатой сверять на pq-kep.de). Текст неизменный факт-набор — правь
// только вслед за официальными обновлениями PQ-Stelle, не «причёсывай» стиль.

export const PQKEP_REFERENCE = `# PQ KEP — справочник (источники: pq-kep.de, Eigenerklärungen 3.1.2_111_v15.1 от 20.12.2025, Grundlagen v7.2 от 28.05.2025; суммы сборов — Gebührenordnung v6.2 от 01.01.2024, перед оплатой сверять на pq-kep.de)

## Что это и зачем
- PQ KEP — единственная аккредитованная DAkkS (DIN EN ISO/IEC 17065) система преквалификации субподрядчиков KEP-отрасли. Оператор — Zertifizierung Bau GmbH (Kronenstraße 55–58, 10117 Berlin).
- Правовая база: Paketboten-Schutz-Gesetz (23.11.2019) ввёл Nachunternehmerhaftung — заказчик (GLS, DPD, Hermes…) отвечает за соцвзносы субподрядчика. Заказчик ОСВОБОЖДАЕТСЯ от ответственности (§ 28e Abs. 3g SGB IV), если субподрядчик преквалифицирован — поэтому GLS/DPD требуют PQ.
- Формально добровольна; фактически — условие договора у крупных заказчиков.
- Публичный реестр преквалифицированных: pq-kep.de/pq-public-list.

## Процесс
1. Цифровой Antrag на pq-kep.de → подписанный скан по e-mail (регистрация ≤ 3 рабочих дней).
2. Договор + счёт: Grundbeitrag 435 € нетто + 195 € за каждый филиал (Niederlassung). Jahresgebühr = Grundbeitrag, ежегодно с даты включения в реестр.
3. Личный Kundenkonto на pq-kep.de → загрузка всех Nachweise (иностранные документы — с немецким переводом).
4. Мониторинг: PQ-Stelle напоминает за 20 рабочих дней до истечения справки; дефектные документы — уведомление ≤ 5 рабочих дней; просрочка → Streichung (вычёркивание из реестра), восстановление после дозагрузки — 29 €.
5. Изменения данных фирмы — сообщать ≤ 10 рабочих дней; смена Stammdaten = пересдача всех документов (195 €).
6. Ложная декларация → Streichung + запрет новой заявки на 24 месяца (возможна Selbstreinigung).
7. Новые собственные Nachunternehmer — сообщать unaufgefordert; они сами должны быть PQ или предоставить весь пакет справок.

## 10 Nachweise (цикл обновления; * = не старше 3 месяцев на момент подачи)
1. Handelsregisterauszug (если фирма в HR) — ежегодно *
2. Gewerbeanmeldung (с подписью GF) — при изменении
3. Подтверждение записи в Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG) — при изменении
4. IHK-Mitgliedsbescheinigung — ежегодно *
5. Bescheinigung in Steuersachen (Finanzamt; покрывает USt, LSt, GewSt, ESt/KSt) — ежегодно *
6. Unbedenklichkeitsbescheinigung (UB) Krankenkasse с числом застрахованных — КАЖДЫЕ 3 МЕСЯЦА *; при нескольких кассах — от каждой
7. Qualifizierte UB der Berufsgenossenschaft (BG Verkehr, Gefahrtarifstelle 550, с Lohnsummen) — до конца срока действия
8. Auszug aus Gewerbezentralregister (Belegart на фирму; заказ: fuehrungszeugnis.bund.de) — ежегодно *
9. Подписанные Eigenerklärungen — ежегодно / при изменении
10. Güterkraftverkehrslizenz — только если есть ТС > 3,5 т; до конца срока действия
Для Neugründung без сотрудников: вместо пунктов о персонале/обороте — Mitgliedsbescheinigung Krankenkasse самого Geschäftsführer.

## Анкета (Eigenerklärungen v15.1)
- Stammdaten: название, Rechtsform, HR-запись, адрес, филиалы, заказчики, Ansprechpartner.
- Персонал: СРЕДНЕГОДОВАЯ численность за 2 прошлых года + текущий, каждая ячейка «gesamt / im Bereich KEP», категории: Vollzeitkräfte, Teilzeitkräfte, vorübergehend Beschäftigte, verliehene Beschäftigte, Minijobber; отдельно überlassene/entliehene и «Geschäftsführer ausführend tätig».
- Транспорт: две строки — bis 3,5 t / ab 3,5 t (только количество).
- Обороты (форма 3.1.2_112): Gesamtumsatz netto и «davon mit KEP-Diensten» за 2 прошлых года + текущий период.
- Nachunternehmer: имя, адрес, обороты за прошлый и текущий год.
- Декларации-обязательства: Mindestlohn для Paketdienstleister (13,90 €/час с 01.01.2026; ранее 12,82 € с 01.01.2025), Arbeitsgenehmigungen иностранцев, Ausweismitführungspflicht (§ 2a Abs. 1 SchwarzArbG) + Sofortmeldepflicht (§ 28a Abs. 4 SGB IV), AEntG, AÜG, отсутствие Ausschlusstatbestände/банкротства/судимостей руководства (Freiheitsstrafe > 3 мес или Geldstrafe > 90 Tagessätze, вкл. MiLoG/StGB).

## § 2a SchwarzArbG (Ausweis)
- Работник в транспорте/логистике ОБЯЗАН иметь при себе Personalausweis/паспорт и предъявлять контролю Zoll (FKS).
- Работодатель обязан ПИСЬМЕННО и ДОКАЗУЕМО уведомить каждого работника об этой обязанности и хранить уведомление (§ 2a Abs. 2) — нарушение = Ordnungswidrigkeit, штраф (§ 8 Abs. 2 Nr. 1a).
- Не путать с курьерским Ausweis GLS/DPD (пропуск заказчика; GLS — бессрочный, DPD — со сроком) — в KEPwise оба учитываются: пропуска в карточках сотрудников, § 2a-уведомления — журналом.

## Как это в KEPwise
- «Ещё → PQ-KEP» — центр готовности: индекс, задачи, секции.
- /pqkep/profile — Stammdaten анкеты; /pqkep/data — персонал по годам (авторасчёт + ручные правки), обороты, Nachunternehmer; /pqkep/documents — реестр 10 Nachweise с циклами, файлами и историей.
- Напоминания об истечении справок приходят заранее (Krankenkasse за 14 дней, остальные за 30) ответственному за PQ-KEP (настройка: Настройки → Ответственные).
- Кнопка «Отчёт (PDF)» — Bereitschaftsbericht для переноса в портал; «Экспорт в Excel» — 7 листов по секциям анкеты.
- § 2a-уведомление: карточка водителя → «Открыть уведомление» (печать, подписи) → «Зафиксировать вручение» (журнал).
- ВАЖНО: KEPwise готовит данные, но НЕ подаёт их в PQ-Stelle — подача и подпись остаются за владельцем на pq-kep.de.`;
