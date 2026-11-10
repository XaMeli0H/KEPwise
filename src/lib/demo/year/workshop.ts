// src/lib/demo/year/workshop.ts — часть «год работы»: «Мастерская» (склад по партиям, закупки, ремонты,
// оборудование с UVV, регламент обслуживания).
//
// Заказ владельца 10.11: показать объём после года работы. Основа клала склад «выше минимума» на все
// позиции, четыре ремонта и пять единиц оборудования; здесь всё это пересобирается целиком:
//   * ~26 позиций склада (17 из основы + 9 новых), три из них ниже минимума и одна на нуле;
//   * ~30 закупок (приходы от 5 поставщиков, цена с дрейфом ±), первая партия — начальный остаток
//     (корректировка); одна закупка отменена сторно «Это ошибка»;
//   * три счёта, проведённых функцией «закупка из счёта» (v0.108, 01.11): файл счёта в хранилище,
//     строка `workshop_invoice_files` с разбором ИИ, приходы со ссылкой на него, две новые позиции
//     рождены самим счётом;
//   * ~40 ремонтов за год во всех этапах (новый, в работе, завершён, отменён) и обоих видах
//     (ремонт / записанная работа), с запчастями со склада (расход FIFO) и разовыми запчастями,
//     гарантией на работу (идёт, скоро кончается, кончилась), ремонтом по гарантии производителя;
//   * оборудование: UVV в порядке, скоро срок, просрочено, открытый дефект, нет срока; гарантия
//     идёт / скоро кончается / кончилась; списанная единица; к каждой — счёт в «Файлах»;
//   * регламент обслуживания по моделям и точки отсчёта машин (зелёные, жёлтые, красные, без точки).
//
// КАК ПИШЕМ. Ночной сброс и засев ходят служебным ключом: функции repair_* ждут пользователя, а
// запись в таблицы мастерской служебному ключу открыта (247). Поэтому строки ремонтов, запчастей,
// движений и событий этапов пишутся напрямую, как в основе (demo-repair-rows.ts), а РАЗБОР ПАРТИЙ делает
// сама база: триггер `workshop_movements_lot_allocate` разбирает каждый расход по самым старым партиям
// (FIFO), цену складской запчасти потом выставляет `workshop_part_reprice` — так цена строки ремонта
// равна цене партий, из которых она ушла, как в живой программе. Движения вставляем в хронологическом
// порядке (приход раньше расхода того же дня): иначе партии разберутся не так.
//
// ПОВТОР. Часть полностью пересобирает таблицы мастерской своей фирмы (движения, ремонты, запчасти,
// счета, оборудование, регламент) и свои новые позиции склада — запуск на существующей фирме не плодит
// дублей. Позиции склада из основы остаются (их id случайны), на них ссылаются новые строки.
// Остальные части трогают повреждения в таблицах повреждений машин, а не ремонты мастерской — их не задеваем.
//
// СОГЛАСОВАНИЕ С ЧАСТЬЮ acts. Окна мастерской головных машин (журнал статусов «Werkstatt · …», вход/выход, плюс
// передачи «Fahrzeugwechsel» с резервом B-DT 2012) читаются из базы на лету: на каждое окно — ремонт «Завершён» с датами
// окна и названием из журнала. Остальные ремонты головных машин — «записанная работа» (recorded, без этапа «в работе»):
// вне окон машина ехала и в мастерской не стояла. B-DT 2012 — свободный резерв: ремонтов «в работе»/«новый» нет, статус
// не трогаем. Ремонт «Новый» для видимости этапа — на машине Потсдама (P-DT 3002); статус машины мы не меняем (по правилам
// базы живая программа поставила бы «Сломана»). Таблицы acts (передачи, журнал статусов, повреждения, пробег) не трогаем;
// очистка ниже касается только таблиц мастерской, которых другие части не пишут.
import { itemFitsVehicle } from "@/lib/workshop/logic";
import { todayIn } from "@/lib/i18n/datetime";
import { planKey } from "@/lib/workshop/service-plan";
import { addMonthsClamped } from "@/lib/marktzugang/dates";
import { type CompatibleModel } from "@/types/database";
import { readAll } from "@/lib/supabase/paged";
import { insertRows, must, type YearCtx, type YearPartSummary, type YearVehicle } from "./context";
import { receiptJpeg, receiptTotals, type ReceiptSpec } from "./inventory-receipt";

// ── Поставщики и дни заказов ────────────────────────────────────────────────
type Sup = "wurth" | "atu" | "stahl" | "reifen" | "kfz";
const SUPPLIERS: Record<Sup, { name: string; addr: string; pre: string; days: number[] }> = {
  wurth: { name: "Würth", addr: "Rudower Chaussee 29 · 12489 Berlin", pre: "WU", days: [335, 290, 240, 185, 130, 75, 30, 9] },
  atu: { name: "ATU", addr: "Landsberger Allee 366 · 12681 Berlin", pre: "AT", days: [320, 255, 190, 120, 60, 16] },
  stahl: { name: "Stahlgruber", addr: "Gutenbergstraße 4 · 14612 Falkensee", pre: "ST", days: [345, 280, 215, 150, 85, 38, 5] },
  reifen: { name: "Reifen Müller GmbH", addr: "Wilhelminenhofstraße 62 · 12459 Berlin", pre: "RM", days: [320, 200, 70, 24, 2] },
  kfz: { name: "Kfz-Bedarf Süd", addr: "Rudower Chaussee 12 · 12489 Berlin", pre: "KS", days: [310, 200, 100, 26] },
};

const model = (make: string, mdl: string): CompatibleModel => ({ make, model: mdl, make_key: planKey(make), model_key: planKey(mdl) });
const SPRINTER = model("Mercedes-Benz", "Sprinter");
const CRAFTER = model("Volkswagen", "Crafter");
const TRANSIT = model("Ford", "Transit");
const DUCATO = model("Fiat", "Ducato");

interface ItemDef {
  part: string;
  /** Конечный остаток к сегодняшнему дню. */
  target: number;
  sup: Sup;
  price: number;
  /** Новая позиция (в основе её нет). */
  fresh?: { name: string; category: string; unit: "pcs" | "set" | "liter"; min: number; models: CompatibleModel[] };
  /** Позиция рождена счётом ИИ: ключ счёта и количество в нём. */
  viaInvoice?: { inv: 1 | 2 | 3; qty: number };
  /** Без запаса сверх потребности: остаток у минимума или ниже. */
  tight?: boolean;
}

