// src/lib/i18n/glossary.ts — отраслевые термины, которые нельзя размывать.
//
// Зачем это существует. Немецкий рынок — якорь приложения, и человек из
// отрасли узнаёт процесс по его настоящему названию: «Abfahrtkontrolle», а не
// «Rundgang». Описательный перевод формально верен, но работник по нему
// процесс не опознаёт. Прошлый языковой аудит такие вещи уже находил — и
// знание испарилось вместе с отчётом, потому что нигде не закрепилось.
//
// Здесь оно закреплено, а `glossary.test.ts` следит, чтобы термин не уехал при
// следующей правке словаря. Человекочитаемая версия с объяснениями —
// `docs/i18n-glossary.md`.

/** Термин, который обязан стоять в немецкой строке ключа. */
export interface GlossaryAnchor {
  /** Ключ словаря. */
  key: string;
  /** Подстрока, которая обязана встретиться в немецком значении. */
  de: string;
  /** Почему именно так — попадает в сообщение упавшего теста. */
  why: string;
}

/**
 * Слова, которых в немецком словаре быть не должно: формально понятные, но не
 * те, которыми называют процесс. Проверяются по всему немецкому блоку.
 */
export interface GlossaryBanned {
  /** Слово целиком; по умолчанию сравнение без учёта регистра. */
  word: string;
  /** Чем заменять. */
  instead: string;
  why: string;
  /**
   * Сравнивать С УЧЁТОМ регистра. Нужно там, где запрещена именно заглавная
   * форма: `Ihre` — вежливое «ваше», а `ihre` со строчной — обычное «их», и
   * запрещать его нельзя (22.09 сторож завалил честную немецкую фразу
   * «ihre Knöpfe», потому что регулярка стояла с флагом `i`).
   */
  exactCase?: boolean;
}

/**
 * Термин, который не переводится ни в одной локали: стоит в значении ключа на всех
 * шести языках (с грамматикой языка — «Auftraggebera», «Auftraggeber'e» тоже
 * проходят: проверка по подстроке).
 */
export interface GlossaryUntranslated {
  /** Ключи, в каждой локали которых обязан стоять термин. */
  keys: string[];
  term: string;
  why: string;
}

export const GLOSSARY_UNTRANSLATED: GlossaryUntranslated[] = [
  {
    keys: ["dfzTitle", "dossierDfzTitle", "remCatDfz"],
    term: "Digitaler Fahrzeugschein",
    why: "Спек 05.11 (i-Kfz-App): так документ называет KBA и сама i-Kfz-App, по этому имени его ищут в приложении и узнаёт полиция. Название раздела, досье и категории напоминаний — на всех языках как есть.",
  },
  {
    keys: ["dfzNone", "dfzListNone", "empDfzTitle", "dfzWaText", "dfzWaTextNoLink"],
    term: "Fahrzeugschein",
    why: "Спек 05.11: Fahrzeugschein (Zulassungsbescheinigung Teil I) водитель знает по немецкому слову — оно написано на бумаге и в i-Kfz-App. Прилагательное «цифровой» в фразе переводится, сам документ — нет.",
  },
  {
    keys: ["dfzActiveSince", "dfzCopyWaived", "dfzFieldLink", "dfzRevokeHint", "dfzListActive"],
    term: "i-Kfz-App",
    why: "Спек 05.11: название приложения KBA, так оно стоит в App Store и Google Play. Переведённое («приложение i-Kfz») человек в магазине не найдёт.",
  },
  {
    keys: ["dfzNoneHint", "dfzListNoneHint"],
    term: "Zulassungsstelle",
    why: "Спек 05.11: орган, который выдаёт QR-код на машину; так он подписан на вывеске и в записи на приём. Перевод («регистрационный орган») в Германии не ищут.",
  },
  {
    keys: ["cviewWaiting", "cactAnswered", "cstatus_waiting_client", "cformClientDoc", "uhbFormPaper", "uhbReceivedNote", "toolsWarenschadenDesc"],
    term: "Auftraggeber",
    why: "Решение владельца 18.10: та сторона, чьи бумаги и статусы ведёт фирма (раньше в текстах стояло «GLS»), называется Auftraggeber на всех языках — как в договоре и на бумаге. Название сети в тексты не пишем: заказчик у фирмы любой. Общее «заказчики фирмы» в профиле Marktzugang переводится своим словом с немецким в скобках («Заказчики (Auftraggeber)»).",
  },
];

