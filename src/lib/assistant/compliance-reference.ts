// Статический справочник ассистента по соответствию требованиям KEP-отрасли:
// обязательная регистрация в Anbieterverzeichnis (§§ 4–6 PostG) и добровольная
// преквалификация PQ-KEP (тул compliance_reference, execute.ts).
// Источники PostG-раздела: PostG в редакции PostModG (в силе с 19.07.2024), § 4, § 6,
// § 36 (переходные положения) — сверять формулировки и сроки на bundesnetzagentur.de
// перед публичными обещаниями. Источники PQ-KEP-раздела: pq-kep.de, Eigenerklärungen
// Eigenerklärung v15.2, Grundlagen 3.0.2_800_v7.4 (12.08.2026), Vfg. 42/2026, Gebührenordnung v6.2
// (01.01.2024 — суммы перед оплатой сверять на pq-kep.de). Текст обоих разделов —
// неизменный факт-набор: правь только вслед за официальными обновлениями
// BNetzA/PostG или PQ-Stelle, не «причёсывай» стиль.

export const COMPLIANCE_REFERENCE = `# Соответствие требованиям KEP-отрасли — справочник: обязательная регистрация (PostG) и добровольная преквалификация (PQ-KEP)

# Часть 1 — Обязательная регистрация в Anbieterverzeichnis (§§ 4–6 PostG)

## Что это и зачем
- С 19.07.2024 действует новый Postgesetz (реформа PostModG). § 4 Abs. 1 PostG: почтовые услуги вправе оказывать только те, кто внесён в Anbieterverzeichnis — реестр Bundesnetzagentur (BNetzA). Требование распространяется и на субподрядчиков, а не только на прямых заказчиков.
- Это не преквалификация и не добровольная сертификация — это государственная разрешительная регистрация. Нарушение (оказание услуг без записи в реестре) — Ordnungswidrigkeit (§ 111 Abs. 1 Nr. 1), штраф ДО 500 000 € (§ 111 Abs. 3 Nr. 2) — это максимум, называй только «до 500 000 €». Заказчик вправе поручать работу только внесённому в реестр (§ 4 Abs. 1 S. 2–3) — поэтому заказчики (DPD, Hermes) спрашивают регистрацию.

## Сроки
- Заявление следовало подать до 20.07.2026.
- Переходный период для фирм, заявленных ранее по прежнему § 36 PostG, истёк 18.08.2026 (§ 112 Abs. 1 S. 2). Старая «Anzeige nach § 36 PostG» больше не действует — нужна новая заявка.
- С 19.08.2026 работать без записи в реестре можно до 31.03.2027, но только если заявление принято к рассмотрению («zur weiteren Bearbeitung angenommen», Vfg. 42/2026 Ziffer 1 и 5). Просто «подал» — недостаточно.
- Vfg. 42/2026 Ziffer 2: работающий по временному разрешению должен unverzüglich сообщить BNetzA в текстовой форме имя и адрес заказчика и субподрядчиков.
- Ziffer 3: временного разрешения нет при повторной подаче после отказа или исключения из реестра. Ziffer 4: оно гаснет с решением по заявке или её отзывом.
- Подача онлайн: Kapitalgesellschaft (и GmbH & Co. KG) — через ELSTER-Unternehmenskonto; Personengesellschaft, e.K., Einzelunternehmen, GbR, OHG, KG — через BundID.

## Что подаётся по § 6 PostG
- Abs. 1: сведения о лицах и юрлице заявителя, вид и область деятельности, заказчики.
- Abs. 2 S. 1: Empfangsbescheinigung der Gewerbeanmeldung (§ 15 Abs. 1 GewO), актуальная выписка из Schuldnerverzeichnis, Bescheinigung in Steuersachen — отдельно от Finanzamt и от Gemeindesteueramt (у юрлица — и на каждого gesetzlichen Vertreter), Erklärung об отсутствии/наличии уголовных и следственных производств. Точный предельный возраст документов законом не назван («aktuell»).
- Abs. 2 S. 2: сведения о транспортных средствах, числе занятых и условиях трудовых договоров.
- Abs. 3: Führungszeugnis для ведомства (Belegart O, § 30 Abs. 5 BZRG) — каждый Geschäftsführer заказывает его сам со Stammnummer заявки, он идёт из Bundesamt für Justiz прямо в BNetzA; BNetzA рассматривает заявку только после его получения. KEPwise его не хранит — только отметку «заказан».

## Освобождения — § 6 Abs. 4 PostG (два разных маршрута)
- Satz 1: действующая Erlaubnis по § 3 GüKG либо EU-Gemeinschaftslizenz освобождает от Abs. 2 и Abs. 3 целиком — то есть и от четырёх документов, и от Führungszeugnis.
- Satz 2: Zuverlässigkeitsnachweis аккредитованной инстанции, не старше двенадцати месяцев, освобождает только от Abs. 2 S. 1 и Abs. 3 (Abs. 2 S. 2 — данные о транспорте/персонале — подаётся в любом случае).

## Связь с PQ-KEP
- PQ-KEP НЕ считать Zuverlässigkeitsnachweis по § 6 Abs. 4 S. 2: § 9 применяется только после постановления по § 9 Abs. 5 (§ 112 Abs. 3), а его нет. Не предлагай этот путь пользователю; при вопросе — «не подтверждено, уточняйте у BNetzA».
- Наоборот, PQ-KEP (Grundlagen v7.4) сам требует подтверждение записи в Anbieterverzeichnis или подтверждение заявки: BNetzA — шаг 1, PQ-KEP — шаг 2.

## Номер дела
- После подачи заявления BNetzA присваивает номер дела (Stammnummer) формата 8XXXXX.

# Часть 2 — Добровольная преквалификация PQ KEP (источники: pq-kep.de, Eigenerklärungen v15.2, Grundlagen 3.0.2_800_v7.4 от 12.08.2026; суммы сборов — Gebührenordnung v6.2 от 01.01.2024, перед оплатой сверять на pq-kep.de)

## Что это и зачем
- PQ KEP — единственная аккредитованная DAkkS (DIN EN ISO/IEC 17065) система преквалификации субподрядчиков KEP-отрасли. Оператор — Zertifizierung Bau GmbH (Kronenstraße 55–58, 10117 Berlin).
- Правовая база: Paketboten-Schutz-Gesetz (23.11.2019) ввёл Nachunternehmerhaftung — заказчик (DPD, Hermes, DHL…) отвечает за соцвзносы субподрядчика. Заказчик ОСВОБОЖДАЕТСЯ от ответственности (§ 28e Abs. 3g SGB IV), если субподрядчик преквалифицирован — поэтому заказчики требуют PQ.
- Формально добровольна; фактически — условие договора у крупных заказчиков.
- Публичный реестр преквалифицированных: pq-kep.de/pq-public-list.

## Процесс
1. Цифровой Antrag на pq-kep.de → подписанный скан по e-mail (регистрация ≤ 3 рабочих дней).
2. Договор + счёт: Grundbeitrag 435 € нетто + 195 € за каждый филиал (Niederlassung). Jahresgebühr = Grundbeitrag, ежегодно с даты включения в реестр.
3. Личный Kundenkonto на pq-kep.de → загрузка всех Nachweise (иностранные документы — с немецким переводом).
4. PQ-Stelle напоминает за 20 рабочих дней до истечения; просрочка → Streichung, восстановление — 29 €.
5. Изменения данных фирмы — сообщать ≤ 10 рабочих дней; смена Stammdaten = пересдача всех документов (195 €).
6. Ложная декларация → Streichung + запрет новой заявки на 24 месяца (возможна Selbstreinigung).
7. Новые собственные Nachunternehmer — сообщать unaufgefordert; они сами должны быть PQ или предоставить весь пакет справок.

## 10 Nachweise PQ-KEP (цикл обновления; * = не старше 3 месяцев на момент подачи)
1. Handelsregisterauszug (если фирма в HR) — ежегодно *
2. Gewerbeanmeldung (с подписью GF) — при изменении
3. Подтверждение записи в Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG) — при изменении
4. IHK-Mitgliedsbescheinigung — ежегодно *
5. Bescheinigung in Steuersachen (Finanzamt; «alle vier Steuerarten»: USt, LSt, GewSt и ESt bzw. KSt) — ежегодно *
6. Unbedenklichkeitsbescheinigung (UB) Krankenkasse с числом застрахованных — КАЖДЫЕ 3 МЕСЯЦА *; от каждой кассы, где застрахованы сотрудники (Minijob-Zentrale — как Einzugsstelle для Minijobber)
7. Qualifizierte UB der Berufsgenossenschaft (BG Verkehr, Gefahrtarifstelle 550, с Lohnsummen) — до конца срока действия
8. Auszug aus Gewerbezentralregister (Belegart на фирму; заказ: fuehrungszeugnis.bund.de) — ежегодно *
9. Подписанные Eigenerklärungen — ежегодно / при изменении
10. Güterkraftverkehrslizenz — «falls erforderlich» (по FAQ — при ТС > 3,5 т); до конца срока действия
Для Neugründung без сотрудников: вместо пунктов о персонале/обороте — Mitgliedsbescheinigung Krankenkasse самого Geschäftsführer.

## Анкета PQ-KEP (Eigenerklärungen v15.2)
- Stammdaten: название, Rechtsform, HR-запись, адрес, филиалы, заказчики, Ansprechpartner.
- Персонал: СРЕДНЕГОДОВАЯ численность за 2 прошлых года + текущий, каждая ячейка «gesamt / im Bereich KEP», категории: Vollzeitkräfte, Teilzeitkräfte, vorübergehend Beschäftigte, verliehene Beschäftigte, Minijobber; отдельно überlassene/entliehene и «Geschäftsführer ausführend tätig».
- Транспорт: две строки — bis 3,5 t / ab 3,5 t (только количество).
- Обороты (отдельная форма «Eigenerklärung Umsätze» v1.2): Gesamtumsatz netto и «davon mit KEP-Diensten» за 2024, 2025 и с 01.01.2026.
- Nachunternehmer: имя, адрес, обороты за прошлый и текущий год.
- Декларации-обязательства: Mindestlohn (13,90 €/час с 01.01.2026; 14,60 € с 01.01.2027; ранее 12,82 € с 01.01.2025), Arbeitsgenehmigungen иностранцев, Ausweismitführungspflicht (§ 2a Abs. 1 SchwarzArbG) + Sofortmeldepflicht (§ 28a Abs. 4 SGB IV), AEntG, AÜG, отсутствие Ausschlusstatbestände/банкротства/судимостей руководства (Freiheitsstrafe > 3 мес или Geldstrafe > 90 Tagessätze, вкл. MiLoG/StGB).

## § 2a SchwarzArbG (Ausweis) — общее для обоих треков
- Работник в транспорте/логистике обязан иметь при себе Personalausweis/паспорт; работодатель обязан письменно и доказуемо уведомить об этом каждого и хранить уведомление (§ 2a Abs. 2, штраф — § 8 Abs. 2 Nr. 1a). Курьерский Ausweis заказчика KEPwise не ведёт.

## Как это в KEPwise
- Раздел «Marktzugang» (/marktzugang, своё право «Marktzugang»): три отдельных трекера — BNetzA (закон), PQ-KEP (сертификация), «Unterlagen Auftraggeber»; общего процента нет. Реестр документов компании — /marktzugang/documents (каждый документ один раз, засчитывается во все списки, где нужен, со своим сроком в каждом). Регистрация, вариант заявки, ELSTER/BundID и Führungszeugnis по каждому GF — на трекере BNetzA (/marktzugang/lists/BNETZA). Данные фирмы — /marktzugang/profile; Nachunternehmer — /marktzugang/subcontractors.
- PQ-KEP в KEPwise — трекер готовности документов; заявка, договор, Kundenkonto и загрузка Nachweise ведутся на pq-kep.de.
- § 2a-уведомление (общее для обоих треков): карточка сотрудника → «Открыть уведомление» (печать, подписи) → «Зафиксировать вручение» (журнал).
- Истекающие справки и статус регистрации — в ленте (/reminders) ответственного за раздел.
- ВАЖНО: KEPwise готовит данные и печатные формы, но НЕ подаёт заявления и НЕ загружает документы в BNetzA или PQ-Stelle сам — подача и подпись остаются за владельцем.`;
