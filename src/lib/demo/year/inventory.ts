// src/lib/demo/year/inventory.ts — часть «год работы»: «Инвентарь» (реестр, журнал, Inventur).
//
// Заказ владельца 10.11: у вещи должны быть фото, чек, история, выдачи — «заполнить до максимума».
// Основа кладёт 13 голых вещей без файлов и журнала; здесь они дополняются (фото, Beleg, поставщик,
// гарантия) и к ним добавляются ещё ~40: IT, сканеры у водителей, инструмент, безопасность, кухня,
// расходники (часть ниже минимума, одна на нуле), 2 списанные, одна пропавшая сейчас.
//
// КАК ПИШЕМ. Состояние вещи, приход/расход, перемещение, пропажа, списание и весь пересчёт — только
// функциями базы (224): прямая правка этих колонок запрещена стражем, а флаг транзакции снаружи не
// поставить. Поэтому история идёт теми же функциями под живыми сотрудниками (Stefan Richter — мастер
// с правом «Инвентаря», Thomas Brandt — владелец): честный автор в журнале, правила базы те же, что
// у человека (см. inventory-session.ts). Деловые даты (`occurred_on`) — в прошлом, по дням года.
//
// ЧЕГО СДЕЛАТЬ НЕЛЬЗЯ (пределы базы, не часть):
//   * Событие «Добавлена» (`created`) пишет триггер датой СЕГОДНЯ, а журнал сортирует по деловой
//     дате — «Добавлена» у каждой вещи стоит сверху с сегодняшним числом. Журнал append-only.
//   * Закрытие пересчёта ставит `closed_at`/`signed_at` = now(): закрытый «три месяца назад»
//     пересчёт имеет снимок (`snapshot_on`), старт и отметки в прошлом, но закрыт «сегодня».
//   * Выдачи сотруднику в модуле нет (ни таблицы, ни события): выдача сканера — перемещение в
//     общее место «Bei Fahrern» с уточнением «Elif Şahin» и запись в заметке события.
//
// ПОВТОР. Журнал и пересчёты только дописываются, вещи с историей не удалить (страж 223): часть
// рассчитана на свежую фирму. Если вещи этой части уже лежат — повторный запуск ничего не делает
// и честно об этом говорит (дублей нет).
//
// Файлы: фото — `stock/inv-*.jpg` (ctx.asset); нет файла — вещь остаётся без фото (ключи, которые
// владелец досылает, перечислены в PHOTO_WANTED). Beleg рисуется кодом (inventory-receipt.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { sealFilePaths, sealPayload, type SealCount, type SealEntry, type SealLine, type SealSignature } from "@/lib/inventory/seal";
import { readAll } from "@/lib/supabase/paged";
import { createHash } from "node:crypto";
import { insertRows, must, type YearCtx, type YearPartSummary } from "./context";
import { receiptJpeg, type ReceiptSpec } from "./inventory-receipt";
import { rpcAs, userClient } from "./inventory-session";
import { uploadSignatures } from "../signatures";

const SUPPLIERS = {
  hw: { name: "Hardware-Zentrale Berlin GmbH", addr: "Warschauer Straße 58 · 10243 Berlin", pre: "HZ" },
  log: { name: "Logistik-Technik Nord GmbH", addr: "Hafenstraße 14 · 24103 Kiel", pre: "LT" },
  sec: { name: "Arbeitsschutz Lindner GmbH", addr: "Industriering 9 · 14482 Potsdam", pre: "AL" },
  off: { name: "Bürobedarf Wagner KG", addr: "Karl-Marx-Allee 120 · 10243 Berlin", pre: "BW" },
  kit: { name: "Kaffee & Technik Berlin", addr: "Prenzlauer Allee 31 · 10405 Berlin", pre: "KT" },
  tool: { name: "Werkzeug-Kontor Berlin", addr: "Köpenicker Straße 77 · 10179 Berlin", pre: "WK" },
  kfz: { name: "Kfz-Bedarf Süd", addr: "Rudower Chaussee 12 · 12489 Berlin", pre: "KS" },
  mob: { name: "Büromöbel Spree GmbH", addr: "Oberbaumstraße 3 · 10997 Berlin", pre: "BM" },
} as const;
type Sup = keyof typeof SUPPLIERS;

/** Ключи фото, которых в наборе пока нет: владелец досылает — вещи подхватят их сами. */
export const PHOTO_WANTED = ["stock/inv-tablet.jpg", "stock/inv-phone.jpg", "stock/inv-extinguisher.jpg", "stock/inv-handtruck.jpg", "stock/inv-desk.jpg", "stock/inv-meeting-table.jpg", "stock/inv-safe.jpg", "stock/inv-rollcontainer.jpg"];

interface Spec {
  k: string;
  kind: "piece" | "stock";
  name: string;
  cat: string;
  place: string;
  detail?: string;
  mfr?: string;
  model?: string;
  sn?: string;
  cond?: "good" | "worn" | "defect";
  unit?: string;
  /** Целевой остаток вещи по количеству в конце года. */
  qty?: number;
  min?: number;
  /** Сколько дней назад куплена (первая покупка у расходника). */
  back: number;
  cost: number;
  sup: Sup;
  /** Штук в счёте (один счёт на группу одинаковых вещей). */
  grp?: number;
  inv?: string;
  /** Гарантия, лет от покупки. */
  warrYears?: number;
  photo?: string;
  own?: string;
  note?: string;
  label?: boolean;
  /** Строка основы: имя точное, вещь не создаётся, а дополняется. */
  base?: boolean;
}