const ITEMS: ItemDef[] = [
  // из основы
  { part: "SR-23565", target: 12, sup: "reifen", price: 118.5 },
  { part: "WR-23565", target: 7, sup: "reifen", price: 132, tight: true },
  { part: "SR-21575", target: 8, sup: "reifen", price: 104 },
  { part: "BB-SPR-V", target: 4, sup: "stahl", price: 58.9 },
  { part: "BB-SPR-H", target: 1, sup: "stahl", price: 52.4, tight: true },
  { part: "BS-SPR-V", target: 3, sup: "stahl", price: 96 },
  { part: "OIL-5W30", target: 14, sup: "wurth", price: 6.8, tight: true },
  { part: "ADBLUE", target: 52, sup: "kfz", price: 0.9 },
  { part: "COOL-G12", target: 12, sup: "wurth", price: 4.2 },
  { part: "OF-100", target: 8, sup: "atu", price: 9.5 },
  { part: "LF-310", target: 4, sup: "atu", price: 14.3 },
  { part: "IF-450", target: 6, sup: "atu", price: 11.2 },
  { part: "SW-60", target: 9, sup: "wurth", price: 7.2 },
  { part: "H7-12V", target: 14, sup: "wurth", price: 3.1 },
  { part: "BR-500", target: 8, sup: "wurth", price: 3.6 },
  { part: "KRR-6PK", target: 0, sup: "atu", price: 28.5, tight: true },
  { part: "KS-DUC", target: 1, sup: "stahl", price: 312 },
  // новые
  { part: "BAT-95", target: 3, sup: "atu", price: 148, fresh: { name: "Starterbatterie 12 V 95 Ah", category: "electrical", unit: "pcs", min: 2, models: [] } },
  { part: "KF-100", target: 5, sup: "atu", price: 22.4, fresh: { name: "Kraftstofffilter (Sprinter/Crafter)", category: "filters", unit: "pcs", min: 3, models: [SPRINTER, CRAFTER] } },
  { part: "OF-DT", target: 6, sup: "atu", price: 8.7, fresh: { name: "Ölfilter (Ducato/Transit)", category: "filters", unit: "pcs", min: 4, models: [DUCATO, TRANSIT] } },
  { part: "BB-TR-V", target: 3, sup: "stahl", price: 54.2, fresh: { name: "Bremsbeläge vorn (Transit)", category: "brakes", unit: "set", min: 2, models: [TRANSIT] } },
  { part: "WW-5L", target: 18, sup: "wurth", price: 3.4, fresh: { name: "Scheibenreiniger Konzentrat", category: "fluids", unit: "liter", min: 10, models: [] } },
  { part: "SI-SET", target: 3, sup: "wurth", price: 11.9, fresh: { name: "Sicherungen Sortiment", category: "electrical", unit: "set", min: 2, models: [] } },
  // рождены счётами «закупка из счёта»
  { part: "SD-SPR", target: 2, sup: "stahl", price: 74, viaInvoice: { inv: 2, qty: 2 }, fresh: { name: "Stoßdämpfer hinten (Sprinter)", category: "chassis", unit: "pcs", min: 2, models: [SPRINTER] } },
  { part: "FB-CRA", target: 2, sup: "stahl", price: 118, viaInvoice: { inv: 2, qty: 2 }, fresh: { name: "Federbein vorn (Crafter)", category: "chassis", unit: "pcs", min: 2, models: [CRAFTER] } },
  { part: "WR-21575", target: 8, sup: "reifen", price: 109.5, viaInvoice: { inv: 3, qty: 8 }, fresh: { name: "Winterreifen 215/75 R16C", category: "tires", unit: "pcs", min: 4, models: [TRANSIT] } },
];
const ITEM_DEF = new Map(ITEMS.map((i) => [i.part, i]));

// ── Ремонты ─────────────────────────────────────────────────────────────────
interface RepairDef {
  /** Через сколько дней назад ремонт закрыт (done) / отменён / заведён (открытые). */
  b: number;
  plate: string;
  cause: "breakdown" | "maintenance" | "wear" | "accident";
  desc: string;
  /** Сервис снаружи; пусто — своя мастерская. */
  ext?: string;
  labor?: number;
  /** Складские запчасти: артикул и количество. */
  parts?: Array<[string, number]>;
  /** Разовые запчасти: название, количество, цена, поставщик. */
  oneoff?: Array<[string, number, number, string]>;
  /** Дней в работе (между «взят в работу» и «готов»). */
  dur?: number;
  /** Гарантия на работу, месяцев. */
  wm?: number;
  /** Ремонт по гарантии производителя. */
  uw?: boolean;
  recorded?: boolean;
  status?: "in_progress" | "new" | "cancelled";
  reason?: string;
  by?: "o";
  /** Окно мастерской из журнала статусов (часть acts): момент входа и выхода, ISO. Строится на лету. */
  win?: { start: string; end: string };
}

