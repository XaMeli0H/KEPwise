// Источники утверждений о законе на страницах под запросы (спек
// 2026-11-25-site-topic-pages). Одно место на весь сайт: страница называет закон
// только через запись отсюда, и у записи есть дата сверки и срок годности.
//
// Зачем срок годности. Дата 31.03.2027 живёт на лендинге, в справочнике
// ассистента и в форме Marktzugang; 01.04.2027 она устареет везде разом и молча.
// `validUntil` — последний день, когда утверждение верно. Сторож в `topics.test.ts`
// за `WARN_DAYS` до него пишет предупреждение в вывод тестов, а со следующего дня
// после срока падает: ложное утверждение о законе на сайте — настоящий дефект.
// Раньше срока он не падает намеренно — красный `test:run` на месяц закрыл бы
// шлагбаум pre-push и для срочной починки прода, а текст в это время ещё верен.
// Заранее о сроке напоминает строка в `docs/OPEN.md` («Отложено»).
//
// 25.11.2026 ссылки на параграфы и на страницу Bundesnetzagentur открыты и сверены
// построчно с текстом страницы о Bundesnetzagentur; распоряжение (`postg-96`) — по
// цитатам из индекса официальных документов, см. пометку у записи. Меняешь запись или текст, который на неё опирается, — открой
// ссылку и сверь формулировку с источником; `checkedOn` — дата этой сверки, она же
// `dateModified` страницы. Справочник ассистента (`compliance-reference.ts`)
// источником для сайта НЕ служит: читателю нужна ссылка на первоисточник. Сверка
// 25.11.2026 подтвердила его по существу (вопрос 94 б в docs/OPEN.md).

export type LegalFact = {
  /** Как источник назван читателю в блоке «Quellen». */
  label: string;
  url: string;
  /** Когда источник последний раз открывали и сверяли с текстом страниц (ISO-дата). */
  checkedOn: string;
  /** День, после которого опирающееся на источник утверждение устаревает (ISO-дата). */
  validUntil?: string;
  /** Что именно устареет — в текст падения сторожа. */
  expires?: string;
};

export const LEGAL_FACTS = {
  "postg-4": {
    label: "§ 4 PostG — Anbieterverzeichnis",
    url: "https://www.gesetze-im-internet.de/postg_2024/__4.html",
    checkedOn: "2026-11-25",
  },
  "postg-6": {
    label: "§ 6 PostG — Antrag und Unterlagen",
    url: "https://www.gesetze-im-internet.de/postg_2024/__6.html",
    checkedOn: "2026-11-25",
  },
  "postg-111": {
    label: "§ 111 PostG — Bußgeldvorschriften",
    url: "https://www.gesetze-im-internet.de/postg_2024/__111.html",
    checkedOn: "2026-11-25",
  },
  "postg-112": {
    label: "§ 112 PostG — Übergangsvorschriften",
    url: "https://www.gesetze-im-internet.de/postg_2024/__112.html",
    checkedOn: "2026-11-25",
  },
  "postg-96": {
    // Распоряжение Bundesnetzagentur Vfg. Nr. 87/2024 (Amtsblatt 18/2024) в сводной
    // редакции с изменениями Vfg. 73/2025 и Vfg. 42/2026 (Amtsblatt 8/2026, 29.04.2026).
    // PDF инструменты агента не читают; сверено 25.11.2026 по цитатам из индекса
    // официальных документов: Ziffer 1 — «zur weiteren Bearbeitung angenommen»,
    // Ziffer 2 — «unverzüglich den Namen und die Anschrift ihres Auftraggebers
    // beziehungsweise ihres Auftragnehmers … mitzuteilen», Ziffer 5 — «31. März 2027».
    label: "§ 96 PostG — vorläufige Anordnung der Bundesnetzagentur (konsolidierte Fassung der Verfügungen Nr. 87/2024 und Nr. 42/2026)",
    // Без параметра версии (`&v=…`): адрес отвечает и так, а номер версии меняется при каждой правке файла.
    url: "https://www.bundesnetzagentur.de/DE/Fachthemen/Post/Verfuegungen/Allgemeinverfuegung4PostG_2_konsolidiert.pdf?__blob=publicationFile",
    checkedOn: "2026-11-25",
    validUntil: "2027-03-31",
    expires:
      "временное распоряжение действует до 31.03.2027: обязанность сообщить заказчика и право работать с принятым заявлением — страница о Bundesnetzagentur на пяти языках",
  },
  "bnetza-anbieterverzeichnis": {
    label: "Bundesnetzagentur — Anbieterverzeichnis, vorläufige Erlaubnis bis 31.03.2027",
    url: "https://www.bundesnetzagentur.de/DE/Fachthemen/Post/Anbieterverzeichnis/start.html",
    checkedOn: "2026-11-25",
    validUntil: "2027-03-31",
    expires:
      "право работать с принятым к рассмотрению заявлением (до 31.03.2027): страница о Bundesnetzagentur, лендинг (marktzugang.deadline), справочник ассистента и форма Marktzugang",
  },
  "milog-17": {
    label: "§ 17 MiLoG — Erstellen und Bereithalten von Dokumenten",
    url: "https://www.gesetze-im-internet.de/milog/__17.html",
    checkedOn: "2026-11-25",
  },
  "milog-21": {
    label: "§ 21 MiLoG — Bußgeldvorschriften",
    url: "https://www.gesetze-im-internet.de/milog/__21.html",
    checkedOn: "2026-11-25",
  },
  "schwarzarbg-2a": {
    label: "§ 2a SchwarzArbG — Wirtschaftsbereiche",
    url: "https://www.gesetze-im-internet.de/schwarzarbg_2004/__2a.html",
    checkedOn: "2026-11-25",
  },
  "miloaufzv-1": {
    label: "§ 1 MiLoAufzV — Vereinfachte Aufzeichnung bei mobilen Tätigkeiten",
    url: "https://www.gesetze-im-internet.de/miloaufzv/__1.html",
    checkedOn: "2026-11-25",
  },
  milov5: {
    label: "Fünfte Mindestlohnanpassungsverordnung (MiLoV5)",
    url: "https://www.gesetze-im-internet.de/milov5/BJNR10C0A0025.html",
    checkedOn: "2026-11-25",
    validUntil: "2027-12-31",
    expires:
      "ставки минимальной зарплаты 13,90 € и 14,60 €: на 2028 год ожидается новое постановление — страница о рабочем времени и справочник ассистента",
  },
} satisfies Record<string, LegalFact>;

export type LegalFactId = keyof typeof LEGAL_FACTS;

/** За сколько дней до `validUntil` сторож начинает предупреждать. */
export const WARN_DAYS = 30;

/** Самая поздняя дата сверки среди источников страницы — её `dateModified`. */
export function latestCheck(ids: LegalFactId[]): string | null {
  const dates = ids.map((id) => LEGAL_FACTS[id].checkedOn).sort();
  return dates.length ? dates[dates.length - 1] : null;
}