export const GLOSSARY_ANCHORS: GlossaryAnchor[] = [
  {
    key: "wsLotsTitle",
    de: "Zugängen",
    why: "Партия на складе запчастей (279) — это Zugang («Bestand nach Zugängen», «Zugang vom 27.10.»): «Charge» — производственная партия изготовителя, «Los» — лот аукциона; мастер по ним склад не опознает.",
  },
  {
    key: "empExtraKm",
    de: "Sammelpunkt → Depot → Sammelpunkt",
    why: "Км водителя помимо тура (решение владельца 15.10): поле называется «Sammelpunkt → Depot → Sammelpunkt» на всех языках и намеренно не говорит «Wohnort» / «дом» — куда водитель ставит машину на ночь, карточка напрямую не пишет.",
  },
  {
    key: "pushIosHomeScreen",
    de: "Home-Bildschirm",
    why: "Push чата на iPhone (203): iOS пишет «Zum Home-Bildschirm» и «Mitteilungen» — по другим словам человек пункт в меню «Teilen» не найдёт.",
  },
  {
    key: "chatTitle",
    de: "Chat",
    why: "Чат фирмы (202): в немецком офисе и у водителей это «Chat» — «Unterhaltung» звучит как развлечение или отдельный разговор.",
  },
  {
    key: "incFines",
    de: "Bußgeld",
    why: "Штраф по OWiG называется Bußgeld; «Strafe» — это уголовное наказание, и диспетчер с этим словом процесс не узнает.",
  },
  {
    key: "accReport",
    de: "Unfallbericht",
    why: "Европейский бланк извещения о ДТП называется Europäischer Unfallbericht — так он подписан и так его спрашивает страховая. «Unfallprotokoll» — это протокол полиции, другой документ.",
  },
  {
    key: "walkaround",
    de: "Fahrzeugkontrolle",
    why: "Периодическая проверка машины (интервал в месяцах, оценка состояния, аварийное оснащение). НЕ Abfahrtkontrolle: та по DGUV V70 ежедневная, водитель делает её перед сменой. И не «Rundgang» — это обход здания.",
  },
  {
    key: "inspectionRecord",
    de: "Fahrzeugkontrolle",
    why: "Та же проверка, что и walkaround — названия не должны расходиться внутри приложения.",
  },
  {
    key: "dmgInspectionSession",
    de: "Schadensaufnahme",
    why: "Фиксация повреждений. «Begehung» — обход здания или стройплощадки.",
  },
  {
    key: "vin",
    de: "FIN",
    why: "В немецком Fahrzeugschein поле E называется Fahrzeug-Identifizierungsnummer. «VIN» немец в своих документах не увидит.",
  },
  {
    key: "odometer",
    de: "Kilometerstand",
    why: "Показание одометра. «Laufleistung» — про общий износ машины, а не про цифру на приборе.",
  },
  {
    key: "handoverReportTitleIssue",
    de: "Fahrzeugübergabeprotokoll",
    why: "Акт выдачи автомобиля — устоявшееся название документа в Германии (с 23.10 выдача и возврат — разные акты).",
  },
  {
    key: "handoverReportTitleReturn",
    de: "Fahrzeugrückgabeprotokoll",
    why: "Акт возврата автомобиля — парный документ к Übergabeprotokoll; «Rücknahme» — слово про товар, не про машину.",
  },
  {
    key: "replaceVehicleTitle",
    de: "Fahrzeugwechsel",
    why: "Замена машины водителю.",
  },
  {
    key: "deductible",
    de: "Selbstbeteiligung",
    why: "Франшиза в страховом полисе. Стоит в каждом немецком договоре именно так.",
  },
  {
    key: "workshopUvv",
    de: "UVV-Prüfung",
    why: "У подъёмника и компрессора не бывает TÜV — это проверка по правилам охраны труда.",
  },
  {
    key: "wsWarrantyWorks",
    de: "Gewährleistung",
    why: "На работы мастерской действует законная Gewährleistung (§ 634a BGB). Garantie — добровольная и на деталь; мастер эту разницу знает.",
  },
  {
    key: "outOfService",
    de: "Außer Betrieb",
    why: "Статус «эксплуатировать нельзя». «Stillstand» — про простой как явление, и сливается с «на площадке».",
  },
  {
    key: "unpaid",
    de: "Unbezahlter Urlaub",
    why: "Вид отсутствия рядом с «Urlaub»; в кадрах термин цельный.",
  },
  {
    key: "maTaskSubmitted",
    de: "Eintragung",
    why: "PostG 2024 не знает «Erlaubnis» — только внесение в реестр или отказ (Versagung).",
  },
  {
    key: "repairLabor",
    de: "Arbeitslohn",
    why: "Так называется позиция в счёте мастерской.",
  },
  {
    key: "vacationFactCarryUnknown",
    de: "Resturlaub",
    why: "Resturlaub в кадрах — ТОЛЬКО перенос неиспользованного отпуска с прошлого года (спек 01.10). В остальных языках — своим словом «перенос», не «остаток».",
  },
  {
    key: "vacationBalance",
    de: "Urlaub übrig heute",
    why: "Поле — весь остаток на сегодня (право года + перенос − взятое). Называть его «Resturlaub» нельзя: это слово занято за переносом с прошлого года, и кадровик впишет не ту цифру.",
  },
  {
    key: "helpSchedulingRisk",
    de: "Urlaubsstand",
    why: "Весь остаток отпуска (право года + перенос − взятое) — «Urlaubsstand». «Resturlaub» занят за переносом с прошлого года: строка «Resturlaub wird neu gerechnet» читалась бы как «пересчитается перенос» (финальная проверка 01.10).",
  },
  {
    key: "leaveDeleteConfirm",
    de: "Urlaubsstand",
    why: "Весь остаток отпуска (право года + перенос − взятое) — «Urlaubsstand». «Resturlaub» занят за переносом с прошлого года: строка «Resturlaub wird neu gerechnet» читалась бы как «пересчитается перенос» (финальная проверка 01.10).",
  },
  {
    key: "vacationWeekHint",
    de: "Urlaubsstand",
    why: "Весь остаток отпуска (право года + перенос − взятое) — «Urlaubsstand». «Resturlaub» занят за переносом с прошлого года: строка «Resturlaub wird neu gerechnet» читалась бы как «пересчитается перенос» (финальная проверка 01.10).",
  },
  {
    key: "toolsInventur",
    de: "Inventar",
    why: "Раздел с реестром вещей (спек Inventar 06.10): по HGB это Inventar, а процесс пересчёта — Inventur. «Inventarisierung» смешивает реестр и пересчёт; «Lager» — про склад мастерской, не про офисные вещи.",
  },
  {
    key: "toolsInventurSub",
    de: "Inventur",
    why: "Подпись раздела обещает пересчёт именно как Inventur — так его называет Steuerberater.",
  },
  {
    key: "worktime",
    de: "Arbeitszeit",
    why: "Раздел и право «Рабочее время» (спек 07.10): по-немецки Arbeitszeit — так называют это Disponent и Steuerberater; «Zeiterfassung» — это способ учёта, а не сами часы.",
  },
  {
    key: "obPersonnelQuestionnaire",
    de: "Personalfragebogen",
    why: "Анкета при приёме называется Personalfragebogen; так её спрашивает Steuerberater. В других языках немецкое слово остаётся в скобках после перевода.",
  },
  // Инвентарь один на фирму (240, спек 08.10): «Ort» — место вещи, «Standort» — локация
  // фирмы. «Platz» на экране передачи вещи прожил неделю (T9) — поэтому якорь здесь.
  {
    key: "lnkTrPlace",
    de: "Ort",
    why: "Место вещи у получателя — «Ort», как во всём «Inventar»; «Platz» по-немецки — свободное место или парковка.",
  },
  {
    key: "invPlacesSubtitleCompany",
    de: "Standort",
    why: "Локация фирмы в инвентаре — «Standort», а место внутри него — «Ort»: два уровня дерева мест называются по-разному, иначе их не различить.",
  },
  // Ревизия названий 08.10 (прогулка с носителем по Топливу, Инвентарю, Compliance).
  {
    key: "cardsRegistry",
    de: "Tankkarten",
    why: "Ревизия 08.10: в разделе «Топливо» карта — это Tankkarte. Голое «Karte» читается как любая карта (банковская, карта местности).",
  },
  // Решения владельца 12.10 (записка от руки): три вида дня курьера в турплане.
  {
    key: "cdKindHelp",
    de: "Unterstützung",
    why: "Решение владельца 12.10: помощь на туре — «Unterstützung», а не «Hilft auf Tour». Остальные языки переводят с немецкого по смыслу.",
  },
  {
    key: "cdOwnDepot",
    de: "Heimdepot",
    why: "Решение владельца 12.10: своё депо — «Heimdepot» (код в листе HD), а не «Eigenes Depot».",
  },
  {
    key: "cdOtherPlace",
    de: "Fremddepot",
    why: "Решение владельца 12.10: чужое депо — «Fremddepot», без «/ Ort».",
  },
  {
    key: "setRules",
    de: "Vorgaben",
    why: "Решение владельца 12.10: раздел настроек с интервалом осмотров, счётом дней отпуска и онбордингом — не «Arbeitsregeln» (это не правила работы).",
  },
  {
    key: "fcHoTitle",
    de: "Verlauf",
    why: "Ревизия 08.10: список выдач и возвратов карт за период — это история (Verlauf), а не «Übergaben»; Übergabe — само действие передачи.",
  },
  {
    key: "auditSeverityHard",
    de: "Kritisch",
    why: "Ревизия 08.10: «Hart/Weich» по-немецки о находке аудита не говорят. Шкала — Kritisch / Auffällig / Hinweis. Не «Überhöht»: критичны и «Preis fehlt», и «ohne Zuordnung», а там ничего не завышено.",
  },
  {
    key: "auditSeveritySoft",
    de: "Auffällig",
    why: "Ревизия 08.10: мягкая находка — «auffällig» (заметное), а не «weich».",
  },
  {
    key: "auditKpiReviewed",
    de: "Erledigt",
    why: "Ревизия 08.10: разобранная находка — «Erledigt», как в любом немецком списке задач; «Bearbeitet» звучит как «в работе».",
  },
  {
    key: "remInvBelowMinTitleShort",
    de: "Unterbestand",
    why: "Ревизия 08.10: запас ниже Mindestbestand на складе называют Unterbestand. Не путать с Fehlbestand — это недостача при Inventur.",
  },
  {
    key: "remCatOnboarding",
    de: "Neueinstellung",
    why: "Ревизия 08.10: голое «Einstellung» стоит рядом с «Einstellungen» и читается как «настройки». Приём на работу — Neueinstellung.",
  },
  {
    key: "onboardingSettings",
    de: "Onboarding",
    why: "Ревизия 08.10: чек-лист приёма — «Onboarding». Вводный инструктаж — «Erstunterweisung»; «Einarbeitung» (ввод в должность) не употребляем вовсе — оно путало оба процесса.",
  },
  {
    key: "briefingGroupEinarbeitung",
    de: "Erstunterweisung",
    why: "Ревизия носителя 08.10: вводный инструктаж по охране труда — Erstunterweisung. «Einarbeitung» — ввод в должность (обучение работе), рядом с «Jährliche Unterweisung» выглядит ошибкой категории.",
  },
  {
    key: "invExpTitle",
    de: "Inventarverzeichnis",
    why: "Решение владельца 08.10: документ называем по тому, что это (Inventarverzeichnis, § 240 HGB), а не по тому, кому его отдают. «Verzeichnis für den Steuerberater» человек в офисе не узнавал как опись имущества; назначение — в подсказке.",
  },
  {
    key: "handoverReturn",
    de: "Fahrzeugrückgabe",
    why: "Решение владельца 08.10: пункты меню передачи — существительные одного ряда: Fahrzeugübergabe / Fahrzeugrückgabe / Fahrzeugwechsel.",
  },
  {
    key: "fcReplaceCard",
    de: "Tankkartentausch",
    why: "Решение владельца 08.10: Tankkartenübergabe / Tankkartenrückgabe / Tankkartentausch — существительные, слитно (не «Tankkarte-Übergabe»), и Tankkarte, а не голое Karte.",
  },
  {
    key: "handoverMenuTitle",
    de: "Fahrzeugverwaltung",
    why: "Решение владельца 09.10: кнопка меню выдачи/возврата/замены машины — Fahrzeugverwaltung (слитно), а не «Übergabe»: внутри не только передача.",
  },
  {
    key: "fcHandoverMenu",
    de: "Tankkartenverwaltung",
    why: "Решение владельца 09.10: кнопка меню выдачи/возврата/замены карты — Tankkartenverwaltung (слитно).",
  },
  {
    key: "uhbTitle",
    de: "Warenschaden",
    why: "Решение владельца 23.09: так раздел называет Auftraggeber в отчётах; «UHB» — имя бумаги, а не раздела.",
  },
  {
    key: "uhbFile_uhb",
    de: "Haftungsanerkenntnis",
    why: "Так подписано письмо Auftraggeber с требованием (в обиходе UHB); по этому слову бумагу ищут в почте.",
  },
  {
    key: "uhbClaimNo",
    de: "Schaden-Nr.",
    why: "Реквизит бумаги Auftraggeber и ключ переписки по возражению — как на бумаге.",
  },
  {
    key: "uhbColAmount",
    de: "Forderung",
    why: "Сумма на бумаге Auftraggeber подписана «Forderung»; в немецком — как на бумаге.",
  },
  {
    key: "uhbCreditorNo",
    de: "Kreditorennummer",
    why: "Реквизит субподрядчика на бумаге Auftraggeber: по нему делается удержание из Vergütung.",
  },
  {
    key: "uhbAplDate",
    de: "APL-Datum",
    why: "Колонка бумаги Auftraggeber; человек сверяет её глазами с письмом.",
  },
];

