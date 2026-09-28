# Marktzugang v2 — сверка правовой базы по первоисточникам (28.09.2026)

Проверка утверждений ТЗ v2 (`2026-09-28-marktzugang-v2-tz.md`, раздел 1). Источники
скачаны и прочитаны целиком: страница BNetzA «Anbieterverzeichnis», Amtsblatt 8/2026
(Vfg. 42/2026), консолидированная Vfg. 87/2024, §§ 4, 5, 6, 9, 111, 112 PostG и
§ 28e SGB IV (gesetze-im-internet.de), Grundlagen PQ-KEP v7.4, Eigenerklärung v15.2,
FAQ PQ-KEP. Тексты на экране берут формулировки ОТСЮДА, а не из ТЗ.

## Итог по ТЗ: что поправить

| Утверждение ТЗ | Вердикт | Как правильно |
|---|---|---|
| Обязанность регистрации по «§ 4, § 6 PostG» | уточнено | Обязанность — **§ 4 Abs. 1**; § 5 — надёжность; § 6 — порядок заявления |
| «Registrierungsbestätigung nach § 36» не действует с 19.08.2026 | подтверждено | Переход по § 112 Abs. 1 S. 2 — до 18.08.2026; называть «Anzeige nach § 36 PostG (alt)» |
| Работать можно, если заявка «zur weiteren Bearbeitung angenommen», до 31.03.2027 | подтверждено | Vfg. 42/2026 Ziffer 1 и 5. **Добавить** условия Ziffer 2–4 (ниже) |
| Штраф до 500.000 € (§ 111 Abs. 1 Nr. 1) | подтверждено | Размер — § 111 Abs. 3 Nr. 2. Только «bis zu» |
| GmbH — ELSTER, физлица — BundID | уточнено | Kapitalgesellschaft (и GmbH & Co. KG) — ELSTER-Zertifikat фирмы; Personengesellschaft/Einzelunternehmen/GbR/OHG/e.K./KG — BundID |
| Вариант A: лицензия GüKG / EU заменяет документы B | подтверждено + | § 6 Abs. 4 S. 1: отпадают Abs. 2 **и Abs. 3 — то есть и Führungszeugnis** |
| Вариант B: 4 документа | подтверждено | Gewerbeanmeldung (Empfangsbescheinigung), aktuelle Auskunft Schuldnerverzeichnis, Bescheinigung in Steuersachen Finanzamt **und** Gemeindesteueramt (у юрлица — **всех gesetzlichen Vertreter**), Erklärung über Straf-/Ermittlungsverfahren |
| Führungszeugnis Belegart O по каждому GF, напрямую в BNetzA | подтверждено | § 6 Abs. 3 (§ 30 Abs. 5 BZRG); заказывается со Stammnummer; BNetzA рассматривает заявку только после его получения |
| Предельный возраст документов BNetzA | не найдено | Только «aktuelle» у Schuldnerverzeichnis → срок — настройка, в UI без цифры закона |
| PQ-KEP как Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2) | не подтверждено | § 9 применяется только после постановления по § 9 Abs. 5 (§ 112 Abs. 3) — его нет. **Не показывать** |
| PQ-KEP: § 28e Abs. 3g SGB IV, Grundlagen v7.4 от 12.08.2026 | подтверждено | Версия «3.0.2_800_v7.4_20260812» |
| PQ-KEP требует регистрацию BNetzA | подтверждено | «Bestätigung des Eintrags … (alternativ die Antragsbestätigung)» |
| Steuerbescheinigung: USt, GewSt, LSt, **KSt** | уточнено | «alle vier Steuerarten (USt, LSt, GewSt und **ESt bzw. KSt**)» — ESt у Personengesellschaft |
| Güterkraftverkehrslizenz «если >3,5 т» | уточнено | В Grundlagen — «falls erforderlich»; порог 3,5 т — из FAQ |
| Minijob-Zentrale отдельным пунктом PQ-KEP | уточнено | Отдельного пункта нет; «UB aller Krankenkassen» — Minijob-Zentrale как Einzugsstelle входит по смыслу |
| Eigenerklärung: категории, ТС, субподрядчики, оборот 2024/2025 | уточнено | Категории: Vollzeit, Teilzeit, vorübergehend, verliehene, Minijobber, andere, überlassene, «Geschäftsführer ausführend tätig» — за 2024, 2025, **aktuell 2026**, «gesamt / KEP». Оборот — отдельная форма «Eigenerklärung Umsätze» v1.2: общий и KEP за 2024, 2025 **и с 01.01.2026** |
| Изменения в PQ-KEP — 10 рабочих дней | подтверждено | «binnen 10 Werktagen»; при смене Stammdaten — **Neuvorlage aller Dokumente**; новый субподрядчик — «bei Beauftragung» |
| Mindestlohn 13,90 € с 01.01.2026 | подтверждено | **14,60 € с 01.01.2027** — ставка в таблице настроек с датой начала |

