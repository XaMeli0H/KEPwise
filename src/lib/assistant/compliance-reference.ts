// Статический справочник ассистента по соответствию требованиям KEP-отрасли:
// обязательная регистрация в Anbieterverzeichnis (§§ 4–6 PostG) и добровольная
// преквалификация PQ-KEP (тул compliance_reference, execute.ts).
// Источники PostG-раздела: PostG в редакции PostModG (в силе с 19.07.2024), § 4, § 6,
// § 36 (переходные положения) — сверять формулировки и сроки на bundesnetzagentur.de
// перед публичными обещаниями. Источники PQ-KEP-раздела: pq-kep.de, Eigenerklärungen
// 3.1.2_111_v15.1 (20.12.2025), Grundlagen v7.2 (28.05.2025), Gebührenordnung v6.2
// (01.01.2024 — суммы перед оплатой сверять на pq-kep.de). Текст обоих разделов —
// неизменный факт-набор: правь только вслед за официальными обновлениями
// BNetzA/PostG или PQ-Stelle, не «причёсывай» стиль.

export const COMPLIANCE_REFERENCE = `# Соответствие требованиям KEP-отрасли — справочник: обязательная регистрация (PostG) и добровольная преквалификация (PQ-KEP)

# Часть 1 — Обязательная регистрация в Anbieterverzeichnis (§§ 4–6 PostG)

## Что это и зачем
- С 19.07.2024 действует новый Postgesetz (реформа PostModG). § 4 PostG: почтовые услуги вправе оказывать только те, кто внесён в Anbieterverzeichnis — реестр Bundesnetzagentur (BNetzA). Требование распространяется и на субподрядчиков, а не только на прямых заказчиков.
- Это не преквалификация и не добровольная сертификация — это государственная разрешительная регистрация. Нарушение (оказание услуг без записи в реестре) — Ordnungswidrigkeit, штраф до 500 000 €.

## Сроки
- Заявление следовало подать до 20.07.2026.
- Переходный период для фирм, заявленных ранее по прежнему § 36 PostG, истёк 18.08.2026.
- Работать без записи в реестре можно до 31.03.2027, но только если заявление уже подано и принято к рассмотрению (vorläufige Berechtigung — предварительное право на деятельность).

## Что подаётся по § 6 PostG
- Abs. 1: сведения о лицах и юрлице заявителя, вид и область деятельности, заказчики.
- Abs. 2 S. 1: Empfangsbescheinigung der Gewerbeanmeldung (§ 15 Abs. 1 GewO), выписка из Schuldnerverzeichnis, Bescheinigung in Steuersachen — отдельно от Finanzamt и от Gemeindesteueramt, Erklärung об отсутствии/наличии уголовных и следственных производств.
- Abs. 2 S. 2: сведения о транспортных средствах, числе занятых и условиях трудовых договоров.
- Abs. 3: Führungszeugnis для ведомства (заказывается по § 30 Abs. 5 BZRG).

## Освобождения — § 6 Abs. 4 PostG (два разных маршрута)
- Satz 1: действующая Erlaubnis по GüKG (Güterkraftverkehrsgesetz) либо EU-Gemeinschaftslizenz освобождает от Abs. 2 и Abs. 3 целиком.
- Satz 2: Zuverlässigkeitsnachweis аккредитованной инстанции, не старше двенадцати месяцев, освобождает только от Abs. 2 S. 1 и Abs. 3 (Abs. 2 S. 2 — данные о транспорте/персонале — подаётся в любом случае).

## Связь с PQ-KEP
- Сертификат PQ-KEP выдаётся органом, аккредитованным DAkkS по DIN EN ISO/IEC 17065, поэтому он с высокой вероятностью и есть тот самый Zuverlässigkeitsnachweis из § 6 Abs. 4 Satz 2 PostG.
- ВАЖНО: официального подтверждения этому нет. Признание конкретного PQ-KEP-сертификата ведомством как Zuverlässigkeitsnachweis нужно уточнять напрямую у BNetzA или у PQ-Stelle — не утверждай это пользователю как установленный факт, а только как вероятную, но неподтверждённую связь.

## Номер дела
- После подачи заявления BNetzA присваивает номер дела (Stammnummer) формата 8XXXXX.

# Часть 2 — Добровольная преквалификация PQ KEP (источники: pq-kep.de, Eigenerklärungen 3.1.2_111_v15.1 от 20.12.2025, Grundlagen v7.2 от 28.05.2025; суммы сборов — Gebührenordnung v6.2 от 01.01.2024, перед оплатой сверять на pq-kep.de)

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

## 10 Nachweise PQ-KEP (цикл обновления; * = не старше 3 месяцев на момент подачи)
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

## Анкета PQ-KEP (Eigenerklärungen v15.1)
- Stammdaten: название, Rechtsform, HR-запись, адрес, филиалы, заказчики, Ansprechpartner.
- Персонал: СРЕДНЕГОДОВАЯ численность за 2 прошлых года + текущий, каждая ячейка «gesamt / im Bereich KEP», категории: Vollzeitkräfte, Teilzeitkräfte, vorübergehend Beschäftigte, verliehene Beschäftigte, Minijobber; отдельно überlassene/entliehene и «Geschäftsführer ausführend tätig».
- Транспорт: две строки — bis 3,5 t / ab 3,5 t (только количество).
- Обороты (форма 3.1.2_112): Gesamtumsatz netto и «davon mit KEP-Diensten» за 2 прошлых года + текущий период.
- Nachunternehmer: имя, адрес, обороты за прошлый и текущий год.
- Декларации-обязательства: Mindestlohn для Paketdienstleister (13,90 €/час с 01.01.2026; ранее 12,82 € с 01.01.2025), Arbeitsgenehmigungen иностранцев, Ausweismitführungspflicht (§ 2a Abs. 1 SchwarzArbG) + Sofortmeldepflicht (§ 28a Abs. 4 SGB IV), AEntG, AÜG, отсутствие Ausschlusstatbestände/банкротства/судимостей руководства (Freiheitsstrafe > 3 мес или Geldstrafe > 90 Tagessätze, вкл. MiLoG/StGB).

## § 2a SchwarzArbG (Ausweis) — общее для обоих треков
- Работник в транспорте/логистике ОБЯЗАН иметь при себе Personalausweis/паспорт и предъявлять контролю Zoll (FKS).
- Работодатель обязан ПИСЬМЕННО и ДОКАЗУЕМО уведомить каждого работника об этой обязанности и хранить уведомление (§ 2a Abs. 2) — нарушение = Ordnungswidrigkeit, штраф (§ 8 Abs. 2 Nr. 1a).
- Не путать с курьерским Ausweis GLS/DPD (пропуск заказчика; GLS — бессрочный, DPD — со сроком) — KEPwise курьерский пропуск не ведёт (убран 12.09.2026), § 2a-уведомления — журналом.

## Как это в KEPwise
- Обязательная регистрация (PostG) — раздел «Marktzugang» (/marktzugang): индекс готовности, статус заявления в Anbieterverzeichnis наверху. /marktzugang/profile — Stammdaten § 6 Abs. 1 и статус регистрации; /marktzugang/documents — 32 документа по листу заказчика GLS/DPD («Dokument / Unterlagen — Unternehmer»: 1–14 для договора и ad-hoc, 15–32 только для договора) со сроками, статусом «nicht zutreffend» и копиями с просмотром и скачиванием; /marktzugang/subcontractors — Nachunternehmer с проверкой надёжности по PostG; /marktzugang/report — печатная шпаргалка для заполнения формы на сайте BNetzA.
- Добровольная преквалификация PQ-KEP отдельного раздела в KEPwise не имеет: заявка, договор, Kundenkonto и загрузка Nachweise ведутся напрямую на pq-kep.de.
- § 2a-уведомление (общее для обоих треков): карточка сотрудника → «Открыть уведомление» (печать, подписи) → «Зафиксировать вручение» (журнал; покрытие считается в индексе готовности Marktzugang).
- Напоминания об истекающих справках и статусе регистрации приходят в общую ленту (/reminders) ответственному за раздел (настройка: Настройки → Ответственные).
- ВАЖНО: KEPwise готовит данные и печатные формы, но НЕ подаёт заявления и НЕ загружает документы в BNetzA или PQ-Stelle сам — подача и подпись остаются за владельцем.`;