export const GLOSSARY_BANNED: GlossaryBanned[] = [
  {
    word: "Charge",
    instead: "Zugang",
    why: "Партия на складе Werkstatt — Zugang (279); Charge — производственная партия изготовителя, не приход на склад.",
  },
  {
    word: "Einarbeitung",
    instead: "Erstunterweisung (инструктаж) или Onboarding (чек-лист приёма)",
    why: "Ревизия носителя 08.10: Einarbeitung — ввод в должность, а не инструктаж и не чек-лист. Слово путало два процесса сразу.",
  },
  {
    word: "Tankung",
    instead: "Betankung",
    why: "Ревизия 08.10: заправка по-немецки — Betankung; «Tankung» звучит как ошибка, и в словаре уже стояли оба слова вперемешку.",
  },
  {
    word: "Tankungen",
    instead: "Betankungen",
    why: "То же, множественное число.",
  },
  {
    word: "Unterhaltung",
    instead: "Chat",
    why: "Чат фирмы (202) называется «Chat»; «Unterhaltung» — развлечение или отдельная беседа, раздел по нему не узнают.",
  },
  // Тон приложения — «ты» (решение языкового аудита 31.08). Заглавные
  // притяжательные бывают только вежливой формой: «ihre» со строчной — «их».
  {
    word: "Ihnen",
    exactCase: true,
    instead: "dir",
    why: "Немецкий в приложении на «ты». Вежливая форма осталась в 29 строках и делала тон рваным.",
  },
  {
    word: "Ihre",
    exactCase: true,
    instead: "deine",
    why: "То же: вежливая форма вперемешку с «ты».",
  },
  {
    word: "Ihrer",
    exactCase: true,
    instead: "deiner",
    why: "То же.",
  },
  {
    word: "Ihren",
    exactCase: true,
    instead: "deinen",
    why: "То же.",
  },
  {
    word: "Rundgang",
    instead: "Fahrzeugkontrolle",
    why: "«Обход» как прогулка по кругу — не название проверки машины.",
  },
  {
    word: "Begehung",
    instead: "Fahrzeugkontrolle или Schadensaufnahme",
    why: "Betriebsbegehung — обход здания или стройки. К машине не относится.",
  },
  {
    word: "Abbuchen",
    instead: "Ausbuchen",
    why: "«Abbuchen» — списание с банковского счёта. На складе ein-/ausbuchen.",
  },
  // «Инвентарь» (спек 06.10, раздел 3). «Lager» не запрещаем: у мастерской это
  // настоящий склад (helpMaintenanceOpens), а офисные места складом не зовём.
  {
    word: "Abschreibung",
    instead: "Ausmusterung",
    why: "Списание вещи из реестра — Ausmusterung. «Abschreibung» — амортизация (AfA), бухгалтерская операция с другим смыслом; кладовщик и Steuerberater поймут её по-разному.",
  },
  {
    word: "Asset",
    instead: "Gegenstand / Inventar",
    why: "«Asset» — IT-жаргон; в немецком офисе вещи называют Gegenstand, а реестр — Inventar.",
  },
  {
    word: "Stocktake",
    instead: "Inventur",
    why: "Пересчёт по HGB называется Inventur; английское слово в немецком интерфейсе не узнают.",
  },
  // Связанные фирмы (236–238), решение 07.10. Слово — регулярное выражение (как в
  // glossary.test.ts), чтобы поймать склонения: verbundene/verbundenen/verbundener.
  {
    word: "verbunden(?:e|en|er|es)? (?:Firma|Firmen|Unternehmen)",
    instead: "verknüpfte Firma / Firmen verknüpfen",
    why: "«Verbundene Unternehmen» — правовой термин (§ 15 AktG, § 271 HGB, концернные связи): приложение обещало бы то, чего не проверяет. Две фирмы одного владельца здесь просто «verknüpft».",
  },
  {
    word: "Transportdienst",
    instead: "Auftraggeber",
    why: "Не отраслевое слово. Для субподрядчика KEP-сети заказчик — это Auftraggeber.",
  },
];