const D_NORD = "Werkstatt Berlin-Nord";
const R: RepairDef[] = [
  // Осмотры по плану (по одному на машину): зелёные, два жёлтых, один красный в регламенте
  { b: 352, plate: "B-DT 2001", cause: "maintenance", desc: "Inspektion mit Ölwechsel", ext: "Mercedes Service Berlin", labor: 340, parts: [["OIL-5W30", 8], ["OF-100", 1], ["LF-310", 1], ["IF-450", 1]], wm: 12, dur: 1 },
  { b: 338, plate: "B-DT 2002", cause: "maintenance", desc: "Inspektion und Ölwechsel", ext: "Ford Partner Schulz", labor: 295, parts: [["OIL-5W30", 7], ["OF-DT", 1]], wm: 12, dur: 1 },
  { b: 330, plate: "B-DT 2003", cause: "maintenance", desc: "Inspektion, Ölwechsel, Bremsencheck", ext: "Autohaus Lindner", labor: 310, parts: [["OIL-5W30", 8], ["OF-100", 1], ["IF-450", 1], ["BR-500", 1]], wm: 12, dur: 1 },
  { b: 200, plate: "B-DT 2004", cause: "maintenance", desc: "Erstinspektion nach 20.000 km", ext: D_NORD, labor: 250, parts: [["OIL-5W30", 8], ["OF-DT", 1]], wm: 12, dur: 1 },
  { b: 285, plate: "B-DT 2005", cause: "maintenance", desc: "Inspektion nach Plan", ext: "Renault Service Süd", labor: 360, recorded: true, wm: 12 },
  { b: 28, plate: "B-DT 2006", cause: "maintenance", desc: "Inspektion nach Plan", ext: "Mercedes Service Berlin", labor: 380, recorded: true, wm: 12 },
  { b: 270, plate: "B-DT 2007", cause: "maintenance", desc: "Inspektion und Ölwechsel", ext: "Ford Partner Schulz", labor: 300, parts: [["OIL-5W30", 7], ["OF-DT", 1]], wm: 12, dur: 1 },
  { b: 300, plate: "B-DT 2008", cause: "maintenance", desc: "Inspektion mit Ölwechsel", ext: "Autohaus Lindner", labor: 320, parts: [["OIL-5W30", 8], ["OF-100", 1], ["IF-450", 1]], wm: 12, dur: 1 },
  { b: 255, plate: "B-DT 2009", cause: "maintenance", desc: "Inspektion nach Plan", ext: "Opel Service Mitte", labor: 340, recorded: true, wm: 12 },
  { b: 240, plate: "B-DT 2010", cause: "maintenance", desc: "Inspektion 40.000 km", ext: "Peugeot Vertragswerkstatt Koch", labor: 330, recorded: true, wm: 12 },
  { b: 372, plate: "B-DT 2011", cause: "maintenance", desc: "Inspektion nach Plan", ext: "Citroën Service Nord", labor: 335, recorded: true, wm: 12 },
  { b: 150, plate: "B-DT 2012", cause: "maintenance", desc: "Hochvolt-Check und erste Inspektion", ext: "Mercedes Service Berlin", labor: 0, uw: true, dur: 1 },
  // Räder
  { b: 215, plate: "B-DT 2001", cause: "maintenance", desc: "Räderwechsel auf Sommerreifen", labor: 45 },
  { b: 212, plate: "B-DT 2003", cause: "maintenance", desc: "Räderwechsel auf Sommerreifen", labor: 45 },
  { b: 20, plate: "B-DT 2001", cause: "maintenance", desc: "Räderwechsel auf Winterreifen", labor: 45 },
  { b: 19, plate: "B-DT 2002", cause: "maintenance", desc: "Räderwechsel auf Winterreifen", labor: 45 },
  { b: 17, plate: "B-DT 2003", cause: "maintenance", desc: "Räderwechsel auf Winterreifen", labor: 45 },
  { b: 15, plate: "B-DT 2008", cause: "maintenance", desc: "Räderwechsel auf Winterreifen", labor: 45 },
  { b: 190, plate: "B-DT 2003", cause: "wear", desc: "Neue Sommerreifen, vier Stück", labor: 90, parts: [["SR-23565", 4]] },
  { b: 205, plate: "B-DT 2002", cause: "wear", desc: "Neue Sommerreifen, vier Stück", labor: 80, parts: [["SR-21575", 4]] },
  { b: 41, plate: "B-DT 2001", cause: "wear", desc: "Neue Winterreifen, vier Stück", labor: 80, parts: [["WR-23565", 4]] },
  // Bremsen und Fahrwerk
  { b: 170, plate: "B-DT 2001", cause: "wear", desc: "Bremsbeläge hinten erneuert", labor: 110, parts: [["BB-SPR-H", 1], ["BR-500", 1]] },
  { b: 110, plate: "B-DT 2003", cause: "wear", desc: "Bremsscheiben vorn erneuert", labor: 150, parts: [["BS-SPR-V", 1], ["BR-500", 1]] },
  { b: 150, plate: "B-DT 2007", cause: "wear", desc: "Bremsbeläge vorn erneuert", labor: 120, parts: [["BB-TR-V", 1]] },
  { b: 96, plate: "B-DT 2010", cause: "wear", desc: "Bremsbeläge hinten erneuert", ext: "Peugeot Vertragswerkstatt Koch", labor: 280, oneoff: [["Bremsbelagsatz hinten", 1, 74.9, "Peugeot Vertragswerkstatt Koch"]], wm: 12 },
  { b: 12, plate: "B-DT 2001", cause: "wear", desc: "Bremsbeläge vorn erneuert", ext: D_NORD, labor: 240, parts: [["BB-SPR-V", 1]], oneoff: [["Verschleißsensor Bremsbelag", 1, 18.5, "Autoteile Krause"]], wm: 12, dur: 1 },
  { b: 75, plate: "B-DT 2008", cause: "wear", desc: "Keilrippenriemen erneuert", labor: 90, parts: [["KRR-6PK", 1]] },
  { b: 162, plate: "B-DT 2003", cause: "wear", desc: "Keilrippenriemen und Spannrolle erneuert", labor: 120, parts: [["KRR-6PK", 1]], oneoff: [["Spannrolle", 1, 39, "Autoteile Krause"]] },
  { b: 235, plate: "B-DT 2002", cause: "wear", desc: "Scheibenwischer erneuert", labor: 10, parts: [["SW-60", 2]] },
  { b: 118, plate: "B-DT 2003", cause: "wear", desc: "Wischerblätter vorn getauscht", labor: 10, parts: [["SW-60", 2]] },
  { b: 140, plate: "B-DT 2004", cause: "wear", desc: "Scheinwerferlampen links und rechts", labor: 20, parts: [["H7-12V", 2]] },
  { b: 33, plate: "B-DT 2003", cause: "wear", desc: "Abblendlicht links ausgefallen", labor: 20, parts: [["H7-12V", 1], ["SI-SET", 1]] },
  // Pannen
  { b: 305, plate: "B-DT 2005", cause: "breakdown", desc: "Lichtmaschine defekt, getauscht", ext: "Renault Service Süd", labor: 190, oneoff: [["Lichtmaschine", 1, 289, "Renault Service Süd"]], wm: 12, dur: 2 },
  { b: 265, plate: "B-DT 2009", cause: "breakdown", desc: "Kühlmittelverlust, Schlauch erneuert", labor: 85, parts: [["COOL-G12", 5]], oneoff: [["Kühlerschlauch", 1, 24.9, "Autoteile Krause"]], dur: 1 },
  { b: 205, plate: "B-DT 2011", cause: "breakdown", desc: "Klimaanlage ohne Kühlleistung, Service", ext: "Citroën Service Nord", labor: 160, oneoff: [["Kältemittel R134a", 1, 48, "Citroën Service Nord"]], wm: 6, dur: 1 },
  { b: 130, plate: "B-DT 2002", cause: "breakdown", desc: "Batterie leer, ersetzt", labor: 30, parts: [["BAT-95", 1]] },
  { b: 88, plate: "B-DT 2005", cause: "breakdown", desc: "Anlasser defekt", ext: "Renault Service Süd", labor: 220, oneoff: [["Anlasser", 1, 245, "Renault Service Süd"]], wm: 12, dur: 1 },
  { b: 57, plate: "B-DT 2010", cause: "breakdown", desc: "Ladeluftschlauch undicht, Leistungsverlust", ext: "Peugeot Vertragswerkstatt Koch", labor: 340, oneoff: [["Ladeluftschlauch", 1, 118, "Peugeot Vertragswerkstatt Koch"]], wm: 12, dur: 2 },
  { b: 45, plate: "B-DT 2012", cause: "breakdown", desc: "Ladeanschluss Typ 2 klemmt", ext: "Mercedes Service Berlin", labor: 0, uw: true, dur: 1 },
  { b: 26, plate: "B-DT 2009", cause: "breakdown", desc: "Heckklappen-Schloss defekt", ext: "Opel Service Mitte", labor: 95, oneoff: [["Heckklappenschloss", 1, 86, "Opel Service Mitte"]], wm: 12 },
  { b: 10, plate: "B-DT 2011", cause: "breakdown", desc: "Hupe ausgefallen, Sicherung getauscht", labor: 15, parts: [["SI-SET", 1]] },
  // Schäden
  { b: 210, plate: "B-DT 2007", cause: "accident", desc: "Stoßfänger vorn nach Parkschaden", ext: "Karosserie Wagner", labor: 520, oneoff: [["Stoßfänger vorn lackiert", 1, 610, "Karosserie Wagner"]], wm: 24, dur: 3 },
  { b: 92, plate: "B-DT 2009", cause: "accident", desc: "Außenspiegel links nach Rangierschaden", ext: "Karosserie Wagner", labor: 80, oneoff: [["Spiegelgehäuse links", 1, 138, "Karosserie Wagner"]], wm: 12, dur: 1 },
  { b: 40, plate: "B-DT 2002", cause: "accident", desc: "Seitenscheibe hinten ersetzt (Einbruch)", ext: "Autoglas Berlin", labor: 120, oneoff: [["Seitenscheibe hinten", 1, 265, "Autoglas Berlin"]], wm: 24, dur: 1 },
  // HU/AU
  { b: 60, plate: "B-DT 2003", cause: "maintenance", desc: "Vorbereitung HU/AU, Beleuchtung geprüft", labor: 55, parts: [["H7-12V", 2]] },
  { b: 180, plate: "B-DT 2008", cause: "maintenance", desc: "Vorbereitung HU/AU", labor: 45 },
  // Отменённые
  { b: 7, plate: "B-DT 2003", cause: "breakdown", desc: "Außenspiegel rechts wackelt", status: "cancelled", reason: "Kein Defekt: Halterung am Standort nachgezogen" },
  { b: 280, plate: "B-DT 2010", cause: "breakdown", desc: "Klimaanlage riecht muffig", status: "cancelled", reason: "Besserung nach Innenraumfilter, kein Auftrag nötig" },
  { b: 120, plate: "B-DT 2005", cause: "breakdown", desc: "Bremse quietscht", status: "cancelled", reason: "Doppelt angelegt, siehe Auftrag Bremsen" },
  { b: 190, plate: "B-DT 2011", cause: "breakdown", desc: "Wischwasserdüse verstopft", status: "cancelled", reason: "Düse am Standort gereinigt" },
  // Открытые
  { b: 2, plate: "B-DT 2004", cause: "breakdown", desc: "Kupplung prüfen, Geräusch beim Anfahren", ext: D_NORD, status: "in_progress", parts: [["KS-DUC", 1]] },
  // Потсдам (дочерняя локация): сюда же — ремонт «Новый», чтобы машина головной локации не вставала с линии
  { b: 6, plate: "P-DT 3002", cause: "breakdown", desc: "Bremsen quietschen und ziehen nach rechts", ext: "Mercedes Service Berlin", status: "new" },
  { b: 130, plate: "P-DT 3001", cause: "maintenance", desc: "Inspektion und Ölwechsel", ext: "Ford Partner Schulz", labor: 295, parts: [["OIL-5W30", 7], ["OF-DT", 1]], recorded: true, wm: 12 },
  { b: 95, plate: "P-DT 3002", cause: "maintenance", desc: "Inspektion nach Plan", ext: "Mercedes Service Berlin", labor: 340, recorded: true, wm: 12 },
  { b: 60, plate: "P-DT 3003", cause: "maintenance", desc: "Erstinspektion", ext: D_NORD, labor: 250, recorded: true, wm: 12 },
  { b: 35, plate: "P-DT 3001", cause: "wear", desc: "Bremsbeläge vorn erneuert", labor: 120, parts: [["BB-TR-V", 1]], recorded: true },
];