const SPECS: Spec[] = [
  // ── Основа (13): дополняем фото, чеком, поставщиком ──
  { k: "b-laptop", base: true, kind: "piece", name: "Laptop Lenovo ThinkPad E14", cat: "it", place: "Büro", back: 410, cost: 749, sup: "hw", warrYears: 3, photo: "stock/inv-laptop.jpg", mfr: "Lenovo", model: "ThinkPad E14 Gen 4", sn: "PF4KX2L9" },
  { k: "b-monitor", base: true, kind: "piece", name: "Monitor Dell P2422H", cat: "it", place: "Büro", back: 520, cost: 189, sup: "hw", warrYears: 3, photo: "stock/inv-monitor.jpg", sn: "CN0T7K4A" },
  { k: "b-printer", base: true, kind: "piece", name: "Drucker Brother MFC-L2750DW", cat: "office", place: "Büro", back: 300, cost: 279, sup: "off", warrYears: 3, photo: "stock/inv-printer.jpg", sn: "U64157K8N" },
  { k: "b-beamer", base: true, kind: "piece", name: "Beamer Epson EB-W51", cat: "it", place: "Besprechungsraum", back: 700, cost: 519, sup: "hw", warrYears: 2, photo: "stock/inv-projector.jpg", sn: "X4DK8203116", cond: "worn" },
  { k: "b-coffee", base: true, kind: "piece", name: "Kaffeemaschine Jura E8", cat: "kitchen", place: "Küche", back: 330, cost: 899, sup: "kit", warrYears: 2, photo: "stock/inv-coffee.jpg", sn: "J8E-2204-0917" },
  { k: "b-aid", base: true, kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", cat: "safety", place: "Küche", back: 200, cost: 39.9, sup: "sec", grp: 4, inv: "AL-24-1186", photo: "stock/inv-firstaid.jpg", note: "Inhalt jährlich prüfen (Verfallsdaten)." },
  { k: "b-paper", base: true, kind: "stock", name: "Kopierpapier A4", cat: "consumables", place: "Abstellraum", back: 380, cost: 4.9, sup: "off", qty: 24, min: 10, unit: "ream", photo: "stock/inv-paper.jpg" },
  { k: "b-vests", base: true, kind: "stock", name: "Warnwesten", cat: "safety", place: "Abstellraum", back: 360, cost: 2.4, sup: "sec", qty: 30, min: 10, unit: "pcs", photo: "stock/inv-vest.jpg" },
  { k: "b-jack", base: true, kind: "piece", name: "Hubwagen Jungheinrich AM 22", cat: "tools", place: "Halle", back: 800, cost: 389, sup: "log", warrYears: 2, photo: "stock/inv-pallet-jack.jpg", mfr: "Jungheinrich", model: "AM 22", sn: "J-AM22-776410", cond: "worn" },
  { k: "b-tape", base: true, kind: "stock", name: "Klebeband braun 50 mm", cat: "consumables", place: "Halle", back: 340, cost: 1.6, sup: "off", qty: 40, min: 12, unit: "roll", photo: "stock/inv-tape.jpg" },
  { k: "b-compressor", base: true, kind: "piece", name: "Kompressor Einhell TE-AC 270/50", cat: "tools", place: "Garage", back: 540, cost: 229, sup: "tool", warrYears: 2, photo: "stock/inv-compressor.jpg", sn: "TE270-5120331", cond: "worn" },
  { k: "b-adblue", base: true, kind: "stock", name: "AdBlue Kanister 10 l", cat: "consumables", place: "Garage", back: 350, cost: 12.9, sup: "kfz", qty: 8, min: 4, unit: "pcs", photo: "stock/inv-canister.jpg" },
  { k: "b-rollcont", base: true, kind: "piece", name: "Rollcontainer RC 1200", cat: "tools", place: "Lager", back: 260, cost: 145, sup: "log", photo: "stock/inv-rollcontainer.jpg" },
  // ── Новые штучные ──
  { k: "laptop-2", kind: "piece", name: "Laptop Lenovo ThinkPad E14 (Disposition)", cat: "it", place: "Büro", back: 395, cost: 749, sup: "hw", warrYears: 3, photo: "stock/inv-laptop.jpg", mfr: "Lenovo", model: "ThinkPad E14 Gen 4", sn: "PF4KX3M2", inv: "HZ-25-2204" },
  { k: "laptop-3", kind: "piece", name: "Laptop Lenovo ThinkPad E14 (Buchhaltung)", cat: "it", place: "Büro", back: 250, cost: 779, sup: "hw", warrYears: 3, photo: "stock/inv-laptop.jpg", mfr: "Lenovo", model: "ThinkPad E14 Gen 5", sn: "PF4MA6H1" },
  { k: "laptop-old", kind: "piece", name: "Laptop Lenovo ThinkPad L490 (alt)", cat: "it", place: "Archiv", back: 1100, cost: 899, sup: "hw", photo: "stock/inv-laptop.jpg", mfr: "Lenovo", model: "ThinkPad L490", sn: "PC1HZ4T8", cond: "worn" },
  { k: "mon-2", kind: "piece", name: "Monitor Dell P2422H", cat: "it", place: "Büro", detail: "Disposition, Platz 1", back: 440, cost: 189, sup: "hw", grp: 2, warrYears: 3, photo: "stock/inv-monitor.jpg", mfr: "Dell", model: "P2422H", sn: "CN0T7K5C" },
  { k: "mon-3", kind: "piece", name: "Monitor Dell P2422H", cat: "it", place: "Büro", detail: "Disposition, Platz 2", back: 440, cost: 189, sup: "hw", grp: 2, warrYears: 3, photo: "stock/inv-monitor.jpg", mfr: "Dell", model: "P2422H", sn: "CN0T7K5D" },
  { k: "mon-4", kind: "piece", name: "Monitor Dell P2422H", cat: "it", place: "Büro", detail: "Buchhaltung", back: 270, cost: 179, sup: "hw", warrYears: 3, photo: "stock/inv-monitor.jpg", mfr: "Dell", model: "P2422H", sn: "CN0T7M91" },
  { k: "printer-2", kind: "piece", name: "Laserdrucker Brother HL-L2350DW", cat: "office", place: "Fahrerraum", back: 210, cost: 119, sup: "off", photo: "stock/inv-printer.jpg", mfr: "Brother", model: "HL-L2350DW", sn: "U64821L9N", label: false },
  { k: "printer-old", kind: "piece", name: "Drucker HP LaserJet Pro M404n (alt)", cat: "office", place: "Archiv", back: 1000, cost: 289, sup: "off", photo: "stock/inv-printer.jpg", mfr: "HP", model: "LaserJet Pro M404n", sn: "PHBGN04417", cond: "defect" },
  { k: "scan-1", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000118", own: "SC-01" },
  { k: "scan-2", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000119", own: "SC-02" },
  { k: "scan-3", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000120", own: "SC-03" },
  { k: "scan-4", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000121", own: "SC-04", cond: "defect", note: "Display gesprungen, Reservegerät — Reparatur beim Hersteller angefragt." },
  { k: "scan-5", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000122", own: "SC-05" },
  { k: "scan-6", kind: "piece", name: "Handscanner Zebra TC21", cat: "it", place: "Fahrerraum", back: 300, cost: 549, sup: "log", grp: 6, inv: "LT-25-0933", warrYears: 3, photo: "stock/inv-scanner.jpg", mfr: "Zebra", model: "TC21", sn: "21234523000123", own: "SC-06" },
  { k: "jack-2", kind: "piece", name: "Hubwagen Jungheinrich AM 22", cat: "tools", place: "Lagerhalle", back: 380, cost: 399, sup: "log", warrYears: 2, photo: "stock/inv-pallet-jack.jpg", mfr: "Jungheinrich", model: "AM 22", sn: "J-AM22-801975" },
  { k: "coffee-2", kind: "piece", name: "Kaffeemaschine Jura E6", cat: "kitchen", place: "Besprechungsraum", back: 250, cost: 649, sup: "kit", warrYears: 2, photo: "stock/inv-coffee.jpg", mfr: "Jura", model: "E6", sn: "J6E-2301-4410" },
  { k: "aid-2", kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", cat: "safety", place: "Lagerhalle", back: 200, cost: 39.9, sup: "sec", grp: 4, inv: "AL-24-1186", photo: "stock/inv-firstaid.jpg" },
  { k: "aid-3", kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", cat: "safety", place: "Fahrerraum", back: 200, cost: 39.9, sup: "sec", grp: 4, inv: "AL-24-1186", photo: "stock/inv-firstaid.jpg" },
  { k: "aid-4", kind: "piece", name: "Erste-Hilfe-Koffer DIN 13157", cat: "safety", place: "Werkstatt", back: 200, cost: 39.9, sup: "sec", grp: 4, inv: "AL-24-1186", photo: "stock/inv-firstaid.jpg" },
  { k: "tablet", kind: "piece", name: "Tablet Apple iPad (10. Generation)", cat: "it", place: "Büro", detail: "Disposition", back: 120, cost: 489, sup: "hw", warrYears: 2, photo: "stock/inv-tablet.jpg", mfr: "Apple", model: "iPad 10. Generation", sn: "DMQJ4L2X7Q", label: false },
  { k: "phone", kind: "piece", name: "Diensthandy Apple iPhone 14", cat: "it", place: "Fahrerraum", detail: "Notfall-Handy", back: 150, cost: 589, sup: "hw", warrYears: 2, photo: "stock/inv-phone.jpg", mfr: "Apple", model: "iPhone 14", sn: "F17K3QN9XA", label: false },
  { k: "ext-1", kind: "piece", name: "Feuerlöscher ABC 6 kg", cat: "safety", place: "Lagerhalle", detail: "am Tor 2", back: 640, cost: 58, sup: "sec", photo: "stock/inv-extinguisher.jpg", mfr: "Gloria", model: "PD 6 GA", sn: "GL-6-4471820", note: "Prüfplakette bis 03/2027." },
  { k: "ext-2", kind: "piece", name: "Feuerlöscher ABC 6 kg", cat: "safety", place: "Werkstatt", back: 640, cost: 58, sup: "sec", photo: "stock/inv-extinguisher.jpg", mfr: "Gloria", model: "PD 6 GA", sn: "GL-6-4471821", note: "Prüfplakette bis 03/2027." },
  { k: "handtruck", kind: "piece", name: "Sackkarre Stahl 200 kg", cat: "tools", place: "Lagerhalle", back: 400, cost: 69, sup: "tool", photo: "stock/inv-handtruck.jpg" },
  { k: "desk", kind: "piece", name: "Schreibtisch höhenverstellbar 160 cm", cat: "furniture", place: "Büro", detail: "Disposition", back: 520, cost: 349, sup: "mob", photo: "stock/inv-desk.jpg" },
  { k: "meeting-table", kind: "piece", name: "Besprechungstisch 240 cm", cat: "furniture", place: "Besprechungsraum", back: 700, cost: 899, sup: "mob", photo: "stock/inv-meeting-table.jpg" },
  { k: "safe", kind: "piece", name: "Schlüsseltresor mit Zahlenschloss", cat: "other", place: "Archiv", detail: "Wand am Hintereingang", back: 600, cost: 49, sup: "sec", photo: "stock/inv-safe.jpg", mfr: "ABUS", model: "KeyGarage 787", note: "Zahlencode kennen Geschäftsführung und Disposition." },
  // ── Новые по количеству ──
  { k: "toner", kind: "stock", name: "Toner Brother TN-2410", cat: "office", place: "Büro", back: 330, cost: 54.9, sup: "off", qty: 1, min: 2, unit: "pcs" },
  { k: "gloves", kind: "stock", name: "Einweghandschuhe Nitril L", photo: "stock/inv-gloves-nitrile.jpg", cat: "consumables", place: "Lagerhalle", back: 320, cost: 7.9, sup: "sec", qty: 2, min: 5, unit: "box" },
  { k: "straps", kind: "stock", name: "Spanngurte 4 m", photo: "stock/inv-straps.jpg", cat: "tools", place: "Lagerhalle", back: 310, cost: 3.9, sup: "log", qty: 36, min: 20, unit: "pcs" },
  { k: "stretch", kind: "stock", name: "Stretchfolie 500 mm", cat: "consumables", place: "Lagerhalle", back: 300, cost: 6.4, sup: "log", qty: 0, min: 6, unit: "roll" },
  { k: "beans", kind: "stock", name: "Kaffeebohnen 1 kg", photo: "stock/inv-coffee-beans.jpg", cat: "kitchen", place: "Küche", back: 340, cost: 13.5, sup: "kit", qty: 3, min: 4, unit: "kg" },
  { k: "ties", kind: "stock", name: "Kabelbinder 300 mm", cat: "consumables", place: "Werkstatt", back: 290, cost: 4.2, sup: "tool", qty: 14, min: 5, unit: "pack" },
  { k: "cleaner", kind: "stock", name: "Handreiniger Paste 3 l", cat: "consumables", place: "Werkstatt", back: 280, cost: 14.5, sup: "kfz", qty: 5, min: 2, unit: "pcs" },
  { k: "bags", kind: "stock", name: "Müllsäcke 120 l", cat: "consumables", place: "Abstellraum", back: 330, cost: 5.8, sup: "off", qty: 9, min: 4, unit: "roll" },
  { k: "shoes", kind: "stock", name: "Sicherheitsschuhe S3", photo: "stock/inv-safety-shoes.jpg", cat: "workwear", place: "Abstellraum", back: 270, cost: 49, sup: "sec", qty: 4, min: 2, unit: "pair" },
  { k: "gloves-w", kind: "stock", name: "Arbeitshandschuhe Montage", photo: "stock/inv-gloves-work.jpg", cat: "workwear", place: "Lagerhalle", back: 260, cost: 3.2, sup: "sec", qty: 22, min: 10, unit: "pair" },
];

const OUT_NOTES: Record<string, string[]> = {
  "b-paper": ["Büro Disposition", "Buchhaltung Monatsabschluss", "Drucker Fahrerraum"],
  "b-vests": ["an neue Fahrer ausgegeben", "Ersatz für verschmutzte Westen", "Stagiaire Einarbeitung"],
  "b-tape": ["Halle Packplatz", "Retourenpaletten"],
  "b-adblue": ["Betankung Fuhrpark", "Werkstatt B-DT 2004"],
  toner: ["Drucker Büro getauscht"],
  gloves: ["Werkstatt", "Halle Sortierung"],
  straps: ["Tour T3 Ladungssicherung", "Ersatz gerissene Gurte"],
  stretch: ["Paletten gewickelt", "Retourenpalette"],
  beans: ["Küche Verbrauch"],
  ties: ["Werkstatt"],
  cleaner: ["Werkstatt"],
  bags: ["Büro / Küche"],
  shoes: ["neuer Fahrer ausgestattet"],
  "gloves-w": ["neue Fahrer", "Halle"],
};

const pad = (n: number, w = 4) => String(n).padStart(w, "0");

interface Built {
  id: string;
  spec: Spec;
  inv: string;
  receiptDate: string;
}

export async function seedYearInventory(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId, ownerUserId } = ctx;
  const rand = ctx.rand("inventory");
  const stefanId = ctx.userByName.get("Stefan Richter") ?? ownerUserId;
  const owner = await userClient(ctx, ownerUserId);
  const stefan = stefanId === ownerUserId ? owner : await userClient(ctx, stefanId);
  // Halle (Potsdam) и Lager (Cottbus): в этих локациях showcase-пользователь не участник, функции базы
  // правку откажут — вещи основы там только дополняем служебным ключом, без журнала.
  const OUTSIDE_HQ = new Set<string>();
  const NO_RIGHTS = new Set(["Halle", "Lager"]);
  const byWho = (who: "s" | "o") => (who === "o" ? owner : stefan);
  const D = ctx.D;
  const actorOf = (k: string): "s" | "o" => (OUTSIDE_HQ.has(SPECS.find((x) => x.k === k)?.place ?? "") ? "o" : "s");

  // ── Уже засеяно? ──
  const firstId = ctx.id("inv:item:laptop-2");
  const { data: seen } = await admin.from("inventory_items").select("id").eq("id", firstId).maybeSingle();
  if (seen) {
    return { rows: {}, notes: ["вещи этой части уже есть: журнал и пересчёты только дописываются, повторный запуск пропущен"] };
  }

  // ── Места ──
  const { data: allPlaces } = await admin.from("inventory_places").select("id, kind, name, parent_place_id, location_org_id").eq("organization_id", companyId);
  const places = new Map<string, string>();
  for (const p of allPlaces ?? []) if (p.kind !== "location" && p.name) places.set(p.name as string, p.id as string);
  const locPlace = new Map<string, string>(); // location_org_id → place
  for (const p of allPlaces ?? []) if (p.kind === "location") locPlace.set(p.location_org_id as string, p.id as string);
  const { data: kids } = await admin.from("organizations").select("id, name").eq("parent_id", companyId);
  const addRoom = async (name: string, locationOrg: string | undefined) => {
    if (places.has(name) || !locationOrg) return;
    const parent = locPlace.get(locationOrg);
    if (!parent) return;
    const row = await must(
      admin.from("inventory_places").insert({ organization_id: companyId, kind: "room", parent_place_id: parent, name, created_by: stefanId }).select("id").single(),
      `place ${name}`,
    );
    places.set(name, (row as { id: string }).id);
  };
  await addRoom("Fahrerraum", companyId);
  await addRoom("Archiv", companyId);
  await addRoom("Werkstatt", companyId);
  await addRoom("Lagerhalle", companyId);
  if (!places.has("Bei Fahrern")) {
    const row = await must(
      admin.from("inventory_places").insert({ organization_id: companyId, kind: "shared", name: "Bei Fahrern", note: "Ausgegebene Geräte: Name des Fahrers steht im Zusatz.", created_by: stefanId }).select("id").single(),
      "place Bei Fahrern",
    );
    places.set("Bei Fahrern", (row as { id: string }).id);
  }
  const P = (name: string) => {
    const id = places.get(name);
    if (!id) throw new Error(`demo inventory: нет места «${name}»`);
    return id;
  };

  // ── Файлы: фото и Beleg → бакет documents ──
  const bucket = admin.storage.from("documents");
  const upload = async (path: string, buf: Buffer, contentType: string) => {
    const { error } = await bucket.upload(path, buf, { contentType, upsert: true });
    if (error) throw new Error(`demo inventory: загрузка ${path}: ${error.message}`);
  };
  const photoCache = new Map<string, Buffer | null>();
  const photoOf = async (key: string) => {
    if (!photoCache.has(key)) photoCache.set(key, await ctx.asset(key));
    return photoCache.get(key) ?? null;
  };

  // ── Базовые вещи: найти по имени ──
  const { data: baseRows } = await readAll<Record<string, unknown>>((a, b) =>
    admin.from("inventory_items").select("id, name, serial_number, inventory_number").eq("company_id", companyId).order("id").range(a, b),
  );
  const baseByName = new Map((baseRows ?? []).map((r) => [r.name as string, r]));

  // ── Номера счетов ──
  const invNo = new Map<string, string>();
  let invSeq = 0;
  const invoiceFor = (s: Spec): string => {
    if (s.inv) return s.inv;
    const sup = SUPPLIERS[s.sup];
    const key = `${s.k}`;
    if (!invNo.has(key)) {
      invSeq += 1;
      const yy = String(Number(D(-s.back).slice(2, 4)));
      invNo.set(key, `${sup.pre}-${yy}-${pad(1000 + invSeq * 37 + Math.floor(rand() * 30))}`);
    }
    return invNo.get(key) as string;
  };

  // ── Создать/дополнить вещи ──
  const built: Built[] = [];
  const itemIdOf = new Map<string, string>();
  const fileFolder = (id: string) => `${companyId}/inventory/${id}`;
  let receipts = 0;
  let photos = 0;
  for (const s of SPECS) {
    const base = s.base ? baseByName.get(s.name) : null;
    if (s.base && !base) continue; // база пересобрана без этой вещи — не выдумываем
    const id = base ? (base.id as string) : ctx.id(`inv:item:${s.k}`);
    itemIdOf.set(s.k, id);
    const sup = SUPPLIERS[s.sup];
    const inv = invoiceFor(s);
    const buyDate = D(-s.back);
    // Расходник: чек последней покупки (за месяц-два до сегодня), цена с дрейфом.
    const receiptBack = s.kind === "stock" ? 25 + Math.floor(rand() * 40) : s.back;
    const receiptDate = D(-receiptBack);
    const qtyOnInvoice = s.kind === "stock" ? Math.max(6, Math.round((s.min ?? 4) * 2.5)) : (s.grp ?? 1);
    const rec: ReceiptSpec = {
      supplier: sup.name,
      supplierAddress: sup.addr,
      number: s.kind === "stock" ? `${sup.pre}-${receiptDate.slice(2, 4)}-${pad(2000 + Math.floor(rand() * 7000))}` : inv,
      date: receiptDate,
      lines: [{ title: s.model && s.mfr ? `${s.mfr} ${s.model}` : s.name, qty: qtyOnInvoice, unit: s.kind === "stock" ? undefined : "Stk.", net: s.cost }],
      payDays: s.kind === "piece" && s.cost > 150 ? 14 : null,
      kind: s.kind === "piece" && s.cost < 100 ? "Kassenbon" : "Rechnung",
    };
    const folder = fileFolder(id);
    const receiptPath = `${folder}/beleg-${rec.number.toLowerCase()}.jpg`;
    await upload(receiptPath, await receiptJpeg(rec), "image/jpeg");
    receipts += 1;
    let photoPath: string | null = null;
    if (s.photo) {
      const buf = await photoOf(s.photo);
      if (buf) {
        photoPath = `${folder}/foto-${s.k}.jpg`;
        await upload(photoPath, buf, "image/jpeg");
        photos += 1;
      }
    }
    const invoiceNumber = rec.number;
    const labelled = s.label !== false;
    const warranty = s.warrYears ? D(-s.back + Math.round(s.warrYears * 365)) : null;

    if (base) {
      // Дополняем описательные колонки под Stefan — в журнале честное «Изменено», автор — человек.
      const patch: Record<string, unknown> = {
        supplier: sup.name,
        invoice_number: invoiceNumber,
        receipt_path: receiptPath,
        unit_cost_net: s.cost,
        purchased_on: s.kind === "stock" ? null : buyDate,
        ...(photoPath ? { photo_path: photoPath } : {}),
        ...(s.mfr ? { manufacturer: s.mfr } : {}),
        ...(s.model ? { model: s.model } : {}),
        ...(s.sn && !base.serial_number ? { serial_number: s.sn } : {}),
        ...(warranty ? { warranty_until: warranty } : {}),
        ...(s.cond ? { condition: s.cond } : {}),
        ...(s.note ? { note: s.note } : {}),
        ...(labelled ? { label_applied_at: ctx.T(-Math.max(1, s.back - 14), "10:00") } : {}),
      };
      if (s.kind === "stock") delete patch.purchased_on;
      if (s.k === "b-coffee") delete patch.serial_number;
      await must((NO_RIGHTS.has(s.place) ? admin : stefan).from("inventory_items").update(patch).eq("id", id).select("id").single(), `inventory base ${s.k}`);
    } else {
      const row: Record<string, unknown> = {
        id,
        organization_id: companyId,
        kind: s.kind,
        inventory_number: s.own ?? "",
        name: s.name,
        category: s.cat,
        manufacturer: s.mfr ?? null,
        model: s.model ?? null,
        serial_number: s.sn ?? null,
        place_id: P(s.place),
        place_detail: s.detail ?? null,
        condition: s.cond ?? "good",
        unit: s.kind === "piece" ? "pcs" : (s.unit ?? "pcs"),
        quantity: s.kind === "piece" ? 1 : 0,
        min_quantity: s.kind === "stock" ? (s.min ?? null) : null,
        purchased_on: s.kind === "piece" ? buyDate : null,
        unit_cost_net: s.cost,
        supplier: sup.name,
        invoice_number: invoiceNumber,
        warranty_until: warranty,
        note: s.note ?? null,
        photo_path: photoPath,
        receipt_path: receiptPath,
        label_applied_at: labelled ? ctx.T(-Math.max(1, s.back - 14), "10:00") : null,
        created_by: stefanId,
        created_at: ctx.T(-s.back, "09:00"),
      };
      await must(admin.from("inventory_items").insert(row).select("id").single(), `inventory item ${s.k}`);
    }
    built.push({ id, spec: s, inv: invoiceNumber, receiptDate });
  }
  const itemRow = (k: string) => {
    const id = itemIdOf.get(k);
    if (!id) throw new Error(`demo inventory: вещи «${k}» нет`);
    return id;
  };
  const has = (k: string) => itemIdOf.has(k);

  // ── История: список действий по датам, исполняется от старого к новому ──
  interface Act {
    back: number;
    order: number;
    run: () => Promise<void>;
  }
  const acts: Act[] = [];
  let ord = 0;
  const add = (back: number, run: () => Promise<void>) => acts.push({ back, order: ord++, run });
  const move = (k: string, to: string, detail: string | null, note: string | null, back: number, who?: "s" | "o") =>
    has(k) &&
    add(back, async () => {
      await rpcAs(byWho(who ?? actorOf(k)), "inventory_move_item", { p_item: itemRow(k), p_place: P(to), p_place_detail: detail, p_note: note, p_occurred_on: D(-back) });
    });
  const book = (k: string, kind: "in" | "out" | "correct", qty: number, note: string | null, back: number, who?: "s" | "o") =>
    has(k) &&
    add(back, async () => {
      await rpcAs(byWho(who ?? actorOf(k)), "inventory_book_quantity", { p_item: itemRow(k), p_kind: kind, p_qty: qty, p_occurred_on: D(-back), p_note: note });
    });
  const missing = (k: string, flag: boolean, note: string, back: number, who?: "s" | "o") =>
    has(k) &&
    add(back, async () => {
      await rpcAs(byWho(who ?? actorOf(k)), "inventory_set_missing", { p_item: itemRow(k), p_missing: flag, p_note: note, p_occurred_on: D(-back) });
    });
  const dispose = (k: string, reason: string, note: string, proceeds: number | null, back: number) =>
    has(k) &&
    add(back, async () => {
      await rpcAs(owner, "inventory_dispose_item", { p_item: itemRow(k), p_reason: reason, p_on: D(-back), p_note: note, p_proceeds: proceeds });
    });

  const driverName = (code: string) => ctx.employee(code).full_name;
  // Выдачи сканеров: Fahrerraum → «Bei Fahrern» с именем водителя, возврат — обратно.
  const issue = (k: string, who: string, back: number, note?: string) => move(k, "Bei Fahrern", who, note ?? `Ausgegeben an ${who}`, back);
  const giveBack = (k: string, who: string, back: number, note?: string) => move(k, "Fahrerraum", null, note ?? `Zurückgegeben von ${who}`, back);
  issue("scan-1", driverName("F-01"), 290);
  issue("scan-2", driverName("F-02"), 290);
  giveBack("scan-2", driverName("F-02"), 45, "Akku-Defekt, Austausch am Gerät");
  issue("scan-2", driverName("F-02"), 0, `Ausgegeben an ${driverName("F-02")} (nach Akku-Tausch)`);
  issue("scan-3", driverName("F-14"), 288);
  issue("scan-6", driverName("F-04"), 200);
  missing("scan-5", false, "Im Transit B-DT 2007 hinter dem Fahrersitz gefunden", 77);
  missing("scan-6", true, "Fahrer meldet: Scanner nach der Tour nicht mehr da, Suche läuft", 9, "o");
  // Прочие перемещения.
  move("b-beamer", "Büro", null, "für die Fahrerschulung", 35);
  move("b-beamer", "Besprechungsraum", null, "zurück nach der Schulung", 33);
  move("b-monitor", "Büro", "Disposition, Platz 3", "Platz getauscht", 150);
  move("jack-2", "Garage", "Werkstattwagen", "Räder getauscht", 90);
  move("jack-2", "Lagerhalle", null, "zurück in der Halle", 88);
  move("aid-3", "Besprechungsraum", null, "bei der Schulung gebraucht", 60);
  move("aid-3", "Fahrerraum", null, null, 58);
  move("laptop-3", "Besprechungsraum", null, "Präsentation Kundentermin", 40, "o");
  move("laptop-3", "Büro", null, null, 39, "o");
  move("tablet", "Fahrerraum", "Tour-Pilot", "Test für digitale Abfahrtkontrolle", 70);
  move("tablet", "Büro", "Disposition", "Test beendet", 55);
  // Списания (после покупки, одно до пересчёта, второе после).
  dispose("printer-old", "defect", "Trommel defekt, Reparatur unwirtschaftlich", null, 150);
  dispose("laptop-old", "sold", "An Mitarbeiter verkauft (Privatnutzung), Datenträger gelöscht", 120, 60);
  // Расходники: приходы и расходы за год.
  const stocks = SPECS.filter((s) => s.kind === "stock" && has(s.k) && !NO_RIGHTS.has(s.place));
  const owedSum = new Map<string, number>();
  for (const s of stocks) {
    const r = ctx.rand(`inv-flow:${s.k}`);
    const baseItem = Boolean(s.base);
    const initial = baseItem ? (s.qty ?? 0) : 0;
    const target = s.qty ?? 0;
    const outsN = 5 + Math.floor(r() * 4);
    const usage = Math.max(1, Math.round(((s.min ?? 4) * (0.5 + r() * 0.5)) / (s.unit === "kg" ? 1 : 1)));
    const buysN = 3 + Math.floor(r() * 2);
    const firstBuy = baseItem ? Math.min(s.back - 10, 300) : s.back;
    const buyDays = Array.from({ length: buysN }, (_, i) => Math.round(firstBuy - (i * (firstBuy - 20)) / buysN - r() * 8));
    const totalOut = outsN * usage;
    const totalIn = Math.max(buysN, target - initial + totalOut);
    const per = Math.ceil(totalIn / buysN);
    const timeline: Array<{ back: number; kind: "in" | "out"; qty: number }> = buyDays.map((d) => ({ back: d, kind: "in", qty: per }));
    const startDay = baseItem ? Math.min(s.back - 5, 330) : Math.min(...buyDays) - 3;
    for (let i = 0; i < outsN; i++) timeline.push({ back: Math.max(2, Math.round(startDay - (i + r() * 0.8) * ((startDay - 2) / outsN))), kind: "out", qty: Math.max(1, Math.round(usage * (0.6 + r() * 0.8))) });
    timeline.sort((a, b) => b.back - a.back || (a.kind === "in" ? -1 : 1));
    let bal = initial;
    for (const e of timeline) {
      if (e.kind === "out") e.qty = Math.min(e.qty, bal);
      if (e.qty <= 0) continue;
      bal += e.kind === "in" ? e.qty : -e.qty;
      const notes = OUT_NOTES[s.k] ?? ["Entnahme"];
      const sup = SUPPLIERS[s.sup];
      const inNote = `Lieferung ${sup.name}`;
      book(s.k, e.kind, e.qty, e.kind === "in" ? inNote : notes[Math.floor(r() * notes.length)], e.back, r() < 0.2 ? "o" : undefined);
    }
    owedSum.set(s.k, bal);
  }
  // Поправка складского остатка вслепую: найденное при пересчёте — ниже (пересчёт сам сдвигает остаток).

  // ── Закрытый пересчёт «несколько месяцев назад» ──
  const COUNT_BACK = 100;
  const hqRooms = ["Büro", "Besprechungsraum", "Küche", "Abstellraum", "Fahrerraum", "Archiv", "Werkstatt", "Lagerhalle"];
  const closedCountId = ctx.id("inv:count:closed");
  const closedDiffs: Record<string, number> = { "b-paper": -2, "b-vests": -3, beans: 1, bags: -1 };
  let closedSummary: unknown = null;
  add(COUNT_BACK, async () => {
    const snapOn = D(-COUNT_BACK);
    const head = locPlace.get(companyId) as string;
    const scopeIds = [head, ...hqRooms.map(P)];
    const { data: items } = await readAll<Record<string, unknown>>((a, b) =>
      admin
        .from("inventory_items")
        .select("id, kind, inventory_number, name, serial_number, unit, place_id, place_detail, quantity, status, purchased_on, created_at")
        .eq("company_id", companyId)
        .in("place_id", scopeIds)
        .neq("status", "disposed")
        .order("id")
        .range(a, b),
    );
    const live = (items ?? []).filter((i) => {
      const spec = built.find((b) => b.id === i.id)?.spec;
      if (!spec) return true; // чужая вещь основы
      return spec.kind === "stock" ? D(-spec.back) <= snapOn : (i.purchased_on as string | null) == null || (i.purchased_on as string) <= snapOn;
    });
    const labelOf = async (placeId: string) => {
      const { data } = await admin.rpc("inventory_place_label", { p_place: placeId });
      return (data as string) ?? "";
    };
    const labels = new Map<string, string>();
    for (const i of live) if (!labels.has(i.place_id as string)) labels.set(i.place_id as string, await labelOf(i.place_id as string));
    live.sort((a, b) => (labels.get(a.place_id as string) ?? "").toLowerCase().localeCompare((labels.get(b.place_id as string) ?? "").toLowerCase()) || String(a.inventory_number).toLowerCase().localeCompare(String(b.inventory_number).toLowerCase()));
    const { data: maxNo } = await admin.from("inventory_counts").select("count_no").in("organization_id", [companyId, ...((kids ?? []).map((k) => k.id as string))]).order("count_no", { ascending: false }).limit(1);
    const countNo = ((maxNo?.[0]?.count_no as number | undefined) ?? 0) + 1;
    await must(
      admin.from("inventory_counts").insert({
        id: closedCountId,
        organization_id: companyId,
        count_no: countNo,
        title: "Halbjahresinventur Büro und Fahrerraum",
        method: "stichtag",
        reference_date: snapOn,
        place_ids: scopeIds,
        blind_stock: true,
        instruction: "Jede Position einzeln zählen und die Menge ohne Vorgabe eintragen. Nicht Vorhandenes mit 0 melden, Gefundenes an anderem Ort mit dem Fundort. Defekte Geräte als „defekt“ markieren. Nach der Zählung unterschreibt jeder Zähler; die Leitung prüft Abweichungen und schließt die Inventur.",
        snapshot_on: snapOn,
        started_at: ctx.T(-COUNT_BACK, "08:10"),
        started_by: ownerUserId,
        started_by_name: ctx.employee("GF-01").full_name,
        company_wide: true,
      }).select("id").single(),
      "closed count",
    );
    const lines = live.map((i, idx) => ({
      id: ctx.id(`inv:count:closed:line:${i.id}`),
      organization_id: companyId,
      count_id: closedCountId,
      line_no: idx + 1,
      item_id: i.id as string,
      source: "snapshot",
      item_kind: i.kind as string,
      inventory_number: i.inventory_number as string,
      item_name: i.name as string,
      serial_number: (i.serial_number as string | null) ?? null,
      unit: i.unit as string,
      place_id: i.place_id as string,
      place_name: labels.get(i.place_id as string) ?? null,
      place_detail: (i.place_detail as string | null) ?? null,
      expected_qty: i.kind === "stock" ? Number(i.quantity) : 1,
      expected_status: "active",
    }));
    await insertRows(admin, "inventory_count_lines", lines, "closed count lines");
    const counterOf = (placeName: string) => (placeName === "Büro" || placeName === "Küche" ? stefanId : ownerUserId);
    const nameOfUser = (uid: string) => (uid === ownerUserId ? ctx.employee("GF-01").full_name : "Stefan Richter");
    const placeNameById = new Map([...places.entries()].map(([n, id]) => [id, n]));
    const entries: Record<string, unknown>[] = [];
    const resolutions: Array<{ id: string; reason: string; note: string; move: boolean }> = [];
    for (const l of lines) {
      const itemKey = built.find((b) => b.id === l.item_id)?.spec.k;
      const room = placeNameById.get(l.place_id) ?? "";
      const uid = counterOf(room);
      let counted = l.expected_qty;
      let foundPlace: string | null = null;
      let cond: string | null = "good";
      let note: string | null = null;
      if (itemKey && closedDiffs[itemKey] != null) counted = Math.max(0, l.expected_qty + closedDiffs[itemKey]);
      if (itemKey === "scan-5") {
        counted = 0;
        resolutions.push({ id: l.id, reason: "lost", note: "Weder im Fahrerraum noch in den Fahrzeugen auffindbar; Suche läuft.", move: false });
      }
      if (itemKey === "b-aid") {
        foundPlace = P("Besprechungsraum");
        note = "Hängt im Besprechungsraum";
        resolutions.push({ id: l.id, reason: "misplaced", note: "Koffer bleibt im Besprechungsraum, Standort umgebucht.", move: true });
      }
      if (itemKey === "b-beamer") cond = "worn";
      if (itemKey === "printer-2" || itemKey === "tablet") cond = "good";
      if (itemKey === "beans") resolutions.push({ id: l.id, reason: "found_unbooked", note: "Lieferung nicht gebucht.", move: false });
      if (itemKey === "b-paper") resolutions.push({ id: l.id, reason: "consumption", note: "Verbrauch Monatsabschluss.", move: false });
      if (itemKey === "b-vests") resolutions.push({ id: l.id, reason: "consumption", note: "Neue Fahrer ausgestattet, nicht gebucht.", move: false });
      entries.push({
        id: ctx.id(`inv:count:closed:entry:${l.id}`),
        organization_id: companyId,
        count_id: closedCountId,
        line_id: l.id,
        counted_qty: counted,
        found_place_id: foundPlace,
        found_place_name: foundPlace ? "Besprechungsraum" : null,
        condition: l.item_kind === "piece" && counted > 0 ? cond : null,
        note,
        is_recount: false,
        correction_reason: null,
        counted_by: uid,
        counter_name: nameOfUser(uid),
        device_recorded_at: null,
      });
    }
    await insertRows(admin, "inventory_count_entries", entries, "closed count entries");
    for (const r of resolutions) {
      await must(admin.from("inventory_count_lines").update({ difference_reason: r.reason, resolution_note: r.note, apply_move: r.move }).eq("id", r.id).select("id"), "closed count resolution");
    }
    // Подписи: считающий Stefan и руководитель Thomas (его подпись закрывает и его отметки).
    const sigBase = `${companyId}/inventur/${closedCountId}`;
    await uploadSignatures(admin, [
      { path: `${sigBase}/counter-stefan.png`, wave: 1 },
      { path: `${sigBase}/leader-thomas.png`, wave: 0 },
    ]);
    await rpcAs(owner, "inventory_add_signature", { p_count: closedCountId, p_role: "counter", p_signer_user: stefanId, p_signer_name: "Stefan Richter", p_path: `${sigBase}/counter-stefan.png` });
    await rpcAs(owner, "inventory_add_signature", { p_count: closedCountId, p_role: "leader", p_signer_user: ownerUserId, p_signer_name: ctx.employee("GF-01").full_name, p_path: `${sigBase}/leader-thomas.png` });
    closedSummary = await rpcAs(owner, "inventory_close_count", { p_count: closedCountId });
    await sealCount(admin, companyId, closedCountId, ownerUserId);
  });

  acts.sort((a, b) => b.back - a.back || a.order - b.order);
  for (const a of acts) await a.run();

  // ── Поправка остатков расходников к целевым (пересчёт и округления сдвинули их) ──
  for (const s of stocks) {
    const id = itemRow(s.k);
    const { data } = await admin.from("inventory_items").select("quantity").eq("id", id).single();
    const now = Number((data as { quantity: number }).quantity);
    const target = s.qty ?? 0;
    if (now === target) continue;
    const diff = target - now;
    await rpcAs(byWho(actorOf(s.k)), "inventory_book_quantity", {
      p_item: id,
      p_kind: diff > 0 ? "in" : "out",
      p_qty: Math.abs(diff),
      p_occurred_on: D(-3),
      p_note: diff > 0 ? `Lieferung ${SUPPLIERS[s.sup].name}` : (OUT_NOTES[s.k] ?? ["Entnahme"])[0],
    });
  }

  // ── Принтер для наклеек: второй профиль (в Werkstatt-Halle) ──
  const { data: prof } = await admin.from("inventory_label_profiles").select("id").eq("organization_id", companyId).eq("name", "Werkstatt · PT-P750W").maybeSingle();
  if (!prof) await must(admin.from("inventory_label_profiles").insert({ organization_id: companyId, name: "Werkstatt · PT-P750W", model: "PT-P750W", tape_mm: 12, created_by: stefanId }).select("id"), "label profile 2");

  // ── Идущий сейчас пересчёт: четвёртый квартал, посчитано примерно две трети ──
  const countScope = ["Büro", "Besprechungsraum", "Küche", "Fahrerraum", "Abstellraum", "Bei Fahrern"].map(P);
  const openId = await rpcAs<string>(owner, "inventory_start_count", {
    p_org: companyId,
    p_title: "Inventur Q4 Büro, Fahrerraum und ausgegebene Geräte",
    p_method: "stichtag",
    p_reference_date: ctx.today,
    p_place_ids: countScope,
    p_blind: true,
    p_instruction: "Alle Positionen der gewählten Orte zählen. Ausgegebene Scanner bitte bei den Fahrern abfragen und mit dem Fundort „Bei Fahrern“ eintragen. Mengen vorher nicht nachschlagen.",
  });
  const { data: openLines } = await readAll<Record<string, unknown>>((a, b) =>
    admin.from("inventory_count_lines").select("id, line_no, item_id, item_kind, place_name, expected_qty, expected_status, item_name").eq("count_id", openId).order("line_no").order("id").range(a, b),
  );
  const total = (openLines ?? []).length;
  const doneN = Math.round(total * 0.62);
  let n = 0;
  for (const l of openLines ?? []) {
    n += 1;
    if (n > doneN) break;
    if (l.expected_status === "missing") {
      await rpcAs(n % 2 ? stefan : owner, "inventory_record_entry", { p_count: openId, p_entry_id: ctx.id(`inv:open:entry:${l.id}`), p_line: l.id, p_qty: 0, p_found_place: null, p_condition: null, p_note: null, p_is_recount: false, p_device_at: null });
      continue;
    }
    let qty = l.item_kind === "stock" ? Number(l.expected_qty) : 1;
    if (l.item_kind === "stock" && n % 4 === 0) qty = Math.max(0, qty - 1);
    await rpcAs(n % 2 ? stefan : owner, "inventory_record_entry", {
      p_count: openId,
      p_entry_id: ctx.id(`inv:open:entry:${l.id}`),
      p_line: l.id,
      p_qty: qty,
      p_found_place: null,
      p_condition: l.item_kind === "piece" ? "good" : null,
      p_note: null,
      p_is_recount: false,
      p_device_at: null,
    });
  }

  // ── Сводка ──
  const { data: all } = await readAll<Record<string, unknown>>((a, b) =>
    admin.from("inventory_items").select("id, kind, status, quantity, min_quantity, photo_path, receipt_path, label_applied_at").eq("company_id", companyId).order("id").range(a, b),
  );
  const statuses: Record<string, number> = {};
  const bump = (k: string) => (statuses[k] = (statuses[k] ?? 0) + 1);
  for (const i of all ?? []) {
    bump(`item:${i.status}`);
    if (i.kind === "stock" && i.status === "active" && i.min_quantity != null && Number(i.quantity) < Number(i.min_quantity)) bump("below_minimum");
    if (i.kind === "stock" && i.status === "active" && Number(i.quantity) === 0) bump("zero_stock");
    if (i.kind === "piece" && !i.photo_path) bump("piece_without_photo");
    if (i.kind === "piece" && !i.receipt_path) bump("piece_without_receipt");
    if (!i.label_applied_at) bump("no_label");
  }
  const { count: evCount } = await admin.from("inventory_events").select("id", { count: "exact", head: true }).eq("organization_id", companyId);
  const { data: cnts } = await admin.from("inventory_counts").select("status").eq("organization_id", companyId);
  for (const c of cnts ?? []) bump(`count:${c.status}`);
  return {
    rows: { inventory_items: (all ?? []).length, inventory_events: evCount ?? 0, receipts, photos, inventory_counts: (cnts ?? []).length, count_lines_open: total },
    statuses,
    notes: [
      `closed count summary: ${JSON.stringify(closedSummary)}`,
      `фото, которых ещё нет в наборе: ${PHOTO_WANTED.join(", ")}`,
      "событие «Добавлена» у всех вещей датировано сегодня (триггер 223); закрытый пересчёт закрыт «сегодня» (closed_at = now())",
    ],
  };
}

/** Печать закрытого пересчёта — то же, что делает recordInventorySeal (seal-server.ts), но без server-only. */
async function sealCount(admin: SupabaseClient, orgId: string, countId: string, actorId: string): Promise<void> {
  const { data: count } = await admin.from("inventory_counts").select("id, organization_id, count_no, title, method, reference_date, place_ids, blind_stock, instruction, snapshot_on, started_at, started_by_name, leader_name, closed_at").eq("id", countId).single();
  const [lines, entries, sigs] = await Promise.all([
    readAll<SealLine>((a, b) => admin.from("inventory_count_lines").select("id, line_no, source, item_kind, inventory_number, item_name, serial_number, unit, place_id, place_name, place_detail, expected_qty, expected_status, difference_reason, resolution_note, apply_move, withdrawn_at, withdrawn_reason, same_as_line_id, counted_qty, difference, result").eq("count_id", countId).eq("organization_id", orgId).order("id").range(a, b)),
    readAll<SealEntry>((a, b) => admin.from("inventory_count_entries").select("id, line_id, counted_qty, found_place_id, found_place_name, condition, note, is_recount, correction_reason, counter_name, device_recorded_at, created_at").eq("count_id", countId).eq("organization_id", orgId).order("id").range(a, b)),
    readAll<SealSignature>((a, b) => admin.from("inventory_count_signatures").select("id, role, signer_name, signature_path, signed_at, status, unable_reason, voided_at, void_reason, created_at").eq("count_id", countId).eq("organization_id", orgId).order("id").range(a, b)),
  ]);
  const hashes: Record<string, string> = {};
  for (const path of sealFilePaths(sigs.data)) {
    const file = await admin.storage.from("signatures").download(path);
    hashes[path] = file.data ? createHash("sha256").update(Buffer.from(await file.data.arrayBuffer())).digest("hex") : "missing";
  }
  const sha = createHash("sha256").update(sealPayload(count as SealCount, lines.data, entries.data, sigs.data, hashes)).digest("hex");
  await must(admin.from("inventory_count_report_hashes").insert({ organization_id: orgId, count_id: countId, kind: "sealed", sha256: sha, created_by: actorId }).select("id"), "seal");
}
