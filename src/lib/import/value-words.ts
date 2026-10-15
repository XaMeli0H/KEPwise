// src/lib/import/value-words.ts — подписи значений шаблона импорта на всех шести языках.
//
// Разбор ячейки (values.ts) обязан понимать значение на любом языке: таблицу
// заполняют как придётся, и «ja», «да», «tak» — одно и то же. Раньше values.ts
// брал эти слова из messages.ts, а он импортируется и в браузер (мастер импорта
// проверяет ячейки до отправки) — вместе с ним уезжал весь словарь шести языков,
// ~1 МБ. Здесь только нужные ключи: «да», «нет» и подписи вариантов в колонках.
//
// Таблицу руками не правят: value-words.test.ts сверяет её со словарём и при
// расхождении печатает готовую замену — поменяли перевод, тест скажет, что
// вставить.

/** Ключ i18n → подписи в порядке LOCALES (de, ru, ro, en, tr, pl). */
export const VALUE_WORDS: Readonly<Record<string, readonly string[]>> = {
  active: ["Aktiv", "В работе", "Activ", "Active", "Aktif", "Aktywny"],
  atBase: ["Auf dem Betriebshof", "На базе", "La bază", "At base", "Depoda", "Na bazie"],
  empRouteDirectHome: ["Direkt nach Hause", "Сразу домой", "Direct acasă", "Straight home", "Doğrudan eve", "Prosto do domu"],
  empRouteViaDepot: ["Über das Depot", "Через депо", "Prin depozit", "Via the depot", "Depo üzerinden", "Przez oddział"],
  fcStActive: ["Aktiv", "Активна", "Activ", "Active", "Aktif", "Aktywna"],
  fcStArchived: ["Archiviert", "В архиве", "Arhivat", "Archived", "Arşivlendi", "Zarchiwizowana"],
  fcStBlocked: ["Gesperrt", "Заблокирована", "Blocat", "Blocked", "Bloke", "Zablokowana"],
  fcStLost: ["Verloren", "Утеряна", "Pierdut", "Lost", "Kayıp", "Zgubiona"],
  fuelAdblue: ["AdBlue", "AdBlue", "AdBlue", "AdBlue", "AdBlue", "AdBlue"],
  fuelDiesel: ["Diesel", "Дизель", "Diesel", "Diesel", "Dizel", "Diesel"],
  fuelElectric: ["Elektro", "Электро", "Electric", "Electric", "Elektrik", "Elektryczny"],
  fuelPetrol: ["Benzin", "Бензин", "Benzină", "Petrol", "Benzin", "Benzyna"],
  fullTime: ["Vollzeit", "Полная", "Normă întreagă", "Full time", "Tam zamanlı", "Pełny etat"],
  genderD: ["divers", "другой (divers)", "divers", "diverse", "diğer (divers)", "inna (divers)"],
  genderM: ["männlich", "мужской", "masculin", "male", "erkek", "mężczyzna"],
  genderW: ["weiblich", "женский", "feminin", "female", "kadın", "kobieta"],
  inMaintenance: ["In Reparatur", "На ремонте", "În reparație", "In repair", "Onarımda", "W naprawie"],
  insHaftpflicht: ["Haftpflicht", "Haftpflicht (обязательная)", "Haftpflicht (RCA)", "Haftpflicht (liability)", "Haftpflicht (zorunlu)", "Haftpflicht (OC)"],
  insTeilkasko: ["Teilkasko", "Teilkasko (частичное каско)", "Teilkasko (casco parțial)", "Teilkasko (partial)", "Teilkasko (kısmi kasko)", "Teilkasko (AC częściowe)"],
  insVollkasko: ["Vollkasko", "Vollkasko (полное каско)", "Vollkasko (casco complet)", "Vollkasko (full)", "Vollkasko (tam kasko)", "Vollkasko (AC pełne)"],
  invTplCatConsumables: ["Verbrauchsartikel", "Расходники", "Consumabile", "Consumables", "Sarf malzemeleri", "Materiały eksploatacyjne"],
  invTplCatFurniture: ["Möbel", "Мебель", "Mobilier", "Furniture", "Mobilya", "Meble"],
  invTplCatIt: ["IT & Technik", "IT и техника", "IT și tehnică", "IT & electronics", "BT ve teknik", "IT i sprzęt"],
  invTplCatKitchen: ["Küche", "Кухня", "Bucătărie", "Kitchen", "Mutfak", "Kuchnia"],
  invTplCatOffice: ["Büro", "Офис", "Birou", "Office", "Ofis", "Biuro"],
  invTplCatOther: ["Sonstiges", "Прочее", "Altele", "Other", "Diğer", "Inne"],
  invTplCatSafety: ["Arbeitsschutz", "Охрана труда", "Protecția muncii", "Safety", "İş güvenliği", "BHP"],
  invTplCatTools: ["Werkzeug", "Инструмент", "Scule", "Tools", "Aletler", "Narzędzia"],
  invTplCatWorkwear: ["Arbeitskleidung", "Спецодежда", "Îmbrăcăminte de lucru", "Workwear", "İş kıyafeti", "Odzież robocza"],
  invTplKindPiece: ["Einzelstück", "Штучная", "Bucată unică", "Single item", "Tekil parça", "Sztuka"],
  invTplKindStock: ["Verbrauchsmaterial", "По количеству", "Material consumabil", "Consumables (by quantity)", "Sarf malzemesi", "Materiał zużywalny"],
  invTplUnitBox: ["Karton", "коробка", "cutie", "box", "kutu", "karton"],
  invTplUnitKg: ["kg", "кг", "kg", "kg", "kg", "kg"],
  invTplUnitLiter: ["Liter", "литр", "litru", "liter", "litre", "litr"],
  invTplUnitPack: ["Packung", "упаковка", "pachet", "pack", "paket", "opakowanie"],
  invTplUnitPair: ["Paar", "пара", "pereche", "pair", "çift", "para"],
  invTplUnitPcs: ["Stück", "шт.", "buc.", "pcs", "adet", "szt."],
  invTplUnitReam: ["Ries (500 Blatt)", "пачка (500 листов)", "top (500 coli)", "ream (500 sheets)", "top (500 yaprak)", "ryza (500 arkuszy)"],
  invTplUnitRoll: ["Rolle", "рулон", "rolă", "roll", "rulo", "rolka"],
  invTplUnitSet: ["Satz", "набор", "set", "set", "takım", "komplet"],
  jobRoleAccountant: ["Buchhaltung", "Бухгалтер", "Contabil", "Accountant", "Muhasebe", "Księgowość"],
  jobRoleDispatcher: ["Disponent", "Диспетчер", "Dispecer", "Dispatcher", "Sevkiyat sorumlusu", "Dyspozytor"],
  jobRoleDriver: ["Fahrer", "Водитель", "Șofer", "Driver", "Sürücü", "Kierowca"],
  jobRoleFleetManager: ["Fuhrparkleiter", "Руководитель автопарка", "Manager de flotă", "Fleet manager", "Filo yöneticisi", "Kierownik floty"],
  jobRoleForeman: ["Vorarbeiter", "Бригадир (Vorarbeiter)", "Șef de echipă (Vorarbeiter)", "Foreman (Vorarbeiter)", "Ustabaşı (Vorarbeiter)", "Brygadzista (Vorarbeiter)"],
  jobRoleHr: ["Personalverwaltung", "Отдел кадров", "Administrare personal", "HR administration", "Personel yönetimi", "Administracja kadrowa"],
  jobRoleManagement: ["Geschäftsführung", "Руководство", "Conducere", "Management", "Yönetim", "Zarząd"],
  jobRoleMechanic: ["Werkstatt", "Механик / мастерская", "Mecanic", "Mechanic", "Tamirci", "Mechanik"],
  jobRoleOffice: ["Büroverwaltung", "Администрация офиса", "Administrare birou", "Office administration", "Büro yönetimi", "Administracja biurowa"],
  jobRoleOther: ["Sonstiges", "Другое", "Altele", "Other", "Diğer", "Inne"],
  jobRoleSupervisor: ["Supervisor", "Супервайзер", "Supervizor", "Supervisor", "Süpervizör", "Supervisor"],
  jobRoleTransportManager: ["Verkehrsleiter", "Руководитель перевозок (Verkehrsleiter)", "Manager de transport (Verkehrsleiter)", "Transport manager (Verkehrsleiter)", "Taşımacılık yöneticisi (Verkehrsleiter)", "Zarządzający transportem (Verkehrsleiter)"],
  jobRoleWarehouse: ["Lager", "Склад / сортировка", "Depozit", "Warehouse", "Depo", "Magazyn"],
  maBorrowed: ["Überlassen/entliehen", "Überlassen", "Überlassen", "Überlassen", "Überlassen", "Überlassen"],
  maLentOut: ["Verliehen", "Verliehen", "Verliehen", "Verliehen", "Verliehen", "Verliehen"],
  maManagingDir: ["Mitarbeitender GF", "GF (директор)", "GF (director)", "GF (director)", "GF (müdür)", "GF (dyrektor)"],
  maTemporary: ["Vorübergehend", "Временные", "Temporari", "Temporary", "Geçici", "Tymczasowi"],
  miniJob: ["Minijob", "Minijob", "Minijob", "Minijob", "Minijob", "Minijob"],
  no: ["Nein", "Нет", "Nu", "No", "Hayır", "Nie"],
  optionOther: ["Sonstige", "Другое", "Altele", "Other", "Diğer", "Inne"],
  outOfService: ["Außer Betrieb", "Не в эксплуатации", "Scos din uz", "Out of service", "Hizmet dışı", "Wyłączony z eksploatacji"],
  partTime: ["Teilzeit", "Частичная", "Normă parțială", "Part time", "Yarı zamanlı", "Część etatu"],
  perMonth: ["pro Monat", "в месяц", "pe lună", "per month", "aylık", "miesięcznie"],
  perYear: ["pro Jahr", "в год", "pe an", "per year", "yıllık", "rocznie"],
  reserved: ["Reserviert", "Зарезервирован", "Rezervat", "Reserved", "Rezerve", "Zarezerwowany"],
  tplClassOver35: ["über 3,5 t", "свыше 3,5 т", "peste 3,5 t", "over 3.5 t", "3,5 t üzeri", "powyżej 3,5 t"],
  tplClassUpTo35: ["bis 3,5 t", "до 3,5 т", "până la 3,5 t", "up to 3.5 t", "3,5 t'a kadar", "do 3,5 t"],
  yes: ["Ja", "Да", "Da", "Yes", "Evet", "Tak"],
};

/** Подписи ключа на всех языках; неизвестный ключ — пусто (разбор не угадывает). */
export function wordsFor(key: string): readonly string[] {
  return VALUE_WORDS[key] ?? [];
}