const PURCHASE_NOTE = (sup: Sup, back: number, n: number) => `Rechnung ${SUPPLIERS[sup].pre}-${String(2000 + back * 3 + n).padStart(5, "0")}`;

// ── Основная функция ───────────────────────────────────────────────────────
export async function seedYearWorkshop(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId, ownerUserId } = ctx;
  const stefanId = ctx.userByName.get("Stefan Richter") ?? ownerUserId;
  const rnd = ctx.rand("workshop");
  const D = ctx.D;
  const notes: string[] = [];
  const bucket = admin.storage.from("documents");
  const upload = async (path: string, buf: Buffer) => {
    const { error } = await bucket.upload(path, buf, { contentType: "image/jpeg", upsert: true });
    if (error) throw new Error(`demo workshop: загрузка ${path}: ${error.message}`);
  };

  // ── 0. Снести прежнее содержимое мастерской фирмы (порядок — по внешним ключам) ──
  type DeleteQuery = ReturnType<ReturnType<typeof admin.from>["delete"]>;
  const wipe = async (table: string, build?: (q: DeleteQuery) => DeleteQuery) => {
    const base = admin.from(table).delete().eq("company_id", companyId);
    const { error } = await (build ? build(base) : base).select("id");
    if (error) throw new Error(`demo workshop — очистка ${table}: ${error.message}`);
  };
  await wipe("workshop_movements", (q) => q.not("reverses_id", "is", null));
  await wipe("workshop_movements", (q) => q.not("replaces_id", "is", null));
  await wipe("workshop_movements");
  await wipe("repair_parts");
  await wipe("repair_stage_events");
  await wipe("repairs");
  await wipe("service_plan_items");
  await wipe("workshop_invoice_files");
  await wipe("workshop_equipment");
  const freshIds = ITEMS.filter((i) => i.fresh).map((i) => ctx.id(`ws:item:${i.part}`));
  await must(admin.from("workshop_items").delete().in("id", freshIds).select("id"), "wipe fresh items");

  // ── 1. Позиции склада ──
  const { data: baseItems } = await admin.from("workshop_items").select("id, name, part_number, unit, min_quantity, category, compatible_models").eq("company_id", companyId);
  interface Item { id: string; name: string; part: string; unit: string; min: number; models: CompatibleModel[] }
  const items = new Map<string, Item>();
  for (const b of baseItems ?? []) items.set(b.part_number as string, { id: b.id as string, name: b.name as string, part: b.part_number as string, unit: b.unit as string, min: Number(b.min_quantity), models: (b.compatible_models as CompatibleModel[]) ?? [] });
  const newItemRows: Record<string, unknown>[] = [];
  for (const def of ITEMS) {
    if (!def.fresh) {
      if (!items.has(def.part)) notes.push(`позиции ${def.part} нет в основе — пропущена`);
      continue;
    }
    const id = ctx.id(`ws:item:${def.part}`);
    // Рождённые счётом ИИ получают позицию во время проведения (ниже): здесь только обычные новые.
    if (def.viaInvoice) continue;
    items.set(def.part, { id, name: def.fresh.name, part: def.part, unit: def.fresh.unit, min: def.fresh.min, models: def.fresh.models });
    newItemRows.push({
      id, company_id: companyId, name: def.fresh.name, category: def.fresh.category, part_number: def.part, unit: def.fresh.unit,
      min_quantity: def.fresh.min, compatible_models: def.fresh.models, note: "", created_at: ctx.T(-370, "08:00"),
    });
  }
  if (newItemRows.length) await insertRows(admin, "workshop_items", newItemRows, "workshop items");

  // ── 2. Ремонты → запчасти → расход ──
  interface Out { back: number; qty: number; part: string; hh: string; partId?: string; repairId?: string; reason: string }
  const outs: Out[] = [];
  const repairRows: Record<string, unknown>[] = [];
  const partRows: Record<string, unknown>[] = [];
  const eventRows: Record<string, unknown>[] = [];
  const stagesCount: Record<string, number> = {};
  const invSeq = new Map<string, number>();
  const odoAt = (v: YearVehicle, back: number) => Math.max(0, (v.current_odometer ?? 0) - Math.round(back * 62));
  const dayAt = (back: number, hhmm: string) => ctx.past(ctx.T(-back, hhmm));
  // Машины дочерних локаций (в ctx.fleet только головная).
  const { data: kidOrgs } = await admin.from("organizations").select("id").eq("parent_id", companyId);
  const { data: kidVans } = await admin
    .from("vehicles")
    .select("id, organization_id, plate_number, make, model, year, status, fuel_type, current_odometer, assigned_employee_id, tour_id")
    .in("organization_id", (kidOrgs ?? []).map((k) => k.id as string))
    .eq("is_archived", false);
  const veh = (plate: string): YearVehicle => ctx.fleet.find((x) => x.plate_number === plate) ?? ((kidVans ?? []).find((x) => x.plate_number === plate) as YearVehicle);
  const spare = "B-DT 2012";

  // Окна мастерской головных машин пишет часть acts (журнал статусов «Werkstatt · …», вход и выход) — ремонты
  // строятся вокруг них. Читаем из базы: даты не зашиты. Нет окон (acts не запускали) — прежний план.
  const { data: wEvents } = await readAll<Record<string, unknown>>((a, b) =>
    admin
      .from("vehicle_status_events")
      .select("vehicle_id, new_status, comment, created_at")
      .eq("organization_id", companyId)
      .like("comment", "Werkstatt ·%")
      .order("created_at")
      .order("id")
      .range(a, b),
  );
  const { data: spareHandovers } = await readAll<Record<string, unknown>>((a, b) =>
    admin.from("vehicle_handovers").select("reason, created_at").eq("vehicle_id", veh(spare).id).order("created_at").order("id").range(a, b),
  );
  const dayOf = (iso: string) => ctx.D(Math.round((Date.parse(`${todayIn(ctx.timezone, new Date(iso))}T12:00:00Z`) - Date.parse(`${ctx.today}T12:00:00Z`)) / 86_400_000));
  const windows: RepairDef[] = [];
  const plateOfId = new Map(ctx.fleet.map((x) => [x.id, x.plate_number]));
  const extOfPlate = new Map<string, string>();
  for (const r of R) if (r.ext && !extOfPlate.has(r.plate)) extOfPlate.set(r.plate, r.ext);
  const openIn = new Map<string, { at: string; title: string }>();
  for (const e of wEvents ?? []) {
    const vid = e.vehicle_id as string;
    if (e.new_status === "in_maintenance") openIn.set(vid, { at: e.created_at as string, title: (e.comment as string).replace(/^Werkstatt ·\s*/, "") });
    else if (openIn.has(vid)) {
      const inn = openIn.get(vid) as { at: string; title: string };
      openIn.delete(vid);
      const plate = plateOfId.get(vid);
      if (!plate || plate === spare) continue;
      const startDay = dayOf(inn.at);
      const reason = (spareHandovers ?? []).find((h) => dayOf(h.created_at as string) === startDay)?.reason as string | undefined;
      const title = inn.title;
      const cause: RepairDef["cause"] = reason === "accident" || /Karosserie/.test(title) ? "accident" : reason === "scheduled" || /Inspektion|Hauptuntersuchung/.test(title) ? "maintenance" : "breakdown";
      const ext = cause === "accident" ? "Karosserie Wagner" : (extOfPlate.get(plate) ?? D_NORD);
      const v = veh(plate);
      const fits = (cause === "maintenance" && /Inspektion|Ölwechsel/.test(title)) ? (planKey(v.model) === "transit" || planKey(v.model) === "ducato" ? "OF-DT" : "OF-100") : null;
      const sup = ext;
      windows.push({
        b: Math.round((Date.parse(`${ctx.today}T12:00:00Z`) - Date.parse(`${dayOf(e.created_at as string)}T12:00:00Z`)) / 86_400_000),
        plate, cause, desc: title, ext,
        labor: cause === "accident" ? 520 : cause === "maintenance" ? 300 : 190,
        parts: fits ? [["OIL-5W30", 8], [fits, 1]] : undefined,
        oneoff: cause === "accident" ? [["Karosserieteile lackiert", 1, 640, sup]] : cause === "breakdown" ? [[title.replace(/ defekt.*/, ""), 1, 185, sup]] : /Hauptuntersuchung/.test(title) ? [["HU/AU Prüfgebühr", 1, 125, "TÜV Süd"]] : undefined,
        wm: cause === "accident" ? 24 : 12,
        win: { start: inn.at, end: e.created_at as string },
      });
    }
  }
  const nearMaint = (r: RepairDef) => windows.some((w) => w.plate === r.plate && w.cause === "maintenance" && Math.abs(w.b - r.b) < 150);
  const ALL: RepairDef[] = [
    ...windows,
    ...R.filter((r) => !(windows.length && r.cause === "maintenance" && /Inspektion/.test(r.desc) && !r.status && nearMaint(r)))
      // Вне окон головная машина ехала: работы записываются «задним числом» (recorded), без этапа «в работе».
      .map((r) => {
        const head = !r.plate.startsWith("P-") && !r.status;
        return windows.length && head ? { ...r, recorded: true, dur: undefined } : r;
      }),
  ];
  const rb = ALL;
  rb.forEach((r, idx) => {
    const v = veh(r.plate);
    const id = ctx.id(`ws:repair:${idx}`);
    const external = Boolean(r.ext);
    const status = r.status ?? "done";
    const kind = r.recorded ? "recorded" : "repair";
    const dur = r.win ? Math.max(0, Math.round((Date.parse(`${dayOf(r.win.end)}T12:00:00Z`) - Date.parse(`${dayOf(r.win.start)}T12:00:00Z`)) / 86_400_000)) : (r.dur ?? 0);
    const startBack = r.b + dur; // взят в работу
    const recBack = status === "done" && !r.recorded ? startBack + (external ? 1 : 0) : status === "done" ? r.b + 1 : r.b;
    const w = r.win;
    const created = w ? new Date(Date.parse(w.start) - 40 * 60_000).toISOString() : dayAt(recBack, "08:20");
    const started = w ? w.start : status === "done" || status === "in_progress" ? dayAt(startBack, external ? "09:10" : "08:40") : null;
    const finished = w ? w.end : status === "done" ? (r.recorded ? dayAt(Math.max(0, r.b - 1), "13:00") : dayAt(r.b, "16:20")) : null;
    const cancelled = status === "cancelled" ? dayAt(Math.max(0, r.b - 1), "11:30") : null;
    const nextInv = () => {
      const key = r.ext ?? "";
      const n = (invSeq.get(key) ?? 100) + 7 + Math.floor(rnd() * 20);
      invSeq.set(key, n);
      return n;
    };
    const inv = external && status === "done" ? `${(r.ext ?? "X").replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase()}-${D(-r.b).slice(2, 4)}${D(-r.b).slice(5, 7)}-${String(nextInv()).padStart(4, "0")}` : "";
    const occurred = status === "done" ? D(-r.b) : D(-recBack);
    stagesCount[`${status}${r.recorded ? ":recorded" : ""}`] = (stagesCount[`${status}${r.recorded ? ":recorded" : ""}`] ?? 0) + 1;
    repairRows.push({
      id, organization_id: v.organization_id, company_id: companyId, vehicle_id: v.id, occurred_on: occurred, description: r.desc,
      status, kind, cause: r.cause, is_external: external, service_name: r.ext ?? "", under_warranty: Boolean(r.uw),
      labor_cost: r.labor ?? 0, invoice_number: inv, odometer: odoAt(v, status === "done" ? startBack : recBack), comment: "",
      work_warranty_until: status === "done" && r.wm ? addMonthsClamped(D(-r.b), r.wm) : null,
      started_at: started, finished_at: finished, finished_odometer: status === "done" ? odoAt(v, r.recorded ? r.b : r.b) : null,
      cancelled_at: cancelled, cancel_reason: r.reason ?? "",
      vehicle_status_before: status === "done" && r.recorded ? null : status === "cancelled" || status === "new" ? "at_base" : "active",
      recorded_by: r.by === "o" ? ownerUserId : stefanId, recorded_at: finished && r.recorded ? finished : created,
    });
    // события этапов (как у живых функций: новый → в работе → готов / отменён)
    const ev = (from: string | null, to: string, at: string, reason = "") =>
      eventRows.push({ id: ctx.id(`ws:event:${idx}:${to}`), company_id: companyId, vehicle_id: v.id, repair_id: id, from_stage: from, to_stage: to, reason, actor_id: stefanId, created_at: at });
    if (r.recorded) ev(null, "done", finished as string);
    else {
      ev(null, "new", created);
      if (status === "cancelled") ev("new", "cancelled", cancelled as string, r.reason ?? "");
      else if (started) ev("new", "in_progress", started);
      if (status === "done") ev("in_progress", "done", finished as string);
    }
    // запчасти
    const partDay = status === "done" ? startBack : recBack;
    for (const [part, qty] of r.parts ?? []) {
      const item = items.get(part);
      if (!item) continue;
      if (!itemFitsVehicle({ compatible_models: item.models }, { id: v.id, make: v.make, model: v.model, year: v.year, current_odometer: v.current_odometer ?? 0 })) {
        notes.push(`${part} не подходит ${r.plate} — строка пропущена`);
        continue;
      }
      const partId = ctx.id(`ws:part:${idx}:${part}`);
      const def = ITEM_DEF.get(part);
      partRows.push({
        id: partId, organization_id: v.organization_id, company_id: companyId, repair_id: id, source: "stock", item_id: item.id, name: item.name,
        part_number: item.part, supplier: "", quantity: qty, unit: item.unit, unit_price: def?.price ?? 0, price_known: true, created_by: stefanId,
        created_at: dayAt(partDay, "09:45"), removed_at: null, removed_by: null, line_total: 0, price_manual: false,
      });
      outs.push({ back: partDay, qty, part, hh: "09:45", partId, repairId: id, reason: "" });
    }
    (r.oneoff ?? []).forEach(([name, qty, price, supplier], k) => {
      partRows.push({
        id: ctx.id(`ws:part:${idx}:one:${k}`), organization_id: v.organization_id, company_id: companyId, repair_id: id, source: "one_off", item_id: null,
        name, part_number: "", supplier, quantity: qty, unit: "pcs", unit_price: price, price_known: true, created_by: stefanId,
        created_at: dayAt(partDay, "09:50"), removed_at: null, removed_by: null, line_total: 0, price_manual: false,
      });
    });
  });

  // свободный расход (долив по парку): помесячно
  const FREE: Array<[string, number, number, string]> = [
    ["ADBLUE", 28, 12, "Nachfüllen Fuhrpark (Monatsverbrauch)"],
    ["OIL-5W30", 3, 10, "Nachfüllen Fuhrpark (Monatsverbrauch)"],
    ["WW-5L", 5, 11, "Werkstatt und Fuhrpark (Monatsverbrauch)"],
    ["BR-500", 1, 8, "Werkstattverbrauch"],
  ];
  for (const [part, qty, months, reason] of FREE) {
    for (let m = 0; m < months; m++) outs.push({ back: 6 + m * 30 + Math.floor(rnd() * 8), qty: Math.max(1, Math.round(qty * (0.7 + rnd() * 0.6))), part, hh: "15:30", reason });
  }

  // ── 3. Закупки: заказ у поставщика в его дни; каждая позиция берёт ровно то, что надо ──
  interface Receipt { id: string; part: string; back: number; qty: number; price: number; sup: Sup | null; adjustment: boolean; note: string; hh: string; invoice?: 1 | 2 | 3 }
  const receipts: Receipt[] = [];
  const OPEN_BACK = 372;
  for (const def of ITEMS) {
    const item = items.get(def.part);
    if (def.viaInvoice) continue; // ниже
    if (!item) continue;
    const myOuts = outs.filter((o) => o.part === def.part).sort((a, b) => b.back - a.back);
    const days = [OPEN_BACK, ...SUPPLIERS[def.sup].days.filter((d) => d < OPEN_BACK)];
    let bal = 0;
    const price = (back: number) => Math.round(def.price * (0.95 + ((OPEN_BACK - back) / OPEN_BACK) * 0.06 + (rnd() - 0.5) * 0.03) * 100) / 100;
    days.forEach((day, j) => {
      const next = days[j + 1];
      const need = myOuts.filter((o) => o.back <= day && (next === undefined || o.back > next)).reduce((s, o) => s + o.qty, 0);
      const last = j === days.length - 1;
      let q: number;
      if (last) q = def.target - bal + need;
      else q = Math.max(0, need - bal) + (def.tight ? 0 : Math.ceil(item.min * 0.35 * rnd()));
      if (j === 0 && !def.tight) q = Math.max(q, Math.ceil(item.min * 1.2));
      q = Math.max(0, Math.round(q));
      bal += q - need;
      if (q <= 0) return;
      const opening = j === 0;
      receipts.push({
        id: ctx.id(`ws:in:${def.part}:${day}`), part: def.part, back: day, qty: q, price: opening ? Math.round(def.price * 0.93 * 100) / 100 : price(day),
        sup: opening ? null : def.sup, adjustment: opening, note: opening ? "Anfangsbestand" : PURCHASE_NOTE(def.sup, day, receipts.length),
        hh: opening ? "08:00" : "10:00",
      });
    });
    void bal;
  }

  // Счёт 1 — Würth, 9 дней назад; счёт 2 — Stahlgruber, 5; счёт 3 — Reifen Müller, 2: «закупка из счёта».
  const aiInvoices = [
    { n: 1 as const, sup: "wurth" as Sup, back: 9 },
    { n: 2 as const, sup: "stahl" as Sup, back: 5 },
    { n: 3 as const, sup: "reifen" as Sup, back: 2 },
  ];
  for (const def of ITEMS.filter((i) => i.viaInvoice)) {
    const vi = def.viaInvoice as { inv: 1 | 2 | 3; qty: number };
    const a = aiInvoices.find((x) => x.n === vi.inv) as (typeof aiInvoices)[number];
    receipts.push({ id: ctx.id(`ws:in:${def.part}:ai`), part: def.part, back: a.back, qty: vi.qty, price: def.price, sup: a.sup, adjustment: false, note: "", hh: "11:00", invoice: vi.inv });
  }
  // Приходы тех дней, что соответствуют счетам ИИ, оформлены счётом (файл + разбор), а не вручную.
  for (const r of receipts) {
    if (r.invoice || r.adjustment || !r.sup) continue;
    const a = aiInvoices.find((x) => x.sup === r.sup && x.back === r.back);
    if (a) {
      r.invoice = a.n;
      r.note = "";
    }
  }
  // Сторно «Это ошибка»: лишний приход, сразу отменённый (в день, когда по позиции нет расхода).
  const phantomPart = "SW-60";
  const phantomBack = [101, 103, 99, 97].find((d) => !outs.some((o) => o.part === phantomPart && o.back === d)) ?? 101;
  const phantomId = ctx.id("ws:in:phantom");
  receipts.push({ id: phantomId, part: phantomPart, back: phantomBack, qty: 40, price: 7.2, sup: "wurth", adjustment: false, note: "Rechnung WU-99102", hh: "09:00" });

  // ── 4. Счета ИИ: файл → строка файла (append-only) → приходы со ссылкой на счёт ──
  const invoiceIds = new Map<number, string>();
  const invoiceMeta: Array<{ n: number; supplier: string; number: string; date: string; net: number; vat: number; gross: number; lines: number }> = [];
  for (const a of aiInvoices) {
    const lines = receipts.filter((r) => r.invoice === a.n);
    if (!lines.length) continue;
    const sup = SUPPLIERS[a.sup];
    const date = D(-a.back);
    const number = `${sup.pre}-${date.slice(2, 4)}${date.slice(5, 7)}-${String(4000 + a.n * 313 + a.back * 17).padStart(5, "0")}`;
    const specLines = lines.map((l) => {
      const it = items.get(l.part);
      const fresh = ITEM_DEF.get(l.part)?.fresh;
      return { title: `${l.part}  ${it?.name ?? fresh?.name ?? l.part}`, qty: l.qty, unit: (it?.unit ?? fresh?.unit) === "liter" ? "l" : (it?.unit ?? fresh?.unit) === "set" ? "Satz" : "Stk.", net: l.price };
    });
    // Строка доставки есть в счёте, но не товар: ИИ пометил is_goods=false, в приходы она не идёт.
    specLines.push({ title: "Versandkosten", qty: 1, unit: "Pausch.", net: a.n === 3 ? 0 : 6.9 });
    if (a.n === 3) specLines.pop();
    const spec: ReceiptSpec = { supplier: sup.name, supplierAddress: sup.addr, number, date, lines: specLines, payDays: 14, kind: "Rechnung" };
    const totals = receiptTotals(spec);
    const fileName = `Rechnung_${sup.name.replace(/[^A-Za-z]/g, "")}_${number}.jpg`;
    const path = `${companyId}/workshop/invoices/${fileName}`;
    const buf = await receiptJpeg(spec);
    await upload(path, buf);
    const fileId = ctx.id(`ws:invoicefile:${a.n}`);
    invoiceIds.set(a.n, fileId);
    invoiceMeta.push({ n: a.n, supplier: sup.name, number, date, net: totals.net, vat: totals.vat, gross: totals.gross, lines: lines.length });
    const aiResult = {
      supplier: sup.name,
      invoiceNumber: number,
      invoiceDate: date,
      currency: "EUR",
      pricesWereGross: false,
      totals: { net: totals.net, vat: totals.vat, gross: totals.gross },
      lines: specLines.map((l, k) => {
        const rec = lines[k];
        const goods = Boolean(rec);
        const it = rec ? items.get(rec.part) : null;
        return {
          description: goods ? (it?.name ?? ITEM_DEF.get(rec.part)?.fresh?.name ?? l.title) : l.title,
          partNumber: goods ? rec.part : "",
          quantity: l.qty,
          unit: goods ? ((it?.unit ?? ITEM_DEF.get(rec.part)?.fresh?.unit) ?? "pcs") : "pcs",
          unitPriceNet: l.net,
          lineTotalNet: Math.round(l.qty * l.net * 100) / 100,
          isGoods: goods,
          categoryGuess: goods ? (ITEM_DEF.get(rec.part)?.fresh?.category ?? "other") : "other",
        };
      }),
    };
    await must(
      admin.from("workshop_invoice_files").insert({
        id: fileId, company_id: companyId, file_path: path, file_name: fileName, mime_type: "image/jpeg", size_bytes: buf.length,
        supplier: sup.name, invoice_number: number, invoice_date: date, net_total: totals.net, vat_total: totals.vat, gross_total: totals.gross,
        currency: "EUR", ai_model: "claude-sonnet-5", ai_result: aiResult, uploaded_by: stefanId, created_at: ctx.past(ctx.T(-a.back, "10:42")),
      }).select("id"),
      `invoice file ${a.n}`,
    );
    // новые позиции рождены самим счётом (mode «new»): создаём перед приходами
    for (const l of lines) {
      const def = ITEM_DEF.get(l.part);
      if (def?.fresh && def.viaInvoice) {
        const id = ctx.id(`ws:item:${l.part}`);
        await must(
          admin.from("workshop_items").insert({
            id, company_id: companyId, name: def.fresh.name, category: def.fresh.category, part_number: l.part, unit: def.fresh.unit,
            min_quantity: def.fresh.min, compatible_models: def.fresh.models, note: "", created_at: ctx.past(ctx.T(-a.back, "10:43")),
          }).select("id"),
          `item via invoice ${l.part}`,
        );
        items.set(l.part, { id, name: def.fresh.name, part: l.part, unit: def.fresh.unit, min: def.fresh.min, models: def.fresh.models });
      }
    }
  }

  // ── 5. Вставка: ремонты, запчасти, затем движения в хронологическом порядке ──
  await insertRows(admin, "repairs", repairRows, "repairs");
  await insertRows(admin, "repair_stage_events", eventRows, "repair stage events");
  await insertRows(admin, "repair_parts", partRows, "repair parts");

  interface Move { back: number; hh: string; order: number; row: Record<string, unknown> }
  const moves: Move[] = [];
  let mo = 0;
  const base = (): Record<string, unknown> => ({
    company_id: companyId, kind: "in", quantity: 0, unit_price: null, note: "", occurred_on: "", recorded_by: stefanId, created_at: "",
    repair_part_id: null, reason: "", supplier: "", is_adjustment: false, reverses_id: null, replaces_id: null, invoice_file_id: null,
  });
  for (const r of receipts) {
    const item = items.get(r.part);
    if (!item) continue;
    moves.push({
      back: r.back, hh: r.hh, order: mo++,
      row: { ...base(), id: r.id, item_id: item.id, kind: "in", quantity: r.qty, unit_price: r.price, occurred_on: D(-r.back), created_at: ctx.past(ctx.T(-r.back, r.hh)),
        note: r.note, supplier: r.sup ? SUPPLIERS[r.sup].name : "", is_adjustment: r.adjustment, invoice_file_id: r.invoice ? (invoiceIds.get(r.invoice) ?? null) : null,
        recorded_by: r.id === phantomId ? ownerUserId : stefanId },
    });
  }
  // сторно лишнего прихода
  {
    const item = items.get(phantomPart) as Item;
    moves.push({
      back: phantomBack, hh: "09:40", order: mo++,
      row: { ...base(), id: ctx.id("ws:out:phantom-storno"), item_id: item.id, kind: "out", quantity: 40, unit_price: null, occurred_on: D(-phantomBack),
        created_at: ctx.past(ctx.T(-phantomBack, "09:40")), reason: "Falsch gebucht: 40 Stück statt 4 eingetragen", reverses_id: phantomId, recorded_by: ownerUserId },
    });
  }
  for (const o of outs) {
    const item = items.get(o.part);
    if (!item) continue;
    // расход, у которого запчасть не вставилась (не подходит машине), не пишем
    if (o.partId && !partRows.some((p) => p.id === o.partId)) continue;
    moves.push({
      back: o.back, hh: o.hh, order: mo++,
      row: { ...base(), id: ctx.id(`ws:out:${o.partId ?? `${o.part}:${o.back}:${mo}`}`), item_id: item.id, kind: "out", quantity: o.qty, unit_price: ITEM_DEF.get(o.part)?.price ?? null,
        occurred_on: D(-o.back), created_at: ctx.past(ctx.T(-o.back, o.hh)), repair_part_id: o.partId ?? null, reason: o.reason },
    });
  }
  // приходы раньше расходов того же дня (одинаковое «hh» не гарантирует порядок строк)
  moves.sort((a, b) => b.back - a.back || (a.row.kind === "in" ? -1 : 1) - (b.row.kind === "in" ? -1 : 1) || a.hh.localeCompare(b.hh) || a.order - b.order);
  await insertRows(admin, "workshop_movements", moves.map((m) => m.row), "workshop movements");

  // цена строк ремонта — по партиям, из которых ушёл расход (как в живой программе)
  for (const p of partRows.filter((x) => x.source === "stock")) {
    const { error } = await admin.rpc("workshop_part_reprice", { p_part: p.id, p_log: false });
    if (error) notes.push(`reprice ${String(p.id).slice(0, 8)}: ${error.message}`);
  }

  // ── 6. Оборудование ──
  interface EqDef { k: string; name: string; description: string; back: number; cost: number; sup: string; serial: string; uvv: number | null; warrantyDays: number | null; checks: Array<[number, "passed" | "issues", string]>; retired?: boolean; file: boolean }
  const EQ: EqDef[] = [
    { k: "lift", name: "Hebebühne Consul H300", description: "2-Säulen-Hebebühne, 3 t", back: 760, cost: 6400, sup: "Consul", serial: "CH300-4471", uvv: 12, warrantyDays: null, checks: [[700, "passed", "Jahresprüfung durch Sachkundigen"], [345, "passed", "Jahresprüfung durch Sachkundigen"]], file: true },
    { k: "comp", name: "Kompressor Atlas 90 L", description: "Druckluft für Werkstatt und Reifen", back: 1100, cost: 890, sup: "Atlas", serial: "AT90-0192", uvv: 24, warrantyDays: null, checks: [[790, "passed", ""], [60, "passed", "Druckbehälter geprüft"]], file: true },
    { k: "tire", name: "Reifenmontiermaschine RM-500", description: "Montage/Demontage bis 24 Zoll", back: 430, cost: 3250, sup: "ATH-Heinl", serial: "RM500-2210", uvv: 12, warrantyDays: null, checks: [[200, "passed", ""], [33, "issues", "Greifbacken verschlissen, Ersatz bestellt"]], file: true },
    { k: "diag", name: "Diagnosegerät OBD Pro", description: "Fehlerspeicher, Serviceintervall zurücksetzen", back: 150, cost: 890, sup: "Autel", serial: "AUT-OBD-4417", uvv: null, warrantyDays: 210, checks: [], file: true },
    { k: "cart", name: "Werkstattwagen mit Werkzeug", description: "7 Schubladen, Grundausstattung", back: 260, cost: 1180, sup: "Hazet", serial: "HZ-7SD-118", uvv: null, warrantyDays: null, checks: [], file: true },
    { k: "balance", name: "Radwuchtmaschine Hofmann", description: "Wuchten bis 30 Zoll", back: 980, cost: 2780, sup: "Hofmann", serial: "HW-30-77412", uvv: 12, warrantyDays: null, checks: [[560, "passed", ""], [400, "passed", ""]], file: true },
    { k: "jack", name: "Rangierwagenheber 3 t", description: "Hydraulischer Wagenheber, Werkstatt", back: 335, cost: 310, sup: "Weber Hydraulik", serial: "WH-3T-2231", uvv: 12, warrantyDays: 25, checks: [[300, "passed", ""]], file: true },
    { k: "charger", name: "Batterieladegerät CTEK Pro 25", description: "Erhaltungsladung 12/24 V", back: 790, cost: 420, sup: "CTEK", serial: "CT25-88101", uvv: null, warrantyDays: -60, checks: [], file: true },
    { k: "drill", name: "Standbohrmaschine Metabo", description: "Werkbank, 16 mm", back: 620, cost: 640, sup: "Metabo", serial: "MB-SB16-5560", uvv: 12, warrantyDays: null, checks: [[210, "passed", ""]], file: true },
    { k: "oldbal", name: "Radwuchtmaschine alt", description: "Ersetzt durch Hofmann, ausgemustert", back: 2400, cost: 1900, sup: "Hunter", serial: "HU-OLD-2210", uvv: 12, warrantyDays: null, checks: [[1100, "passed", ""]], retired: true, file: false },
  ];
  let eqFiles = 0;
  let eqChecks = 0;
  for (const e of EQ) {
    const id = ctx.id(`ws:equipment:${e.k}`);
    await must(
      admin.from("workshop_equipment").insert({
        id, company_id: companyId, name: e.name, description: e.description, purchased_on: D(-e.back), purchase_cost: e.cost, supplier: e.sup,
        serial_number: e.serial, warranty_until: e.warrantyDays == null ? null : D(e.warrantyDays), uvv_interval_months: e.uvv, status: e.retired ? "retired" : "active",
        created_at: ctx.past(ctx.T(-Math.min(e.back, 372), "08:30")),
      }).select("id"),
      `equipment ${e.k}`,
    );
    if (e.checks.length) {
      await insertRows(admin, "workshop_equipment_checks", e.checks.map(([back, result, note], k) => ({
        id: ctx.id(`ws:check:${e.k}:${k}`), company_id: companyId, equipment_id: id, checked_on: D(-back), result, note,
        recorded_by: stefanId, created_at: ctx.past(ctx.T(-back, "14:00")), voids_id: null,
      })), "equipment checks");
      eqChecks += e.checks.length;
    }
    if (e.file) {
      const spec: ReceiptSpec = {
        supplier: `${e.sup} Vertrieb`, supplierAddress: "Gewerbering 5 · 10365 Berlin", number: `AR-${D(-e.back).slice(2, 4)}-${String(100 + e.back % 900)}`, date: D(-e.back),
        lines: [{ title: e.name, qty: 1, net: e.cost }], payDays: 14,
      };
      const path = `${companyId}/workshop/equipment/${id}/rechnung.jpg`;
      await upload(path, await receiptJpeg(spec));
      await must(admin.from("workshop_equipment_files").insert({
        id: ctx.id(`ws:eqfile:${e.k}`), company_id: companyId, equipment_id: id, file_path: path, file_name: `Rechnung ${e.name}.jpg`,
        recorded_by: stefanId, created_at: ctx.past(ctx.T(-Math.min(e.back, 372), "09:00")),
      }).select("id"), `equipment file ${e.k}`);
      eqFiles += 1;
    }
  }

  // ── 7. Регламент обслуживания и точки отсчёта ──
  interface PlanDef { make: string; model: string; title: string; icon: string; km: number; months: number | null }
  const PLAN: PlanDef[] = [
    ...[["Mercedes-Benz", "Sprinter"], ["Volkswagen", "Crafter"]].flatMap(([mk, md]) => [
      { make: mk, model: md, title: "Ölwechsel und Inspektion", icon: "oil", km: 30000, months: 12 },
      { make: mk, model: md, title: "Luftfilter", icon: "filter", km: 60000, months: null },
      { make: mk, model: md, title: "Bremsflüssigkeit", icon: "brake", km: 60000, months: 24 },
      { make: mk, model: md, title: "Keilrippenriemen", icon: "belt", km: 150000, months: null },
    ]),
    ...[["Ford", "Transit"], ["Fiat", "Ducato"], ["Renault", "Master"], ["Opel", "Movano"], ["Peugeot", "Boxer"], ["Citroën", "Jumper"]].flatMap(([mk, md]) => [
      { make: mk, model: md, title: "Ölwechsel und Inspektion", icon: "oil", km: 30000, months: 12 },
      { make: mk, model: md, title: "Bremsflüssigkeit", icon: "brake", km: 60000, months: 24 },
    ]),
    { make: "Mercedes-Benz", model: "eSprinter", title: "Inspektion und Hochvolt-Check", icon: "wrench", km: 40000, months: 12 },
    { make: "Mercedes-Benz", model: "eSprinter", title: "Kühlmittel Batteriekreis", icon: "coolant", km: 90000, months: 48 },
  ];
  const planRows = PLAN.map((p, i) => ({
    id: ctx.id(`ws:plan:${i}`), company_id: companyId, make: p.make, model: p.model, make_key: planKey(p.make), model_key: planKey(p.model),
    title: p.title, title_key: planKey(p.title), icon: p.icon, year_from: null, year_to: null, interval_km: p.km, interval_months: p.months,
    archived_at: null, created_at: ctx.T(-370, "08:00"), updated_at: ctx.T(-370, "08:00"),
  }));
  await insertRows(admin, "service_plan_items", planRows, "service plan");
  // Точка отсчёта: «Ölwechsel/Inspektion» — по осмотру из ремонтов; остальное — по состояниям: зелёное, жёлтое, красное, без точки.
  const inspectionOf = new Map<string, { idx: number; back: number }>();
  ALL.forEach((r, idx) => {
    if (r.cause === "maintenance" && /Inspektion/.test(r.desc) && (r.status ?? "done") === "done" && (inspectionOf.get(r.plate)?.back ?? 9999) > r.b) inspectionOf.set(r.plate, { idx, back: r.b });
  });
  const pointRows: Record<string, unknown>[] = [];
  const pointState = { green: 0, yellow: 0, red: 0, none: 0, skipped: 0 };
  for (const v of ctx.fleet) {
    PLAN.forEach((p, i) => {
      if (planKey(p.make) !== planKey(v.make) || planKey(p.model) !== planKey(v.model)) return;
      const cur = v.current_odometer ?? 0;
      let lastKm: number | null;
      let lastOn: string | null;
      let setBy: string | null = null;
      let skipped: string | null = null;
      const insp = inspectionOf.get(v.plate_number);
      const h = (v.plate_number.charCodeAt(v.plate_number.length - 1) + i * 5) % 9;
      if (/Inspektion|Ölwechsel/.test(p.title) && insp) {
        lastKm = odoAt(v, insp.back);
        lastOn = D(-insp.back);
        setBy = ctx.id(`ws:repair:${insp.idx}`);
      } else if (h === 0) {
        pointState.none += 1; // без точки отсчёта
        return;
      } else if (h === 1) {
        lastKm = null;
        lastOn = null;
        skipped = "Nicht relevant für dieses Fahrzeug";
        pointState.skipped += 1;
      } else {
        // km seit Wartung: grün (Rest ≥ 40 %), gelb (Rest ~ 1 200 km), rot (überfällig)
        const rest = h <= 5 ? Math.round(p.km * (0.4 + (h % 3) * 0.15)) : h === 6 ? 1200 : h === 7 ? 600 : -(300 + i * 40);
        lastKm = Math.max(0, cur - (p.km - rest));
        lastOn = D(-Math.min(700, Math.round((p.km - rest) / 62)));
      }
      pointRows.push({
        company_id: companyId, vehicle_id: v.id, item_id: planRows[i].id, last_done_odometer: lastKm, last_done_on: lastOn, set_by_repair_id: setBy,
        skipped_at: skipped ? ctx.past(ctx.T(-30, "10:00")) : null, skip_reason: skipped ?? "",
        created_at: ctx.T(-60, "10:00"), updated_at: ctx.T(-60, "10:00"),
      });
    });
  }
  if (pointRows.length) await insertRows(admin, "vehicle_service_points", pointRows, "service points");

  // ── Сводка ──
  const { data: mv } = await readAll<Record<string, unknown>>((a, b) =>
    admin.from("workshop_movements").select("item_id, kind, quantity, repair_part_id, is_adjustment, reverses_id, id").eq("company_id", companyId).order("id").range(a, b),
  );
  const { data: itemsNow } = await admin.from("workshop_items").select("id, part_number, min_quantity").eq("company_id", companyId).is("archived_at", null);
  const bal = new Map<string, number>();
  for (const m of mv ?? []) bal.set(m.item_id as string, (bal.get(m.item_id as string) ?? 0) + (m.kind === "in" ? 1 : -1) * Number(m.quantity));
  const statuses: Record<string, number> = { ...Object.fromEntries(Object.entries(stagesCount).map(([k, n]) => [`repair:${k}`, n])) };
  for (const it of itemsNow ?? []) {
    const b = Math.round((bal.get(it.id as string) ?? 0) * 100) / 100;
    if (b < Number(it.min_quantity)) statuses["stock:below_minimum"] = (statuses["stock:below_minimum"] ?? 0) + 1;
    if (b <= 0) statuses["stock:zero"] = (statuses["stock:zero"] ?? 0) + 1;
  }
  const reversed = new Set((mv ?? []).filter((m) => m.reverses_id).map((m) => m.reverses_id as string));
  statuses["purchases"] = (mv ?? []).filter((m) => m.kind === "in" && !m.repair_part_id && !m.is_adjustment && !reversed.has(m.id as string)).length;
  statuses["purchases:ai_invoice"] = invoiceMeta.length;
  statuses["equipment"] = EQ.length;
  statuses["service_points"] = pointRows.length;
  void pointState;
  return {
    rows: {
      workshop_items: (itemsNow ?? []).length, workshop_movements: (mv ?? []).length, repairs: repairRows.length, repair_parts: partRows.length,
      repair_stage_events: eventRows.length, workshop_invoice_files: invoiceMeta.length, workshop_equipment: EQ.length,
      workshop_equipment_checks: eqChecks, workshop_equipment_files: eqFiles, service_plan_items: planRows.length, vehicle_service_points: pointRows.length,
    },
    statuses,
    notes: [...notes, `счета ИИ: ${invoiceMeta.map((m) => `${m.number} (${m.lines} поз.)`).join(", ")}`],
  };
}