## Сроки документов PQ-KEP (Grundlagen v7.4, п. 4.1)

Общее правило: на момент проверки не старше 3 месяцев («zum Zeitpunkt der Evaluation
nicht älter als 3 Monate»), где помечено ¹.

| Документ | Обновление |
|---|---|
| Handelsregisterauszug | ежегодно или при изменении ¹ |
| Gewerbeanmeldung | только при изменении |
| Bestätigung BNetzA | только при изменении |
| IHK-Bescheinigung | ежегодно или при изменении ¹ |
| Eigenerklärungen | ежегодно или при изменении ¹ |
| Bescheinigung in Steuersachen | ежегодно или при изменении ¹ |
| UB BG mit Lohnsummen | по окончании срока или при изменении ¹ |
| Gewerbezentralregister | ежегодно или при изменении ¹ |
| Güterkraftverkehrslizenz (falls erforderlich) | по окончании срока или при изменении |
| UB Krankenkassen mit Beschäftigtenzahl | «alle 3 Monate» ¹ |

## Чего нет в ТЗ, но важно для продукта

- **Vfg. 42/2026 Ziffer 2:** работающий по временному разрешению должен
  «unverzüglich» сообщить в BNetzA имя и адрес заказчика (GLS/DPD) и субподрядчика
  в текстовой форме → пункт чек-листа BNetzA при статусе «принята».
- **Ziffer 3:** временного разрешения нет при повторной подаче после отказа или
  исключения из реестра → статус «отклонена» не даёт «работать до 31.03.2027».
- **Ziffer 4:** разрешение гаснет с решением по заявке или с её отзывом.
- **§ 4 Abs. 1 S. 2–3:** заказчик вправе поручать работу только внесённому в реестр
  — поэтому GLS спрашивает регистрацию. Старая Anzeige § 36 для этого не годится.
- **§ 6 Abs. 1 S. 2:** изменения имени, адреса, правовой формы, руководства —
  сообщать «unverzüglich»; прекращение деятельности — тоже.
- **§ 9 PostG** (проверка субподрядчика заказчиком: в течение 3 месяцев, затем раз в
  12, текущий контроль рабочего времени/оплаты/взносов) — ещё не применяется, ждёт
  постановления. Держать в уме для будущего «проверки субподрядчиков».
- **§ 5 PostG** — критерии ненадёжности (судимости за 5 лет по AÜG, ArbZG,
  SchwarzArbG, §§ 263/266a StGB; штрафы от 1.500 € по MiLoG/ArbZG/AEntG: ≥2 при
  штате до 10, ≥10 при до 250). Продукт это не оценивает — только информирует.
- **Referentenentwurf BMWE 19.06.2026** — изменения PostG ожидаются с 01.01.2027;
  список требований может снова поменяться → правила в таблицах, с датами действия.
- FAQ PQ-KEP устарел («Ausgenommen bis 18.08.2026») — опираться на Grundlagen.

## Источники

- § 4 PostG: https://www.gesetze-im-internet.de/postg_2024/__4.html (также __5, __6, __9, __111, __112)
- BNetzA Anbieterverzeichnis: https://www.bundesnetzagentur.de/DE/Fachthemen/Post/Anbieterverzeichnis/artikel.html (состояние после 26.08.2026)
- Amtsblatt 8/2026 (Vfg. 42/2026, 29.04.2026): https://www.bundesnetzagentur.de/DE/Allgemeines/Presse/Amtsblatt/Einzeldownloads/Amtsblatt_26_8.pdf
- Grundlagen PQ-KEP v7.4: https://pq-kep.de/sites/default/files/2026-08/Grundlagen%20zum%20PQ-Verfahren%20%28PQ-KEP%29.pdf
- Minijob-Zentrale UB: https://www.minijob-zentrale.de/DE/service/formulare/unbedenklichkeitsbescheinigung/_node.html
- BMAS Mindestlohn: https://www.bmas.de/DE/Service/Presse/Pressemitteilungen/2025/mindestlohn-steigt-zum-ersten-januar-2026.html
